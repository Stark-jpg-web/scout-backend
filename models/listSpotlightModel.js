const mongoose = require('mongoose');

module.exports = mongoose.model(
  'ListSpotlight',
  new mongoose.Schema(
    {
      _id: String,
      lists: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CustomList' }],
    },
    { timestamps: true },
  ),
);
