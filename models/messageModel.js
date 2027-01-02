const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    clientId: { type: String, required: true, maxlength: 80 },
    seq: { type: Number, required: true },
    deletedAt: Date,
    editedAt: Date,
    revision: { type: Number, default: 0 },
    originalHash: { type: String, select: false },
    body: { type: String, required: true, maxlength: 10000 },
  },
  { timestamps: true },
);
schema.index({ sender: 1, clientId: 1 }, { unique: true });
schema.index({ conversation: 1, seq: 1 }, { unique: true });
module.exports = mongoose.model('Message', schema);
