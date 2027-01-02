const mongoose = require('mongoose');

const replySchema = new mongoose.Schema(
  {
    review: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Review',
      required: true,
      index: true,
    },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    content: { type: String, required: true, trim: true },
    replyToReplyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Reply' },
    clientId: String,
    mentions: [
      {
        _id: false,
        username: String,
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      },
    ],
    containsSpoilers: { type: Boolean, default: false },
    deletedAt: Date,
    removedByModeration: Boolean,
    moderation: {
      type: { actor: mongoose.Schema.Types.ObjectId, reason: String },
      select: false,
    },
    reactions: {
      like: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      love: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      funny: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      surprised: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      dislike: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    },
  },
  { timestamps: true },
);
replySchema.index({ review: 1, createdAt: 1, _id: 1 });
replySchema.index(
  { review: 1, user: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } },
);
module.exports = mongoose.model('Reply', replySchema);
