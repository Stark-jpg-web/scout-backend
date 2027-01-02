const express = require('express');
const { rateLimit } = require('express-rate-limit');
const auth = require('../controllers/authController');
const discussion = require('../controllers/discussionController');
const { sharedStore } = require('../middlewares/mongoRateLimitStore');

const router = express.Router();
const writes = rateLimit({
  ...sharedStore('discussion'),
  windowMs: 15 * 60 * 1000,
  limit: 100,
  keyGenerator: (req) => req.user.id,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.get(
  '/mentions',
  auth.protect,
  rateLimit({
    ...sharedStore('mention-search'),
    windowMs: 60000,
    limit: 60,
    keyGenerator: (req) => req.user.id,
  }),
  discussion.mentionSearch,
);
router.get(
  '/media/:mediaType/:mediaId',
  discussion.optionalViewer,
  discussion.list,
);
router.get('/media/:mediaType/:mediaId/mine', auth.protect, discussion.mine);
router.put(
  '/media/:mediaType/:mediaId',
  auth.protect,
  writes,
  discussion.saveReview,
);
router.get(
  '/reviews/:id/replies',
  discussion.optionalViewer,
  discussion.replies,
);
router.post('/reviews/:id/replies', auth.protect, writes, discussion.reply);
router.param('kind', (req, res, next, value) => {
  if (!['reviews', 'replies'].includes(value))
    return res.status(404).json({ message: 'Comment unavailable' });
  next();
});
router.patch('/:kind/:id', auth.protect, writes, discussion.edit);
router.delete('/:kind/:id', auth.protect, writes, discussion.remove);
router.post('/:kind/:id/reactions', auth.protect, writes, discussion.react);
module.exports = router;
