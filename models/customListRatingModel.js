const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    list: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CustomList',
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    rating: { type: Number, min: 1, max: 10, required: true },
  },
  { timestamps: true },
);
schema.index({ list: 1, user: 1 }, { unique: true });
schema.index({ list: 1, updatedAt: -1 });

module.exports = mongoose.model('CustomListRating', schema);
