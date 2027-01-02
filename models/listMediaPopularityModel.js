const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  mediaId: { type: Number, required: true },
  mediaType: { type: String, enum: ['movie', 'tv'], required: true },
  popularity: { type: Number, default: 0 },
  fetchedAt: Date,
});
schema.index({ mediaType: 1, mediaId: 1 }, { unique: true });
module.exports = mongoose.model('ListMediaPopularity', schema);
