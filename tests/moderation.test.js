const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Report = require('../models/reportModel');
const Audit = require('../models/adminAuditModel');
const app = require('../app');
const User = require('../models/userModel');
const Review = require('../models/reviewModel');
const Reply = require('../models/replyModel');
const { serialize } = require('../controllers/discussionController');

test('moderation routes enforce permissions and keep reasons out of public comments', async (t) => {
  t.mock.method(Report, 'findOne', async () => null);
  const adminId = '64a000000000000000000001';
  const memberId = '64a000000000000000000002';
  const targetId = '64a000000000000000000003';
  const contentId = '64a000000000000000000004';
  const secret = 'scout-moderation-test';
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  const admin = {
    id: adminId,
    role: 'admin',
    password: 'stored-test-hash',
    changedPasswordAfter: () => false,
    correctPassword: async (password) => password === 'test-password',
  };
  t.mock.method(User, 'findById', async (id) => {
    if (id === adminId) return admin;
    return { id, role: 'user', changedPasswordAfter: () => false };
  });
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  }));
  t.mock.method(Audit, 'create', async () => []);
  t.mock.method(User, 'findOne', (filter) => ({
    session() {
      return this;
    },
    select: async () => {
      if (filter._id === adminId) return admin;
      assert.deepEqual(filter.role, { $in: ['user', null] });
      return filter._id === targetId
        ? { _id: targetId, username: 'reader' }
        : null;
    },
  }));
  const accountWrite = t.mock.method(User, 'updateOne', async () => ({
    matchedCount: 1,
  }));
  const review = { _id: contentId, user: targetId, content: 'Example' };
  const readReview = t.mock.method(Review, 'findById', async () => review);
  const readReply = t.mock.method(Reply, 'findById', async () => review);
  const reviewWrite = t.mock.method(
    Review,
    'findOneAndUpdate',
    async () => ({}),
  );
  const replyWrite = t.mock.method(Reply, 'findOneAndUpdate', async () => ({}));

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  t.after(() => server.close());
  const request = (path, id, body) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/v1/${path}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt.sign({ id, purpose: 'session' }, secret)}`,
      },
      ...(body && { body: JSON.stringify(body) }),
    });

  const reason = 'Test moderation';
  const confirmation = {
    username: 'reader',
    password: 'test-password',
    reason,
  };
  const account = `users/${targetId}`;
  assert.equal((await request(account, memberId, confirmation)).status, 403);
  assert.equal(
    (await request(`users/${adminId}`, adminId, confirmation)).status,
    403,
  );
  assert.equal(
    (await request(account, adminId, { ...confirmation, username: 'wrong' }))
      .status,
    400,
  );
  assert.equal(
    (await request(account, adminId, { ...confirmation, password: 'wrong' }))
      .status,
    403,
  );
  assert.equal(accountWrite.mock.callCount(), 0);
  assert.equal((await request(account, adminId, confirmation)).status, 204);
  const [filter, update] = accountWrite.mock.calls[0].arguments;
  assert.equal(filter.username, 'reader');
  assert.deepEqual(filter.role, { $in: ['user', null] });
  assert.equal(update.$set.active, false);
  assert.equal(update.$set.accountRemoval.actor, adminId);
  assert.equal(update.$set.accountRemoval.reason, reason);

  await Promise.all(
    [
      ['reviews', readReview, reviewWrite],
      ['replies', readReply, replyWrite],
    ].map(async ([kind, read, write]) => {
      const route = `discussions/${kind}/${contentId}`;
      assert.equal((await request(route, memberId, { reason })).status, 403);
      assert.equal(
        (await request(route, adminId, { reason: ' ' })).status,
        400,
      );
      assert.equal(write.mock.callCount(), 0);
      assert.equal((await request(route, adminId, { reason })).status, 204);
      assert.equal(read.mock.callCount(), 3);
      const [match, changes] = write.mock.calls[0].arguments;
      assert.deepEqual(match.deletedAt, { $exists: false });
      assert.deepEqual(changes.$set.moderation, { actor: adminId, reason });
      const publicRecord = serialize({ ...review, ...changes.$set });
      assert.equal(publicRecord.removedByModeration, true);
      assert.equal(publicRecord.content, '');
      assert.equal(publicRecord.moderation, undefined);
    }),
  );
});
