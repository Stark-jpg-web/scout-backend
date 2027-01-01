const test = require('node:test');
const assert = require('node:assert/strict');
const welcomeEmail = require('../utils/welcomeEmail');

test('welcome email escapes names, links to the configured app and includes a text alternative', () => {
  const original = process.env.CLIENT_URL;
  try {
    process.env.CLIENT_URL = 'https://scout.example';
    const email = welcomeEmail({
      name: '<img src=x onerror=alert(1)>',
      email: 'reader@example.com',
    });
    assert.equal(email.email, 'reader@example.com');
    assert.match(email.html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.doesNotMatch(email.html, /<img/);
    assert.match(email.html, /href="https:\/\/scout.example"/);
    assert.match(email.html, /href="https:\/\/scout.example\/watchlist"/);
    assert.match(email.html, /href="https:\/\/scout.example\/favorites"/);
    assert.doesNotMatch(email.html, /localhost/);
    assert.match(email.message, /saved securely to your Scout account/);
    assert.match(email.message, /https:\/\/scout.example\/watchlist/);
    assert.match(email.message, /English and Arabic/);
    process.env.CLIENT_URL = 'ftp://scout.example';
    assert.throws(() => welcomeEmail({}), /HTTP or HTTPS/);
  } finally {
    if (original === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = original;
  }
});
