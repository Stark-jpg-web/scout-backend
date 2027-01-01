const mongoose = require('mongoose');

module.exports = mongoose.model(
  'BadgeIdentity',
  new mongoose.Schema(
    {
      _id: String,
      user: {
        type: mongoose.Schema.Types.ObjectId,
        required: true,
        ref: 'User',
      },
    },
    { timestamps: true },
  ),
);
