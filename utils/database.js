const mongoose = require('mongoose');

let pending;
exports.connect = async () => {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (pending) return pending;
  const uri = process.env.DATABASE;
  if (!uri || (uri.includes('<DB_PASSWORD>') && !process.env.DATABASE_PASSWORD))
    throw new Error('Database configuration is missing');
  pending = mongoose.connect(
    uri.replace('<DB_PASSWORD>', process.env.DATABASE_PASSWORD || ''),
    {
      maxPoolSize: 5,
      minPoolSize: 0,
      maxIdleTimeMS: 60000,
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      socketTimeoutMS: 20000,
      bufferCommands: false,
    },
  );
  try {
    return await pending;
  } finally {
    pending = null;
  }
};
