const mongoose = require('mongoose');
const cors = require('cors');
const express = require('express');
const helmet = require('helmet');
const hpp = require('hpp');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const database = require('./utils/database');
const AppError = require('./utils/appError');
const errorController = require('./controllers/errorController');
const { apiLimiter } = require('./middlewares/rateLimits');
const sanitizeRequest = require('./middlewares/sanitize');
const mediaRouter = require('./routes/mediaRoutes');
const discussionRouter = require('./routes/discussionRoutes');
const userRouter = require('./routes/userRoutes');
const maintenanceController = require('./controllers/maintenanceController');
const { libraryRouter, ratingRouter } = require('./routes/libraryRoutes');

const app = express();

// Trust the first reverse proxy so express-rate-limit sees the real client IP.
app.set('trust proxy', 1);
app.set('query parser', 'extended');

const allowedOrigins = (
  process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new AppError('Origin not allowed by CORS', 403));
    },
    credentials: true,
  }),
);

function parseOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function hasAllowedWriteOrigin(req) {
  const allowed = new Set(allowedOrigins);
  const ownOrigin = parseOrigin(`${req.protocol}://${req.get('host')}`);
  if (ownOrigin) allowed.add(ownOrigin);

  const { origin, referer } = req.headers;
  if (origin !== undefined) {
    if (origin === 'null' || !allowed.has(origin)) return false;
  } else if (referer !== undefined) {
    const refererOrigin = parseOrigin(referer);
    if (!refererOrigin || !allowed.has(refererOrigin)) return false;
  }

  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site') return false;
  if (
    !origin &&
    referer === undefined &&
    site &&
    !['same-origin', 'none'].includes(site)
  )
    return false;
  return true;
}

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use('/api/v1', (req, res, next) => {
  const began = process.hrtime.bigint();
  // Sample only timing and status; never log URL parameters, user IDs or payloads.
  if (process.env.SCOUT_PERFORMANCE_LOG === '1' && Math.random() < 0.05) {
    const group = req.path.split('/')[1];
    const routeGroup = [
      'media',
      'movies',
      'users',
      'library',
      'ratings',
      'discussions',
      'community',
      'social',
      'messaging',
      'lists',
      'health',
    ].includes(group)
      ? group
      : 'other';
    res.once('finish', () => {
      console.info(
        JSON.stringify({
          event: 'scout-request',
          group: routeGroup,
          route:
            typeof req.route?.path === 'string' ? req.route.path : 'unmatched',
          method: req.method,
          status: res.statusCode,
          durationMs: Number(process.hrtime.bigint() - began) / 1e6,
        }),
      );
    });
  }
  res.set('Cache-Control', 'no-store');
  if (
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
    !hasAllowedWriteOrigin(req)
  )
    return next(new AppError('Cross-site requests are not allowed.', 403));
  return next();
});
if (process.env.NODE_ENV === 'development') {
  morgan.token('scout-url', (req) =>
    req.originalUrl.replace(/(\/resetPassword\/)[^/?]+/g, '$1[redacted]'),
  );
  app.use(morgan(':method :scout-url :status :response-time ms'));
}

// NoSQL injection and HTTP parameter pollution guards.
app.use(sanitizeRequest);
app.use(hpp());
app.use('/api/v1', apiLimiter);
app.get('/api/v1/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'ok' });
});
app.use('/api/v1', async (req, res, next) => {
  if (!process.env.VERCEL) return next();
  if (!process.env.JWT_SECRET)
    return next(new AppError('Account service is not configured.', 503));
  try {
    await database.connect();
    return next();
  } catch {
    return next(
      new AppError('Database temporarily unavailable. Please try again.', 503),
    );
  }
});
app.get('/api/v1/ready', async (req, res, next) => {
  try {
    await database.connect();
    await mongoose.connection.db.admin().ping();
    res.set('Cache-Control', 'no-store');
    res.json({ status: 'ready' });
  } catch {
    next(
      new AppError('Database temporarily unavailable. Please try again.', 503),
    );
  }
});

app.use(
  '/img/avatars',
  express.static(`${__dirname}/public/img/avatars`, {
    maxAge: '1y',
    immutable: true,
  }),
);
app.use(express.static(`${__dirname}/public`));

app.use((req, res, next) => {
  req.requestTime = new Date().toISOString();
  next();
});

// Media router (with /movies alias for backward compatibility)
app.use('/api/v1/media', mediaRouter);
app.use('/api/v1/movies', mediaRouter);

// User router
app.use('/api/v1/users', userRouter);
app.get('/api/v1/maintenance/purge', maintenanceController.purge);

// Personal library and ratings routers
app.use('/api/v1/library', libraryRouter);
app.use('/api/v1/ratings', ratingRouter);
app.use('/api/v1/discussions', discussionRouter);
app.use('/api/v1/community', require('./routes/communityRoutes'));
app.use('/api/v1/social', require('./routes/socialRoutes'));
app.use('/api/v1/messaging', require('./routes/messagingRoutes'));
app.use('/api/v1/lists', require('./routes/listRoutes'));

// handling unhandled routes (middleware)
app.use((req, res, next) => {
  next(new AppError('API route unavailable.', 404));
});

// global error handler middleware
app.use(errorController);

module.exports = app;
