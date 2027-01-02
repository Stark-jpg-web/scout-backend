const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/userModel');
const Block = require('../models/blockModel');
const community = require('../controllers/communityController');
const realtime = require('../utils/ablyRealtime');
const { contactMode, validateMessage } = require('../utils/messagingPolicy');
const { validateProfile } = require('../utils/profileValidation');
const Outbox = require('../models/realtimeOutboxModel');
const Conversation = require('../models/conversationModel');
const Message = require('../models/messageModel');
const Report = require('../models/reportModel');
const c = require('../controllers/messagingController');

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
test('messaging defaults to requests and respects mutual-only and nobody settings', () => {
  assert.equal(contactMode({}, false), 'pending');
  assert.equal(contactMode({}, true), 'accepted');
  assert.throws(() => contactMode({ messagesFrom: 'mutual' }, false));
  assert.throws(() => contactMode({ messagesFrom: 'nobody' }, true));
  assert.deepEqual(validateProfile('preferences', { messagesFrom: 'mutual' }), {
    messagesFrom: 'mutual',
  });
  assert.throws(() =>
    validateProfile('preferences', { messagesFrom: 'invalid' }),
  );
  assert.equal(
    validateMessage({ text: ' hello ', clientId: 'abcdefgh' }).body,
    'hello',
  );
  assert.throws(() => validateMessage({ text: ' ', clientId: 'abcdefgh' }));
  assert.throws(() =>
    validateMessage({ text: 'hello', clientId: { $ne: null } }),
  );
});
test('browser tokens are short-lived and subscribe-only for the authenticated inbox', (t) => {
  const saved = process.env.ABLY_API_KEY;
  t.after(() => {
    if (saved === undefined) delete process.env.ABLY_API_KEY;
    else process.env.ABLY_API_KEY = saved;
  });
  delete process.env.ABLY_API_KEY;
  assert.throws(() => realtime.connection('one'), /configuration/);
  process.env.ABLY_API_KEY = 'example.key:test-secret';
  const response = realtime.connection('one');
  const claims = jwt.verify(response.token, 'test-secret', {
    algorithms: ['HS256'],
  });
  assert.equal(claims['x-ably-clientId'], 'one');
  assert.deepEqual(JSON.parse(claims['x-ably-capability']), {
    'scout:inbox:one': ['subscribe'],
  });
  assert.equal(claims.exp - claims.iat, 300);
  assert.equal(response.token.includes('test-secret'), false);
});
test('provider failure keeps durable receipts and publishes no message content', async (t) => {
  const saved = process.env.ABLY_API_KEY;
  t.after(() => {
    if (saved === undefined) delete process.env.ABLY_API_KEY;
    else process.env.ABLY_API_KEY = saved;
  });
  process.env.ABLY_API_KEY = 'example.key:test-secret';
  t.mock.method(Outbox, 'find', () => ({
    select() {
      return this;
    },
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => [{ _id: 'job' }],
  }));
  const updates = t.mock.method(Outbox, 'updateMany', async () => ({}));
  const deletions = t.mock.method(Outbox, 'deleteMany', async () => ({}));
  let published;
  t.mock.method(global, 'fetch', async (url, options) => {
    published = JSON.parse(options.body);
    return { ok: false };
  });
  assert.equal(await realtime.flush('one'), false);
  assert.deepEqual(published, { name: 'inbox.changed', data: '{}' });
  assert.equal(deletions.mock.callCount(), 0);
  assert.equal(updates.mock.callCount(), 2);
});
test('history enforces membership before loading any private messages', async (t) => {
  let filter;
  t.mock.method(Conversation, 'findOne', (value) => {
    filter = value;
    return {
      session() {
        return this;
      },
      lean: async () => null,
    };
  });
  const read = t.mock.method(Message, 'find', () => {
    throw new Error('Private data queried');
  });
  await assert.rejects(
    invoke(c.history, {
      params: { id: '64a000000000000000000001' },
      user: { id: 'outsider' },
      query: {},
    }),
    /unavailable/,
  );
  assert.equal(filter.participants, 'outsider');
  assert.equal(read.mock.callCount(), 0);
});

