const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const auth = require('../controllers/authController');
const c = require('../controllers/communityController');
const { sharedStore } = require('../middlewares/mongoRateLimitStore');

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.get('/locate/:kind/:id', c.locate);
router.use(auth.protect);
router.get('/notifications', c.notifications);
router.patch('/notifications', c.mark);
router.post(
  '/reports/:kind/:id',
  rateLimit({
    ...sharedStore('reports'),
    windowMs: 900000,
    limit: 30,
    keyGenerator: (req) => req.user.id,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  }),
  c.report,
);
router.use(auth.restrictTo('moderator', 'admin', 'owner'));
router.get('/reports', c.reports);
router.patch('/reports/:id', c.resolve);
module.exports = router;
