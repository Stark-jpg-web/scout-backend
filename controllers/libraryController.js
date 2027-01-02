const Review = require('../models/reviewModel');
const Library = require('../models/libraryModel');
const AppError = require('../utils/appError');
const catchAsync = require('../utils/catchAsync');

const SNAPSHOT_FIELDS = [
  'title',
  'posterPath',
  'releaseDate',
  'genreIds',
  'voteAverage',
];
const TEXT_LIMITS = { title: 300, posterPath: 500, releaseDate: 40 };
const MAX_SYNC_ITEMS = 500;
const MAX_LIBRARY_RESULTS = 1000;
const VALID_MEDIA_TYPES = ['movie', 'tv'];

// camelCase -> snake_case: 'posterPath' becomes 'poster_path'.
const toSnakeCase = (key) =>
  key.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);

const isPlainObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parsePositiveInt = (value) => {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    return Number(value);
  }
  return null;
};

// Allowlist display fields, accepting both API camelCase and guest snake_case.
// Empty/invalid values are skipped so a sparse upsert never erases a saved snapshot.
const pickSnapshot = (body = {}) => {
  const source = isPlainObject(body) ? body : {};
  const snapshot = {};

  SNAPSHOT_FIELDS.forEach((field) => {
    const value = source[field] ?? source[toSnakeCase(field)];
    if (value === undefined || value === null || value === '') return;

    if (field === 'genreIds') {
      if (!Array.isArray(value)) return;
      const genreIds = value
        .map(parsePositiveInt)
        .filter((id) => id !== null)
        .slice(0, 30);
      if (genreIds.length) snapshot.genreIds = genreIds;
      return;
    }

    if (field === 'voteAverage') {
      if (typeof value === 'boolean') return;
      const vote = Number(value);
      if (!Number.isFinite(vote) || vote < 0 || vote > 10) return;
      snapshot.voteAverage = vote;
      return;
    }

    if (typeof value !== 'string') return;
    const text = value.trim().slice(0, TEXT_LIMITS[field]);
    if (text) snapshot[field] = text;
  });

  return snapshot;
};

// Validate :mediaId and resolve mediaType from body/query (default 'movie').
const parseMediaTarget = (req) => {
  const mediaId = parsePositiveInt(req.params?.mediaId);
  if (mediaId === null) {
    throw new AppError('mediaId must be a positive integer', 400);
  }

  const body = isPlainObject(req.body) ? req.body : {};
  const query = isPlainObject(req.query) ? req.query : {};
  const mediaType =
    body.mediaType ??
    body.media_type ??
    query.mediaType ??
    query.media_type ??
    req.params?.mediaType ??
    'movie';

  if (!VALID_MEDIA_TYPES.includes(mediaType)) {
    throw new AppError('mediaType must be either movie or tv', 400);
  }

  return { mediaId, mediaType };
};

// Frontend stores the 1-10 score under 'score'; our API also accepts 'rating'.
const parseRating = (body = {}) => {
  const source = isPlainObject(body) ? body : {};
  const rawRating = source.rating ?? source.score;
  if (
    rawRating === undefined ||
    rawRating === null ||
    rawRating === '' ||
    typeof rawRating === 'boolean'
  ) {
    return null;
  }
  const rating = Number(rawRating);
  return Number.isFinite(rating) && rating >= 1 && rating <= 10 ? rating : null;
};

const parseAddedAt = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const timestamp = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  // Reject clock-skewed future dates beyond a small tolerance.
  if (timestamp > Date.now() + 60000) return null;
  return new Date(timestamp);
};

// Shared atomic upsert: one document per (user, mediaId, mediaType).
const upsertLibraryItem = async ({
  user,
  mediaId,
  mediaType,
  set,
  setOnInsert = {},
}) => {
  const update = { $set: set };
  if (Object.keys(setOnInsert).length) update.$setOnInsert = setOnInsert;

  return Library.findOneAndUpdate({ user, mediaId, mediaType }, update, {
    upsert: true,
    returnDocument: 'after', // Mongoose 9 replaced the deprecated `new` option.
    runValidators: true,
    setDefaultsOnInsert: true,
    context: 'query',
  });
};

