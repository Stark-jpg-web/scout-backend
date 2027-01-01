const mongoose = require('mongoose');
const Report = require('../models/reportModel');
const Notification = require('../models/notificationModel');
const Review = require('../models/reviewModel');
const Reply = require('../models/replyModel');
const User = require('../models/userModel');
const Audit = require('../models/adminAuditModel');
const { notify } = require('../utils/notifications');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const valid = (id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
const model = (kind) =>
  kind === 'reviews' ? Review : kind === 'replies' ? Reply : null;
const target = async (kind, id, session) => {
  if (!model(kind) || !valid(id))
    throw new AppError('Comment unavailable', 404);
  const doc = await model(kind)
    .findById(id)
    .session(session || null);
  if (!doc || doc.deletedAt) throw new AppError('Comment unavailable', 404);
  return doc;
};
exports.report = catchAsync(async (req, res) => {
  const doc = await target(req.params.kind, req.params.id);
  const author = doc.user?._id || doc.user;
  if (String(author) === req.user.id)
    throw new AppError('You cannot report your own comment.', 400);
  const reason = req.body?.reason;
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500)
    throw new AppError('Enter a report reason (up to 500 characters).', 400);
  const record = await Report.findOneAndUpdate(
    { kind: req.params.kind, target: doc._id, reporter: req.user.id },
    { $setOnInsert: { author, reason: reason.trim() } },
    { upsert: true, new: true },
  );
  const moderators = await User.find({
    role: { $in: ['moderator', 'admin', 'owner'] },
  })
    .select('_id')
    .lean();
  await Promise.all(
    moderators.map((user) =>
      notify({
        recipient: user._id,
        actor: req.user.id,
        key: 'report:' + record._id,
        type: 'report',
        url: '/admin',
      }),
    ),
  );
  res.status(201).json({ status: 'success' });
});
exports.reports = catchAsync(async (req, res) => {
  const page = Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
  const reports = await Report.find({ status: 'pending' })
    .sort({ createdAt: -1 })
    .skip((page - 1) * 20)
    .limit(21)
    .lean();
  const rows = await Promise.all(
    reports.slice(0, 20).map(async (report) => {
      const doc = await model(report.kind).findById(report.target).lean();
      const author = await User.findById(report.author)
        .select('firstName username +reportedDeletionCount')
        .lean();
      return {
        ...report,
        content: doc?.deletedAt ? '' : doc?.content,
        author,
        unavailable: !doc || !!doc.deletedAt,
      };
    }),
  );
  res.json({ data: { reports: rows, hasMore: reports.length > 20, page } });
});
exports.resolve = catchAsync(async (req, res) => {
  if (!valid(req.params.id) || !['keep', 'delete'].includes(req.body?.decision))
    throw new AppError('Invalid decision', 400);
  const session = await mongoose.startSession();
  let count = 0;
  let affectedReview;
  try {
    await session.withTransaction(async () => {
      const report = await Report.findById(req.params.id).session(session);
      if (!report) throw new AppError('Report unavailable', 404);
      if (report.status !== 'pending') {
        const author = await User.findById(report.author)
          .select('+reportedDeletionCount')
          .session(session);
        count = author?.reportedDeletionCount || 0;
        return;
      }
      const deleting = req.body.decision === 'delete';
      if (deleting && report.kind === 'reviews')
        affectedReview = await Review.findById(report.target)
          .session(session)
          .lean();
      if (deleting) {
        const changed = await model(report.kind).updateOne(
          { _id: report.target, deletedAt: { $exists: false } },
          {
            $set: {
              content: '[removed]',
              deletedAt: new Date(),
              removedByModeration: true,
              moderation: { actor: req.user.id, reason: report.reason },
            },
            $unset: { rating: 1, reactions: 1 },
          },
          { new: true, session },
        );
        if (
          changed.modifiedCount &&
          String(report.author) !== String(report.reporter)
        ) {
          await User.updateOne(
            { _id: report.author },
            { $inc: { reportedDeletionCount: 1 } },
            { session },
          );
          await notify({
            recipient: report.author,
            actor: req.user.id,
            key: 'removed:' + report.kind + ':' + report.target,
            type: 'moderation',
            url: '/profile?tab=activity',
            session,
          });
        }
      }
      await Report.updateMany(
        { kind: report.kind, target: report.target, status: 'pending' },
        {
          $set: {
            status: deleting ? 'deleted' : 'kept',
            resolvedBy: req.user.id,
            resolvedAt: new Date(),
          },
        },
        { session },
      );
      await Audit.create(
        [
          {
            administrator: req.user.id,
            targetUser: report.author,
            targetContent: report.target,
            action: deleting ? 'report.deleted' : 'report.kept',
            reason: report.reason,
          },
        ],
        { session },
      );
      const author = await User.findById(report.author)
        .select('+reportedDeletionCount')
        .session(session);
      count = author?.reportedDeletionCount || 0;
    });
  } finally {
    await session.endSession();
  }
  if (affectedReview)
    await Review.calcAverageRatings(
      affectedReview.mediaId,
      affectedReview.mediaType,
    );
  res.json({ data: { reportedDeletionCount: count } });
});
exports.notifications = catchAsync(async (req, res) => {
  const page = Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
  const [items, unread, unseen] = await Promise.all([
    Notification.find({ recipient: req.user.id })
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * 30)
      .limit(31)
      .populate('actor', 'firstName lastName username avatar.url')
      .lean(),
    Notification.countDocuments({
      recipient: req.user.id,
      readAt: { $exists: false },
    }),
    Notification.countDocuments({
      recipient: req.user.id,
      seenAt: { $exists: false },
    }),
  ]);
  res.json({
    data: {
      items: items.slice(0, 30),
      hasMore: items.length > 30,
      page,
      unread,
      unseen,
    },
  });
});
exports.mark = catchAsync(async (req, res) => {
  if (!['seen', 'read'].includes(req.body?.state))
    throw new AppError('Invalid state', 400);
  const ids = req.body.ids;
  if (!Array.isArray(ids) || ids.length > 100 || !ids.every(valid))
    throw new AppError('Invalid notifications', 400);
  const field = req.body.state === 'read' ? 'readAt' : 'seenAt';
  await Notification.updateMany(
    { recipient: req.user.id, _id: { $in: ids }, [field]: { $exists: false } },
    {
      $set: {
        [field]: new Date(),
        ...(field === 'readAt' ? { seenAt: new Date() } : {}),
      },
    },
  );
  res.json({ status: 'success' });
});
exports.locate = catchAsync(async (req, res) => {
  const doc = await target(req.params.kind, req.params.id);
  const review =
    req.params.kind === 'replies'
      ? await target('reviews', String(doc.review))
      : doc;
  const before = await Review.countDocuments({
    mediaId: review.mediaId,
    mediaType: review.mediaType,
    parentCommentId: null,
    $or: [
      { createdAt: { $gt: review.createdAt } },
      { createdAt: review.createdAt, _id: { $gt: review._id } },
    ],
  });
  const replyPage =
    req.params.kind === 'replies'
      ? Math.floor(
          (await Reply.countDocuments({
            review: review._id,
            removedByModeration: { $ne: true },
            $or: [
              { createdAt: { $lt: doc.createdAt } },
              { createdAt: doc.createdAt, _id: { $lt: doc._id } },
            ],
          })) / 20,
        ) + 1
      : null;
  res.json({
    data: {
      page: Math.floor(before / 20) + 1,
      replyPage,
      review: String(review._id),
      mediaId: review.mediaId,
      mediaType: review.mediaType,
    },
  });
});
