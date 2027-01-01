const mongoose = require('mongoose');
const schema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['reviews', 'replies'], required: true },
    target: { type: mongoose.Schema.Types.ObjectId, required: true },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    reporter: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    reason: { type: String, required: true, maxlength: 500 },
    status: {
      type: String,
      enum: ['pending', 'kept', 'deleted'],
      default: 'pending',
    },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: Date,
  },
  { timestamps: true },
);
schema.index({ kind: 1, target: 1, reporter: 1 }, { unique: true });
schema.index({ status: 1, createdAt: -1 });
module.exports = mongoose.model('Report', schema);
