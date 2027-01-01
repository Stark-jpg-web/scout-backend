/* eslint-disable no-await-in-loop, no-restricted-syntax, no-promise-executor-return, default-param-last -- Exercise actual concurrent transactions in an isolated disposable database. */
require('../utils/loadEnvironment');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const User = require('../models/userModel');
const Campaign = require('../models/badgeCampaignModel');
const Sequence = require('../models/emailSequenceModel');
const Delivery = require('../models/emailDeliveryModel');
const Audit = require('../models/adminAuditModel');
const Library = require('../models/libraryModel');
const Review = require('../models/reviewModel');
const Reply = require('../models/replyModel');
const { awardEarlyBird } = require('../utils/badgeAwards');
const rotate = require('../utils/rotatingEmail');
const purge = require('../utils/purgeAccounts');
const app = require('../app');

const dbName = `scout_verification_${crypto.randomBytes(8).toString('hex')}`;
let server;
const originalTransport = nodemailer.createTransport;
async function main() {
  const uri = process.env.DATABASE.replace(
    '<DB_PASSWORD>',
    process.env.DATABASE_PASSWORD || '',
  );
  await mongoose.connect(uri, {
    dbName,
    maxPoolSize: 8,
    serverSelectionTimeoutMS: 10000,
  });
  assert.equal(mongoose.connection.name, dbName);
  await Promise.all(
    [User, Campaign, Sequence, Delivery, Audit, Library, Review, Reply].map(
      (model) => model.init(),
    ),
  );
  const password = `Test-${crypto.randomBytes(16).toString('hex')}!`;
  const hash = await bcrypt.hash(password, 12);
  const old = new Date(Date.now() - 86400000);
  const fixtures = ['owner', 'admin', 'user', 'user'].map((role, index) => ({
    _id: new mongoose.Types.ObjectId(),
    name: `member_${index}`,
    username: `member_${index}`,
    firstName: 'Test',
    email: `member${index}@example.com`,
    role,
    password: hash,
    emailVerifiedAt: old,
    createdAt: old,
    active: true,
    badges: [],
    sessionVersion: 0,
    __v: 0,
  }));
  await User.collection.insertMany(fixtures);
  await Campaign.create({
    _id: 'early-bird',
    startsAt: new Date(),
    awardedCount: 0,
  });
  const newUsers = Array.from({ length: 54 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    name: `new_${index}`,
    username: `new_${index}`,
    email: `new${index}@example.com`,
    password: hash,
    role: 'user',
    emailVerifiedAt: new Date(),
    createdAt: new Date(),
    badges: [],
  }));
  await User.collection.insertMany(newUsers);
  // Parallel batches generate write conflicts and exercise the driver's transaction retries.
  for (let offset = 0; offset < newUsers.length; offset += 6)
    await Promise.all(
      newUsers
        .slice(offset, offset + 6)
        .map((user) => awardEarlyBird(user._id)),
    );
  await Promise.all(
    newUsers.slice(0, 6).map((user) => awardEarlyBird(user._id)),
  );
  await awardEarlyBird(fixtures[0]._id);
  const awarded = await User.find({ 'badges.key': 'early-bird' }).lean();
  assert.equal(awarded.length, 50);
  const editions = awarded
    .map(
      (user) => user.badges.find((b) => b.key === 'early-bird').editionNumber,
    )
    .sort((a, b) => a - b);
  assert.deepEqual(
    editions,
    Array.from({ length: 50 }, (_, index) => index + 1),
  );
  assert.equal((await Campaign.findById('early-bird')).awardedCount, 50);
  console.log(
    'PASS: concurrent allocation stops at 50 unique, non-recycled editions; replay and old accounts consume none.',
  );

  process.env.EMAIL_PROVIDER = 'smtp';
  let sends = 0;
  let fail = false;
  nodemailer.createTransport = () => ({
    sendMail: async () => {
      sends += 1;
      if (fail) {
        const error = new Error('test rejection');
        error.code = 'EAUTH';
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      return { messageId: 'test-id' };
    },
  });
  const order = [];
  const factory = (index) => {
    order.push(index);
    return {
      email: 'rotation@example.com',
      subject: 'Test',
      message: 'Test',
      html: '<p>Test</p>',
    };
  };
  for (let index = 0; index < 4; index += 1)
    await rotate('reset', 'rotation@example.com', factory);
  assert.deepEqual(order, [0, 1, 2, 0]);
  fail = true;
  await assert.rejects(() => rotate('reset', 'rotation@example.com', factory));
  fail = false;
  await rotate('reset', 'rotation@example.com', factory);
  assert.deepEqual(order.slice(-2), [1, 1]);
  order.length = 0;
  await rotate('welcome', 'rotation@example.com', factory);
  assert.equal(order[0], 0);
  const before = sends;
  const concurrent = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      rotate('access', 'rotation@example.com', factory),
    ),
  );
  assert.equal(concurrent.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(sends - before, 1);
  console.log(
    'PASS: Mongo email rotation is sequential, category-independent, advances after acceptance, and serializes concurrent sends.',
  );

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const token = (user) =>
    jwt.sign(
      { id: String(user._id), purpose: 'session', sessionVersion: 0 },
      process.env.JWT_SECRET,
      { expiresIn: '5m' },
    );
  const request = async (path, actor, method = 'GET', body) =>
    fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(actor ? { Authorization: `Bearer ${token(actor)}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const [owner, admin, member, target] = fixtures;
  assert.equal((await request('/users/me/badges')).status, 401);
  assert.equal(
    (
      await request('/users/me/badge', member, 'PATCH', {
        badge: 'scouts-family',
      })
    ).status,
    403,
  );
  await User.updateOne(
    { _id: member._id },
    { $push: { badges: { key: 'scouts-family', awardedAt: new Date() } } },
  );
  const equipResponse = await request('/users/me/badge', member, 'PATCH', {
    badge: 'scouts-family',
  });
  if (equipResponse.status !== 200) {
    const failure = await equipResponse.json();
    throw new Error(`Equip failed: ${failure.message}`);
  }
  const profile = await (await request('/users/profile/member_2')).json();
  assert.equal(profile.data.user.badge.key, 'scouts-family');
  assert.equal(profile.data.user.email, undefined);
  assert.equal(profile.data.user.role, undefined);
  assert.equal((await request('/users/admin/accounts', member)).status, 403);
  const confirmation = {
    username: admin.username,
    password,
    reason: 'Automated authorization test',
  };
  assert.equal(
    (
      await request(`/users/${owner._id}`, admin, 'DELETE', {
        ...confirmation,
        username: owner.username,
      })
    ).status,
    403,
  );
  assert.equal(
    (await request(`/users/${admin._id}`, admin, 'DELETE', confirmation))
      .status,
    403,
  );
  assert.equal(
    (
      await request(`/users/admin/accounts/${admin._id}/role`, owner, 'PATCH', {
        ...confirmation,
        role: 'user',
      })
    ).status,
    204,
  );
  assert.equal((await request('/users/me', admin)).status, 401);
  assert.equal(
    (
      await request(`/users/${target._id}`, owner, 'DELETE', {
        ...confirmation,
        username: target.username,
      })
    ).status,
    204,
  );
  assert.equal((await request('/users/me', target)).status, 401);
  assert.equal((await request('/users/profile/member_3')).status, 404);
  assert.equal(
    (
      await request(
        `/users/admin/accounts/${target._id}/restore`,
        owner,
        'POST',
        { ...confirmation, username: target.username },
      )
    ).status,
    204,
  );
  assert.equal((await request('/users/me', target)).status, 401);
  assert.ok(await User.exists({ _id: target._id }));
  assert.equal(await Audit.countDocuments(), 3);
  console.log(
    'PASS: manually granted family badge equips publicly; private fields stay private; role/deletion/recovery changes revoke old sessions and create audits.',
  );

  const messages = [];
  let rejectMail = false;
  nodemailer.createTransport = () => ({
    sendMail: async (mail) => {
      if (rejectMail) {
        const error = new Error('Test rejected');
        error.code = 'EAUTH';
        throw error;
      }
      messages.push(mail);
      return { messageId: 'test-reset' };
    },
  });
  assert.equal(
    (
      await request('/users/forgotPassword', null, 'POST', {
        email: member.email,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request('/users/forgotPassword', null, 'POST', {
        email: member.email,
      })
    ).status,
    200,
  );
  assert.equal(messages.length, 1);
  const resetToken = messages[0].text.match(
    /reset-password\/([a-f0-9]{64})/,
  )[1];
  const nextPassword = `Changed-${crypto.randomBytes(16).toString('hex')}!`;
  const resetBody = { password: nextPassword, passwordConfirm: nextPassword };
  const resets = await Promise.all([
    request(`/users/resetPassword/${resetToken}`, null, 'PATCH', resetBody),
    request(`/users/resetPassword/${resetToken}`, null, 'PATCH', resetBody),
  ]);
  assert.equal(resets.filter((response) => response.status === 200).length, 1);
  assert.ok(
    resets.every((response) => [200, 400, 409].includes(response.status)),
  );
  assert.equal((await request('/users/me', member)).status, 401);
  assert.equal(
    (
      await request(
        `/users/resetPassword/${resetToken}`,
        null,
        'PATCH',
        resetBody,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request('/users/login', null, 'POST', {
        email: member.email,
        password,
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await request('/users/login', null, 'POST', {
        email: member.email,
        password: nextPassword,
      })
    ).status,
    200,
  );
  const expiredToken = crypto.randomBytes(32).toString('hex');
  await User.updateOne(
    { _id: member._id },
    {
      $set: {
        passwordResetToken: crypto
          .createHash('sha256')
          .update(expiredToken)
          .digest('hex'),
        passwordResetExpiry: new Date(Date.now() - 1000),
      },
    },
  );
  assert.equal(
    (
      await request(
        `/users/resetPassword/${expiredToken}`,
        null,
        'PATCH',
        resetBody,
      )
    ).status,
    400,
  );
  rejectMail = true;
  assert.equal(
    (
      await request('/users/forgotPassword', null, 'POST', {
        email: member.email,
      })
    ).status,
    200,
  );
  const afterFailure = await User.findById(member._id).select(
    '+passwordResetToken +passwordResetExpiry',
  );
  assert.equal(afterFailure.passwordResetToken, undefined);
  assert.equal(afterFailure.passwordResetExpiry, undefined);
  console.log(
    'PASS: reset changes the password once under concurrent requests, rejects replay/expiry, invalidates sessions, and clears tokens on mail rejection.',
  );

  await Library.create({
    user: target._id,
    mediaId: 550,
    mediaType: 'movie',
    isFavorite: true,
  });
  await Review.collection.insertOne({
    user: target._id,
    mediaId: 550,
    mediaType: 'movie',
    parentCommentId: null,
    content: 'Test',
    rating: 8,
  });
  await User.collection.updateOne(
    { _id: target._id },
    {
      $set: {
        active: false,
        accountRemoval: {
          actor: owner._id,
          reason: 'Retention test',
          at: new Date(Date.now() - 31 * 86400000),
        },
      },
    },
  );
  assert.equal((await purge()).purged, 1);
  assert.equal(await Library.countDocuments({ user: target._id }), 0);
  const tombstone = await User.collection.findOne({ _id: target._id });
  assert.equal(tombstone.email, `deleted-${target._id}@example.invalid`);
  assert.equal(tombstone.firstName, undefined);
  assert.equal((await purge()).purged, 0);
  assert.equal((await Campaign.findById('early-bird')).awardedCount, 50);
  console.log(
    'PASS: expired deletion purges private data and tombstones reviews; retry is harmless and limited slots never recycle.',
  );
}
main()
  .catch((error) => {
    console.error(error.name, error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    nodemailer.createTransport = originalTransport;
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    // Only the exact freshly generated test database can be removed.
    if (
      mongoose.connection.readyState === 1 &&
      /^scout_verification_[a-f0-9]{16}$/.test(dbName) &&
      mongoose.connection.name === dbName
    )
      await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
