const mongoose = require('mongoose');

module.exports = mongoose.model(
  'AdminAudit',
  new mongoose.Schema(
    {
      administrator: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
      action: { type: String, required: true },
      targetUser: mongoose.Schema.Types.ObjectId,
      targetContent: mongoose.Schema.Types.ObjectId,
      reason: { type: String, required: true, maxlength: 500 },
    },
    { timestamps: true },
  ),
);
