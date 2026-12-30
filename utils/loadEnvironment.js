const fs = require('fs');
const path = require('path');

// Vercel supplies environment variables. Never bundle or load local secrets there.
if (!process.env.VERCEL) {
  const primary = path.join(__dirname, '../.env');
  const fallback = path.join(__dirname, '../.env.local');
  if (fs.existsSync(primary)) process.loadEnvFile(primary);
  else if (process.env.NODE_ENV !== 'production' && fs.existsSync(fallback))
    process.loadEnvFile(fallback);
}
process.env.JWT_EXPIRY = process.env.JWT_EXPIRY || '7d';
