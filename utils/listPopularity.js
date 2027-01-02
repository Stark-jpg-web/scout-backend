const Cache = require('../models/listMediaPopularityModel');
const Media = require('../models/mediaModel');

module.exports = async ({ mediaId, mediaType }) => {
  const key = { mediaId, mediaType };
  const cached = await Cache.findOne(key).lean();
  const token = process.env.TMDB_ACCESS_TOKEN;
  if (
    cached &&
    (!token || Date.now() - new Date(cached.fetchedAt) < 7 * 86400000)
  )
    return cached.popularity;
  if (token) {
    try {
      const response = await fetch(
        `https://api.themoviedb.org/3/${mediaType}/${mediaId}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(2000),
        },
      );
      if (response.ok) {
        const data = await response.json();
        const popularity = Number(data.popularity);
        if (Number.isFinite(popularity) && popularity >= 0) {
          await Cache.updateOne(
            key,
            { $set: { popularity, fetchedAt: new Date() } },
            { upsert: true },
          );
          return popularity;
        }
      }
    } catch {
      /* Cached scores or neutral discovery remain available. */
    }
  }
  const existing = await Media.findOne({ tmdbId: mediaId, mediaType })
    .select('popularity')
    .lean();
  return cached?.popularity || existing?.popularity || 0;
};
