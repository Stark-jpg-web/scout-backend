const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  handles,
  resolveMentions,
  alertMentions,
} = require('../utils/mentions');
const User = require('../models/userModel');
const Block = require('../models/blockModel');
const Notification = require('../models/notificationModel');

test('mention parsing is bounded, case-insensitive and excludes emails', () => {
  assert.deepEqual(
    handles('Hi @Alex @alex, مرحبا @stark; email@somebody.com @ab'),
    ['alex', 'stark'],
  );
  assert.equal(
    handles(Array.from({ length: 20 }, (_, i) => `@user_${i}`).join(' '))
      .length,
    10,
  );
});
test('resolution excludes blocks and prevents reassignment of a stored handle', async (t) => {
  t.mock.method(User, 'find', () => ({
    select() {
      return this;
    },
    session() {
      return this;
    },
    lean: async () => [
      { _id: 'one', username: 'alex' },
      { _id: 'two', username: 'stark' },
      { _id: 'new', username: 'other' },
    ],
  }));
  t.mock.method(Block, 'find', () => ({
    session() {
      return this;
    },
    lean: async () => [{ blocker: 'actor', blocked: 'two' }],
  }));
  assert.deepEqual(
    await resolveMentions('@alex @stark @other', 'actor', [
      { username: 'other', user: 'old' },
    ]),
    [{ username: 'alex', user: 'one' }],
  );
});
test('root and target plus mention notifications share one key per recipient', async (t) => {
  t.mock.method(Block, 'exists', () => ({ session: async () => false }));
  const notifications = [];
  t.mock.method(Notification, 'updateOne', async (filter, update) => {
    notifications.push([filter, update.$setOnInsert.type]);
  });
  await alertMentions({
    mentions: [{ user: 'b' }, { user: 'd' }, { user: 'c' }],
    root: { _id: 'root', mediaType: 'movie', mediaId: 1, user: 'a' },
    doc: { _id: 'new-reply' },
    actor: 'c',
    reply: true,
    target: 'b',
  });
  assert.deepEqual(
    notifications.map(([filter, type]) => [filter.recipient, filter.key, type]),
    [
      ['a', 'reply:new-reply', 'reply'],
      ['b', 'reply:new-reply', 'reply'],
      ['d', 'reply:new-reply', 'mention'],
    ],
  );
});
