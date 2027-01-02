const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Report = require('../models/reportModel');
const Review = require('../models/reviewModel');
const Reply = require('../models/replyModel');
const Library = require('../models/libraryModel');
const User = require('../models/userModel');
const Block = require('../models/blockModel');
const socialAccess = require('../utils/socialAccess');
const { notify } = require('../utils/notifications');
const { publicBadge } = require('../utils/badgeCatalog');
const Audit = require('../models/adminAuditModel');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const {
  handles,
  resolveMentions,
  alertMentions,
} = require('../utils/mentions');
const moderationReason = require('../utils/moderationReason');
const {
  parseMediaTarget,
  parseRating,
  pickSnapshot,
} = require('./libraryController');

const kinds = ['like', 'love', 'funny', 'surprised', 'dislike'];
const authorFields =
  'firstName username name avatar.url badges equippedBadge role';
const validId = (id) => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);
const pageNumber = (value) =>
  Math.max(
    1,
    Math.min(10000, Number.isSafeInteger(Number(value)) ? Number(value) : 1),
  );
const pageSize = 20;

exports.optionalViewer = async (req, res, next) => {
  try {
    const token =
      req.cookies?.jwt || req.headers.authorization?.replace(/^Bearer /, '');
    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'],
    });
    if (payload.purpose === 'session' && validId(payload.id)) {
      const viewer = await User.findById(payload.id).select(
        '+active +sessionVersion changedPasswordAt',
      );
      const changedAt = viewer?.changedPasswordAt
        ? Math.floor(new Date(viewer.changedPasswordAt).getTime() / 1000)
        : 0;
      if (
        viewer &&
        viewer.active !== false &&
        (payload.sessionVersion || 0) === (viewer.sessionVersion || 0) &&
        (!changedAt || payload.iat >= changedAt)
      )
        req.viewerId = payload.id;
    }
  } catch {
    /* Public reading also works with an expired or revoked session. */
  }
  next();
};

const serialize = (doc, viewerId) => {
  const source = doc.toObject ? doc.toObject() : doc;
  const deleted = !!source.deletedAt;
  const author =
    source.user && typeof source.user === 'object' ? source.user : null;
  return {
    _id: source._id,
    mediaId: source.mediaId,
    mediaType: source.mediaType,
    mediaTitle: source.mediaTitle || '',
    review: source.review,
    rating: deleted ? null : source.rating,
    content: deleted ? '' : source.content,
    mentions: deleted ? [] : source.mentions || [],
    replyToReplyId: deleted ? undefined : source.replyToReplyId,
    containsSpoilers: deleted ? false : source.containsSpoilers,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    deleted,
    removedByModeration: deleted && source.removedByModeration === true,
    user:
      deleted || !author
        ? null
        : {
            _id: author._id,
            badge: publicBadge(author),
            firstName: author.firstName,
            username: author.username || author.name,
            avatar: { url: author.avatar?.url },
          },
    reactions: Object.fromEntries(
      kinds.map((kind) => [
        kind,
        deleted ? 0 : source.reactions?.[kind]?.length || 0,
      ]),
    ),
    viewerReaction: deleted
      ? null
      : kinds.find((kind) =>
          source.reactions?.[kind]?.some((id) => String(id) === viewerId),
        ) || null,
  };
};
exports.serialize = serialize;

const contentFields = (body) => {
  if (
    !body ||
    typeof body.content !== 'string' ||
    !body.content.trim() ||
    (body.containsSpoilers !== undefined &&
      typeof body.containsSpoilers !== 'boolean')
  )
    throw new AppError('Write a non-empty comment.', 400);
  return {
    content: body.content.trim(),
    containsSpoilers: body.containsSpoilers === true,
  };
};
const reviewContentFields = (body) => {
  if (
    !body ||
    (body.content !== undefined && typeof body.content !== 'string') ||
    (body.containsSpoilers !== undefined &&
      typeof body.containsSpoilers !== 'boolean')
  )
    throw new AppError('Invalid review content.', 400);
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  return {
    content,
    containsSpoilers: content ? body.containsSpoilers === true : false,
  };
};
const getDocument = async (req) => {
  if (!validId(req.params.id)) throw new AppError('Comment unavailable', 404);
  const Model = req.params.kind === 'replies' ? Reply : Review;
  const doc = await Model.findById(req.params.id);
  if (!doc) throw new AppError('Comment unavailable', 404);
  return { Model, doc };
};

