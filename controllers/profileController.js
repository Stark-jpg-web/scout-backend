const express = require('express');
const { rateLimit } = require('express-rate-limit');
const sharp = require('sharp');
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const User = require('../models/userModel');
const Library = require('../models/libraryModel');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const { validateProfile } = require('../utils/profileValidation');

const avatarDirectory = path.join(__dirname, '../public/img/avatars');
exports.writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => String(req.user.id),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
exports.avatarLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => String(req.user.id),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
exports.avatarBody = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: '5mb',
});

async function update(req, res, updates, afterWrite) {
  const user = await User.findByIdAndUpdate(req.user.id, updates, {
    new: true,
    runValidators: true,
  });
  if (!user) throw new AppError('Account unavailable', 404);
  if (afterWrite) await afterWrite();
  res.status(200).json({ status: 'success', data: { user } });
}

exports.updateInfo = catchAsync(async (req, res) => {
  const updates = validateProfile('info', req.body);
  if (
    updates.username &&
    (await User.exists({
      _id: { $ne: req.user.id },
      $or: [{ username: updates.username }, { name: updates.username }],
    }))
  )
    throw new AppError('Please choose another username', 409);
  if (updates.username) updates.name = updates.username;
  await update(req, res, updates);
});
exports.updateSection = (section) =>
  catchAsync(async (req, res) => {
    const values = validateProfile(section, req.body);
    let updates;
    if (section === 'favorites') updates = values;
    else if (section === 'preferences')
      updates = Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          `preferences.${key}`,
          value,
        ]),
      );
    else updates = { [section]: values };
    await update(req, res, updates);
  });
exports.clearSection = (section) =>
  catchAsync(async (req, res) =>
    update(req, res, { $unset: { [section]: 1 } }),
  );
exports.username = catchAsync(async (req, res) => {
  const { username } = req.query;
  if (typeof username !== 'string' || !/^[a-z0-9_]{3,30}$/.test(username))
    throw new AppError(
      'Use 3–30 lowercase letters, numbers or underscores',
      400,
    );
  const exists = await User.exists({
    _id: { $ne: req.user.id },
    $or: [{ username }, { name: username }],
  });
  res.json({ status: 'success', data: { available: !exists } });
});

async function removeAvatar(key) {
  if (typeof key === 'string' && /^[a-f0-9-]+\.webp$/.test(key))
    await fs.unlink(path.join(avatarDirectory, key)).catch((err) => {
      if (err.code !== 'ENOENT')
        console.warn('Could not clean up previous avatar');
    });
}
exports.uploadAvatar = catchAsync(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length)
    throw new AppError('Upload a JPEG, PNG or WebP image up to 5 MB', 400);
  let output;
  try {
    const image = sharp(req.body, {
      limitInputPixels: 25000000,
      animated: false,
      failOn: 'warning',
    });
    const metadata = await image.metadata();
    if (
      !['jpeg', 'png', 'webp'].includes(metadata.format) ||
      metadata.width < 128 ||
      metadata.height < 128 ||
      (metadata.pages || 1) > 1
    )
      throw new Error('Invalid dimensions or format');
    const zoom = Number(req.query.zoom || 1);
    const x = Number(req.query.x ?? 50);
    const y = Number(req.query.y ?? 50);
    if (
      !Number.isFinite(zoom) ||
      zoom < 1 ||
      zoom > 3 ||
      !Number.isFinite(x) ||
      x < 0 ||
      x > 100 ||
      !Number.isFinite(y) ||
      y < 0 ||
      y > 100
    )
      throw new Error('Invalid crop');
    const oriented = await image.rotate().toBuffer({ resolveWithObject: true });
    const size = Math.floor(
      Math.min(oriented.info.width, oriented.info.height) / zoom,
    );
    output = await sharp(oriented.data)
      .extract({
        left: Math.round(((oriented.info.width - size) * x) / 100),
        top: Math.round(((oriented.info.height - size) * y) / 100),
        width: size,
        height: size,
      })
      .resize(512, 512)
      .webp({ quality: 82 })
      .toBuffer();
  } catch (err) {
    throw new AppError(
      'Choose a valid, non-animated image between 128 × 128 and 25 megapixels',
      400,
    );
  }
  const old = await User.findById(req.user.id).select('+avatar.storageKey');
  if (!old) throw new AppError('Account unavailable', 404);
  const previousKey = old.avatar?.storageKey;
  const key = `${crypto.randomUUID()}.webp`;
  await fs.mkdir(avatarDirectory, { recursive: true });
  await fs.writeFile(path.join(avatarDirectory, key), output, { flag: 'wx' });
  try {
    await update(
      req,
      res,
      {
        avatar: { url: `/img/avatars/${key}`, storageKey: key },
      },
      () => removeAvatar(previousKey),
    );
  } catch (err) {
    await removeAvatar(key);
    throw err;
  }
});
exports.removeAvatar = catchAsync(async (req, res) => {
  const old = await User.findById(req.user.id).select('+avatar.storageKey');
  const previousKey = old?.avatar?.storageKey;
  await update(req, res, { $unset: { avatar: 1 } }, () =>
    removeAvatar(previousKey),
  );
});
function buildActivity(items, limit = 20) {
  const events = [];
  for (const item of items) {
    const base = {
      mediaId: item.mediaId,
      mediaType: item.mediaType,
      title: item.title || '',
      posterPath: item.posterPath || '',
    };
    const fallback = item.updatedAt || item.addedAt || item.createdAt;
    if (item.userRating != null) {
      events.push({
        ...base,
        action: 'rated',
        rating: item.userRating,
        at: item.ratedAt || fallback,
      });
    }
    if (item.isFavorite) {
      events.push({
        ...base,
        action: 'favorited',
        at: item.favoriteAt || fallback,
      });
    }
    if (item.isWatchlisted) {
      events.push({
        ...base,
        action: 'watchlisted',
        at: item.watchlistAt || fallback,
      });
    }
  }
  return events
    .filter((event) => event.at)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, limit);
}

