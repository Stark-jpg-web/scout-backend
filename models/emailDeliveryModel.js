const mongoose = require('mongoose');

module.exports = mongoose.model(
  'EmailDelivery',
  new mongoose.Schema({
    category: String,
    variant: Number,
    provider: String,
    status: String,
    code: String,
    messageId: String,
    createdAt: { type: Date, default: Date.now, expires: 2592000 },
  }),
);