exports.list = catchAsync(async (req, res) => {
  const target = parseMediaTarget(req);
  const page = pageNumber(req.query.page);
  const docs = await Review.find({ ...target, parentCommentId: null })
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * pageSize)
    .limit(pageSize + 1)
    .populate('user', authorFields)
    .lean();
  const selected = docs.slice(0, pageSize);
  const replyCounts = await Reply.aggregate([
    {
      $match: {
        review: { $in: selected.map((doc) => doc._id) },
        removedByModeration: { $ne: true },
      },
    },
    { $group: { _id: '$review', count: { $sum: 1 } } },
  ]);
  const counts = new Map(
    replyCounts.map((item) => [String(item._id), item.count]),
  );
  const ratingStats = await Review.aggregate([
    {
      $match: {
        ...target,
        parentCommentId: null,
        deletedAt: { $exists: false },
        removedByModeration: { $ne: true },
        rating: { $exists: true, $ne: null },
      },
    },
    {
      $group: {
        _id: null,
        average: { $avg: '$rating' },
        count: { $sum: 1 },
      },
    },
  ]);
  const average = ratingStats[0]?.average
    ? Math.round(ratingStats[0].average * 10) / 10
    : 0;
  const ratingCount = ratingStats[0]?.count || 0;
  const blocked = new Set(
    (await socialAccess.blockedIds(req.viewerId)).map(String),
  );
  res.json({
    status: 'success',
    data: {
      comments: selected.map((doc) => ({
        ...serialize(doc, req.viewerId),
        blocked: blocked.has(String(doc.user?._id || doc.user)),
        replyCount: counts.get(String(doc._id)) || 0,
      })),
      hasMore: docs.length > pageSize,
      ratingStats: { average, count: ratingCount },
      page,
    },
  });
});
exports.mine = catchAsync(async (req, res) => {
  const target = parseMediaTarget(req);
  const review = await Review.findOne({
    ...target,
    user: req.user.id,
    parentCommentId: null,
    deletedAt: { $exists: false },
  }).populate('user', authorFields);
  res.json({
    status: 'success',
    data: { comment: review ? serialize(review, req.user.id) : null },
  });
});
exports.mentionSearch = catchAsync(async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.toLowerCase() : '';
  if (!/^[a-z0-9_]{1,30}$/.test(q)) return res.json({ data: { users: [] } });
  const blocked = await socialAccess.blockedIds(req.user.id);
  const users = await User.find({
    username: new RegExp(`^${q}`),
    active: { $ne: false },
    _id: { $nin: [...blocked, req.user.id] },
  })
    .select('username firstName avatar.url')
    .sort({ username: 1 })
    .limit(8)
    .lean();
  return res.json({ data: { users } });
});
// Keep mention notifications atomic with their content on the replica set.
async function withMentionTransaction(content, write) {
  if (!handles(content).length) return write();
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await write(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
exports.saveReview = catchAsync(async (req, res) => {
  const target = parseMediaTarget(req);
  const fields = reviewContentFields(req.body);
  const rating = parseRating(req.body);
  if (rating === null)
    throw new AppError('Choose a rating from 1 to 10 for your review.', 400);
  const snapshot = pickSnapshot(req.body);
  const reviewTarget = { ...target, user: req.user.id, parentCommentId: null };
  let doc;
  try {
    doc = await withMentionTransaction(fields.content, async (session) => {
      const options = session ? { session } : {};
      let mentions = [];
      if (session) {
        const previous = await Review.findOne(reviewTarget)
          .select('mentions')
          .session(session)
          .lean();
        mentions = await resolveMentions(
          fields.content,
          req.user.id,
          previous?.mentions,
          session,
        );
      }
      const saved = await Review.findOneAndUpdate(
        { ...reviewTarget, removedByModeration: { $ne: true } },
        {
          $set: {
            ...fields,
            rating,
            mentions,
            mediaTitle: snapshot.title || '',
          },
          $unset: { deletedAt: 1 },
        },
        { upsert: true, new: true, runValidators: true, ...options },
      ).populate('user', authorFields);
      await Library.findOneAndUpdate(
        { ...target, user: req.user.id },
        { $set: { ...snapshot, userRating: rating } },
        { upsert: true, new: true, runValidators: true, ...options },
      );
      if (mentions.length)
        await alertMentions({
          mentions,
          root: saved,
          doc: saved,
          actor: req.user.id,
          session,
        });
      return saved;
    });
  } catch (err) {
    if (
      err.code === 11000 &&
      (await Review.exists({ ...reviewTarget, removedByModeration: true }))
    )
      throw new AppError('Your review was removed by moderation.', 403);
    throw err;
  }
  res.status(200).json({
    status: 'success',
    data: { comment: serialize(doc, req.user.id) },
  });
});
exports.replies = catchAsync(async (req, res) => {
  if (
    !validId(req.params.id) ||
    !(await Review.exists({ _id: req.params.id, parentCommentId: null }))
  )
    throw new AppError('Discussion unavailable', 404);
  const blocked = new Set(
    (await socialAccess.blockedIds(req.viewerId)).map(String),
  );
  const page = pageNumber(req.query.page);
  const docs = await Reply.find({
    review: req.params.id,
    removedByModeration: { $ne: true },
  })
    .sort({ createdAt: 1, _id: 1 })
    .skip((page - 1) * pageSize)
    .limit(pageSize + 1)
    .populate('user', authorFields)
    .lean();
  res.json({
    status: 'success',
    data: {
      comments: docs.slice(0, pageSize).map((doc) => ({
        ...serialize(doc, req.viewerId),
        blocked: blocked.has(String(doc.user?._id || doc.user)),
      })),
      hasMore: docs.length > pageSize,
      page,
    },
  });
});
exports.reply = catchAsync(async (req, res) => {
  const fields = contentFields(req.body);
  const { clientId } = req.body;
  const { replyToReplyId } = req.body;
  if (
    clientId !== undefined &&
    (typeof clientId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(clientId))
  )
    throw new AppError('Invalid retry ID', 400);
  if (replyToReplyId != null && !validId(replyToReplyId))
    throw new AppError('Reply unavailable', 400);
  if (
    !validId(req.params.id) ||
    !(await Review.exists({
      _id: req.params.id,
      parentCommentId: null,
      deletedAt: { $exists: false },
    }))
  )
    throw new AppError('Discussion unavailable', 404);
  const session = await mongoose.startSession();
  let doc;
  try {
    await session.withTransaction(async () => {
      const parent = await Review.findById(req.params.id)
        .session(session)
        .lean();
      if (
        parent &&
        (await Block.exists({
          $or: [
            {
              blocker: req.user.id,
              blocked: parent.user?._id || parent.user,
            },
            {
              blocker: parent.user?._id || parent.user,
              blocked: req.user.id,
            },
          ],
        }).session(session))
      )
        throw new AppError('Interaction unavailable', 403);
      if (!parent || parent.deletedAt)
        throw new AppError('Discussion unavailable', 404);
      if (clientId) {
        doc = await Reply.findOne({
          review: req.params.id,
          user: req.user.id,
          clientId,
        }).session(session);
        if (doc) return;
      }
      let target;
      if (replyToReplyId) {
        target = await Reply.findOne({
          _id: replyToReplyId,
          review: parent._id,
          deletedAt: { $exists: false },
          removedByModeration: { $ne: true },
        })
          .session(session)
          .lean();
        if (
          !target ||
          (await Block.exists({
            $or: [
              { blocker: req.user.id, blocked: target.user },
              { blocker: target.user, blocked: req.user.id },
            ],
          }).session(session))
        )
          throw new AppError('Reply unavailable', 404);
      }
      const mentions = await resolveMentions(
        fields.content,
        req.user.id,
        [],
        session,
      );
      [doc] = await Reply.create(
        [
          {
            ...fields,
            mentions,
            ...(clientId ? { clientId } : {}),
            ...(replyToReplyId ? { replyToReplyId } : {}),
            review: req.params.id,
            user: req.user.id,
          },
        ],
        { session },
      );
      await alertMentions({
        mentions,
        root: parent,
        doc,
        actor: req.user.id,
        reply: true,
        target: target?.user,
        session,
      });
    });
  } catch (error) {
    if (!clientId || error.code !== 11000) throw error;
    doc = await Reply.findOne({
      review: req.params.id,
      user: req.user.id,
      clientId,
    });
    if (!doc) throw error;
  } finally {
    await session.endSession();
  }
  await doc.populate('user', authorFields);
  res.status(201).json({
    status: 'success',
    data: { comment: serialize(doc, req.user.id) },
  });
});
exports.edit = catchAsync(async (req, res) => {
  const fields = contentFields(req.body);
  const { Model, doc } = await getDocument(req);
  const authorId = String(doc.user?._id || doc.user);
  if (authorId !== req.user.id)
    throw new AppError('You can only edit your own comments.', 403);
  if (doc.deletedAt) throw new AppError('Comment unavailable', 404);
  const result = await withMentionTransaction(
    fields.content,
    async (session) => {
      const options = session ? { session } : {};
      const mentions = await resolveMentions(
        fields.content,
        req.user.id,
        doc.mentions,
        session,
      );
      const saved = await Model.findOneAndUpdate(
        { _id: doc._id, user: req.user.id, deletedAt: { $exists: false } },
        { $set: { ...fields, mentions } },
        { new: true, runValidators: true, ...options },
      ).populate('user', authorFields);
      if (!saved) throw new AppError('Comment unavailable', 404);
      if (mentions.length) {
        const root = doc.review
          ? await Review.findById(doc.review).session(session).lean()
          : saved;
        if (root && !root.deletedAt)
          await alertMentions({
            mentions,
            root,
            doc: saved,
            actor: req.user.id,
            reply: !!doc.review,
            session,
          });
      }
      return saved;
    },
  );
  res.json({
    status: 'success',
    data: { comment: serialize(result, req.user.id) },
  });
});
exports.remove = catchAsync(async (req, res, next) => {
  const { Model, doc } = await getDocument(req);
  const isModeration = String(doc.user?._id || doc.user) !== req.user.id;
  if (isModeration && !['admin', 'moderator', 'owner'].includes(req.user.role))
    throw new AppError('You can only remove your own comments.', 403);
  const reason = isModeration ? moderationReason(req.body?.reason) : undefined;
  if (isModeration) {
    const report = await Report.findOne({
      kind: req.params.kind,
      target: doc._id,
      status: 'pending',
    });
    if (report) {
      req.params.id = String(report._id);
      req.body = { ...req.body, decision: 'delete' };
      // Lazy import avoids the circular controller dependency.
      // eslint-disable-next-line global-require
      return require('./communityController').resolve(req, res, next);
    }
  }
  await Model.findOneAndUpdate(
    { _id: doc._id, deletedAt: { $exists: false } },
    {
      $set: {
        content: '[removed]',
        deletedAt: new Date(),
        ...(isModeration && {
          removedByModeration: true,
          moderation: { actor: req.user.id, reason },
        }),
      },
      $unset: { rating: 1, reactions: 1 },
    },
    { new: true },
  );
  if (isModeration && mongoose.connection.readyState === 1)
    await Audit.create({
      administrator: req.user.id,
      targetUser: doc.user?._id || doc.user,
      targetContent: doc._id,
      action: `content.${req.params.kind}.removed`,
      reason,
    });
  res.status(204).send();
});
exports.react = catchAsync(async (req, res) => {
  const kind = req.body?.reaction;
  const active = req.body?.active;
  if (active !== undefined && typeof active !== 'boolean')
    throw new AppError('Invalid reaction state', 400);
  if (!kinds.includes(kind))
    throw new AppError('Choose a supported reaction.', 400);
  const { Model, doc } = await getDocument(req);
  if (doc.deletedAt) throw new AppError('Comment unavailable', 404);
  if (
    (await socialAccess.relationship(req.user.id, doc.user?._id || doc.user))
      .blocked
  )
    throw new AppError('Interaction unavailable', 403);
  const userId = new mongoose.Types.ObjectId(req.user.id);
  const changes = Object.fromEntries(
    kinds.map((name) => {
      const current = { $ifNull: [`$reactions.${name}`, []] };
      const without = { $setDifference: [current, [userId]] };
      let value = active === false ? current : without;
      if (name === kind) {
        if (active === true) value = { $setUnion: [current, [userId]] };
        else if (active === false) value = without;
        else
          value = {
            $cond: [
              { $in: [userId, current] },
              without,
              { $setUnion: [current, [userId]] },
            ],
          };
      }
      return [`reactions.${name}`, value];
    }),
  );
  await Model.updateOne(
    { _id: doc._id, deletedAt: { $exists: false } },
    [{ $set: changes }],
    { updatePipeline: true, timestamps: false },
  );
  const parent = doc.review ? await Review.findById(doc.review).lean() : doc;
  if (active !== false)
    await notify({
      recipient: doc.user?._id || doc.user,
      actor: req.user.id,
      key: `reaction:${req.params.kind}:${doc._id}:${req.user.id}`,
      type: 'reaction',
      url: `/${parent.mediaType}/${parent.mediaId}?comment=${
        doc.review || doc._id
      }${doc.review ? `&reply=${doc._id}` : ''}`,
    });
  res.status(200).json({ status: 'success' });
});
