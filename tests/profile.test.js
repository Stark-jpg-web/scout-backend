const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const fs = require('fs/promises');
const path = require('path');
const User = require('../models/userModel');
const Library = require('../models/libraryModel');
const app = require('../app');
const {
  validBirthDate,
  validateProfile,
} = require('../utils/profileValidation');

test('public profile activity respects privacy without querying a private library', async (t) => {
  let activityPrivacy = 'friends';
  let favoritesPrivacy = 'friends';
  let watchlistPrivacy = 'friends';
  t.mock.method(User, 'findOne', () => ({
    select: () => ({
      lean: async () => ({
        username: 'reader',
        preferences: { activityPrivacy, favoritesPrivacy, watchlistPrivacy },
      }),
    }),
  }));
  const findLibrary = t.mock.method(Library, 'find', () => ({
    select() {
      return this;
    },
    sort: () => ({
      limit(value) {
        assert.equal(value, 36);
        return this;
      },
      lean: async () => [
        {
          mediaId: 42,
          mediaType: 'tv',
          title: 'Show',
          isFavorite: true,
          favoriteAt: new Date(),
        },
      ],
    }),
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  t.after(() => server.close());
  const fetchProfile = async () => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/users/profile/reader`,
    );
    assert.equal(response.status, 200);
    return (await response.json()).data.user;
  };
  assert.deepEqual((await fetchProfile()).activity, []);
  activityPrivacy = 'only_me';
  favoritesPrivacy = 'only_me';
  watchlistPrivacy = 'only_me';
  assert.deepEqual((await fetchProfile()).activity, []);
  assert.equal(findLibrary.mock.callCount(), 0);
  activityPrivacy = 'public';
  favoritesPrivacy = 'friends';
  watchlistPrivacy = 'friends';
  assert.deepEqual((await fetchProfile()).activity, []);
  favoritesPrivacy = 'public';
  assert.equal((await fetchProfile()).activity[0].mediaId, 42);
});

test('profile validation rejects invalid birthdays, nested injection, oversized lists and expired statuses', () => {
  assert.equal(validBirthDate('2000-02-29'), true);
  [
    '2001-02-29',
    '2025-02-30',
    '2999-01-01',
    '1900-01-01',
    '2000-1-1',
    {},
    null,
  ].forEach((value) => assert.equal(validBirthDate(value), false));
  assert.deepEqual(
    validateProfile('info', {
      firstName: 'Alex',
      role: 'admin',
      email: 'other@example.com',
    }),
    { firstName: 'Alex' },
  );
  assert.throws(() => validateProfile('info', { bio: { $ne: '' } }));
  assert.throws(() => validateProfile('info', { bio: 'a'.repeat(161) }));
  assert.throws(() =>
    validateProfile('favorites', { favoriteMovies: [1, 2, 3, 4, 5] }),
  );
  assert.throws(() => validateProfile('favorites', { favoriteMovies: [1, 1] }));
  assert.throws(() =>
    validateProfile('status', {
      text: 'Watching',
      emoji: '👀',
      expiresAt: '2020-01-01',
    }),
  );
  assert.throws(() =>
    validateProfile('status', { text: 'Watching', emoji: '<script>' }),
  );
  assert.throws(() =>
    validateProfile('banner', {
      mediaId: 1,
      mediaType: 'movie',
      backdropPath: 'https://evil.example/x.jpg',
      position: 50,
    }),
  );
  assert.deepEqual(
    validateProfile('preferences', { theme: 'dark', role: 'admin' }),
    { theme: 'dark' },
  );
});

test('serialization calculates age, hides secrets and expires status without deleting the user', () => {
  const user = new User({
    name: 'reader',
    email: 'reader@example.com',
    password: 'secret',
    passwordResetToken: 'secret',
    passwordResetExpiry: new Date(),
    dateOfBirth: new Date('2000-01-01'),
    avatar: { storageKey: 'private.webp', url: '/img/avatars/id.webp' },
    status: { text: 'Watching', emoji: '👀', expiresAt: new Date(0) },
  });
  const data = user.toJSON();
  assert.equal(data.age, new Date().getUTCFullYear() - 2000);
  assert.equal(data.status, undefined);
  assert.equal(data.password, undefined);
  assert.equal(data.passwordResetToken, undefined);
  assert.equal(data.passwordResetExpiry, undefined);
  assert.equal(data.avatar.storageKey, undefined);
});

test('profile API enforces ownership, saves sections, reads real statistics and validates avatar bytes', async (t) => {
  const originals = {
    find: User.findById,
    update: User.findByIdAndUpdate,
    exists: User.exists,
    library: Library.find,
  };
  const secret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'profile-test-session-secret';
  let user = new User({
    _id: '64a000000000000000000011',
    name: 'reader',
    username: 'reader',
    firstName: 'Alex',
    email: 'reader@example.com',
    role: 'user',
  });
  const userId = user.id;
  const updates = [];
  const avatarPaths = [];
  User.findById = () => ({
    then: (resolve, reject) => Promise.resolve(user).then(resolve, reject),
    select: async () => user,
  });
  User.exists = async () => null;
  User.findByIdAndUpdate = async (id, changes) => {
    assert.equal(id, userId);
    updates.push(changes);
    Object.entries(changes).forEach(([key, value]) => {
      if (key === '$unset')
        Object.keys(value).forEach((field) => user.set(field, undefined));
      else user.set(key, value);
    });
    return user;
  };
  t.mock.method(Library, 'aggregate', async (pipeline) => {
    assert.equal(String(pipeline[0].$match.user), userId);
    assert.equal(pipeline[1].$facet.rated[3].$limit, 20);
    return [
      {
        counts: [{ favorites: 1, watchlist: 0, rated: 1 }],
        recent: [
          {
            mediaId: 42,
            mediaType: 'tv',
            title: 'Test show',
            isFavorite: true,
            isWatchlisted: false,
            userRating: 8,
          },
        ],
      },
    ];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/users`;
  const token = jwt.sign(
    { id: userId, purpose: 'session' },
    process.env.JWT_SECRET,
  );
  const request = (
    route,
    body,
    method = 'PATCH',
    contentType = 'application/json',
    authenticated = true,
  ) =>
    fetch(base + route, {
      method,
      headers: {
        'Content-Type': contentType,
        ...(authenticated ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined
        ? {}
        : { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }),
    });
  try {
    const denied = await Promise.all(
      [
        '/updateMe',
        '/me/status',
        '/me/preferences',
        '/me/favorites',
        '/me/banner',
        '/me/avatar',
      ].map((route) => request(route, {}, 'PATCH', 'application/json', false)),
    );
    denied.forEach((response) => assert.equal(response.status, 401));
    let response = await request('/updateMe', {
      firstName: 'Updated',
      username: 'updated_reader',
      bio: 'Films forever',
      dateOfBirth: '2000-02-29',
      role: 'admin',
      _id: 'another-user',
    });
    assert.equal(response.status, 200);
    assert.equal(updates.at(-1).role, undefined);
    assert.equal(updates.at(-1)._id, undefined);
    assert.equal(user.name, 'updated_reader');
    response = await request('/me/preferences', {
      theme: 'dark',
      language: 'ar',
    });
    assert.equal(response.status, 200);
    assert.equal(user.preferences.language, 'ar');
    response = await request('/me/preferences', { reducedMotion: true });
    assert.equal(response.status, 200);
    assert.equal(user.preferences.language, 'ar');
    response = await request('/me/status', {
      text: 'Watching',
      emoji: '👀',
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      mediaId: 42,
      mediaType: 'tv',
    });
    assert.equal(response.status, 200);
    response = await request('/me/status', undefined, 'DELETE');
    assert.equal(response.status, 200);
    assert.equal(user.status?.text, undefined);
    response = await request('/me/favorites', {
      favoriteMovies: [1, 2],
      favoriteShows: [1],
    });
    assert.equal(response.status, 200);
    response = await request('/me/banner', {
      mediaId: 1,
      mediaType: 'tv',
      backdropPath: '/valid.jpg',
      position: 30,
    });
    assert.equal(response.status, 200);
    response = await request('/me/stats', undefined, 'GET');
    assert.deepEqual((await response.json()).data, {
      favorites: 1,
      watchlist: 0,
      rated: 1,
      activityPrivacy: 'public',
      favoritesPrivacy: 'only_me',
      watchlistPrivacy: 'only_me',
      activity: [],
      recent: [
        {
          mediaId: 42,
          mediaType: 'tv',
          title: 'Test show',
          isFavorite: true,
          isWatchlisted: false,
          userRating: 8,
        },
      ],
    });
    response = await request(
      '/me/avatar',
      Buffer.from('<svg>invalid</svg>'),
      'PATCH',
      'image/png',
    );
    assert.equal(response.status, 400);
    const small = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#998877' },
    })
      .png()
      .toBuffer();
    response = await request('/me/avatar', small, 'PATCH', 'image/png');
    assert.equal(response.status, 400);
    response = await request(
      '/me/avatar',
      Buffer.alloc(5 * 1024 * 1024 + 1),
      'PATCH',
      'image/png',
    );
    assert.equal(response.status, 413);
    const png = await sharp({
      create: { width: 256, height: 256, channels: 3, background: '#998877' },
    })
      .png()
      .toBuffer();
    response = await request(
      '/me/avatar?zoom=2&x=30&y=70',
      png,
      'PATCH',
      'image/png',
    );
    assert.equal(response.status, 200);
    let saved = (await response.json()).data.user;
    const first = path.join(__dirname, '../public', saved.avatar.url);
    avatarPaths.push(first);
    const metadata = await sharp(await fs.readFile(first)).metadata();
    assert.equal(metadata.format, 'webp');
    assert.equal(metadata.width, 512);
    assert.equal(saved.avatar.storageKey, undefined);
    response = await request('/me/avatar', png, 'PATCH', 'image/png');
    assert.equal(response.status, 200);
    saved = (await response.json()).data.user;
    avatarPaths.push(path.join(__dirname, '../public', saved.avatar.url));
    await assert.rejects(fs.access(first));
    response = await request('/me/avatar', undefined, 'DELETE');
    assert.equal(response.status, 200);
    await assert.rejects(fs.access(avatarPaths.at(-1)));
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
    User.findById = originals.find;
    User.findByIdAndUpdate = originals.update;
    User.exists = originals.exists;
    Library.find = originals.library;
    user = null;
    if (secret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = secret;
    await Promise.all(
      avatarPaths.map((file) => fs.unlink(file).catch(() => {})),
    );
  }
});
