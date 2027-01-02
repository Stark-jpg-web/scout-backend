// Run against an isolated local replica set. Never point this script at production.
const assert = require('node:assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../models/userModel');
const Conversation = require('../models/conversationModel');
const Message = require('../models/messageModel');
const Report = require('../models/reportModel');
const Follow = require('../models/followModel');
const Block = require('../models/blockModel');
const Outbox = require('../models/realtimeOutboxModel');

async function main() {
  const uri = process.env.MESSAGING_TEST_DATABASE;
  if (!uri || !/^mongodb:\/\/(127\.0\.0\.1|localhost):/.test(uri))
    throw new Error(
      'Set MESSAGING_TEST_DATABASE to an isolated local replica set.',
    );
  process.env.JWT_SECRET = 'messaging-local-integration-secret';
  delete process.env.ABLY_API_KEY;
  const dbName = `scout_messaging_test_${crypto.randomBytes(8).toString('hex')}`;
  await mongoose.connect(uri, { dbName });
  let server;
  try {
    await Promise.all(
      [User, Conversation, Message, Report, Follow, Block, Outbox].map(
        (model) => model.init(),
      ),
    );
    const people = ['alice', 'bob', 'outsider', 'moderator'].map(
      (username, index) => ({
        _id: new mongoose.Types.ObjectId(),
        firstName: username,
        name: username,
        username,
        email: `${username}@example.com`,
        active: true,
        role: index === 3 ? 'moderator' : 'user',
        sessionVersion: 0,
      }),
    );
    await User.collection.insertMany(people);
    const [alice, bob, outsider, moderator] = people;
    // Load app after configuring the isolated test environment.
    // eslint-disable-next-line global-require
    server = require('../app').listen(0, '127.0.0.1');
    await new Promise((resolve) => {
      server.once('listening', resolve);
    });
    const origin = `http://127.0.0.1:${server.address().port}/api/v1`;
    const request = async (path, user, method = 'GET', body = undefined) => {
      const token =
        user &&
        jwt.sign(
          { id: String(user._id), purpose: 'session', sessionVersion: 0 },
          process.env.JWT_SECRET,
          { expiresIn: '5m' },
        );
      const response = await fetch(origin + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { ...(await response.json()), status: response.status };
    };
    const send = (sender, recipient, clientId, text = 'A private message') =>
      request('/messaging/send', sender, 'POST', {
        recipient: String(recipient._id),
        clientId,
        text,
      });
    assert.equal((await request('/messaging/inbox')).status, 401);
    const first = await send(alice, bob, 'initial-retry-key');
    assert.equal(first.status, 200, JSON.stringify(first));
    const id = first.data.thread._id;
    assert.equal(first.data.thread.status, 'pending');
    assert.equal(
      (await request(`/messaging/${id}/messages`, outsider)).status,
      404,
    );
    const duplicates = await Promise.all(
      Array.from({ length: 4 }, () => send(alice, bob, 'initial-retry-key')),
    );
    assert.ok(
      duplicates.every((r) => r.status === 200),
      JSON.stringify(duplicates),
    );
    assert.equal(await Message.countDocuments({ conversation: id }), 1);
    assert.equal(
      (await send(alice, bob, 'initial-retry-key', 'Changed body')).status,
      409,
    );
    assert.equal((await send(alice, bob, 'another-pending-key')).status, 403);
    const inbox = await request('/messaging/inbox', bob);
    assert.equal(inbox.data.unread, 1);
    assert.equal(inbox.data.arrival._id, id);
    assert.equal(
      (
        await request(`/messaging/${id}/decision`, alice, 'POST', {
          decision: 'accept',
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await request(`/messaging/${id}/decision`, bob, 'POST', {
          decision: 'accept',
        })
      ).status,
      200,
    );
    const concurrent = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        send(i % 2 ? bob : alice, i % 2 ? alice : bob, `parallel-message-${i}`),
      ),
    );
    assert.ok(
      concurrent.every((r) => r.status === 200),
      JSON.stringify(concurrent),
    );
    const messages = await Message.find({ conversation: id })
      .sort('seq')
      .lean();
    assert.deepEqual(
      messages.map((m) => m.seq),
      [1, 2, 3, 4, 5, 6, 7],
    );
    const race = await Promise.all([
      request(`/messaging/${id}/receipt`, bob, 'POST', {
        kind: 'read',
        seq: 7,
      }),
      request(`/messaging/${id}/receipt`, bob, 'POST', {
        kind: 'read',
        seq: 3,
      }),
      send(alice, bob, 'racing-new-message'),
    ]);
    assert.ok(
      race.every((r) => r.status === 200),
      JSON.stringify(race),
    );
    const thread = await Conversation.findById(id).lean();
    assert.equal(thread.readThrough[String(bob._id)], 7);
    assert.equal(
      thread.unread[String(bob._id)],
      await Message.countDocuments({
        conversation: id,
        sender: alice._id,
        seq: { $gt: 7 },
      }),
    );
    assert.equal(
      (await request(`/community/locate/messages/${messages[0]._id}`)).status,
      404,
    );
    const reportPath = `/community/reports/messages/${messages[0]._id}`;
    assert.equal(
      (await request(reportPath, outsider, 'POST', { reason: 'Outsider' }))
        .status,
      404,
    );
    assert.equal(
      (
        await request(reportPath, bob, 'POST', {
          reason: 'Review this message',
        })
      ).status,
      201,
    );
    assert.equal((await request('/community/reports', outsider)).status, 403);
    const queue = await request('/community/reports', moderator);
    assert.equal(queue.data.reports[0].content, 'A private message');
    assert.equal(
      (
        await request(
          `/community/reports/${queue.data.reports[0]._id}`,
          moderator,
          'PATCH',
          { decision: 'delete' },
        )
      ).status,
      200,
    );
    assert.equal((await Message.findById(messages[0]._id)).body, '[removed]');
    assert.equal(
      (await User.findById(alice._id).select('+reportedDeletionCount'))
        .reportedDeletionCount || 0,
      0,
    );
    assert.equal(
      (await request(`/social/${alice._id}/block`, bob, 'POST')).status,
      200,
    );
    assert.equal((await send(alice, bob, 'after-block-key')).status, 403);
    assert.equal(
      (await request(`/messaging/${id}/messages`, alice)).data.blocked,
      true,
    );
    await request(`/social/${alice._id}/unblock`, bob, 'POST');
    await User.updateOne(
      { _id: bob._id },
      { $set: { 'preferences.messagesFrom': 'nobody' } },
    );
    assert.equal((await send(alice, bob, 'privacy-change-key')).status, 403);
    await Follow.create([
      { follower: alice._id, following: outsider._id, status: 'accepted' },
      { follower: outsider._id, following: alice._id, status: 'accepted' },
    ]);
    assert.equal(
      (await send(alice, outsider, 'mutual-follow-key')).data.thread.status,
      'accepted',
    );
    console.log(
      'PASS local replica set: authentication, concurrent retry deduplication, request approval, ordered concurrent sends, receipt races, report authorization/removal, unchanged comment counts, blocks, privacy changes, mutual follows and offline history.',
    );
  } finally {
    if (server)
      await new Promise((resolve) => {
        server.close(resolve);
      });
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
