const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../app');
const User = require('../models/userModel');
const discussion = require('../controllers/discussionController');
const {
  MongoRateLimitStore,
  usesSharedStore,
  sharedStore,
} = require('../middlewares/mongoRateLimitStore');

test('cross-site writes fail and not-found responses never reflect secret paths', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const blocked = await fetch(`${base}/users/logout`, {
    method: 'POST',
    headers: { 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get('cache-control'), 'no-store');
  const missing = await fetch(`${base}/unknown/private-test-token`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.text()).includes('private-test-token'), false);
});

test('unsafe requests reject disallowed or ambiguous browser origins', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}/api/v1/users/logout`;
  const post = (headers) => fetch(endpoint, { method: 'POST', headers });

  const disallowedOrigin = await post({ Origin: 'https://evil.example' });
  assert.equal(disallowedOrigin.status, 403);
  assert.equal(
    (await post({ Origin: 'null' })).status,
    403,
    'opaque origins must not write cookies',
  );
  assert.equal(
    (await post({ Referer: 'https://evil.example/form' })).status,
    403,
    'a cross-origin referer must be rejected even without Origin',
  );
  assert.equal(
    (await post({ 'sec-fetch-site': 'same-site' })).status,
    403,
    'same-site metadata without an allowed origin is ambiguous',
  );
  const allowed = await post({
    Origin: 'http://localhost:5173',
    'sec-fetch-site': 'same-origin',
  });
  assert.equal(allowed.status, 200);
  const trustedClient = await post({});
  assert.equal(
    trustedClient.status,
    200,
    'non-browser clients without fetch metadata remain supported',
  );
});

test('optionalViewer ignores revoked, inactive and password-changed sessions', async (t) => {
  const secret = 'optional-viewer-test-secret';
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const userId = '64a000000000000000000099';
  let viewer = null;
  t.mock.method(User, 'findById', () => ({
    select: async () => viewer,
  }));
  const token = jwt.sign({ id: userId, purpose: 'session' }, secret);
  const run = async () => {
    const req = { cookies: { jwt: token }, headers: {} };
    await discussion.optionalViewer(req, {}, () => {});
    return req.viewerId;
  };

  viewer = { active: true, changedPasswordAt: new Date(Date.now() - 60000) };
  assert.equal(await run(), userId);
  viewer = { active: true, changedPasswordAt: new Date(Date.now() + 60000) };
  assert.equal(await run(), undefined);
  viewer = { active: false, changedPasswordAt: null };
  assert.equal(await run(), undefined);
  viewer = null;
  assert.equal(await run(), undefined);

  const resetToken = jwt.sign({ id: userId, purpose: 'signup' }, secret);
  const resetReq = { cookies: { jwt: resetToken }, headers: {} };
  await discussion.optionalViewer(resetReq, {}, () => {});
  assert.equal(resetReq.viewerId, undefined);
});

test('shared rate-limit store activates on Vercel or explicit configuration', () => {
  const vercel = process.env.VERCEL;
  const setting = process.env.RATE_LIMIT_STORE;
  try {
    delete process.env.VERCEL;
    delete process.env.RATE_LIMIT_STORE;
    assert.equal(usesSharedStore(), false);
    assert.equal(sharedStore('api').store, undefined);
    process.env.RATE_LIMIT_STORE = 'mongo';
    assert.equal(usesSharedStore(), true);
    assert.ok(sharedStore('api').store instanceof MongoRateLimitStore);
    delete process.env.RATE_LIMIT_STORE;
    process.env.VERCEL = '1';
    assert.equal(usesSharedStore(), true);
  } finally {
    if (vercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = vercel;
    if (setting === undefined) delete process.env.RATE_LIMIT_STORE;
    else process.env.RATE_LIMIT_STORE = setting;
  }
});

test('shared rate limiter retries concurrent upserts and namespaces hashed keys', async (t) => {
  const store = new MongoRateLimitStore('test');
  store.init({ windowMs: 1000 });
  let writes = 0;
  t.mock.method(store, 'collection', async () => ({
    findOneAndUpdate: async (filter, update, options) => {
      writes += 1;
      assert.match(filter._id, /^test:[a-f0-9]{64}$/);
      assert.equal(filter._id.includes('reader@example.com'), false);
      assert.equal(update[0].$set.hits.$cond[1], 1);
      if (options.upsert) {
        const error = new Error('Concurrent upsert');
        error.code = 11000;
        throw error;
      }
      return { hits: 2, expiresAt: new Date(12345) };
    },
  }));
  assert.deepEqual(await store.increment('reader@example.com'), {
    totalHits: 2,
    resetTime: new Date(12345),
  });
  assert.equal(writes, 2);
});