exports.stats = catchAsync(async (req, res) => {
  const [items, user] = await Promise.all([
    Library.find({ user: req.user.id }).sort({ updatedAt: -1 }).lean(),
    User.findById(req.user.id).select('preferences.activityPrivacy'),
  ]);
  const recent = items
    .filter((item) => item.userRating != null)
    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
    .slice(0, 8);
  res.json({
    status: 'success',
    data: {
      favorites: items.filter((item) => item.isFavorite).length,
      watchlist: items.filter((item) => item.isWatchlisted).length,
      rated: items.filter((item) => item.userRating != null).length,
      activityPrivacy: user?.preferences?.activityPrivacy || 'public',
      activity: buildActivity(items),
      recent,
    },
  });
});

exports.publicProfile = catchAsync(async (req, res) => {
  if (
    !/^[a-z0-9_]{3,30}$/.test(req.params.username) &&
    !/^[a-f0-9]{24}$/i.test(req.params.username)
  )
    throw new AppError('Profile unavailable', 404);
  const lookup = /^[a-f0-9]{24}$/i.test(req.params.username)
    ? { _id: req.params.username }
    : {
        $or: [{ username: req.params.username }, { name: req.params.username }],
      };
  const user = await User.findOne(lookup)
    .select(
      'firstName username name avatar.url bio status banner favoriteMovies favoriteShows favoriteGenres createdAt preferences.accentColor preferences.activityPrivacy',
    )
    .lean();
  if (!user) throw new AppError('Profile unavailable', 404);
  if (user.status?.expiresAt && new Date(user.status.expiresAt) <= new Date())
    delete user.status;
  const activityPrivacy = user.preferences?.activityPrivacy || 'public';
  const activity =
    ['public', 'friends'].includes(activityPrivacy)
      ? buildActivity(
          await Library.find({ user: user._id })
            .sort({ updatedAt: -1 })
            .lean(),
          12,
        )
      : [];
  res.json({
    status: 'success',
    data: {
      user: {
        _id: user._id,
        firstName: user.firstName,
        username: user.username || user.name,
        avatar: { url: user.avatar?.url },
        bio: user.bio,
        status: user.status,
        banner: user.banner,
        favoriteMovies: user.favoriteMovies,
        favoriteShows: user.favoriteShows,
        favoriteGenres: user.favoriteGenres,
        createdAt: user.createdAt,
        accentColor: user.preferences?.accentColor,
        activityPrivacy,
        activity,
      },
    },
  });
});
