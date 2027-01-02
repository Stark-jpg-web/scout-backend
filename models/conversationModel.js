const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    pairKey: { type: String, required: true, unique: true },
    participants: [
      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    ],
    initiator: { type: mongoose.Schema.Types.ObjectId, required: true },
    requestTo: { type: mongoose.Schema.Types.ObjectId, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined'],
      required: true,
    },
    themes: { type: Map, of: String, default: {} },
    lastSeq: { type: Number, default: 0 },
    unread: { type: Map, of: Number, default: {} },
    readThrough: { type: Map, of: Number, default: {} },
    deliveredThrough: { type: Map, of: Number, default: {} },
  },
  { timestamps: true },
);
schema.index({ participants: 1, updatedAt: -1, _id: -1 });
module.exports = mongoose.model('Conversation', schema);
