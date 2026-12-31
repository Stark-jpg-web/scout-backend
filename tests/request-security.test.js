const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app');
const { MongoRateLimitStore } = require('../middlewares/mongoRateLimitStore');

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
