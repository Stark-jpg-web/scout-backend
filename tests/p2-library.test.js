const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app');
const {
  pickSnapshot,
  parseMediaTarget,
  parseRating,
  buildSyncOperations,
} = require('../controllers/libraryController');

test('pickSnapshot accepts camelCase and guest snake_case, skipping empty values', () => {
  const snapshot = pickSnapshot({
    title: '  Fight Club  ',
    poster_path: '/poster.jpg',
    releaseDate: '',
    genre_ids: [18, '53', 0, 'bad', 28],
    vote_average: 8.4,
    role: 'admin',
  });

  assert.deepEqual(snapshot, {
    title: 'Fight Club',
    posterPath: '/poster.jpg',
    genreIds: [18, 53, 28],
    voteAverage: 8.4,
  });
  assert.equal(snapshot.releaseDate, undefined);
  assert.equal(snapshot.role, undefined);
});

test('pickSnapshot ignores invalid types and prefers camelCase over snake_case', () => {
  assert.deepEqual(
    pickSnapshot({
      posterPath: '/good.jpg',
      poster_path: '/bad.jpg',
      voteAverage: 99,
      genreIds: 'not-an-array',
      title: 123,
    }),
    { posterPath: '/good.jpg' },
  );
});

test('parseMediaTarget validates mediaId and resolves mediaType', () => {
  assert.deepEqual(parseMediaTarget({ params: { mediaId: '550' }, body: {} }), {
    mediaId: 550,
    mediaType: 'movie',
  });
  assert.deepEqual(
    parseMediaTarget({
      params: { mediaId: '1396' },
      body: { media_type: 'tv' },
      query: {},
    }),
    { mediaId: 1396, mediaType: 'tv' },
  );
  assert.deepEqual(
    parseMediaTarget({
      params: { mediaId: '550' },
      body: {},
      query: { mediaType: 'tv' },
    }),
    { mediaId: 550, mediaType: 'tv' },
  );

  assert.throws(
    () => parseMediaTarget({ params: { mediaId: '1e3' }, body: {} }),
    /positive integer/,
  );
  assert.throws(
    () => parseMediaTarget({ params: { mediaId: '0' }, body: {} }),
    /positive integer/,
  );
  assert.throws(
    () =>
      parseMediaTarget({
        params: { mediaId: '550' },
        body: { mediaType: 'book' },
      }),
    /movie or tv/,
  );
});

test('parseRating accepts 1-10 from rating or score only', () => {
  assert.equal(parseRating({ rating: 9 }), 9);
  assert.equal(parseRating({ score: 7.5 }), 7.5);
  assert.equal(parseRating({ rating: 11 }), null);
  assert.equal(parseRating({ score: 0 }), null);
  assert.equal(parseRating({ rating: true }), null);
  assert.equal(parseRating({ rating: 'abc' }), null);
});

test('buildSyncOperations unwraps Zustand state and merges truthy flags per media', () => {
  const payload = {
    state: {
      favorites: {
        550: {
          id: 550,
          title: 'Fight Club',
          poster_path: '/p.jpg',
          media_type: 'movie',
          addedAt: 1700000000000,
        },
      },
      watchlist: {
        'movie:550': { id: 550, title: 'Fight Club', media_type: 'movie' },
      },
      ratings: {
        550: { id: 550, score: 9, media_type: 'movie' },
      },
    },
  };

  const { operations, counts } = buildSyncOperations(
    '64a000000000000000000001',
    payload,
  );
  assert.deepEqual(counts, { favorites: 1, watchlist: 1, ratings: 1 });
  assert.equal(operations.length, 1);
  assert.deepEqual(operations[0].updateOne.filter, {
    user: '64a000000000000000000001',
    mediaId: 550,
    mediaType: 'movie',
  });
  const set = operations[0].updateOne.update.$set;
  assert.equal(set.title, 'Fight Club');
  assert.equal(set.posterPath, '/p.jpg');
  assert.equal(set.isFavorite, true);
  assert.equal(set.isWatchlisted, true);
  assert.equal(set.userRating, 9);
  assert.equal(set.favoriteAt.getTime(), 1700000000000);
  assert.ok(set.watchlistAt instanceof Date);
  assert.ok(set.ratedAt instanceof Date);
  assert.deepEqual(operations[0].updateOne.update.$setOnInsert, {
    addedAt: new Date(1700000000000),
  });
  assert.equal(operations[0].updateOne.upsert, true);
});

test('buildSyncOperations separates movie and tv IDs and enforces caps', () => {
  const big = {};
  for (let i = 1; i <= 501; i += 1) big[i] = { id: i, title: `Title ${i}` };
  assert.throws(
    () => buildSyncOperations('64a000000000000000000001', { favorites: big }),
    /exceeds 500 items/,
  );
  assert.throws(
    () => buildSyncOperations('64a000000000000000000001', { watchlist: [] }),
    /must be an object/,
  );

  const { operations } = buildSyncOperations('64a000000000000000000001', {
    favorites: {
      550: { id: 550, title: 'Fight Club', media_type: 'movie' },
      'tv:550': { id: 550, title: 'Other', media_type: 'tv' },
    },
  });
  assert.equal(operations.length, 2);
  assert.deepEqual(
    operations.map((op) => op.updateOne.filter.mediaType).sort(),
    ['movie', 'tv'],
  );
});

test('library and rating routes require authentication', async () => {
  process.env.NODE_ENV = 'test';
  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const targets = [
    ['GET', '/api/v1/library'],
    ['POST', '/api/v1/library/sync'],
    ['POST', '/api/v1/library/favorites/550'],
    ['DELETE', '/api/v1/library/watchlist/550'],
    ['POST', '/api/v1/ratings/550'],
    ['DELETE', '/api/v1/ratings/550'],
  ];

  try {
    await Promise.all(
      targets.map(async ([method, path]) => {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
        });
        assert.equal(
          response.status,
          401,
          `${method} ${path} should require auth`,
        );
      }),
    );
  } finally {
    server.close();
  }
});
