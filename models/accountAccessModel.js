const mongoose = require('mongoose');

// Short-lived mailbox proof. TTL cleanup is supplemented by an expiry query.
const accountAccessSchema = new mongoose.Schema({
  email: { type: String, required: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

module.exports = mongoose.model('AccountAccess', accountAccessSchema);