// Group guest dictionaries by (mediaId, mediaType) and merge truthy flags only.
// Guest data can add flags, never erase cloud-only flags.
const buildSyncOperations = (userId, payload) => {
  let source = isPlainObject(payload) ? payload : {};
  if (isPlainObject(source.state)) source = source.state;
  const categories = ['favorites', 'watchlist', 'ratings'];

  categories.forEach((category) => {
    if (source[category] === undefined || source[category] === null) return;
    if (!isPlainObject(source[category])) {
      throw new AppError(
        `Guest ${category} must be an object keyed by TMDB ID`,
        400,
      );
    }
    if (Object.keys(source[category]).length > MAX_SYNC_ITEMS) {
      throw new AppError(
        `Guest ${category} exceeds ${MAX_SYNC_ITEMS} items`,
        400,
      );
    }
  });

  const grouped = new Map();
  const counts = { favorites: 0, watchlist: 0, ratings: 0 };

  categories.forEach((category) => {
    const dictionary = source[category];
    if (!isPlainObject(dictionary)) return;

    Object.entries(dictionary).forEach(([key, entry]) => {
      if (!isPlainObject(entry)) return;

      const mediaId = parsePositiveInt(key) ?? parsePositiveInt(entry.id);
      if (mediaId === null) return;

      const rawType = entry.media_type ?? entry.mediaType;
      let mediaType = 'movie';
      if (rawType !== undefined && rawType !== null) {
        mediaType = rawType;
      } else if (!entry.title && entry.name) {
        mediaType = 'tv';
      }
      if (!VALID_MEDIA_TYPES.includes(mediaType)) return;

      let rating = null;
      if (category === 'ratings') {
        rating = parseRating(entry);
        if (rating === null) return;
      }

      const mapKey = `${mediaType}:${mediaId}`;
      if (!grouped.has(mapKey)) {
        grouped.set(mapKey, {
          mediaId,
          mediaType,
          set: {},
          snapshot: {},
          addedAt: null,
        });
      }
      const item = grouped.get(mapKey);
      const snapshot = pickSnapshot(entry);
      Object.assign(item.snapshot, snapshot);

      const addedAt = parseAddedAt(
        entry.addedAt ?? entry.ratedAt ?? entry.commentedAt,
      );
      if (addedAt && (!item.addedAt || addedAt < item.addedAt)) {
        item.addedAt = addedAt;
      }
      const activityAt = addedAt || new Date();

      if (category === 'favorites') {
        item.set.isFavorite = true;
        if (!item.set.favoriteAt) item.set.favoriteAt = activityAt;
      }
      if (category === 'watchlist') {
        item.set.isWatchlisted = true;
        if (!item.set.watchlistAt) item.set.watchlistAt = activityAt;
      }
      if (category === 'ratings') {
        item.set.userRating = rating;
        if (!item.set.ratedAt) item.set.ratedAt = activityAt;
      }
      counts[category] += 1;
    });
  });

  const operations = Array.from(grouped.values()).map(
    ({ mediaId, mediaType, set, snapshot, addedAt }) => {
      const update = { $set: { ...snapshot, ...set } };
      if (addedAt) update.$setOnInsert = { addedAt };
      return {
        updateOne: {
          filter: { user: userId, mediaId, mediaType },
          update,
          upsert: true,
          runValidators: true,
          setDefaultsOnInsert: true,
        },
      };
    },
  );

  return { operations, counts };
};

