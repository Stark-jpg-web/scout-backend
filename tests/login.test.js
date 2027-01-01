const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const app = require('../app');
const User = require('../models/userModel');

test('login verifies bcrypt accounts and upgrades legacy plaintext passwords', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'login-migration-test-secret';
  const originalFindOne = User.findOne;
  let storedPassword = 'LegacyPass123!';
  let upgradedHash;
  let saves = 0;
  const user = {
    _id: '64a000000000000000000077',
    email: 'legacy@example.com',
    name: 'Legacy User',
    get password() {
      return storedPassword;
    },
    set password(value) {
      storedPassword = value;
    },
    passwordConfirm: undefined,
    save: async (options) => {
      saves += 1;
      assert.equal(options?.validateBeforeSave, false);
      upgradedHash = await bcrypt.hash(storedPassword, 4);
      storedPassword = upgradedHash;
      user.passwordConfirm = undefined;
      return user;
    },
    correctPassword: async (candidate, hash) => bcrypt.compare(candidate, hash),
  };
  User.findOne = (filter) => ({
    select: async () => (filter.email === user.email ? user : null),
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  t.after(() => {
    server.close();
    User.findOne = originalFindOne;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const login = (password) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/v1/users/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: user.email, password }),
    });

  let response = await login('WrongPassword!');
  assert.equal(response.status, 401);
  assert.equal(saves, 0);
  assert.equal(storedPassword, 'LegacyPass123!');

  response = await login('LegacyPass123!');
  assert.equal(response.status, 200);
  assert.equal(saves, 1);
  assert.match(upgradedHash, /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/);
  assert.match(response.headers.get('set-cookie') || '', /jwt=/);

  storedPassword = upgradedHash;
  saves = 0;
  response = await login('LegacyPass123!');
  assert.equal(response.status, 200);
  assert.equal(saves, 0);
  response = await login('WrongPassword!');
  assert.equal(response.status, 401);
  assert.equal(saves, 0);
});
