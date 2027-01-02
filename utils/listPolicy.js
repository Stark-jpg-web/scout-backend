const crypto = require('crypto');
const AppError = require('./appError');

const text = (value, max, required = false) => {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (required && !value.trim())
  )
    throw new AppError('Invalid list text.', 400);
  return value.trim();
};
exports.metadata = (body = {}) => {
  const result = {
    name: text(body.name, 100, true),
    description: text(body.description ?? '', 2000),
    audience: body.audience ?? 'only_me',
  };
  if (!['only_me', 'followers', 'public'].includes(result.audience))
    throw new AppError('Invalid audience.', 400);
  return result;
};
exports.entry = (body) => {
  if (
    !Number.isSafeInteger(body.mediaId) ||
    body.mediaId < 1 ||
    !['movie', 'tv'].includes(body.mediaType)
  )
    throw new AppError('Invalid media.', 400);
  return {
    mediaId: body.mediaId,
    mediaType: body.mediaType,
    title: text(body.title ?? '', 300),
    posterPath: /^\/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(body.posterPath)
      ? body.posterPath
      : '',
    note: text(body.note ?? '', 2000),
  };
};
exports.note = (value) => text(value, 2000);
exports.score = (entries) =>
  entries.length
    ? entries.reduce(
        (total, item) =>
          total + Math.min(100, Math.max(0, Number(item.popularity) || 0)),
        0,
      ) / entries.length
    : 0;
exports.pickSpotlight = (items, now) => {
  const cutoff = +now - 14 * 86400000;
  const day = now.toISOString().slice(0, 10);
  const tie = (item) =>
    crypto
      .createHash('sha256')
      .update(day + String(item._id))
      .digest('hex');
  const eligible = items.filter(
    (item) => !item.lastFeatured || +new Date(item.lastFeatured) <= cutoff,
  );
  const discovery = [...eligible].sort(
    (a, b) =>
      +new Date(a.lastFeatured || 0) - +new Date(b.lastFeatured || 0) ||
      tie(a).localeCompare(tie(b)),
  );
  const familiar = [...eligible].sort(
    (a, b) => b.popularity - a.popularity || tie(a).localeCompare(tie(b)),
  );
  const owners = new Set();
  const chosen = [];
  [discovery, familiar].forEach((pool) => {
    let count = 0;
    pool.some((item) => {
      if (owners.has(String(item.owner))) return false;
      owners.add(String(item.owner));
      chosen.push(item._id);
      count += 1;
      return count === 3;
    });
  });
  return chosen;
};
