const normalizeUsername = (v) =>
  typeof v === 'string' ? v.trim().toLowerCase().replace(/\s+/g, '_') : v;
const AppError = require('./appError');

const validBirthDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  const today = new Date();
  const oldest = new Date();
  oldest.setUTCFullYear(today.getUTCFullYear() - 120);
  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value &&
    date <= today &&
    date >= oldest
  );
};

// Reject control characters in user-visible text.
const text = (value, max) =>
  typeof value === 'string' &&
  value.length <= max &&
  // eslint-disable-next-line no-control-regex
  !/[\x00-\x08\x0e-\x1f]/.test(value);
const ids = (value, max) =>
  Array.isArray(value) &&
  value.length <= max &&
  value.every((id) => Number.isSafeInteger(id) && id > 0) &&
  new Set(value).size === value.length;
const path = (value) =>
  typeof value === 'string' && /^\/[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(value);
const media = (value) =>
  Number.isSafeInteger(value.mediaId) &&
  value.mediaId > 0 &&
  ['movie', 'tv'].includes(value.mediaType);

function validateProfile(section, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new AppError('Invalid profile data', 400);
  const result = {};
  const check = (key, valid) => {
    if (body[key] !== undefined) {
      if (!valid(body[key])) throw new AppError(`Invalid ${key}`, 400);
      result[key] = body[key];
    }
  };
  if (section === 'info') {
    body = { ...body, username: normalizeUsername(body.username) };
    check('firstName', (v) => text(v, 40) && !!v.trim());
    check('lastName', (v) => text(v, 40));
    check(
      'username',
      (v) => typeof v === 'string' && /^[a-z0-9_]{3,30}$/.test(v),
    );
    check('dateOfBirth', validBirthDate);
    check('bio', (v) => text(v, 160));
    check('favoriteGenres', (v) => ids(v, 20));
  }
  if (section === 'preferences') {
    check('messagesFrom', (v) => ['everyone', 'mutual', 'nobody'].includes(v));
    check('followMode', (v) => ['everyone', 'approval'].includes(v));
    check('followersPrivacy', (v) =>
      ['public', 'followers', 'only_me'].includes(v),
    );
    check('followingPrivacy', (v) =>
      ['public', 'followers', 'only_me'].includes(v),
    );
    check('followNotifications', (v) => typeof v === 'boolean');
    check('theme', (v) => ['light', 'dark', 'system'].includes(v));
    check('language', (v) => ['en', 'ar'].includes(v));
    check('reducedMotion', (v) => typeof v === 'boolean');
    check('accentColor', (v) => ['gold', 'sage', 'rose', 'blue'].includes(v));
    check('activityPrivacy', (v) =>
      ['public', 'friends', 'followers', 'only_me'].includes(v),
    );
    check('favoritesPrivacy', (v) =>
      ['public', 'friends', 'followers', 'only_me'].includes(v),
    );
    check('watchlistPrivacy', (v) =>
      ['public', 'friends', 'followers', 'only_me'].includes(v),
    );
  }
  if (section === 'favorites') {
    check('favoriteMovies', (v) => ids(v, 4));
    check('favoriteShows', (v) => ids(v, 4));
  }
  if (section === 'status') {
    check('mediaTitle', (v) => text(v, 300));
    check('text', (v) => text(v, 60) && !!v.trim());
    check(
      'emoji',
      (v) =>
        text(v, 16) &&
        /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]*$/u.test(
          v,
        ),
    );
    check(
      'expiresAt',
      (v) =>
        v === null ||
        (typeof v === 'string' &&
          Number.isFinite(Date.parse(v)) &&
          Date.parse(v) > Date.now()),
    );
    if (body.mediaId !== undefined || body.mediaType !== undefined) {
      if (!media(body)) throw new AppError('Invalid status title', 400);
      result.mediaId = body.mediaId;
      result.mediaType = body.mediaType;
    }
    if (!result.text || !result.emoji)
      throw new AppError('Choose an emoji and status text', 400);
    result.updatedAt = new Date();
    result.expiresAt = result.expiresAt || null;
  }
  if (section === 'banner') {
    if (body.artwork === 'scout-black-hole')
      return { artwork: 'scout-black-hole', position: 50 };

    if (
      !media(body) ||
      !path(body.backdropPath) ||
      !Number.isFinite(body.position) ||
      body.position < 0 ||
      body.position > 100
    )
      throw new AppError('Invalid banner', 400);
    return {
      mediaId: body.mediaId,
      mediaType: body.mediaType,
      backdropPath: body.backdropPath,
      position: body.position,
    };
  }
  if (!Object.keys(result).length)
    throw new AppError('No editable profile fields supplied', 400);
  return result;
}

module.exports = { validBirthDate, validateProfile, normalizeUsername };
