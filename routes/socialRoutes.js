const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const auth = require('../controllers/authController');
const social = require('../controllers/socialController');
const { optionalViewer } = require('../controllers/discussionController');
const { sharedStore } = require('../middlewares/mongoRateLimitStore');

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.get(
  '/search',
  optionalViewer,
  rateLimit({
    ...sharedStore('social-search'),
    windowMs: 60000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  }),
  social.search,
);
router.get('/requests', auth.protect, social.requests);
router.get('/blocks', auth.protect, social.blocks);
router.get('/me', auth.protect, social.summary);
router.get('/:id', optionalViewer, social.summary);
router.get('/:id/:kind', optionalViewer, social.list);
router.post(
  '/:id/:action',
  auth.protect,
  rateLimit({
    ...sharedStore('social'),
    windowMs: 900000,
    limit: 150,
    keyGenerator: (req) => req.user.id,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  }),
  social.manage,
);
module.exports = router;
