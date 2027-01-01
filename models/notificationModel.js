const mongoose = require('mongoose');
const schema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    key: { type: String, required: true },
    type: {
      type: String,
      enum: ['reply', 'reaction', 'report', 'moderation'],
      required: true,
    },
    url: { type: String, required: true },
    seenAt: Date,
    readAt: Date,
  },
  { timestamps: true },
);
schema.index({ recipient: 1, key: 1 }, { unique: true });
schema.index({ recipient: 1, createdAt: -1 });
module.exports = mongoose.model('Notification', schema);
