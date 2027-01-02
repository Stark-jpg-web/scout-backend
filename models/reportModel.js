const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    kind: {
      type: String,
      enum: ['reviews', 'replies', 'list_comments', 'users', 'messages'],
      required: true,
    },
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
    category: { type: String, trim: true, maxlength: 60 },
    details: { type: String, trim: true, maxlength: 2000 },
    reportedBody: { type: String, maxlength: 10000 },
    reason: { type: String, required: true, maxlength: 2200 },
    status: {
      type: String,
      enum: ['pending', 'kept', 'deleted', 'dismissed'],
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
