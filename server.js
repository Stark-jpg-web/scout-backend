const fs = require('fs');
const mongoose = require('mongoose');

// Load local env file when present; never override real environment variables.
let envFile = null;
if (fs.existsSync('./.env')) {
  envFile = './.env';
} else if (
  process.env.NODE_ENV !== 'production' &&
  fs.existsSync('./.env.local')
) {
  envFile = './.env.local';
}
if (envFile) process.loadEnvFile(envFile);

process.env.NODE_ENV = process.env.NODE_ENV || 'production';
process.env.JWT_EXPIRY = process.env.JWT_EXPIRY || '7d';

const REQUIRED_ENV = ['JWT_SECRET', 'DATABASE'];
const missingEnv = REQUIRED_ENV.filter((key) => !process.env[key]);
if (
  (process.env.DATABASE || '').includes('<DB_PASSWORD>') &&
  !process.env.DATABASE_PASSWORD
) {
  missingEnv.push('DATABASE_PASSWORD');
}
if (missingEnv.length > 0) {
  console.error(
    `Missing required environment variables: ${missingEnv.join(', ')}`,
  );
  process.exit(1);
}

const app = require('./app');

process.on('uncaughtException', (err) => {
  console.log(
    `An uncaught exception occured. Name: ${err.name}.. Message:${err.message}`,
  );
  process.exit(1);
});

const DB_PATH = process.env.DATABASE.replace(
  '<DB_PASSWORD>',
  process.env.DATABASE_PASSWORD || '',
);

const connectToMongoDB = async () => {
  try {
    await mongoose.connect(DB_PATH);
    console.log('You successfully connected to MongoDB!');
  } catch (err) {
    console.error('Could not connect to MongoDB:', err.message);
    process.exit(1);
  }
};
connectToMongoDB();

const port = process.env.PORT || 8000;

const server = app.listen(port, () => {
  const mode =
    process.env.NODE_ENV === 'development'
      ? 'DEVELOPMENT mode 🛠️'
      : 'PRODUCTION mode 🚨 (CAREFUL)';
  console.log(`${mode} on port ${port}`);
});

// Call this only when your application terminates
exports.disconnectFromMongoDB = async () => {
  await mongoose.disconnect();
  console.log('You successfully disconnected from MongoDB!');
};

let isShuttingDown = false;
const shutdown = (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`${signal} received. Gracefully shutting down...`);

  const forceExit = setTimeout(() => {
    console.error('Shutdown timed out, forcing exit.');
    process.exit(1);
  }, 10000);
  forceExit.unref();

  server.close(async () => {
    try {
      await mongoose.disconnect();
      console.log('You successfully disconnected from MongoDB!');
      clearTimeout(forceExit);
      process.exit(0);
    } catch (err) {
      console.error('Error during shutdown:', err);
      process.exit(1);
    }
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// handle unhandled rejections
process.on('unhandledRejection', (err) => {
  console.log(
    `A rejection detected. Name: ${err.name}.. Message:${err.message}`,
  );
  if (isShuttingDown) return;
  isShuttingDown = true;
  server.close(() => process.exit(1));
});
