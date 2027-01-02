const mongoose = require('mongoose');
const User = require('../models/userModel');
const Library = require('../models/libraryModel');
const Review = require('../models/reviewModel');
const Reply = require('../models/replyModel');
const Audit = require('../models/adminAuditModel');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const moderationReason = require('../utils/moderationReason');
const { publicBadge, byKey } = require('../utils/badgeCatalog');
const { notify } = require('../utils/notifications');
const { sendBadgeAwardedEmail } = require('../utils/authEmails');

const fields =
  'username name firstName avatar.url role badges equippedBadge createdAt +active +accountRemoval';
const validId = (id) => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);
const targetFilter = (req) => {
  if (!validId(req.params.id)) throw new AppError('Account unavailable.', 404);
  if (req.params.id === String(req.user.id))
    throw new AppError('You cannot moderate your own account.', 403);
  return {
    _id: req.params.id,
    role: {
      $in:
        req.user.role === 'owner'
          ? ['user', 'moderator', 'admin']
          : ['user', null],
    },
  };
};
exports.targetFilter = targetFilter;

async function confirm(req) {
  const reason = moderationReason(req.body?.reason);
  const password = req.body?.password;
  const actor = await User.findOne({
    _id: req.user.id,
    role: { $in: ['admin', 'owner'] },
  }).select('+password');
  if (
    typeof password !== 'string' ||
    !password ||
    password.length > 256 ||
    !actor ||
    !(await actor.correctPassword(password, actor.password))
  )
    throw new AppError('Enter your current administrator password.', 403);
  return reason;
}

exports.list = catchAsync(async (req, res) => {
  const search =
    typeof req.query.search === 'string'
      ? req.query.search.trim().slice(0, 80)
      : '';
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const page = Math.min(
    1000,
    Math.max(1, Math.trunc(Number(req.query.page)) || 1),
  );
  const query = search
    ? {
        $or: ['username', 'firstName', 'email'].map((field) => ({
          [field]: { $regex: escaped, $options: 'i' },
        })),
      }
    : {};
  const users = await User.find(query)
    .setOptions({ includeInactive: true })
    .select(fields)
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(21)
    .lean();
  res.json({
    status: 'success',
    data: {
      users: users.slice(0, 20).map(({ accountRemoval, ...user }) => ({
        ...user,
        badge: publicBadge(user),
        removedAt: accountRemoval?.at,
      })),
      page,
      hasMore: users.length > 20,
    },
  });
});

exports.detail = catchAsync(async (req, res) => {
  if (!validId(req.params.id)) throw new AppError('Account unavailable.', 404);
  const user = await User.findById(req.params.id)
    .setOptions({ includeInactive: true })
    .select(fields)
    .lean();
  if (!user) throw new AppError('Account unavailable.', 404);
  const [library, reviews, replies, audit] = await Promise.all([
    Library.countDocuments({ user: user._id }),
    Review.countDocuments({ user: user._id, deletedAt: { $exists: false } }),
    Reply.countDocuments({ user: user._id, deletedAt: { $exists: false } }),
    Audit.find({ targetUser: user._id })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean(),
  ]);
  res.json({
    status: 'success',
    data: { user, summary: { library, reviews, replies }, audit },
  });
});