exports.getLibrary = catchAsync(async (req, res, next) => {
  const filter = { user: req.user.id };
  const query = req.query || {};
  const mediaType = query.type ?? query.mediaType;

  if (mediaType !== undefined) {
    if (!VALID_MEDIA_TYPES.includes(mediaType)) {
      return next(new AppError('type must be either movie or tv', 400));
    }
    filter.mediaType = mediaType;
  }

  const collection = query.filter;
  if (collection !== undefined) {
    if (collection === 'favorites') filter.isFavorite = true;
    else if (collection === 'watchlist') filter.isWatchlisted = true;
    else if (collection === 'watched') filter.isWatched = true;
    else if (collection === 'rated') filter.userRating = { $ne: null };
    else {
      return next(
        new AppError('filter must be favorites, watchlist, or rated', 400),
      );
    }
  }

  if (query.search !== undefined) {
    if (typeof query.search !== 'string' || query.search.length > 100) {
      return next(
        new AppError('search must be a string under 100 characters', 400),
      );
    }
    const term = query.search.trim();
    if (term) filter.title = new RegExp(escapeRegex(term), 'i');
  }

  if (query.view === 'membership') {
    if (query.cursor !== undefined) {
      if (
        typeof query.cursor !== 'string' ||
        !/^[a-f0-9]{24}$/i.test(query.cursor)
      )
        throw new AppError('Invalid library cursor', 400);
      filter._id = { $gt: query.cursor };
    }
    const rows = await Library.find(filter)
      .select('mediaId mediaType isFavorite isWatchlisted isWatched userRating')
      .sort({ _id: 1 })
      .limit(501)
      .lean();
    const library = rows.slice(0, 500);
    return res.json({
      data: {
        library,
        hasMore: rows.length > 500,
        nextCursor: rows.length > 500 ? String(library[499]._id) : null,
      },
    });
  }
  if (query.view === 'cards') {
    if (!['favorites', 'watchlist'].includes(collection))
      throw new AppError('Invalid collection', 400);
    const genres =
      typeof query.genres === 'string'
        ? query.genres.split(',').map(parsePositiveInt)
        : [];
    if (genres.length > 2 || genres.some((id) => id === null))
      throw new AppError('Invalid genres', 400);
    if (genres.length) filter.genreIds = { $in: genres };
    const sorts = {
      date_desc: { addedAt: -1, _id: -1 },
      date_asc: { addedAt: 1, _id: 1 },
      rating_desc: { voteAverage: -1, _id: -1 },
      rating_asc: { voteAverage: 1, _id: 1 },
      title_asc: { title: 1, _id: 1 },
      title_desc: { title: -1, _id: -1 },
    };
    const sort = Object.hasOwn(sorts, query.sort)
      ? sorts[query.sort]
      : sorts.date_desc;
    const page = Math.max(
      1,
      Math.min(10000, Number.parseInt(query.page, 10) || 1),
    );
    const rows = await Library.find(filter)
      .select(
        'mediaId mediaType title posterPath releaseDate genreIds voteAverage addedAt isFavorite isWatchlisted',
      )
      .sort(sort)
      .skip((page - 1) * 24)
      .limit(25)
      .lean();
    return res.json({
      data: {
        library: rows.slice(0, 24),
        hasMore: rows.length > 24 && page < 10000,
        page,
      },
    });
  }

  if (collection === 'watched') {
    const page = Math.max(
      1,
      Math.min(10000, Number.parseInt(query.page, 10) || 1),
    );
    const rows = await Library.find(filter)
      .sort({ watchedAt: -1, _id: -1 })
      .skip((page - 1) * 24)
      .limit(25)
      .lean();
    return res.json({
      data: { library: rows.slice(0, 24), hasMore: rows.length > 24, page },
    });
  }
  const library = await Library.find(filter)
    .sort({ addedAt: -1 })
    .limit(MAX_LIBRARY_RESULTS)
    .lean();

  return res.status(200).json({
    status: 'success',
    results: library.length,
    data: { library },
  });
});

exports.addFavorite = catchAsync(async (req, res) => {
  const { mediaId, mediaType } = parseMediaTarget(req);
  const existing = await Library.findOne({
    user: req.user.id,
    mediaId,
    mediaType,
  })
    .select('isFavorite')
    .lean();
  const item = await upsertLibraryItem({
    user: req.user.id,
    mediaId,
    mediaType,
    set: {
      isFavorite: true,
      ...(!existing?.isFavorite ? { favoriteAt: new Date() } : {}),
      ...pickSnapshot(req.body),
    },
  });
  res.status(200).json({ status: 'success', data: { item } });
});

exports.removeFavorite = catchAsync(async (req, res) => {
  const { mediaId, mediaType } = parseMediaTarget(req);
  await Library.findOneAndUpdate(
    { user: req.user.id, mediaId, mediaType },
    { $set: { isFavorite: false, favoriteAt: null } },
    { runValidators: true, context: 'query' },
  );
  res.status(204).send();
});

