const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    list: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CustomList',
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: { type: String, required: true, trim: true, maxlength: 2000 },
    deletedAt: Date,
    removedByModeration: Boolean,
    moderation: {
      type: { actor: mongoose.Schema.Types.ObjectId, reason: String },
      select: false,
    },
  },
  { timestamps: true },
);
schema.index({ list: 1, deletedAt: 1, createdAt: -1, _id: -1 });
schema.index({ user: 1, createdAt: -1 });
schema.pre(['find', 'findOne'], function () {
  this.populate({
    path: 'user',
    select: 'name firstName username avatar.url badges equippedBadge role',
  });
});

module.exports = mongoose.model('CustomListComment', schema);