exports.remove = catchAsync(async (req, res) => {
  const filter = { ...targetFilter(req), active: { $ne: false } };
  const reason = await confirm(req);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const target = await User.findOne(filter)
        .session(session)
        .select('username name');
      if (!target) throw new AppError('This account cannot be deleted.', 403);
      if (req.body.username !== (target.username || target.name))
        throw new AppError('Type the current username to confirm.', 400);
      const result = await User.updateOne(
        {
          ...filter,
          username: target.username ?? null,
          ...(target.username ? {} : { name: target.name }),
        },
        {
          $set: {
            active: false,
            accountRemoval: { actor: req.user.id, reason, at: new Date() },
          },
          $inc: { sessionVersion: 1 },
          $unset: { passwordResetToken: 1, passwordResetExpiry: 1 },
        },
        { session },
      );
      if (!result.matchedCount)
        throw new AppError(
          'This account changed. Reload before confirming.',
          409,
        );
      await Audit.create(
        [
          {
            administrator: req.user.id,
            targetUser: target._id,
            action: 'account.disabled',
            reason,
          },
        ],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  res.status(204).send();
});

exports.restore = catchAsync(async (req, res) => {
  const filter = targetFilter(req);
  const reason = await confirm(req);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const target = await User.findOne({
        ...filter,
        active: false,
        'accountRemoval.at': { $gt: new Date(Date.now() - 30 * 86400000) },
      })
        .setOptions({ includeInactive: true })
        .session(session);
      if (!target)
        throw new AppError('This account is outside its recovery period.', 409);
      if (req.body.username !== (target.username || target.name))
        throw new AppError('Type the current username to confirm.', 400);
      await User.updateOne(
        { _id: target._id, active: false },
        {
          $set: { active: true },
          $inc: { sessionVersion: 1 },
          $unset: { accountRemoval: 1 },
        },
        { session },
      );
      await Audit.create(
        [
          {
            administrator: req.user.id,
            targetUser: target._id,
            action: 'account.restored',
            reason,
          },
        ],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  res.status(204).send();
});

exports.role = catchAsync(async (req, res) => {
  if (req.user.role !== 'owner')
    throw new AppError('Owner access required.', 403);
  const filter = { ...targetFilter(req), active: { $ne: false } };
  const role = req.body?.role;
  // Owners are created only by the operator script. No HTTP endpoint can remove an owner.
  if (!['user', 'admin', 'moderator'].includes(role))
    throw new AppError('Choose a supported role.', 400);
  const reason = await confirm(req);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const target = await User.findOne(filter).session(session);
      if (!target) throw new AppError('This role cannot be changed.', 403);
      if (req.body.username !== (target.username || target.name))
        throw new AppError('Type the current username to confirm.', 400);
      let { equippedBadge } = target;
      if (role === 'admin' && !equippedBadge) equippedBadge = 'admin';
      if (role !== 'admin' && equippedBadge === 'admin') equippedBadge = null;
      await User.updateOne(
        filter,
        { $set: { role, equippedBadge }, $inc: { sessionVersion: 1 } },
        { session },
      );
      await Audit.create(
        [
          {
            administrator: req.user.id,
            targetUser: target._id,
            action: `role.${target.role}.to.${role}`,
            reason,
          },
        ],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  res.status(204).send();
});

exports.updateBadge = catchAsync(async (req, res) => {
  const { badge, action, reason = 'Admin badge update' } = req.body || {};
  if (typeof badge !== 'string' || !byKey.has(badge) || badge === 'admin') {
    throw new AppError('Choose a valid grantable badge.', 400);
  }
  if (!['grant', 'revoke'].includes(action)) {
    throw new AppError('Action must be grant or revoke.', 400);
  }
  const cleanReason =
    typeof reason === 'string' && reason.trim().length >= 3
      ? reason.trim().slice(0, 500)
      : 'Admin badge update';
  const filter = targetFilter(req);
  const target = await User.findOne(filter).select(
    'role badges equippedBadge username name firstName email preferences.language',
  );
  if (!target)
    throw new AppError('You cannot modify badges for this account.', 403);
  let updated;
  let awarded = null;
  if (action === 'grant') {
    const alreadyHas = target.badges?.some((item) => item.key === badge);
    if (!alreadyHas) {
      awarded = { key: badge, awardedAt: new Date() };
      target.badges.push(awarded);
    }
    if (!target.equippedBadge) target.equippedBadge = badge;
    await target.save({ validateBeforeSave: false });
    updated = target;
  } else {
    updated = await User.findByIdAndUpdate(
      target._id,
      {
        $pull: { badges: { key: badge } },
        ...(target.equippedBadge === badge
          ? { $set: { equippedBadge: null } }
          : {}),
      },
      { new: true },
    );
  }
  await Audit.create({
    administrator: req.user.id,
    targetUser: target._id,
    action: `badge.${action}.${badge}`,
    reason: cleanReason,
  });
  if (awarded) {
    const catalogBadge = {
      ...byKey.get(badge),
      awardedAt: awarded.awardedAt,
      editionNumber: awarded.editionNumber,
    };
    const deliveries = [
      notify({
        recipient: target._id,
        actor: req.user.id,
        key: `badge:${badge}:${awarded.awardedAt.getTime()}`,
        type: 'badge',
        url: '/profile?tab=badges',
        badge: {
          key: badge,
          awardedAt: awarded.awardedAt,
          editionNumber: awarded.editionNumber,
        },
      }),
    ];
    if (target.email) {
      deliveries.push(sendBadgeAwardedEmail(target, catalogBadge, req.user));
    }
    const results = await Promise.allSettled(deliveries);
    results.forEach((result) => {
      if (result.status === 'rejected') {
        console.warn(
          'Badge award delivery failed:',
          result.reason?.message || result.reason,
        );
      }
    });
  }
  res.json({
    status: 'success',
    data: {
      badges: updated.badges || [],
      equippedBadge: updated.equippedBadge || null,
      badge: publicBadge(updated),
    },
  });
});
