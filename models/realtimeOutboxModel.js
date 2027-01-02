const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    recipient: { type: mongoose.Schema.Types.ObjectId, required: true },
    leaseId: String,
    leaseUntil: { type: Date, default: () => new Date(0) },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 7 * 86400000),
    },
  },
  { timestamps: true },
);
schema.index({ recipient: 1, leaseUntil: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model('RealtimeOutbox', schema);
