const mongoose = require('mongoose');

module.exports = mongoose.model(
  'EmailSequence',
  new mongoose.Schema(
    {
      _id: String,
      nextVariant: { type: Number, default: 0 },
      lock: String,
      lockedAt: Date,
      uncertain: { type: Boolean, default: false },
    },
    { timestamps: true },
  ),
);