exports.addWatchlist = catchAsync(async (req, res) => {
  const { mediaId, mediaType } = parseMediaTarget(req);
  const existing = await Library.findOne({
    user: req.user.id,
    mediaId,
    mediaType,
  })
    .select('isWatchlisted')
    .lean();
  const item = await upsertLibraryItem({
    user: req.user.id,
    mediaId,
    mediaType,
    set: {
      isWatchlisted: true,
      ...(!existing?.isWatchlisted ? { watchlistAt: new Date() } : {}),
      ...pickSnapshot(req.body),
    },
  });
  res.status(200).json({ status: 'success', data: { item } });
});

exports.removeWatchlist = catchAsync(async (req, res) => {
  const { mediaId, mediaType } = parseMediaTarget(req);
  await Library.findOneAndUpdate(
    { user: req.user.id, mediaId, mediaType },
    { $set: { isWatchlisted: false, watchlistAt: null } },
    { runValidators: true, context: 'query' },
  );
  res.status(204).send();
});

exports.setRating = catchAsync(async (req, res, next) => {
  const { mediaId, mediaType } = parseMediaTarget(req);
  const rating = parseRating(req.body);
  if (rating === null) {
    return next(new AppError('rating must be a number between 1 and 10', 400));
  }

  const item = await upsertLibraryItem({
    user: req.user.id,
    mediaId,
    mediaType,
    set: { userRating: rating, ratedAt: new Date(), ...pickSnapshot(req.body) },
  });
  await Review.findOneAndUpdate(
    {
      user: req.user.id,
      mediaId,
      mediaType,
      parentCommentId: null,
      deletedAt: { $exists: false },
    },
    { $set: { rating } },
    { new: true, timestamps: false },
  );
  return res.status(200).json({ status: 'success', data: { item } });
});

exports.removeRating = catchAsync(async (req, res) => {
  const { mediaId, mediaType } = parseMediaTarget(req);
  await Library.findOneAndUpdate(
    { user: req.user.id, mediaId, mediaType },
    { $set: { userRating: null, ratedAt: null } },
    { runValidators: true, context: 'query' },
  );
  await Review.findOneAndUpdate(
    {
      user: req.user.id,
      mediaId,
      mediaType,
      parentCommentId: null,
      deletedAt: { $exists: false },
    },
    { $unset: { rating: 1 } },
    { new: true, timestamps: false },
  );
  res.status(204).send();
});

exports.syncGuestLibrary = catchAsync(async (req, res) => {
  const { operations, counts } = buildSyncOperations(req.user.id, req.body);
  const result = operations.length
    ? await Library.bulkWrite(operations, { ordered: true })
    : { upsertedCount: 0, modifiedCount: 0 };

  res.status(200).json({
    status: 'success',
    data: {
      ...counts,
      upserted: result.upsertedCount,
      modified: result.modifiedCount,
    },
  });
});

exports.getWatched = catchAsync(async (req, res) => {
  const item = await Library.findOne({
    user: req.user.id,
    ...parseMediaTarget(req),
  })
    .select('isWatched watchedAt')
    .lean();
  res.json({
    data: { watched: !!item?.isWatched, watchedAt: item?.watchedAt || null },
  });
});
exports.setWatched = catchAsync(async (req, res) => {
  const target = { user: req.user.id, ...parseMediaTarget(req) };
  // Insert defaults once, then transition only unwatched records. Concurrent sets preserve the first timestamp.
  try {
    await Library.updateOne(
      target,
      { $setOnInsert: { ...target, ...pickSnapshot(req.body) } },
      { upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  await Library.updateOne(
    { ...target, isWatched: { $ne: true } },
    {
      $set: {
        ...pickSnapshot(req.body),
        isWatched: true,
        watchedAt: new Date(),
      },
    },
  );
  res.json({ data: { item: await Library.findOne(target).lean() } });
});
exports.removeWatched = catchAsync(async (req, res) => {
  await Library.updateOne(
    { user: req.user.id, ...parseMediaTarget(req) },
    { $set: { isWatched: false, watchedAt: null } },
  );
  res.status(204).send();
});
module.exports = {
  pickSnapshot,
  parseMediaTarget,
  parseRating,
  buildSyncOperations,
  ...exports,
};
