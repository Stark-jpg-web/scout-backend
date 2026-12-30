const test = require('node:test');
const assert = require('node:assert/strict');
const passwordResetEmail = require('../utils/passwordResetEmail');

test('reset button and fallback preserve the URL and escape dynamic content', () => {
  const url =
    'https://scout.example/reset-password/abc123?source=email&next=%22';
  const email = passwordResetEmail(
    { name: '<Alex & Sam>', email: 'reader@example.com' },
    url,
  );
  assert.equal(email.email, 'reader@example.com');
  assert.match(email.html, /Hi &lt;Alex &amp; Sam&gt;,/);
  assert.doesNotMatch(email.html, /<Alex/);
  const links = [...email.html.matchAll(/href="([^"]+)"/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(links, [
    url.replace('&', '&amp;'),
    url.replace('&', '&amp;'),
  ]);
  assert.match(email.html, />Reset password &rarr;<\/a>/);
  assert.match(email.html, /10 minutes/);
  assert.match(email.html, /can be used once/);
  assert.ok(email.message.includes(url));
  assert.match(email.message, /Your password will stay the same/);
  assert.throws(
    () => passwordResetEmail({}, 'ftp://scout.example'),
    /HTTP or HTTPS/,
  );
});
