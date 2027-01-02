const test = require('node:test');
const assert = require('node:assert/strict');
const Review = require('../models/reviewModel');
const Report = require('../models/reportModel');
const welcomeEmail = require('../utils/welcomeEmail');
const passwordResetEmail = require('../utils/passwordResetEmail');
const variants = require('../utils/emailVariants');

test('all email templates include a highlighted spam warning notice', () => {
  const orig = process.env.CLIENT_URL;
  process.env.CLIENT_URL = 'https://scout.example';
  try {
    const welcome = welcomeEmail({ name: 'Alex', email: 'a@example.com' });
    assert.match(welcome.html, /<strong>[^<]*Spam or Junk[^<]*<\/strong>/i);
    assert.match(welcome.message, /Spam or Junk/i);

    const reset = passwordResetEmail(
      { name: 'Alex', email: 'a@example.com' },
      'https://scout.example/reset-password/abc',
    );
    assert.match(reset.html, /<strong>[^<]*Spam or Junk[^<]*<\/strong>/i);
    assert.match(reset.message, /Spam or Junk/i);

    ['welcome', 'reset', 'access'].forEach((category) => {
      [0, 1, 2].forEach((idx) => {
        const en = variants(
          category,
          { email: 'a@example.com', name: 'Alex' },
          'https://scout.example/action',
          idx,
        );
        assert.match(en.html, /<strong>[^<]*Spam or Junk[^<]*<\/strong>/i);
        assert.match(en.message, /Spam or Junk/i);

        const ar = variants(
          category,
          { email: 'a@example.com', language: 'ar' },
          'https://scout.example/action',
          idx,
        );
        assert.match(ar.html, /<strong>[^<]*Spam \/ Junk[^<]*<\/strong>/i);
        assert.match(ar.message, /Spam \/ Junk/i);
      });
    });
  } finally {
    if (orig === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = orig;
  }
});

test('review schema allows rating-only reviews with empty content', async () => {
  const doc = new Review({
    mediaId: 101,
    mediaType: 'movie',
    user: '64a000000000000000000001',
    rating: 8,
  });
  await doc.validate();
  assert.equal(doc.content, '');
});

test('report schema supports user reports with structured category and details', async () => {
  const doc = new Report({
    kind: 'users',
    target: '64a000000000000000000002',
    author: '64a000000000000000000002',
    reporter: '64a000000000000000000001',
    category: 'impersonation',
    details: 'Pretending to be another member.',
    reason: 'impersonation: Pretending to be another member.',
  });
  await doc.validate();
  assert.equal(doc.kind, 'users');
  assert.equal(doc.status, 'pending');
});
