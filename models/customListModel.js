const mongoose = require('mongoose');

const entry = new mongoose.Schema({
  mediaId: { type: Number, required: true },
  mediaType: { type: String, enum: ['movie', 'tv'], required: true },
  title: { type: String, maxlength: 300 },
  posterPath: String,
  note: { type: String, maxlength: 2000, default: '' },
  popularity: { type: Number, default: 0 },
});
const schema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: { type: String, required: true, maxlength: 100 },
    description: { type: String, maxlength: 2000, default: '' },
    audience: {
      type: String,
      enum: ['only_me', 'followers', 'public'],
      default: 'only_me',
    },
    entries: [entry],
    revision: { type: Number, default: 0 },
    lastFeatured: Date,
    popularity: { type: Number, default: 0 },
  },
  { timestamps: true },
);
schema.index({ owner: 1, updatedAt: -1, _id: -1 });
schema.index({ audience: 1, lastFeatured: 1, popularity: -1 });
module.exports = mongoose.model('CustomList', schema);
