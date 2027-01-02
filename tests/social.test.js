const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Library = require('../models/libraryModel');
const Follow = require('../models/followModel');
const Block = require('../models/blockModel');
const User = require('../models/userModel');
const Notification = require('../models/notificationModel');
const social = require('../controllers/socialController');
const { canView, relationship } = require('../utils/socialAccess');

const actor = '64a000000000000000000001';
const owner = '64a000000000000000000002';
const chain = (value) => ({
  session() {
    return this;
  },
  select() {
    return this;
  },
  lean: async () => value,
  then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
});
const invoke = (fn, req) =>
  new Promise((resolve, reject) => {
    fn(req, { json: resolve }, reject);
  });
test('audiences require mutual friends and respect approved followers and blocks', async () => {
  assert.equal(canView('friends', { follows: true }), false);
  assert.equal(canView('friends', { friends: true }), true);
  assert.equal(canView('friends', { friends: true, blocked: true }), false);
  assert.equal(canView('followers', { follows: false }), false);
  assert.equal(canView('followers', { follows: true }), true);
  assert.equal(canView('public', { blocked: true }), false);
  assert.equal(canView('only_me', { self: true }), true);
  assert.equal((await relationship(undefined, undefined)).self, false);
});
['everyone', 'approval'].forEach((mode) => {
  test(`follow mode ${mode} and duplicate submission`, async (t) => {
    let edge;
    let notices = 0;
    t.mock.method(mongoose, 'startSession', async () => ({
      withTransaction: async (fn) => fn(),
      endSession: async () => {},
    }));
    t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
    t.mock.method(User, 'findById', () =>
      chain({ preferences: { followMode: mode } }),
    );
    t.mock.method(Block, 'exists', () => chain(false));
    t.mock.method(Follow, 'findOne', () => chain(edge));
    t.mock.method(Follow, 'create', async (docs) => {
      edge = { ...docs[0], _id: actor };
      return [edge];
    });
    t.mock.method(Notification, 'updateOne', async () => {
      notices += 1;
    });
    const request = {
      params: { id: owner, action: 'follow' },
      user: { id: actor },
    };
    const first = await invoke(social.manage, request);
    const second = await invoke(social.manage, request);
    assert.equal(
      first.data.status,
      mode === 'approval' ? 'pending' : 'accepted',
    );
    assert.equal(second.data.status, first.data.status);
    assert.equal(notices, 1);
  });
});
test('blocking removes both directions and notifications in a transaction', async (t) => {
  let deletion;
  let block;
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  }));
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(User, 'findById', () => chain({ preferences: {} }));
  t.mock.method(Block, 'updateOne', async (f) => {
    block = f;
  });
  t.mock.method(Follow, 'deleteMany', (f) => {
    deletion = f;
    return chain({});
  });
  t.mock.method(Notification, 'deleteMany', () => chain({}));
  const result = await invoke(social.manage, {
    params: { id: owner, action: 'block' },
    user: { id: actor },
  });
  assert.equal(result.data.status, 'blocked');
  assert.deepEqual(block, { blocker: actor, blocked: owner });
  assert.equal(deletion.$or.length, 2);
});
test('self follow is rejected before database work', async () => {
  await assert.rejects(
    invoke(social.manage, {
      params: { id: actor, action: 'follow' },
      user: { id: actor },
    }),
    /Invalid relationship/,
  );
});
test('blocked users cannot create a follow', async (t) => {
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  }));
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(User, 'findById', () => chain({ preferences: {} }));
  t.mock.method(Block, 'exists', () => chain(true));
  await assert.rejects(
    invoke(social.manage, {
      params: { id: owner, action: 'follow' },
      user: { id: actor },
    }),
    /unavailable/,
  );
});
test('unblock removes only the block without restoring follows', async (t) => {
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  }));
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(User, 'findById', () => chain({ preferences: {} }));
  let deleted;
  t.mock.method(Block, 'deleteOne', (filter) => {
    deleted = filter;
    return chain({});
  });
  await invoke(social.manage, {
    params: { id: owner, action: 'unblock' },
    user: { id: actor },
  });
  assert.deepEqual(deleted, { blocker: actor, blocked: owner });
});
test('private relationship lists are rejected before retrieving edges', async (t) => {
  t.mock.method(User, 'findById', () =>
    chain({ preferences: { followersPrivacy: 'only_me' } }),
  );
  await assert.rejects(
    invoke(social.list, {
      params: { id: owner, kind: 'followers' },
      query: {},
    }),
    /private/,
  );
});
test('legacy friends collections stay private for an unrelated guest', async (t) => {
  t.mock.method(User, 'findOne', () =>
    chain({ _id: owner, preferences: { favoritesPrivacy: 'friends' } }),
  );
  await assert.rejects(
    invoke(social.collection, {
      params: { username: 'reader', kind: 'favorites' },
      query: {},
    }),
    /private/,
  );
});
test('collection preview is limited to six and identifies its owner', async (t) => {
  t.mock.method(User, 'findOne', () =>
    chain({
      _id: owner,
      username: 'reader',
      firstName: 'Reader',
      preferences: { favoritesPrivacy: 'public' },
    }),
  );
  let limit;
  t.mock.method(Library, 'find', () => ({
    select() {
      return this;
    },
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit(n) {
      limit = n;
      return this;
    },
    lean: async () =>
      Array.from({ length: 7 }, (_, i) => ({
        mediaId: i,
        mediaType: 'movie',
        title: `Film ${i}`,
      })),
  }));
  const result = await invoke(social.collection, {
    params: { username: 'reader', kind: 'favorites' },
    query: { limit: '6' },
  });
  assert.equal(result.data.items.length, 6);
  assert.equal(limit, 7);
  assert.equal(result.data.hasMore, true);
  assert.equal(result.data.owner.username, 'reader');
});
