const mongoose = require('mongoose');

module.exports = mongoose.model(
  'BadgeCampaign',
  new mongoose.Schema({
    _id: String,
    startsAt: { type: Date, required: true },
    awardedCount: { type: Number, default: 0, min: 0, max: 50 },
  }),
);
