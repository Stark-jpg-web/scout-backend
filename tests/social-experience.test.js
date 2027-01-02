const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const policy = require('../utils/listPolicy');
const { validateProfile } = require('../utils/profileValidation');
const List = require('../models/customListModel');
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
