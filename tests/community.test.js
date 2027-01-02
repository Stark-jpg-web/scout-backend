const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Block = require('../models/blockModel');
const Review = require('../models/reviewModel');
const Reply = require('../models/replyModel');
const Report = require('../models/reportModel');
const User = require('../models/userModel');
const Notification = require('../models/notificationModel');
const Audit = require('../models/adminAuditModel');
const controller = require('../controllers/communityController');

const id = '64a000000000000000000001';
const author = '64a000000000000000000002';
const reporter = '64a000000000000000000003';
function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    handler(
      req,
      {
        json: resolve,
        status() {
          return this;
        },
      },
      reject,
    );
  });
}
test('comments accept more than 2000 characters and still require content', () => {
  const review = new Review({
    mediaId: 1,
    mediaType: 'movie',
    user: author,
    content: 'a'.repeat(20001),
  });
  assert.equal(review.validateSync(), undefined);
  const reply = new Reply({
    review: id,
    user: author,
    content: 'a'.repeat(20001),
  });
  assert.equal(reply.validateSync(), undefined);
  assert.ok(
    new Reply({ review: id, user: author, content: '' }).validateSync(),
  );
});
test('a repeated report deletion increments the author once and resolves all pending reports', async (t) => {
  t.mock.method(Block, 'exists', () => ({
    session: async () => false,
  }));
  let count = 0;
  let status = 'pending';
  let deleted = false;
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (f) => f(),
    endSession: async () => {},
  }));
  t.mock.method(Report, 'findById', () => ({
    session: async () => ({
      status,
      kind: 'replies',
      target: id,
      author,
      reporter,
      reason: 'Abuse',
    }),
  }));
  t.mock.method(Reply, 'updateOne', async () => {
    const changed = !deleted;
    deleted = true;
    return { modifiedCount: changed ? 1 : 0 };
  });
  t.mock.method(User, 'updateOne', async () => {
    count += 1;
  });
  t.mock.method(User, 'findById', () => ({
    select() {
      return this;
    },
    session: async () => ({ reportedDeletionCount: count }),
  }));
  t.mock.method(Notification, 'updateOne', async () => {});
  t.mock.method(Report, 'updateMany', async (_, update) => {
    ({ status } = update.$set);
  });
  t.mock.method(Audit, 'create', async () => []);
  const req = {
    params: { id },
    body: { decision: 'delete' },
    user: { id: reporter },
  };
  assert.equal(
    (await invoke(controller.resolve, req)).data.reportedDeletionCount,
    1,
  );
  assert.equal(
    (await invoke(controller.resolve, req)).data.reportedDeletionCount,
    1,
  );
  assert.equal(count, 1);
});
test('keeping a report does not increment deletions', async (t) => {
  let writes = 0;
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (f) => f(),
    endSession: async () => {},
  }));
  t.mock.method(Report, 'findById', () => ({
    session: async () => ({
      status: 'pending',
      kind: 'replies',
      target: id,
      author,
      reporter,
      reason: 'Review',
    }),
  }));
  t.mock.method(User, 'updateOne', async () => {
    writes += 1;
  });
  t.mock.method(User, 'findById', () => ({
    select() {
      return this;
    },
    session: async () => ({ reportedDeletionCount: 0 }),
  }));
  t.mock.method(Report, 'updateMany', async () => {});
  t.mock.method(Audit, 'create', async () => []);
  await invoke(controller.resolve, {
    params: { id },
    body: { decision: 'keep' },
    user: { id: reporter },
  });
  assert.equal(writes, 0);
});
test('notification read updates only the authenticated recipient and supplied IDs', async (t) => {
  let match;
  let update;
  t.mock.method(Notification, 'updateMany', async (a, b) => {
    match = a;
    update = b;
  });
  await invoke(controller.mark, {
    body: { ids: [id], state: 'read' },
    user: { id: author },
  });
  assert.equal(match.recipient, author);
  assert.deepEqual(match._id, { $in: [id] });
  assert.ok(update.$set.readAt);
  assert.ok(update.$set.seenAt);
});
test('notifications list populates safe actor fields without email', async (t) => {
  let populatedPath;
  let populatedSelect;
  const mockQuery = {
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    populate(path, select) {
      populatedPath = path;
      populatedSelect = select;
      return this;
    },
    lean: async () => [
      {
        _id: id,
        type: 'reply',
        url: '/movie/1',
        actor: {
          _id: reporter,
          firstName: 'Ali',
          username: 'xerinw1',
          avatar: {
            url: 'https://res.cloudinary.com/demo/image/upload/a.webp',
          },
        },
      },
    ],
  };
  t.mock.method(Notification, 'find', () => mockQuery);
  t.mock.method(Notification, 'countDocuments', async () => 1);
  const res = await invoke(controller.notifications, {
    query: { page: '1' },
    user: { id: author },
  });
  assert.equal(populatedPath, 'actor');
  assert.equal(populatedSelect, 'firstName lastName username avatar.url');
  assert.equal(populatedSelect.includes('email'), false);
  assert.equal(res.data.items[0].actor.username, 'xerinw1');
});
test('notifications list exposes badge award icon, name and giver to the recipient', async (t) => {
  const mockQuery = {
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    populate() {
      return this;
    },
    lean: async () => [
      {
        _id: id,
        type: 'badge',
        url: '/profile?tab=badges',
        actor: {
          _id: reporter,
          firstName: 'Ana',
          username: 'ana_admin',
          avatar: { url: 'https://example.com/ana.webp' },
        },
        badge: {
          key: 'critic',
          awardedAt: new Date('2027-01-02T00:00:00.000Z'),
        },
      },
    ],
  };
  t.mock.method(Notification, 'find', () => mockQuery);
  t.mock.method(Notification, 'countDocuments', async () => 1);
  const res = await invoke(controller.notifications, {
    query: { page: '1' },
    user: { id: author },
  });
  const item = res.data.items[0];
  assert.equal(item.actor.username, 'ana_admin');
  assert.equal(item.badge.key, 'critic');
  assert.equal(item.badge.name.en, 'Critic');
  assert.equal(item.badge.icon, '✍️');
  assert.equal(item.badge.awardedAt.toISOString(), '2027-01-02T00:00:00.000Z');
});
