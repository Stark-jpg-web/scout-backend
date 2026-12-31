const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { sharedStore } = require('./mongoRateLimitStore');

// Broad abuse protection for all /api/v1 routes.
const apiLimiter = rateLimit({
  ...sharedStore('api'),
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    status: 'fail',
    message:
      'Too many requests from this IP, please try again after 15 minutes.',
  },
});

// Stricter cap for credential endpoints (login, signup, password reset).
const authLimiter = rateLimit({
  ...sharedStore('auth'),
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    status: 'fail',
    message:
      'Too many authentication attempts, please try again after 15 minutes.',
  },
});

const forgotPasswordLimiter = rateLimit({
  ...sharedStore('mailbox'),
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    return email || ipKeyGenerator(req.ip);
  },
  message: {
    status: 'fail',
    message: 'Too many password reset requests, please try again later.',
  },
});

// Bulk guest-to-cloud sync is expensive: cap per authenticated user.
const syncLimiter = rateLimit({
  ...sharedStore('sync'),
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `${req.user?.id || ipKeyGenerator(req.ip)}`,
  message: {
    status: 'fail',
    message: 'Too many library sync requests, please try again later.',
  },
});

module.exports = {
  apiLimiter,
  authLimiter,
  forgotPasswordLimiter,
  syncLimiter,
};
