const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const Notification = require('../models/notificationModel');
const User = require('../models/userModel');
const Audit = require('../models/adminAuditModel');
const admin = require('../controllers/adminController');

const adminId = '64a000000000000000000011';
const targetId = '64a000000000000000000012';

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

function badgeReq(action = 'grant', body = {}) {
  return {
    params: { id: targetId },
    user: {
      id: adminId,
      role: 'owner',
      username: 'ana_admin',
      firstName: 'Ana',
      name: 'ana_admin',
    },
    body: { badge: 'critic', action, reason: 'Test award', ...body },
  };
}

function mockEmail(t, { fail = false } = {}) {
  const saved = {
    transport: nodemailer.createTransport,
    provider: process.env.EMAIL_PROVIDER,
    host: process.env.SMTP_HOST,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    env: process.env.NODE_ENV,
  };
  const outbox = [];
  process.env.EMAIL_PROVIDER = 'smtp';
  process.env.SMTP_HOST = 'smtp.test';
  process.env.SMTP_USER = 'user';
  process.env.SMTP_PASS = 'pass';
  if (process.env.NODE_ENV === 'production') process.env.NODE_ENV = 'test';
  nodemailer.createTransport = () => ({
    sendMail: async (mail) => {
      if (fail) throw new Error('Mail unavailable');
      outbox.push(mail);
      return { messageId: 'badge-test' };
    },
  });
  t.after(() => {
    nodemailer.createTransport = saved.transport;
    [
      ['EMAIL_PROVIDER', saved.provider],
      ['SMTP_HOST', saved.host],
      ['SMTP_USER', saved.user],
      ['SMTP_PASS', saved.pass],
      ['NODE_ENV', saved.env],
    ].forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });
  return outbox;
}

function badgeTarget(overrides = {}) {
  return {
    _id: targetId,
    role: 'user',
    username: 'reader_one',
    name: 'reader_one',
    firstName: 'Reader',
    email: 'reader@example.com',
    preferences: { language: 'en' },
    badges: [],
    equippedBadge: null,
    async save() {
      return this;
    },
    ...overrides,
  };
}

test('granting a new badge creates an in-app award and sends a badge email with the giver', async (t) => {
  assert.ok(Notification.schema.path('type').enumValues.includes('badge'));
  const target = badgeTarget();
  const outbox = mockEmail(t);
  t.mock.method(User, 'findOne', () => ({ select: async () => target }));
  t.mock.method(Audit, 'create', async () => []);
  const writes = [];
  t.mock.method(Notification, 'updateOne', async (filter, update, options) => {
    writes.push({ filter, update, options });
  });

  const res = await invoke(admin.updateBadge, badgeReq());

  assert.equal(target.badges.length, 1);
  assert.equal(target.badges[0].key, 'critic');
  assert.equal(target.equippedBadge, 'critic');
  assert.equal(writes.length, 1);
  const [write] = writes;
  assert.equal(write.filter.recipient, targetId);
  assert.equal(
    write.filter.key,
    `badge:critic:${target.badges[0].awardedAt.getTime()}`,
  );
  assert.equal(write.update.$setOnInsert.type, 'badge');
  assert.equal(write.update.$setOnInsert.actor, adminId);
  assert.equal(write.update.$setOnInsert.url, '/profile?tab=badges');
  assert.equal(write.update.$setOnInsert.badge.key, 'critic');
  assert.equal(write.options.upsert, true);

  assert.equal(outbox.length, 1);
  const mail = outbox[0];
  assert.equal(mail.to, target.email);
  assert.match(mail.subject, /Critic/);
  assert.match(mail.text, /@ana_admin/);
  assert.match(mail.text, /Critic/);
  assert.match(mail.html, /profile\?tab=badges/);
  assert.match(mail.html, /@ana_admin/);
  assert.equal(res.data.badge.key, 'critic');
});

test('repeated grants and revocations do not send duplicate badge notifications or emails', async (t) => {
  const target = badgeTarget({
    badges: [{ key: 'critic', awardedAt: new Date() }],
    equippedBadge: 'critic',
  });
  const outbox = mockEmail(t);
  let writes = 0;
  t.mock.method(User, 'findOne', () => ({ select: async () => target }));
  t.mock.method(User, 'findByIdAndUpdate', async () => ({
    badges: [],
    equippedBadge: null,
  }));
  t.mock.method(Audit, 'create', async () => []);
  t.mock.method(Notification, 'updateOne', async () => {
    writes += 1;
  });

  await invoke(admin.updateBadge, badgeReq('grant'));
  await invoke(admin.updateBadge, badgeReq('revoke'));

  assert.equal(writes, 0);
  assert.equal(outbox.length, 0);
});

test('a badge email delivery failure does not fail the admin grant', async (t) => {
  const target = badgeTarget();
  mockEmail(t, { fail: true });
  t.mock.method(User, 'findOne', () => ({ select: async () => target }));
  t.mock.method(Audit, 'create', async () => []);
  const writes = [];
  t.mock.method(Notification, 'updateOne', async (filter, update) => {
    writes.push({ filter, update });
  });

  const res = await invoke(admin.updateBadge, badgeReq());

  assert.equal(res.data.badge.key, 'critic');
  assert.equal(writes.length, 1);
  assert.equal(target.badges.length, 1);
});
