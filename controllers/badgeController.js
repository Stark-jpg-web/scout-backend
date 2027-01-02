const User = require('../models/userModel');
const Campaign = require('../models/badgeCampaignModel');
const {
  catalog,
  byKey,
  administrative,
  publicBadge,
} = require('../utils/badgeCatalog');
const { awardEarlyBird, refreshAchievements } = require('../utils/badgeAwards');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');

exports.availability = catchAsync(async (req, res) => {
  const campaign = await Campaign.findById('early-bird').lean();
  const remaining = campaign ? Math.max(0, 50 - campaign.awardedCount) : 0;
  res.set('Cache-Control', 'no-store');
  res.json({
    status: 'success',
    data: { remaining, total: 50, active: remaining > 0 },
  });
});

exports.mine = catchAsync(async (req, res) => {
  const before = await User.findById(req.user.id)
    .select('badges equippedBadge role')
    .lean();
  await awardEarlyBird(req.user.id);
  await refreshAchievements(req.user.id);
  const user = await User.findById(req.user.id).lean();
  const beforeKeys = new Set((before?.badges || []).map((badge) => badge.key));
  const newlyEarned = (user?.badges || []).filter(
    (badge) => !beforeKeys.has(badge.key),
  );
  res.json({
    status: 'success',
    data: {
      catalog: catalog.filter(
        (badge) =>
          !['scout', 'scouts-family', 'admin'].includes(badge.key) ||
          (badge.key === 'admin'
            ? administrative(user.role)
            : user.badges?.some((item) => item.key === badge.key)),
      ),
      earned: [
        ...(user.badges || []).filter((badge) => badge.key !== 'admin'),
        ...(administrative(user.role)
          ? [{ key: 'admin', awardedAt: user.updatedAt }]
          : []),
      ],
      equipped: publicBadge(user),
      newlyEarned,
    },
  });
});

exports.equip = catchAsync(async (req, res) => {
  const key = req.body?.badge;
  if (key !== null && (typeof key !== 'string' || !byKey.has(key)))
    throw new AppError('Choose an available badge or null.', 400);
  const user = await User.findOneAndUpdate(
    {
      _id: req.user.id,
      ...(key === 'admin'
        ? { role: { $in: ['admin', 'owner'] } }
        : key && { 'badges.key': key }),
    },
    { $set: { equippedBadge: key } },
    { returnDocument: 'after' },
  );
  if (!user) throw new AppError('You can only equip an earned badge.', 403);
  res.json({ status: 'success', data: { badge: publicBadge(user) } });
});
