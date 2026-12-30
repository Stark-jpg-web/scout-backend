const test = require('node:test');
const assert = require('node:assert/strict');
const Review = require('../models/reviewModel');
const Media = require('../models/mediaModel');

test('calcAverageRatings aggregates by mediaId + mediaType and updates the matching Media doc', async () => {
  const originalAggregate = Review.aggregate;
  const originalUpdate = Media.findOneAndUpdate;
  let pipeline;
  let updateArgs;

  Review.aggregate = (value) => {
    pipeline = value;
    return Promise.resolve([{ _id: 550, nRating: 2, avgRating: 8.47 }]);
  };
  Media.findOneAndUpdate = (...args) => {
    updateArgs = args;
    return Promise.resolve(args[1]);
  };

  try {
    await Review.calcAverageRatings(550, 'movie');

    assert.deepEqual(pipeline[0].$match, {
      mediaId: 550,
      mediaType: 'movie',
      deletedAt: { $exists: false },
      parentCommentId: null,
      rating: { $exists: true, $ne: null },
    });
    assert.deepEqual(updateArgs[0], { tmdbId: 550, mediaType: 'movie' });
    assert.deepEqual(updateArgs[1], { voteCount: 2, voteAverage: 8.5 });
    assert.equal(updateArgs[2].returnDocument, 'after');
  } finally {
    Review.aggregate = originalAggregate;
    Media.findOneAndUpdate = originalUpdate;
  }
});

test('calcAverageRatings resets vote stats to 0 when no rated top-level reviews remain', async () => {
  const originalAggregate = Review.aggregate;
  const originalUpdate = Media.findOneAndUpdate;
  let updateArgs;

  Review.aggregate = () => Promise.resolve([]);
  Media.findOneAndUpdate = (...args) => {
    updateArgs = args;
    return Promise.resolve(args[1]);
  };

  try {
    await Review.calcAverageRatings(550, 'tv');

    assert.deepEqual(updateArgs[0], { tmdbId: 550, mediaType: 'tv' });
    assert.deepEqual(updateArgs[1], { voteCount: 0, voteAverage: 0 });
  } finally {
    Review.aggregate = originalAggregate;
    Media.findOneAndUpdate = originalUpdate;
  }
});
