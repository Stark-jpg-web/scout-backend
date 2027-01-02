const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const User = require('../models/userModel');
const AccountAccess = require('../models/accountAccessModel');
const app = require('../app');

test('mailbox proof gates account lookup and signup, preserves profiles and rejects replay', async () => {
  const originals = {
    create: AccountAccess.create,
    consume: AccountAccess.findOneAndDelete,
    remove: AccountAccess.deleteOne,
    exists: User.exists,
    findOne: User.findOne,
    userCreate: User.create,
    transport: nodemailer.createTransport,
  };
  const oldSecret = process.env.JWT_SECRET;
  const oldExpiry = process.env.JWT_EXPIRY;
  process.env.JWT_SECRET = 'test-access-secret';
  process.env.JWT_EXPIRY = '1d';
  const records = new Map();
  const mails = [];
  let lookupCalls = 0;
  let registered = false;
  let createdUser;
  AccountAccess.create = async (record) => {
    records.set(record.tokenHash, record);
    return { ...record, _id: record.tokenHash };
  };
  AccountAccess.findOneAndDelete = async (query) => {
    const record = records.get(query.tokenHash);
    if (!record || record.expiresAt <= query.expiresAt.$gt) return null;
    records.delete(query.tokenHash);
    return record;
  };
  AccountAccess.deleteOne = async (query) => records.delete(query._id);
  User.exists = async (query) => {
    lookupCalls += 1;
    return query.email && registered ? { _id: 'existing' } : null;
  };
  User.findOne = (query) => {
    lookupCalls += 1;
    const found =
      query.email && registered
        ? {
            _id: '64a000000000000000000001',
            email: query.email,
            username: 'alex_reader',
            sessionVersion: 0,
            active: true,
            emailVerifiedAt: new Date(),
            save: async () => {},
          }
        : null;
    return {
      select: async () => found,
    };
  };
  User.create = async (data) => {
    createdUser = data;
    return { ...data, _id: '64a000000000000000000001' };
  };
  nodemailer.createTransport = () => ({
    sendMail: async (mail) => {
      mails.push(mail);
      return { messageId: 'mock' };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/users`;
  const post = (path, body) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const profile = {
    firstName: 'Alex',
    lastName: 'Reader',
    username: 'alex_reader',
    dateOfBirth: '2002-01-15',
    password: 'LongPassword123!',
    passwordConfirm: 'LongPassword123!',
    acceptPrivacy: true,
  };
  const takeToken = () => mails.at(-1).text.match(/#token=([a-f0-9]{64})/)[1];
  try {
    let response = await post('/access', { email: '  Reader@Example.com ' });
    assert.equal(response.status, 202);
    const generic = await response.json();
    assert.equal(lookupCalls, 0);
    const token = takeToken();
    assert.ok(
      records.has(crypto.createHash('sha256').update(token).digest('hex')),
    );
    assert.ok(!records.has(token));
    response = await post('/access/verify', { token: '0'.repeat(64) });
    assert.equal(response.status, 400);
    assert.equal(lookupCalls, 0);
    response = await post('/access/verify', { token });
    const verified = (await response.json()).data;
    assert.equal(verified.email, 'reader@example.com');
    assert.equal(verified.next, 'signup');
    assert.equal(
      jwt.verify(verified.signupTicket, process.env.JWT_SECRET).purpose,
      'signup',
    );
    response = await post('/access/verify', { token });
    assert.equal(response.status, 400);
    response = await post('/signup', {
      ...profile,
      email: 'unverified@example.com',
    });
    assert.equal(response.status, 401);
    response = await post('/signup', {
      ...profile,
      signupTicket: verified.signupTicket,
      dateOfBirth: '2025-02-30',
    });
    assert.equal(response.status, 400);
    response = await post('/signup', {
      ...profile,
      signupTicket: verified.signupTicket,
      email: 'tampered@example.com',
      role: 'admin',
    });
    assert.equal(response.status, 201);
    assert.equal(createdUser.email, 'reader@example.com');
    assert.equal(createdUser.username, 'alex_reader');
    assert.equal(createdUser.dateOfBirth, '2002-01-15');
    assert.equal(createdUser.firstName, 'Alex');
    assert.equal(createdUser.lastName, 'Reader');
    assert.equal(createdUser.role, undefined);
    assert.ok(createdUser.emailVerifiedAt instanceof Date);
    assert.match(response.headers.get('set-cookie'), /HttpOnly/);
    const denied = await fetch(`${base}/me`, {
      headers: { Authorization: `Bearer ${verified.signupTicket}` },
    });
    assert.equal(denied.status, 401);
    registered = true;
    response = await post('/access', { email: 'reader@example.com' });
    assert.deepEqual(await response.json(), generic);
    response = await post('/access/verify', { token: takeToken() });
    const existingBody = await response.json();
    const existing = existingBody.data;
    assert.equal(existing.next, 'authenticated');
    assert.equal(existing.signupTicket, undefined);
    assert.ok(existingBody.token);
    assert.match(response.headers.get('set-cookie'), /HttpOnly/);
    assert.equal(existing.user.password, undefined);
    registered = false;
    await post('/access', { email: 'reader@example.com' });
    const expired = takeToken();
    records.get(
      crypto.createHash('sha256').update(expired).digest('hex'),
    ).expiresAt = new Date(0);
    response = await post('/access/verify', { token: expired });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
    AccountAccess.create = originals.create;
    AccountAccess.findOneAndDelete = originals.consume;
    AccountAccess.deleteOne = originals.remove;
    User.exists = originals.exists;
    User.findOne = originals.findOne;
    User.create = originals.userCreate;
    nodemailer.createTransport = originals.transport;
    if (oldSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = oldSecret;
    if (oldExpiry === undefined) delete process.env.JWT_EXPIRY;
    else process.env.JWT_EXPIRY = oldExpiry;
  }
});

test('profile schema validates age and supports legacy accounts without profile fields', async () => {
  const legacy = new User({
    name: 'Legacy User',
    email: 'legacy@example.com',
    password: 'Password123!',
    passwordConfirm: 'Password123!',
  });
  await legacy.validate();
  legacy.age = 2.5;
  await assert.rejects(legacy.validate(), (error) => Boolean(error.errors.age));
  legacy.age = 121;
  await assert.rejects(legacy.validate(), (error) => Boolean(error.errors.age));
  legacy.age = 25;
  legacy.username = 'Bad Name';
  await assert.rejects(legacy.validate(), (error) =>
    Boolean(error.errors.username),
  );
  legacy.username = 'good_name';
  await legacy.validate();
  assert.ok(
    User.schema
      .indexes()
      .some(
        ([keys, options]) => keys.username && options.unique && options.sparse,
      ),
  );
});
