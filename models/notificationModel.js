const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    key: { type: String, required: true },
    type: {
      type: String,
      enum: [
        'reply',
        'mention',
        'reaction',
        'report',
        'moderation',
        'follow',
        'follow_request',
        'follow_approved',
        'badge',
      ],
      required: true,
    },
    url: { type: String, required: true },
    badge: {
      key: String,
      awardedAt: Date,
      editionNumber: Number,
    },
    seenAt: Date,
    readAt: Date,
  },
  { timestamps: true },
);
schema.index({ recipient: 1, key: 1 }, { unique: true });
schema.index({ recipient: 1, createdAt: -1 });
module.exports = mongoose.model('Notification', schema);