const actor = '64a000000000000000000001';
const peer = '64a000000000000000000002';
const threadId = '64a000000000000000000003';
const query = (value) => ({
  session() {
    return this;
  },
  select() {
    return this;
  },
  lean: async () => value,
  then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
});
function session(t) {
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (task) => task(),
    endSession: async () => {},
  }));
}
test('retried sends return the saved message without creating another message or event', async (t) => {
  session(t);
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(Block, 'exists', () => query(false));
  t.mock.method(Message, 'findOne', () =>
    query({ _id: actor, conversation: threadId, body: 'Saved text' }),
  );
  t.mock.method(Conversation, 'findOne', () =>
    query({ _id: threadId, participants: [actor, peer] }),
  );
  const create = t.mock.method(Message, 'create', async () => {
    throw new Error('Unexpected create');
  });
  const enqueue = t.mock.method(realtime, 'enqueue', async () => {});
  t.mock.method(realtime, 'flush', async () => false);
  const req = {
    user: { id: actor },
    body: { recipient: peer, text: 'Saved text', clientId: 'saved-retry-id' },
  };
  assert.equal((await invoke(c.send, req)).data.message._id, actor);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(enqueue.mock.callCount(), 0);
  await assert.rejects(
    invoke(c.send, { ...req, body: { ...req.body, text: 'Different text' } }),
    /retry ID/,
  );
});
test('blocks reject sends before reading or creating message data', async (t) => {
  session(t);
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(Block, 'exists', () => query(true));
  const read = t.mock.method(Message, 'findOne', () => {
    throw new Error('Unexpected read');
  });
  await assert.rejects(
    invoke(c.send, {
      user: { id: actor },
      body: { recipient: peer, text: 'Hello', clientId: 'blocked-retry-id' },
    }),
    /unavailable/,
  );
  assert.equal(read.mock.callCount(), 0);
});
test('receipt updates use monotonic cursors and preserve unread newer messages', async (t) => {
  session(t);
  t.mock.method(Conversation, 'findOne', () =>
    query({
      _id: threadId,
      participants: [actor, peer],
      lastSeq: 10,
      readThrough: { [actor]: 4 },
    }),
  );
  t.mock.method(Message, 'countDocuments', (filter) => {
    assert.deepEqual(filter.seq, { $gt: 7 });
    return query(2);
  });
  let update;
  t.mock.method(Conversation, 'updateOne', async (_, value) => {
    update = value;
  });
  t.mock.method(realtime, 'enqueue', async () => {});
  t.mock.method(realtime, 'flush', async () => true);
  await invoke(c.receipt, {
    params: { id: threadId },
    user: { id: actor },
    body: { kind: 'read', seq: 7 },
  });
  assert.deepEqual(update.$max, {
    [`deliveredThrough.${actor}`]: 7,
    [`readThrough.${actor}`]: 7,
  });
  assert.equal(update.$set[`unread.${actor}`], 2);
  await assert.rejects(
    invoke(c.receipt, {
      params: { id: threadId },
      user: { id: actor },
      body: { kind: 'read', seq: 11 },
    }),
    /cursor/,
  );
});
test('private messages cannot be accessed through the public comment locator', async (t) => {
  const find = t.mock.method(Message, 'findById', () => {
    throw new Error('Private data accessed');
  });
  await assert.rejects(
    invoke(community.locate, {
      params: { kind: 'messages', id: actor },
    }),
    /unavailable/,
  );
  assert.equal(find.mock.callCount(), 0);
});

test('case variations of an ObjectId cannot bypass the self-message check', async () => {
  const id = 'abcdef000000000000000001';
  await assert.rejects(
    invoke(c.send, {
      user: { id },
      body: {
        recipient: id.toUpperCase(),
        text: 'Hello',
        clientId: 'self-message-retry',
      },
    }),
    /Invalid recipient/,
  );
});

test('transactional outbox inserts use the installed Mongoose multi-document create path', async (t) => {
  let running = 0;
  let peak = 0;
  t.mock.method(Outbox.collection, 'insertOne', async (doc) => {
    running += 1;
    peak = Math.max(peak, running);
    await Promise.resolve();
    running -= 1;
    return { acknowledged: true, insertedId: doc._id };
  });
  const rows = await realtime.enqueue([actor, peer], { id: 'test-session' });
  assert.equal(rows.length, 2);
  assert.equal(peak, 1);
});

test('structured private-message reports require membership and store the shared category fields', async (t) => {
  t.mock.method(Message, 'findById', () =>
    query({ _id: threadId, conversation: threadId, sender: peer }),
  );
  let member = false;
  t.mock.method(Conversation, 'exists', async () => member);
  let stored;
  t.mock.method(Report, 'findOneAndUpdate', async (filter, update) => {
    stored = { filter, update };
    return { _id: threadId };
  });
  t.mock.method(User, 'find', () => ({
    select() {
      return this;
    },
    lean: async () => [],
  }));
  const request = {
    user: { id: actor },
    params: { kind: 'messages', id: threadId },
    body: { category: 'harassment', details: 'Unwanted messages' },
  };
  await assert.rejects(invoke(community.report, request), /unavailable/);
  assert.equal(stored, undefined);
  member = true;
  assert.equal((await invoke(community.report, request)).status, 'success');
  assert.equal(stored.update.$setOnInsert.category, 'harassment');
  assert.equal(stored.update.$setOnInsert.details, 'Unwanted messages');
  assert.equal(stored.filter.kind, 'messages');
  await assert.rejects(
    invoke(community.report, {
      ...request,
      body: { category: 'impersonation' },
    }),
    /valid report/,
  );
});
