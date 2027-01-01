const mongoose = require('mongoose');
const User = require('../models/userModel');
const Library = require('../models/libraryModel');
const Review = require('../models/reviewModel');
const Campaign = require('../models/badgeCampaignModel');

exports.awardEarlyBird = async (userId) => {
  const campaign = await Campaign.findById('early-bird').lean();
  if (!campaign || campaign.awardedCount >= 50) return;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const user = await User.findById(userId).session(session).lean();
      if (
        !user?.emailVerifiedAt ||
        !user.createdAt ||
        user.createdAt < campaign.startsAt ||
        user.badges?.some((badge) => badge.key === 'early-bird')
      )
        return;
      const slot = await Campaign.findOneAndUpdate(
        { _id: 'early-bird', awardedCount: { $lt: 50 } },
        { $inc: { awardedCount: 1 } },
        { returnDocument: 'after', session },
      );
      if (!slot) return;
      await User.updateOne(
        { _id: userId },
        {
          $push: {
            badges: {
              key: 'early-bird',
              awardedAt: new Date(),
              editionNumber: slot.awardedCount,
            },
          },
          ...(!user.equippedBadge && { $set: { equippedBadge: 'early-bird' } }),
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
};

exports.refreshAchievements = async (userId) => {
  const user = await User.findById(userId).lean();
  if (!user) return;
  const [library, reviews] = await Promise.all([
    Library.find({ user: userId })
      .select('mediaType userRating isFavorite isWatchlisted genreIds')
      .lean(),
    Review.countDocuments({
      user: userId,
      parentCommentId: null,
      deletedAt: { $exists: false },
    }),
  ]);
  const rated = library.filter((item) => item.userRating != null);
  const conditions = {
    'first-take': reviews >= 1,
    'movie-buff':
      rated.filter((item) => item.mediaType === 'movie').length >= 25,
    'binge-watcher':
      rated.filter((item) => item.mediaType === 'tv').length >= 10,
    critic: reviews >= 25,
    collector:
      library.filter((item) => item.isFavorite || item.isWatchlisted).length >=
      100,
    explorer: new Set(rated.flatMap((item) => item.genreIds || [])).size >= 10,
    cinephile: rated.length >= 250,
    veteran:
      !!user.createdAt &&
      Date.now() - user.createdAt.getTime() >= 365.25 * 86400000,
  };
  await Promise.all(
    Object.entries(conditions)
      .filter(([, earned]) => earned)
      .map(([key]) =>
        User.updateOne(
          { _id: userId, 'badges.key': { $ne: key } },
          { $push: { badges: { key, awardedAt: new Date() } } },
        ),
      ),
  );
};
