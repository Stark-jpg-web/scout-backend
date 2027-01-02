/* eslint-disable no-restricted-syntax, no-await-in-loop -- Bound batches serialize external cleanup and make retries safe. */
const crypto = require('crypto');
const CustomList = require('../models/customListModel');
const CustomListRating = require('../models/customListRatingModel');
const CustomListComment = require('../models/customListCommentModel');
const Report = require('../models/reportModel');
const Message = require('../models/messageModel');
const RealtimeOutbox = require('../models/realtimeOutboxModel');
const User = require('../models/userModel');
const Library = require('../models/libraryModel');
const Review = require('../models/reviewModel');
const Reply = require('../models/replyModel');
const Media = require('../models/mediaModel');
const Access = require('../models/accountAccessModel');
const avatarStorage = require('./avatarStorage');

// Every operation is idempotent. Keep the removal record until all external cleanup succeeds.
module.exports = async () => {
  const targets = await User.find({
    active: false,
    role: { $ne: 'owner' },
    'accountRemoval.at': { $lte: new Date(Date.now() - 30 * 86400000) },
  })
    .setOptions({ includeInactive: true })
    .select('+accountRemoval avatar.url +avatar.storageKey email')
    .limit(10)
    .lean();
  let purged = 0;
  const deadline = Date.now() + 40000;
  for (const user of targets) {
    if (Date.now() >= deadline) break;
    await avatarStorage.remove(user.avatar?.storageKey);
    const titles = await Review.collection.distinct('mediaId', {
      user: user._id,
    });
    const ownedListIds = await CustomList.distinct('_id', { owner: user._id });
    await Promise.all([
      Library.deleteMany({ user: user._id }),
      CustomList.deleteMany({ owner: user._id }),
      CustomListRating.deleteMany({
        $or: [{ user: user._id }, { list: { $in: ownedListIds } }],
      }),
      CustomListComment.deleteMany({ list: { $in: ownedListIds } }),
      CustomListComment.updateMany(
        { user: user._id },
        { $set: { content: '[removed]', deletedAt: new Date() } },
      ),
      Report.updateMany(
        { kind: 'messages', author: user._id },
        { $unset: { reportedBody: 1 } },
      ),
      Message.updateMany(
        { sender: user._id },
        { $set: { body: '[removed]', deletedAt: new Date() } },
      ),
      RealtimeOutbox.deleteMany({
        recipient: user._id,
      }),
      Access.deleteMany({ email: user.email }),
      Review.updateMany(
        { user: user._id },
        {
          $set: { content: '[removed]', deletedAt: new Date() },
          $unset: { rating: 1, reactions: 1, mediaTitle: 1 },
        },
      ),
      Reply.updateMany(
        { user: user._id },
        {
          $set: {
            content: '[removed]',
            deletedAt: new Date(),
            removedByModeration: true,
          },
          $unset: { reactions: 1 },
        },
      ),
    ]);
    const pulls = Object.fromEntries(
      ['like', 'love', 'funny', 'surprised', 'dislike'].map((kind) => [
        `reactions.${kind}`,
        user._id,
      ]),
    );
    await Promise.all([
      Review.updateMany({}, { $pull: pulls }),
      Reply.updateMany({}, { $pull: pulls }),
    ]);
    if (titles.length) {
      const stats = await Review.aggregate([
        {
          $match: {
            mediaId: { $in: titles },
            parentCommentId: null,
            deletedAt: { $exists: false },
            rating: { $type: 'number' },
          },
        },
        {
          $group: {
            _id: { mediaId: '$mediaId', mediaType: '$mediaType' },
            count: { $sum: 1 },
            average: { $avg: '$rating' },
          },
        },
      ]);
      const byTitle = new Map(
        stats.map((item) => [
          `${item._id.mediaType}:${item._id.mediaId}`,
          item,
        ]),
      );
      await Media.bulkWrite(
        titles.flatMap((mediaId) =>
          ['movie', 'tv'].map((mediaType) => {
            const stat = byTitle.get(`${mediaType}:${mediaId}`);
            return {
              updateOne: {
                filter: { tmdbId: mediaId, mediaType },
                update: {
                  $set: {
                    voteCount: stat?.count || 0,
                    voteAverage: stat ? Math.round(stat.average * 10) / 10 : 0,
                  },
                },
              },
            };
          }),
        ),
      );
    }
    await User.collection.updateOne(
      { _id: user._id, active: false },
      {
        $set: {
          name: `deleted_${user._id}`,
          username: `deleted_${user._id}`,
          email: `deleted-${user._id}@example.invalid`,
          password: crypto.randomBytes(48).toString('hex'),
          purgedAt: new Date(),
        },
        $unset: Object.fromEntries(
          [
            'firstName',
            'lastName',
            'dateOfBirth',
            'age',
            'avatar',
            'bio',
            'status',
            'banner',
            'favoriteMovies',
            'favoriteShows',
            'favoriteGenres',
            'preferences',
            'equippedBadge',
            'passwordResetToken',
            'passwordResetExpiry',
            'accountRemoval',
          ].map((key) => [key, 1]),
        ),
      },
    );
    purged += 1;
  }
  return { purged };
};
