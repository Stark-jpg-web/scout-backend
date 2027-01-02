const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const auth = require('../controllers/authController');
const c = require('../controllers/messagingController');
const { sharedStore } = require('../middlewares/mongoRateLimitStore');
const Conversation = require('../models/conversationModel');
const Message = require('../models/messageModel');
const Outbox = require('../models/realtimeOutboxModel');

router.use(auth.protect);
let ready;
router.use(async (req, res, next) => {
  try {
    ready =
      ready ||
      Promise.all([Conversation, Message, Outbox].map((model) => model.init()));
    await ready;
    next();
  } catch (error) {
    ready = null;
    next(error);
  }
});
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.get('/token', c.token);
router.get('/inbox', c.inbox);
router.get('/peer/:id', c.peer);
router.get('/:id/messages', c.history);
router.post('/sync', c.sync);
router.post(
  '/send',
  rateLimit({
    ...sharedStore('messages'),
    windowMs: 60000,
    limit: 30,
    keyGenerator: (req) => req.user.id,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  }),
  c.send,
);
router.patch('/:id/theme', c.theme);
router
  .route('/:id/messages/:messageId')
  .patch(
    require('../controllers/profileController').writeLimiter,
    c.mutateMessage,
  )
  .delete(
    require('../controllers/profileController').writeLimiter,
    c.mutateMessage,
  );

router.post('/:id/decision', c.decide);
router.post('/:id/receipt', c.receipt);
module.exports = router;
