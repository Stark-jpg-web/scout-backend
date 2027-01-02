const express = require('express');
const mongoose = require('mongoose');
const { rateLimit } = require('express-rate-limit');
const sharp = require('sharp');
const avatarStorage = require('../utils/avatarStorage');
const User = require('../models/userModel');
const Library = require('../models/libraryModel');
const Review = require('../models/reviewModel');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const {
  validateProfile,
  normalizeUsername,
} = require('../utils/profileValidation');
const { sharedStore } = require('../middlewares/mongoRateLimitStore');
const { publicBadge } = require('../utils/badgeCatalog');

exports.writeLimiter = rateLimit({
  ...sharedStore('profile-write'),
  windowMs: 15 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => String(req.user.id),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
exports.avatarLimiter = rateLimit({
  ...sharedStore('avatar'),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => String(req.user.id),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
exports.avatarBody = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: '4mb',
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
  try {
    await update(req, res, updates);
  } catch (error) {
    if (error.code === 11000)
      throw new AppError('Please choose another username', 409);
    throw error;
  }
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
  const username = normalizeUsername(req.query.username);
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
  await avatarStorage
    .remove(key)
    .catch(() => console.warn('Could not clean up previous avatar'));
}
exports.uploadAvatar = catchAsync(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length)
    throw new AppError('Upload a JPEG, PNG or WebP image up to 4 MB', 400);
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
  const avatar = await avatarStorage.upload(output);
  try {
    await update(
      req,
      res,
      {
        avatar,
      },
      () => removeAvatar(previousKey),
    );
  } catch (err) {
    await removeAvatar(avatar.storageKey);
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
  items.forEach((item) => {
    const base = {
      mediaId: item.mediaId,
      mediaType: item.mediaType,
      title: item.title || '',
      posterPath: item.posterPath || '',
    };
    const fallback = item.addedAt || item.createdAt || item.updatedAt;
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
    if (item.isWatched) {
      events.push({
        ...base,
        action: 'watched',
        at: item.watchedAt || fallback,
      });
    }
  });
  return events
    .filter((event) => event.at)
    .sort(
      (a, b) =>
        new Date(b.at) - new Date(a.at) ||
        a.mediaType.localeCompare(b.mediaType) ||
        a.mediaId - b.mediaId ||
        a.action.localeCompare(b.action),
    )
    .slice(0, limit);
}

exports.stats = catchAsync(async (req, res) => {
  const eventFacet = (filter, timestamp) => [
    { $match: filter },
    {
      $addFields: {
        eventAt: {
          $ifNull: [
            `$${timestamp}`,
            {
              $ifNull: ['$addedAt', { $ifNull: ['$createdAt', '$updatedAt'] }],
            },
          ],
        },
      },
    },
    { $sort: { eventAt: -1, mediaType: 1, mediaId: 1 } },
    { $limit: 20 },
    {
      $project: {
        mediaId: 1,
        mediaType: 1,
        title: 1,
        posterPath: 1,
        userRating: 1,
        eventAt: 1,
      },
    },
  ];
  const [rows, user] = await Promise.all([
    Library.aggregate([
      { $match: { user: new mongoose.Types.ObjectId(req.user.id) } },
      {
        $facet: {
          counts: [
            {
              $group: {
                _id: null,
                favorites: { $sum: { $cond: ['$isFavorite', 1, 0] } },
                watchlist: { $sum: { $cond: ['$isWatchlisted', 1, 0] } },
                rated: {
                  $sum: {
                    $cond: [
                      { $ne: [{ $ifNull: ['$userRating', null] }, null] },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],
          rated: eventFacet({ userRating: { $ne: null } }, 'ratedAt'),
          favorited: eventFacet({ isFavorite: true }, 'favoriteAt'),
          watchlisted: eventFacet({ isWatchlisted: true }, 'watchlistAt'),
          watched: eventFacet({ isWatched: true }, 'watchedAt'),
          recent: [
            { $match: { userRating: { $ne: null } } },
            { $sort: { updatedAt: -1, _id: -1 } },
            { $limit: 8 },
          ],
        },
      },
    ]),
    User.findById(req.user.id).select(
      'preferences.activityPrivacy preferences.favoritesPrivacy preferences.watchlistPrivacy',
    ),
  ]);
  const result = rows[0] || {};
  const counts = result.counts?.[0] || {};
  const activity = ['rated', 'favorited', 'watchlisted', 'watched']
    .flatMap((action) =>
      (result[action] || []).map(({ eventAt, userRating, ...item }) => ({
        ...item,
        action,
        at: eventAt,
        ...(action === 'rated' ? { rating: userRating } : {}),
      })),
    )
    .filter((event) => event.at)
    .sort(
      (a, b) =>
        new Date(b.at) - new Date(a.at) ||
        a.mediaType.localeCompare(b.mediaType) ||
        a.mediaId - b.mediaId ||
        a.action.localeCompare(b.action),
    )
    .slice(0, 20);
  res.json({
    status: 'success',
    data: {
      favorites: counts.favorites || 0,
      watchlist: counts.watchlist || 0,
      rated: counts.rated || 0,
      activityPrivacy: user?.preferences?.activityPrivacy || 'public',
      favoritesPrivacy: user?.preferences?.favoritesPrivacy || 'only_me',
      watchlistPrivacy: user?.preferences?.watchlistPrivacy || 'only_me',
      activity,
      recent: result.recent || [],
    },
  });
});

exports.publicProfile = catchAsync(async (req, res) => {
  res.set('Cache-Control', 'no-store');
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
      'firstName username name avatar.url bio status banner favoriteMovies favoriteShows favoriteGenres createdAt preferences.followersPrivacy preferences.followingPrivacy preferences.accentColor preferences.activityPrivacy preferences.favoritesPrivacy preferences.watchlistPrivacy badges equippedBadge role',
    )
    .lean();
  if (!user) throw new AppError('Profile unavailable', 404);
  if (user.status?.expiresAt && new Date(user.status.expiresAt) <= new Date())
    delete user.status;
  const activityPrivacy = user.preferences?.activityPrivacy || 'public';
  const favoritesPrivacy = user.preferences?.favoritesPrivacy || 'only_me';
  const watchlistPrivacy = user.preferences?.watchlistPrivacy || 'only_me';
  const publicReviews = user._id
    ? await Review.aggregate([
        {
          $match: {
            user: user._id,
            parentCommentId: null,
            deletedAt: { $exists: false },
          },
        },
        {
          $facet: {
            count: [{ $count: 'total' }],
            recent: [
              { $sort: { createdAt: -1 } },
              { $limit: 6 },
              {
                $project: {
                  mediaId: 1,
                  mediaType: 1,
                  mediaTitle: 1,
                  rating: 1,
                  content: 1,
                  containsSpoilers: 1,
                  createdAt: 1,
                },
              },
            ],
          },
        },
      ])
    : [];
  const socialContext = await require('../utils/socialAccess').relationship(
    req.viewerId,
    user._id,
  );
  const { canView } = require('../utils/socialAccess');
  const canShowActivity = canView(activityPrivacy, socialContext);
  const canShowFavorites = canView(favoritesPrivacy, socialContext);
  const canShowWatchlist = canView(watchlistPrivacy, socialContext);
  const library =
    canShowActivity && req.query.includeActivity !== 'false'
      ? await Library.find({ user: user._id })
          .select(
            'mediaId mediaType title posterPath userRating isFavorite isWatchlisted ratedAt favoriteAt watchlistAt updatedAt addedAt createdAt',
          )
          .sort({ addedAt: -1 })
          .limit(36)
          .lean()
      : [];
  const activity = canShowActivity
    ? buildActivity(
        library.map((item) => ({
          ...item,
          isFavorite: canShowFavorites && item.isFavorite,
          isWatchlisted: canShowWatchlist && item.isWatchlisted,
        })),
        12,
      )
    : [];
  res.json({
    status: 'success',
    data: {
      user: {
        _id: user._id,
        badge: publicBadge(user),
        firstName: user.firstName,
        username: user.username || user.name,
        avatar: { url: user.avatar?.url },
        bio: user.bio,
        status: user.status,
        banner: user.banner,
        favoriteMovies: canShowFavorites ? user.favoriteMovies : [],
        favoriteShows: canShowFavorites ? user.favoriteShows : [],
        favoriteGenres: user.favoriteGenres,
        createdAt: user.createdAt,
        accentColor: user.preferences?.accentColor,
        activityPrivacy,
        canShowActivity,
        favoritesPrivacy,
        watchlistPrivacy,
        activity,
        reviewCount: canShowActivity
          ? publicReviews[0]?.count[0]?.total || 0
          : 0,
        reviews: canShowActivity ? publicReviews[0]?.recent || [] : [],
      },
    },
  });
});

// Paginate actual current media actions after applying source and activity privacy.
exports.activity = catchAsync(async (req, res) => {
  const viewer = req.user?.id || req.viewerId;
  const lookup = req.params.username;
  const user = await User.findOne(
    lookup
      ? {
          $or: [
            { username: lookup },
            { name: lookup },
            ...(/^[a-f0-9]{24}$/i.test(lookup) ? [{ _id: lookup }] : []),
          ],
        }
      : { _id: viewer },
  )
    .select('preferences')
    .lean();
  if (!user) throw new AppError('Account unavailable', 404);
  const social = require('../utils/socialAccess');
  const context = await social.relationship(viewer, user._id);
  if (!social.canView(user.preferences?.activityPrivacy || 'public', context))
    throw new AppError('Activity unavailable', 404);
  const page = Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
  const kinds = [
    ['rated', { userRating: { $ne: null } }, 'ratedAt', 'public'],
    [
      'favorited',
      { isFavorite: true },
      'favoriteAt',
      user.preferences?.favoritesPrivacy || 'only_me',
    ],
    [
      'watchlisted',
      { isWatchlisted: true },
      'watchlistAt',
      user.preferences?.watchlistPrivacy || 'only_me',
    ],
    ['watched', { isWatched: true }, 'watchedAt', 'only_me'],
  ].filter(
    ([kind, , , audience]) =>
      (!req.query.kind || req.query.kind === kind) &&
      social.canView(audience, context),
  );
  const count = page * 20 + 1;
  const records = await Promise.all(
    kinds.map(async ([action, filter, field]) => {
      const rows = await Library.aggregate([
        { $match: { user: user._id, ...filter } },
        {
          $project: {
            mediaId: 1,
            mediaType: 1,
            title: 1,
            posterPath: 1,
            ...(action === 'rated' ? { rating: '$userRating' } : {}),
            at: {
              $ifNull: [`$${field}`, { $ifNull: ['$addedAt', '$createdAt'] }],
            },
          },
        },
        { $sort: { at: -1, mediaType: 1, mediaId: 1 } },
        { $limit: count },
      ]);
      return rows.map((row) => ({ ...row, action }));
    }),
  );
  const events = records
    .flat()
    .sort(
      (a, b) =>
        new Date(b.at) - new Date(a.at) ||
        a.mediaType.localeCompare(b.mediaType) ||
        a.mediaId - b.mediaId ||
        a.action.localeCompare(b.action),
    );
  res.json({
    data: {
      items: events.slice((page - 1) * 20, page * 20),
      hasMore: events.length > page * 20,
      page,
    },
  });
});
