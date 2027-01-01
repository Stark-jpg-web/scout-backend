/* eslint-disable no-await-in-loop, no-restricted-syntax, no-promise-executor-return, default-param-last -- Sequential live authentication scenario; reads only this run's test emails. */
require('../utils/loadEnvironment');
const tls = require('tls');
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/userModel');
const { connect } = require('../utils/database');

// Explicit opt-in: sends three real emails to a unique alias of the configured Scout Gmail mailbox.
const enabled = process.argv.includes('--send-test-emails');
const site = 'https://scout-seven-gamma.vercel.app';
let phase = 'initialize';
let socket;
let accountId;
let email;
let tagNumber = 0;
const check = (condition, label) => {
  if (!condition) throw new Error(label);
};
const quote = (value) => `"${String(value).replace(/[\\"]/g, '\\$&')}"`;
function command(value) {
  if (!socket || socket.destroyed)
    return Promise.reject(new Error('Mailbox connection closed'));
  tagNumber += 1;
  const tag = `S${tagNumber}`;
  return new Promise((resolve, reject) => {
    let output = '';
    let onData;
    let onError;
    const finish = (error) => {
      socket.off('data', onData);
      socket.off('error', onError);
      if (error) reject(error);
      else resolve(output);
    };
    onError = () => finish(new Error('Mailbox connection failed'));
    onData = (data) => {
      output += data.toString('utf8');
      const match = output.match(
        new RegExp(`(?:^|\\r\\n)${tag} (OK|NO|BAD)[^\\r]*\\r\\n`),
      );
      if (match)
        finish(
          match[1] === 'OK' ? null : new Error('Mailbox command rejected'),
        );
    };
    socket.on('data', onData);
    socket.once('error', onError);
    socket.write(`${tag} ${value}\r\n`);
  });
}
function decodeMail(raw) {
  return raw
    .replace(/=\r?\n/g, '')
    .replace(/=([a-f\d]{2})/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
}
async function messagesFor(folders, pattern) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    for (const folder of folders) {
      await command(`SELECT ${quote(folder.name)}`);
      const search = await command(`UID SEARCH HEADER TO ${quote(email)}`);
      const ids = (search.match(/\* SEARCH([^\r]*)/)?.[1] || '')
        .trim()
        .split(/\s+/)
        .filter((id) => /^\d+$/.test(id));
      for (const id of ids.slice(-6).reverse()) {
        const raw = decodeMail(await command(`UID FETCH ${id} (BODY.PEEK[])`));
        const match = raw.match(pattern);
        if (match)
          return {
            value: match[1],
            placement: folder.kind,
            productionLink: raw.includes(site),
          };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error('Test email not found in mailbox');
}
async function request(path, body, method = 'POST', token) {
  const response = await fetch(`${site}/api/v1/users${path}`, {
    method,
    headers: {
      Origin: site,
      'content-type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(45000),
  });
  return {
    status: response.status,
    body: await response.json().catch(() => null),
  };
}
async function main() {
  check(enabled, 'Pass --send-test-emails to run this live test.');
  const campaign = await fetch(`${site}/api/v1/users/badges/early-bird`).then(
    (response) => response.json(),
  );
  check(
    campaign.data?.active === false,
    'Live signup test stopped to preserve the active Founding 50 awards. Use npm run test:mongo while the campaign is active.',
  );
  check(
    process.env.SMTP_HOST === 'smtp.gmail.com' &&
      process.env.SMTP_USER === 'scout.seven.app@gmail.com',
    'Expected Scout Gmail SMTP configuration.',
  );
  const run = Date.now().toString(36);
  const username = `qa_${run}`;
  email = `scout.seven.app+qa-${run}@gmail.com`;
  const oldPassword = `ScoutQA-${crypto.randomBytes(18).toString('hex')}!`;
  const newPassword = `ScoutQA-${crypto.randomBytes(18).toString('hex')}!`;
  phase = 'connect-test-mailbox';
  socket = tls.connect({
    host: 'imap.gmail.com',
    port: 993,
    servername: 'imap.gmail.com',
  });
  socket.setTimeout(90000, () => socket.destroy(new Error('Mailbox timeout')));
  socket.on('error', () => {});
  await new Promise((resolve, reject) => {
    socket.once('data', resolve);
    socket.once('error', reject);
  });
  await command(
    `LOGIN ${quote(process.env.SMTP_USER)} ${quote(process.env.SMTP_PASS.replace(/\s/g, ''))}`,
  );
  const listing = await command('LIST "" "*"');
  const folders = [{ name: 'INBOX', kind: 'inbox' }];
  for (const line of listing.split('\r\n')) {
    const match = line.match(/^\* LIST \(([^)]*)\) "[^"]*" "([^"]+)"/);
    if (match && /\\(Junk|All)\b/.test(match[1]))
      folders.push({
        name: match[2],
        kind: /\\Junk\b/.test(match[1]) ? 'spam' : 'all-mail',
      });
  }
  phase = 'request-access-email';
  check(
    (await request('/access', { email, language: 'en' })).status === 202,
    'Access request failed',
  );
  const access = await messagesFor(
    folders,
    /auth\/continue#token=([a-f\d]{64})/,
  );
  check(access.productionLink, 'Access email link has an unexpected origin');
  console.log(`PASS: live access email received (${access.placement}).`);
  phase = 'verify-and-create-test-account';
  const proof = await request('/access/verify', { token: access.value });
  check(
    proof.status === 200 && proof.body.data.next === 'signup',
    'Mailbox proof failed',
  );
  const signup = await request('/signup', {
    signupTicket: proof.body.data.signupTicket,
    firstName: 'Scout QA',
    lastName: '',
    username,
    dateOfBirth: '2000-01-15',
    acceptPrivacy: true,
    password: oldPassword,
    passwordConfirm: oldPassword,
    language: 'en',
  });
  check(signup.status === 201, 'Test signup failed');
  accountId = signup.body.data.user._id;
  const oldSession = signup.body.token;
  await messagesFor(folders, /(Your Scout account is ready)/);
  console.log('PASS: production signup and welcome email received.');
  phase = 'request-reset';
  check(
    (await request('/forgotPassword', { email })).status === 200,
    'Reset request failed',
  );
  const reset = await messagesFor(folders, /reset-password\/([a-f\d]{64})/);
  check(reset.productionLink, 'Reset email link has an unexpected origin');
  console.log(`PASS: live password-reset email received (${reset.placement}).`);
  const page = await fetch(`${site}/reset-password/${reset.value}`);
  check(
    page.ok && (await page.text()).includes('id="root"'),
    'Production reset page unavailable',
  );
  phase = 'consume-reset';
  const passwordBody = { password: newPassword, passwordConfirm: newPassword };
  const changed = await request(
    `/resetPassword/${reset.value}`,
    passwordBody,
    'PATCH',
  );
  check(changed.status === 200, 'Password reset failed');
  check(
    (await request('/me', null, 'GET', oldSession)).status === 401,
    'Old session was not revoked',
  );
  check(
    (await request(`/resetPassword/${reset.value}`, passwordBody, 'PATCH'))
      .status === 400,
    'Reset token was reusable',
  );
  check(
    (await request('/login', { email, password: oldPassword })).status === 401,
    'Old password still works',
  );
  check(
    (await request('/login', { email, password: newPassword })).status === 200,
    'New password rejected',
  );
  console.log(
    'PASS: production reset page, password change, old-password rejection, new login, single-use token and old-session revocation.',
  );
}
main()
  .catch((error) => {
    console.error(
      `FAIL: ${phase}: ${error.name === 'AssertionError' ? 'assertion' : error.message.replace(/https?:\/\/\S+/g, '[URL]').slice(0, 120)}`,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    if (socket && !socket.destroyed) {
      await command('LOGOUT').catch(() => {});
      socket.destroy();
    }
    if (accountId && email?.startsWith('scout.seven.app+qa-')) {
      await connect();
      await User.collection.deleteOne({
        _id: new mongoose.Types.ObjectId(accountId),
        email,
        firstName: 'Scout QA',
      });
      console.log(
        'Removed only this run’s controlled test account; test emails remain in the mailbox.',
      );
    }
    await mongoose.disconnect();
  });
