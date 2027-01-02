const mongoose = require('mongoose');
const crypto = require('crypto');
const Report = require('../models/reportModel');
const Notification = require('../models/notificationModel');
const Review = require('../models/reviewModel');
const Reply = require('../models/replyModel');
const ListComment = require('../models/customListCommentModel');
const listController = require('./listController');
const User = require('../models/userModel');
const Message = require('../models/messageModel');
const Conversation = require('../models/conversationModel');
const realtime = require('../utils/ablyRealtime');
const Audit = require('../models/adminAuditModel');
const { notify } = require('../utils/notifications');
const { byKey } = require('../utils/badgeCatalog');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');

const valid = (id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
const models = {
  reviews: Review,
  replies: Reply,
  list_comments: ListComment,
  users: User,
  messages: Message,
};
const model = (kind) => models[kind] || null;
const REPORT_CATEGORIES = {
  messages: ['harassment', 'hate_speech', 'spam', 'other'],
  reviews: [
    'spoilers',
    'harassment',
    'hate_speech',
    'spam',
    'off_topic',
    'other',
  ],
  replies: [
    'spoilers',
    'harassment',
    'hate_speech',
    'spam',
    'off_topic',
    'other',
  ],
  list_comments: [
    'spoilers',
    'harassment',
    'hate_speech',
    'spam',
    'off_topic',
    'other',
  ],
  users: [
    'impersonation',
    'harassment',
    'spam',
    'inappropriate_profile',
    'other',
  ],
};
const countWords = (text) =>
  String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
const target = async (kind, id, session) => {
  if (!model(kind) || !valid(id))
    throw new AppError(
      kind === 'users' ? 'User unavailable' : 'Comment unavailable',
      404,
    );
  const doc = await model(kind)
    .findById(id)
    .session(session || null);
  if (kind === 'users') {
    if (!doc || doc.active === false)
      throw new AppError('User unavailable', 404);
    return doc;
  }
  if (!doc || doc.deletedAt) throw new AppError('Comment unavailable', 404);
  return doc;
};
exports.report = catchAsync(async (req, res) => {
  const { kind } = req.params;
  const doc = await target(kind, req.params.id);
  if (
    kind === 'messages' &&
    !(await Conversation.exists({
      _id: doc.conversation,
      participants: req.user.id,
    }))
  )
    throw new AppError('Message unavailable', 404);
  if (kind === 'list_comments')
    await listController.readList(doc.list, req.user.id);
  const { user, sender } = doc;
  const author = kind === 'users' ? doc._id : user?._id || user || sender;
  if (String(author) === req.user.id)
    throw new AppError(
      kind === 'users'
        ? 'You cannot report your own account.'
        : 'You cannot report your own comment.',
      400,
    );
  const rawCategory =
    typeof req.body?.category === 'string' ? req.body.category.trim() : '';
  const rawDetails =
    typeof req.body?.details === 'string' ? req.body.details.trim() : '';
  const legacyReason =
    typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

  let category = '';
  let details = '';
  let reason = '';

  if (rawCategory) {
    const allowed = REPORT_CATEGORIES[kind] || [];
    if (!allowed.includes(rawCategory))
      throw new AppError('Choose a valid report reason.', 400);
    if (rawDetails && countWords(rawDetails) > 200)
      throw new AppError('Report details cannot exceed 200 words.', 400);
    if (rawDetails.length > 2000)
      throw new AppError('Report details are too long.', 400);
    category = rawCategory;
    details = rawDetails;
    reason = details ? `${category}: ${details}` : category;
  } else if (legacyReason && legacyReason.length <= 500) {
    reason = legacyReason;
  } else {
    throw new AppError('Enter a report reason (up to 500 characters).', 400);
  }

  const record = await Report.findOneAndUpdate(
    { kind, target: doc._id, reporter: req.user.id },
    {
      $setOnInsert: {
        author,
        ...(kind === 'messages' ? { reportedBody: doc.body } : {}),
        reason,
        category: category || undefined,
        details: details || undefined,
      },
    },
    { upsert: true, new: true },
  );
  // Report notifications go strictly to active moderators, admins, and owners.
  const staff = await User.find({
    role: { $in: ['moderator', 'admin', 'owner'] },
    active: { $ne: false },
  })
    .select('_id')
    .lean();
  await Promise.all(
    staff.map((staffMember) =>
      notify({
        recipient: staffMember._id,
        actor: req.user.id,
        key: `report:${record._id}`,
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
      const isUser = report.kind === 'users';
      const doc = isUser
        ? null
        : await model(report.kind).findById(report.target).lean();
      const author = await User.findById(report.author)
        .select('firstName username avatar.url +reportedDeletionCount +active')
        .lean();
      let content = '';
      if (!isUser) {
        if (report.kind === 'messages' && report.reportedBody != null)
          content = report.reportedBody;
        else if (!doc?.deletedAt) content = doc?.content || doc?.body;
      }
      return {
        ...report,
        content,
        author,
        unavailable: isUser
          ? !author || author.active === false
          : !doc || !!doc.deletedAt,
      };
    }),
  );
  res.json({ data: { reports: rows, hasMore: reports.length > 20, page } });
});
exports.resolve = catchAsync(async (req, res) => {
  if (
    !valid(req.params.id) ||
    !['keep', 'delete', 'dismiss'].includes(req.body?.decision)
  )
    throw new AppError('Invalid decision', 400);
  const session = await mongoose.startSession();
  let count = 0;
  let affectedReview;
  let affectedConversation;
  let messageHashForRemoval;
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
      const isUserReport = report.kind === 'users';
      const deleting = !isUserReport && req.body.decision === 'delete';
      if (isUserReport && req.body.decision === 'delete')
        throw new AppError(
          'User accounts cannot be deleted from the report queue.',
          400,
        );
      if (deleting && report.kind === 'messages') {
        const message = await Message.findById(report.target)
          .select('+originalHash')
          .session(session)
          .lean();
        if (message)
          messageHashForRemoval =
            message.originalHash ||
            crypto.createHash('sha256').update(message.body).digest('hex');
        affectedConversation =
          message &&
          (await Conversation.findById(message.conversation)
            .session(session)
            .lean());
        if (affectedConversation) {
          await realtime.enqueue(affectedConversation.participants, session);
          const recipient = String(
            affectedConversation.participants.find(
              (id) => String(id) !== String(message.sender),
            ),
          );
          const read = affectedConversation.readThrough?.[recipient] || 0;
          if (!message.deletedAt && message.seq > read) {
            const unread = await Message.countDocuments({
              conversation: affectedConversation._id,
              sender: message.sender,
              seq: { $gt: read },
              deletedAt: { $exists: false },
              _id: { $ne: message._id },
            }).session(session);
            await Conversation.updateOne(
              { _id: affectedConversation._id },
              { $set: { [`unread.${recipient}`]: unread } },
              { session, timestamps: false },
            );
          }
        }
      }
      if (deleting && report.kind === 'reviews')
        affectedReview = await Review.findById(report.target)
          .session(session)
          .lean();
      if (deleting) {
        const changed = await model(report.kind).updateOne(
          { _id: report.target, deletedAt: { $exists: false } },
          {
            $set: {
              [report.kind === 'messages' ? 'body' : 'content']: '[removed]',
              deletedAt: new Date(),
              ...(report.kind === 'messages' && affectedConversation
                ? { originalHash: messageHashForRemoval }
                : {}),
              removedByModeration: true,
              moderation: {
                actor: req.user.id,
                reason: String(report.reason || '').slice(0, 500),
              },
            },
            $unset: { rating: 1, reactions: 1 },
          },
          { new: true, session },
        );
        if (
          report.kind !== 'messages' &&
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
            key: `removed:${report.kind}:${report.target}`,
            type: 'moderation',
            url: '/profile?tab=activity',
            session,
          });
        }
      }
      let nextStatus = 'kept';
      if (deleting) nextStatus = 'deleted';
      else if (req.body.decision === 'dismiss') nextStatus = 'dismissed';
      await Report.updateMany(
        { kind: report.kind, target: report.target, status: 'pending' },
        {
          $set: {
            status: nextStatus,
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
            targetContent: isUserReport ? undefined : report.target,
            action: `report.${nextStatus}`,
            reason: String(report.reason || '').slice(0, 500),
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
  if (affectedConversation)
    await Promise.allSettled(
      affectedConversation.participants.map((id) => realtime.flush(id)),
    );
  res.json({ data: { reportedDeletionCount: count } });
});
exports.notifications = catchAsync(async (req, res) => {
  const page = Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
  const isStaff = ['moderator', 'admin', 'owner'].includes(req.user.role);
  const filter = {
    recipient: req.user.id,
    ...(isStaff ? {} : { type: { $ne: 'report' } }),
  };
  const [items, unread, unseen] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * 30)
      .limit(31)
      .populate('actor', 'firstName lastName username avatar.url')
      .lean(),
    Notification.countDocuments({
      ...filter,
      readAt: { $exists: false },
    }),
    Notification.countDocuments({
      ...filter,
      seenAt: { $exists: false },
    }),
  ]);
  const enriched = items.map((item) => {
    const metadata = item.badge;
    if (!metadata?.key || !byKey.has(metadata.key)) return item;
    return {
      ...item,
      badge: {
        ...byKey.get(metadata.key),
        editionNumber: metadata.editionNumber,
        awardedAt: metadata.awardedAt || item.createdAt,
      },
    };
  });
  res.json({
    data: {
      items: enriched.slice(0, 30),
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
  const { ids } = req.body;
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
  if (!['reviews', 'replies'].includes(req.params.kind))
    throw new AppError('Comment unavailable', 404);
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
