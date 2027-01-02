const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const policy = require('../utils/listPolicy');
const { validateProfile } = require('../utils/profileValidation');
const List = require('../models/customListModel');
const Follow = require('../models/followModel');
const ListRating = require('../models/customListRatingModel');
const ListComment = require('../models/customListCommentModel');
const Report = require('../models/reportModel');
const social = require('../utils/socialAccess');
const controller = require('../controllers/listController');
const User = require('../models/userModel');

const invoke = (handler, req) =>
  new Promise((resolve, reject) => {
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
test('normalizes handles before enforcing existing validation', () => {
  assert.equal(
    validateProfile('info', { username: '  Adel   Ashraf  ' }).username,
    'adel_ashraf',
  );
  assert.throws(() => validateProfile('info', { username: 'Adel!' }));
  assert.throws(() => validateProfile('info', { username: 'a b '.repeat(20) }));
});
test('private list defaults, media identity, bounded text and untrusted popularity', () => {
  assert.equal(policy.metadata({ name: 'My films' }).audience, 'only_me');
  assert.throws(() => policy.metadata({ name: 'a', audience: 'everyone' }));
  assert.equal(
    policy.entry({ mediaId: 2, mediaType: 'movie', popularity: 100000 })
      .popularity,
    undefined,
  );
  assert.throws(() => policy.entry({ mediaId: 2, mediaType: 'person' }));
  assert.equal(policy.score([{ popularity: 100000 }, { popularity: 0 }]), 50);
});
test('daily rotation is stable, excludes recent lists and uses unique creators', () => {
  const now = new Date('2027-01-02T00:00:00Z');
  const items = Array.from({ length: 10 }, (_, i) => ({
    _id: String(i),
    owner: String(i % 8),
    popularity: i,
    ...(i === 0 ? { lastFeatured: new Date('2027-01-01') } : {}),
  }));
  const picked = policy.pickSpotlight(items, now);
  assert.equal(picked.length, 6);
  assert.deepEqual(picked, policy.pickSpotlight([...items].reverse(), now));
  assert(!picked.includes('0'));
  assert.equal(
    new Set(picked.map((id) => items.find((x) => x._id === id).owner)).size,
    6,
  );
});
test('direct list links respect current visibility and block checks', async (t) => {
  t.mock.method(ListRating, 'aggregate', async () => []);
  t.mock.method(ListRating, 'find', () => ({ lean: async () => [] }));
  const row = {
    _id: '64a000000000000000000001',
    owner: { _id: '64a000000000000000000002' },
    name: 'Private',
    audience: 'only_me',
    entries: [],
  };
  t.mock.method(List, 'findById', () => ({
    populate() {
      return this;
    },
    lean: async () => row,
  }));
  const rel = t.mock.method(social, 'relationship', async () => ({
    self: false,
    blocked: false,
    follows: true,
  }));
  const req = {
    params: { id: row._id },
    query: {},
    viewerId: '64a000000000000000000003',
  };
  await assert.rejects(invoke(controller.detail, req), /unavailable/);
  row.audience = 'followers';
  assert.equal(
    (await invoke(controller.detail, req)).data.list.name,
    'Private',
  );
  rel.mock.mockImplementation(async () => ({
    self: false,
    blocked: true,
    follows: true,
  }));
  await assert.rejects(invoke(controller.detail, req), /unavailable/);
});
test('list cap is checked after taking the account transaction lock', async (t) => {
  const events = [];
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  }));
  t.mock.method(User, 'updateOne', async () => {
    events.push('lock');
    return { matchedCount: 1 };
  });
  t.mock.method(List, 'countDocuments', () => ({
    session: async () => {
      events.push('count');
      return 100;
    },
  }));
  const create = t.mock.method(List, 'create', async () => {
    throw Error('must not create');
  });
  await assert.rejects(
    invoke(controller.create, {
      user: { id: '64a000000000000000000001' },
      body: { name: 'Too many' },
    }),
    /100 lists/,
  );
  assert.deepEqual(events, ['lock', 'count']);
  assert.equal(create.mock.callCount(), 0);
});
test('list ratings are unique per member and bounded to the media scale', () => {
  const indexes = ListRating.schema.indexes();
  assert.ok(
    indexes.some(
      ([fields, options]) =>
        fields.list === 1 && fields.user === 1 && options.unique,
    ),
  );
  assert.equal(
    new ListRating({
      list: '64a000000000000000000001',
      user: '64a000000000000000000002',
      rating: 10,
    }).validateSync(),
    undefined,
  );
  assert.ok(
    new ListRating({
      list: '64a000000000000000000001',
      user: '64a000000000000000000002',
      rating: 11,
    }).validateSync(),
  );
});
test('list ratings cannot be submitted by the creator', async (t) => {
  const listId = '64a000000000000000000001';
  const ownerId = '64a000000000000000000002';
  t.mock.method(List, 'findById', () => ({
    populate() {
      return this;
    },
    lean: async () => ({
      _id: listId,
      owner: { _id: ownerId },
      audience: 'public',
      entries: [],
    }),
  }));
  t.mock.method(social, 'relationship', async () => ({ self: true }));
  const save = t.mock.method(ListRating, 'findOneAndUpdate', async () => {
    throw Error('creator rating must be rejected before persistence');
  });
  await assert.rejects(
    invoke(controller.rate, {
      params: { id: listId },
      body: { rating: 8 },
      user: { id: ownerId },
    }),
    /own list/,
  );
  assert.equal(save.mock.callCount(), 0);
});
test('list comment reports are accepted by the report schema', () => {
  const report = new Report({
    kind: 'list_comments',
    target: '64a000000000000000000001',
    author: '64a000000000000000000002',
    reporter: '64a000000000000000000003',
    reason: 'spam',
  });
  assert.equal(report.validateSync(), undefined);
  assert.ok(ListComment.schema.indexes().some(([fields]) => fields.list === 1));
});
test('following lists include public lists even before their creator adds titles', async (t) => {
  const viewerId = '64a000000000000000000001';
  const ownerId = '64a000000000000000000002';
  let includesEmptyLists = false;
  t.mock.method(social, 'blockedIds', async () => []);
  t.mock.method(Follow, 'find', () => ({
    distinct: async (field) => {
      assert.equal(field, 'following');
      return [ownerId];
    },
  }));
  t.mock.method(List, 'distinct', async (field, filter) => {
    assert.equal(field, 'owner');
    includesEmptyLists = !Object.hasOwn(filter, 'entries.0');
    return [ownerId];
  });
  t.mock.method(User, 'find', () => ({
    select() {
      return this;
    },
    lean: async () => [{ _id: ownerId }],
  }));
  t.mock.method(List, 'find', () => ({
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
        _id: '64a000000000000000000003',
        owner: { _id: ownerId, username: 'friend' },
        name: 'Public watchlist',
        audience: 'public',
        entries: [],
      },
    ],
  }));
  t.mock.method(ListRating, 'aggregate', async () => []);
  t.mock.method(ListRating, 'find', () => ({ lean: async () => [] }));

  const result = await invoke(controller.directory, {
    viewerId,
    query: { scope: 'following', page: '1' },
  });

  assert.equal(includesEmptyLists, true);
  assert.equal(result.data.items[0].name, 'Public watchlist');
  assert.equal(result.data.items[0].count, 0);
});
