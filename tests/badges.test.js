const test = require('node:test');
const assert = require('node:assert/strict');
const { publicBadge, catalog } = require('../utils/badgeCatalog');
const { targetFilter } = require('../controllers/adminController');
const { validateProfile } = require('../utils/profileValidation');
const variants = require('../utils/emailVariants');

test('badges require a persisted award and never grant roles', () => {
  assert.equal(
    publicBadge({ equippedBadge: 'scouts-family', badges: [] }),
    null,
  );
  assert.equal(
    publicBadge({
      equippedBadge: 'admin',
      role: 'user',
      badges: [{ key: 'admin' }],
    }),
    null,
  );
  assert.equal(
    publicBadge({ equippedBadge: 'admin', role: 'owner' }).key,
    'admin',
  );
  assert.equal(
    publicBadge({
      equippedBadge: 'scouts-family',
      badges: [{ key: 'scouts-family' }],
    }).name.en,
    'Scout’s Family',
  );
  const early = publicBadge({
    equippedBadge: 'early-bird',
    badges: [{ key: 'early-bird', editionNumber: 17 }],
  });
  assert.equal(early.editionNumber, 17);
  assert.equal(
    catalog.filter((item) => item.key === 'scouts-family').length,
    1,
  );
  assert.throws(
    () => validateProfile('info', { badges: [{ key: 'scout' }] }),
    /field|supported|allowed/i,
  );
});

test('moderation excludes self and owners, and regular admins cannot target staff', () => {
  const own = '64a000000000000000000001';
  const target = '64a000000000000000000002';
  assert.throws(
    () =>
      targetFilter({ params: { id: own }, user: { id: own, role: 'owner' } }),
    /own account/,
  );
  assert.deepEqual(
    targetFilter({ params: { id: target }, user: { id: own, role: 'admin' } })
      .role.$in,
    ['user', null],
  );
  assert.deepEqual(
    targetFilter({ params: { id: target }, user: { id: own, role: 'owner' } })
      .role.$in,
    ['user', 'moderator', 'admin'],
  );
});

test('all nine transactional variants preserve safe links, expiry and localization', () => {
  ['welcome', 'reset', 'access'].forEach((category) => {
    const names = new Set();
    [0, 1, 2].forEach((index) => {
      const url = `https://scout.example/${category}#token=safe-token`;
      const email = variants(
        category,
        { email: 'a@example.com', name: '<script>alert(1)</script>' },
        url,
        index,
      );
      names.add(email.subject);
      assert.ok(email.message.includes(url));
      assert.ok(email.html.includes(`href="${url}"`));
      assert.doesNotMatch(email.html, /<script>/);
      if (category !== 'welcome')
        assert.match(
          email.message,
          category === 'reset' ? /10 minutes/ : /15 minutes/,
        );
      const arabic = variants(
        category,
        { email: 'a@example.com', language: 'ar' },
        url,
        index,
      );
      assert.match(arabic.html, /lang="ar" dir="rtl"/);
      assert.notEqual(arabic.subject, email.subject);
    });
    assert.equal(names.size, 3);
  });
  assert.throws(
    () => variants('reset', {}, 'ftp://scout.example'),
    /Invalid email link/,
  );
});
