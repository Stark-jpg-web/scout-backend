const mongoose = require('mongoose');
const Review = require('../models/reviewModel');
const Library = require('../models/libraryModel');
const User = require('../models/userModel');
const Follow = require('../models/followModel');
const Block = require('../models/blockModel');
const Notification = require('../models/notificationModel');
const { notify } = require('../utils/notifications');
const access = require('../utils/socialAccess');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const { publicBadge } = require('../utils/badgeCatalog');

const valid = (id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
const countActive = async (filter, other) => {
  const rows = await Follow.aggregate([
    { $match: filter },
    {
      $lookup: {
        from: 'users',
        localField: other,
        foreignField: '_id',
        as: 'account',
      },
    },
    {
      $match: {
        'account.0': { $exists: true },
        'account.active': { $ne: false },
      },
    },
    { $count: 'count' },
  ]);
  return rows[0]?.count || 0;
};
const page = (req) =>
  Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
const brief = 'firstName username name avatar.url';
exports.summary = catchAsync(async (req, res) => {
  const id = req.params.id === 'me' ? req.user?.id : req.params.id;
  if (!valid(id)) throw new AppError('Profile unavailable', 404);
  const owner = await User.findById(id).select('preferences').lean();
  if (!owner) throw new AppError('Profile unavailable', 404);
  const context = await access.relationship(req.viewerId || req.user?.id, id);
  const [followers, following, ownBlock] = await Promise.all([
    access.canView(owner.preferences?.followersPrivacy || 'public', context)
      ? countActive(
          { following: new mongoose.Types.ObjectId(id), status: 'accepted' },
          'follower',
        )
      : null,
    access.canView(owner.preferences?.followingPrivacy || 'public', context)
      ? countActive(
          { follower: new mongoose.Types.ObjectId(id), status: 'accepted' },
          'following',
        )
      : null,
    req.viewerId ? Block.exists({ blocker: req.viewerId, blocked: id }) : null,
  ]);
  res.json({
    data: {
      followers,
      following,
      status: context.status || 'none',
      blocked: context.blocked,
      blockedByMe: !!ownBlock,
      followMode: owner.preferences?.followMode || 'everyone',
    },
  });
});
exports.list = catchAsync(async (req, res) => {
  const { id } = req.params;
  if (!valid(id) || !['followers', 'following'].includes(req.params.kind))
    throw new AppError('List unavailable', 404);
  const owner = await User.findById(id).select('preferences').lean();
  if (!owner) throw new AppError('List unavailable', 404);
  const context = await access.relationship(req.viewerId, id);
  if (
    !access.canView(
      owner.preferences?.[`${req.params.kind}Privacy`] || 'public',
      context,
    )
  )
    throw new AppError('This list is private', 403);
  const followers = req.params.kind === 'followers';
  const current = page(req);
  const records = await Follow.find({
    [followers ? 'following' : 'follower']: id,
    status: 'accepted',
  })
    .sort({ _id: -1 })
    .skip((current - 1) * 20)
    .limit(21)
    .populate(followers ? 'follower' : 'following', brief)
    .lean();
  const blocked = new Set((await access.blockedIds(req.viewerId)).map(String));
  res.json({
    data: {
      users: records
        .slice(0, 20)
        .map((f) => f[followers ? 'follower' : 'following'])
        .filter((u) => u && !blocked.has(String(u._id))),
      hasMore: records.length > 20,
      page: current,
    },
  });
});
exports.manage = catchAsync(async (req, res) => {
  const { id } = req.params;
  const actor = req.user.id;
  const { action } = req.params;
  if (
    !valid(id) ||
    id === actor ||
    ![
      'follow',
      'unfollow',
      'cancel',
      'approve',
      'reject',
      'remove',
      'block',
      'unblock',
    ].includes(action)
  )
    throw new AppError('Invalid relationship action', 400);
  const session = await mongoose.startSession();
  let state = 'none';
  try {
    await session.withTransaction(async () => {
      // Serialize concurrent relationship, block, and privacy writes involving either account.
      // MongoDB transactions must not run operations in parallel.
      // eslint-disable-next-line no-restricted-syntax
      for (const userId of [id, actor].sort()) {
        // eslint-disable-next-line no-await-in-loop
        const result = await User.updateOne(
          { _id: userId, active: { $ne: false } },
          { $inc: { socialVersion: 1 } },
          { session },
        );
        if (!result.matchedCount)
          throw new AppError('Account unavailable', 404);
      }
      const owner = await User.findById(id)
        .select('preferences username')
        .session(session);
      if (!owner) throw new AppError('Account unavailable', 404);
      if (action === 'block') {
        await Block.updateOne(
          { blocker: actor, blocked: id },
          { $setOnInsert: { blocker: actor, blocked: id } },
          { upsert: true, session },
        );
        await Follow.deleteMany({
          $or: [
            { follower: actor, following: id },
            { follower: id, following: actor },
          ],
        }).session(session);
        await Notification.deleteMany({
          $or: [
            { recipient: actor, actor: id },
            { recipient: id, actor },
          ],
        }).session(session);
        state = 'blocked';
        return;
      }
      if (action === 'unblock') {
        await Block.deleteOne({ blocker: actor, blocked: id }).session(session);
        return;
      }
      if (action === 'unfollow' || action === 'cancel') {
        await Notification.deleteMany({
          recipient: id,
          key: { $regex: `^follow-request:${actor}:` },
        }).session(session);
        await Follow.deleteOne({
          follower: actor,
          following: id,
          ...(action === 'cancel' ? { status: 'pending' } : {}),
        }).session(session);
        return;
      }
      if (action === 'remove' || action === 'reject') {
        await Follow.deleteOne({
          follower: id,
          following: actor,
          ...(action === 'reject'
            ? { status: 'pending' }
            : { status: 'accepted' }),
        }).session(session);
        await Notification.deleteMany({
          recipient: actor,
          key: { $regex: `^follow-request:${id}:` },
        }).session(session);
        return;
      }
      if (
        await Block.exists({
          $or: [
            { blocker: actor, blocked: id },
            { blocker: id, blocked: actor },
          ],
        }).session(session)
      )
        throw new AppError('Relationship unavailable', 403);
      if (action === 'approve') {
        const edge = await Follow.findOneAndUpdate(
          { follower: id, following: actor, status: 'pending' },
          { $set: { status: 'accepted' } },
          { new: true, session },
        );
        if (edge && owner.preferences?.followNotifications !== false)
          await notify({
            recipient: id,
            actor,
            key: `follow-approved:${edge._id}`,
            type: 'follow_approved',
            url: `/u/${actor}`,
            session,
          });
        await Notification.deleteMany({
          recipient: actor,
          key: { $regex: `^follow-request:${id}:` },
        }).session(session);
        state = 'accepted';
        return;
      }
      const existing = await Follow.findOne({
        follower: actor,
        following: id,
      }).session(session);
      if (existing) {
        state = existing.status;
        return;
      }
      state =
        owner.preferences?.followMode === 'approval' ? 'pending' : 'accepted';
      const [edge] = await Follow.create(
        [{ follower: actor, following: id, status: state }],
        { session },
      );
      if (owner.preferences?.followNotifications !== false)
        await notify({
          recipient: id,
          actor,
          key: `${
            (state === 'pending' ? 'follow-request:' : 'follow:') + actor
          }:${edge._id}`,
          type: state === 'pending' ? 'follow_request' : 'follow',
          url: state === 'pending' ? '/profile?tab=privacy' : `/u/${actor}`,
          session,
        });
    });
  } finally {
    await session.endSession();
  }
  res.json({ data: { status: state } });
});
exports.requests = catchAsync(async (req, res) => {
  const current = page(req);
  const items = await Follow.find({ following: req.user.id, status: 'pending' })
    .sort({ _id: -1 })
    .skip((current - 1) * 20)
    .limit(21)
    .populate('follower', brief)
    .lean();
  res.json({
    data: {
      users: items
        .slice(0, 20)
        .map((e) => e.follower)
        .filter(Boolean),
      hasMore: items.length > 20,
      page: current,
    },
  });
});
exports.blocks = catchAsync(async (req, res) => {
  const current = page(req);
  const items = await Block.find({ blocker: req.user.id })
    .sort({ _id: -1 })
    .skip((current - 1) * 20)
    .limit(21)
    .populate('blocked', brief)
    .lean();
  res.json({
    data: {
      users: items
        .slice(0, 20)
        .map((e) => e.blocked)
        .filter(Boolean),
      hasMore: items.length > 20,
      page: current,
    },
  });
});

exports.collection = catchAsync(async (req, res) => {
  const { kind } = req.params;
  if (!['favorites', 'watchlist', 'rated'].includes(kind))
    throw new AppError('Collection unavailable', 404);
  const name = req.params.username;
  if (typeof name !== 'string' || name.length > 80)
    throw new AppError('Profile unavailable', 404);
  const owner = await User.findOne(
    valid(name) ? { _id: name } : { $or: [{ username: name }, { name }] },
  )
    .select('firstName name username avatar.url preferences')
    .lean();
  if (!owner) throw new AppError('Profile unavailable', 404);
  const context = await access.relationship(req.viewerId, owner._id);
  if (
    !access.canView(
      owner.preferences?.[
        kind === 'rated' ? 'activityPrivacy' : `${kind}Privacy`
      ] || (kind === 'rated' ? 'public' : 'only_me'),
      context,
    )
  )
    throw new AppError('This collection is private', 403);
  const current = page(req);
  const limit = Number(req.query.limit) === 6 ? 6 : 24;
  const filter = {
    user: owner._id,
    ...(kind === 'rated'
      ? {
          userRating: { $gte: 1 },
          mediaType: req.query.type === 'tv' ? 'tv' : 'movie',
        }
      : { [kind === 'favorites' ? 'isFavorite' : 'isWatchlisted']: true }),
  };
  if (kind !== 'rated' && ['movie', 'tv'].includes(req.query.type))
    filter.mediaType = req.query.type;
  const docs = await Library.find(filter)
    .select(
      `mediaId mediaType title posterPath releaseDate genreIds voteAverage${
        kind === 'rated' ? ' userRating ratedAt updatedAt' : ''
      }`,
    )
    .sort(
      kind === 'rated' ? { ratedAt: -1, _id: -1 } : { updatedAt: -1, _id: -1 },
    )
    .skip((current - 1) * limit)
    .limit(limit + 1)
    .lean();
  const items = docs.slice(0, limit);
  // Join only the owner's live top-level comments for this page of titles.
  const comments =
    kind === 'rated' && items.length
      ? await Review.aggregate([
          {
            $match: {
              user: owner._id,
              parentCommentId: null,
              deletedAt: { $exists: false },
              $or: items.map((item) => ({
                mediaId: item.mediaId,
                mediaType: item.mediaType,
              })),
            },
          },
          {
            $project: {
              mediaId: 1,
              mediaType: 1,
              content: 1,
              containsSpoilers: 1,
              createdAt: 1,
            },
          },
        ])
      : [];
  const commentsByTitle = new Map(
    comments.map((comment) => [
      `${comment.mediaType}:${comment.mediaId}`,
      {
        id: comment._id,
        content: comment.content,
        containsSpoilers: !!comment.containsSpoilers,
        createdAt: comment.createdAt,
      },
    ]),
  );
  res.json({
    data: {
      owner: {
        _id: owner._id,
        username: owner.username || owner.name,
        firstName: owner.firstName,
        avatar: owner.avatar,
      },
      items: items.map((d) => ({
        id: d.mediaId,
        media_type: d.mediaType,
        title: d.title,
        poster_path: d.posterPath,
        release_date: d.releaseDate,
        genre_ids: d.genreIds || [],
        vote_average: d.voteAverage,
        ...(kind === 'rated'
          ? {
              rating: d.userRating,
              ratedAt: d.ratedAt || d.updatedAt,
              comment:
                commentsByTitle.get(`${d.mediaType}:${d.mediaId}`) || null,
            }
          : {}),
      })),
      hasMore: docs.length > limit,
      page: current,
    },
  });
});

exports.search = catchAsync(async (req, res) => {
  const raw = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const query = raw.replace(/^@+/, '').slice(0, 60);
  if (!query) {
    return res.json({ data: { users: [], total: 0, page: 1, hasMore: false } });
  }
  const current = page(req);
  const limit = 20;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(escaped, 'i');
  const blocked = await access.blockedIds(req.viewerId);
  const filter = {
    active: { $ne: false },
    $or: [
      { username: pattern },
      { firstName: pattern },
      { lastName: pattern },
      { name: pattern },
    ],
    ...(blocked.length ? { _id: { $nin: blocked } } : {}),
  };
  const [docs, total] = await Promise.all([
    User.find(filter)
      .select(
        'username name firstName lastName avatar.url badges equippedBadge role',
      )
      .sort({ username: 1, _id: 1 })
      .skip((current - 1) * limit)
      .limit(limit + 1)
      .lean(),
    User.countDocuments(filter),
  ]);
  const users = docs.slice(0, limit).map((u) => ({
    _id: u._id,
    username: u.username || u.name,
    firstName: u.firstName || '',
    avatar: u.avatar?.url ? { url: u.avatar.url } : undefined,
    badge: publicBadge(u),
  }));
  res.json({
    data: {
      users,
      total,
      page: current,
      hasMore: docs.length > limit,
    },
  });
});
