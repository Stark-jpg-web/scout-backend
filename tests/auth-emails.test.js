const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const jwt = require('jsonwebtoken');
const User = require('../models/userModel');
const app = require('../app');

test('signup and forgot-password send emails, handle delivery failure, and reset the password', async () => {
  const originals = {
    create: User.create,
    exists: User.exists,
    findOne: User.findOne,
    transport: nodemailer.createTransport,
  };
  const secret = process.env.JWT_SECRET;
  const expiry = process.env.JWT_EXPIRY;
  const resetBase = process.env.CLIENT_RESET_URL;
  process.env.JWT_SECRET = 'test-secret-only';
  process.env.JWT_EXPIRY = '1d';
  process.env.CLIENT_RESET_URL = 'http://localhost:5173/reset-password';
  const messages = [];
  let failDelivery = false;
  const user = new User({ name: '<Scout User>', email: 'test@example.com' });
  let saves = 0;
  user.save = async () => {
    saves += 1;
    return user;
  };
  User.create = async () => user;
  User.exists = async () => null;
  const signupBody = {
    signupTicket: jwt.sign(
      { email: user.email, purpose: 'signup' },
      process.env.JWT_SECRET,
      { expiresIn: '15m' },
    ),
    firstName: 'Scout',
    username: 'scout_tester',
    dateOfBirth: '2001-01-15',
    acceptPrivacy: true,
    password: 'TestPassword123!',
    passwordConfirm: 'TestPassword123!',
  };
  User.findOne = (filter) => ({
    select: async () => {
      if (filter.email) return filter.email === user.email ? user : null;
      return filter.passwordResetToken === user.passwordResetToken &&
        user.passwordResetExpiry > Date.now()
        ? user
        : null;
    },
  });
  nodemailer.createTransport = () => ({
    sendMail: async (mail) => {
      if (failDelivery) throw new Error('Test delivery failure');
      messages.push(mail);
      return { messageId: 'mock' };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/users`;
  const request = (path, body, method = 'POST') =>
    fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  try {
    let res = await request('/signup', signupBody);
    assert.equal(res.status, 201);
    assert.equal(messages[0].subject, 'Welcome to Scout');
    assert.match(messages[0].html, /&lt;Scout User&gt;/);
    assert.match(messages[0].text, /Your Scout account is ready/);
    res = await request('/forgotPassword', { email: user.email });
    assert.equal(res.status, 200);
    const generic = await res.json();
    assert.equal(messages.length, 2);
    assert.match(messages[1].html, /10 minutes/);
    const token = messages[1].text.match(/reset-password\/([a-f0-9]+)/)[1];
    assert.ok(
      messages[1].html.includes(
        `href="http://localhost:5173/reset-password/${token}"`,
      ),
    );
    assert.notEqual(user.passwordResetToken, token);
    res = await request(
      `/resetPassword/${token}`,
      { password: 'NewPassword123!', passwordConfirm: 'NewPassword123!' },
      'PATCH',
    );
    assert.equal(res.status, 200);
    assert.equal(user.password, undefined);
    assert.equal(user.passwordResetToken, undefined);
    res = await request(`/resetPassword/${token}`, {}, 'PATCH');
    assert.equal(res.status, 400);
    res = await request('/forgotPassword', { email: 'missing@example.com' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), generic);
    assert.equal(messages.length, 2);
    failDelivery = true;
    res = await request('/forgotPassword', { email: user.email });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), generic);
    assert.equal(user.passwordResetToken, undefined);
    assert.equal(user.passwordResetExpiry, undefined);
    assert.ok(saves >= 4);
    res = await request('/signup', signupBody);
    assert.equal(res.status, 201);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
    User.create = originals.create;
    User.exists = originals.exists;
    User.findOne = originals.findOne;
    nodemailer.createTransport = originals.transport;
    Object.entries({
      JWT_SECRET: secret,
      JWT_EXPIRY: expiry,
      CLIENT_RESET_URL: resetBase,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});
