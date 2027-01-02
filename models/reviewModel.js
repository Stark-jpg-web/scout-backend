const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema(
  {
    mediaTitle: { type: String, maxlength: 300, trim: true },
    deletedAt: Date,
    removedByModeration: Boolean,
    moderation: {
      type: { actor: mongoose.Schema.Types.ObjectId, reason: String },
      select: false,
    },
    mediaId: {
      type: Number,
      required: [true, 'Review must belong to a TMDB media item'],
      index: true,
    },
    mediaType: {
      type: String,
      required: [true, 'Review must specify a media type'],
      enum: {
        values: ['movie', 'tv'],
        message: 'Media type must be either movie or tv',
      },
      default: 'movie',
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Review must belong to a user'],
    },
    rating: {
      type: Number,
      min: [1, 'Rating must be at least 1.0'],
      max: [10, 'Rating cannot exceed 10.0'],
    },
    content: {
      type: String,
      default: '',
      trim: true,
    },
    mentions: [
      {
        _id: false,
        username: String,
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      },
    ],
    containsSpoilers: {
      type: Boolean,
      default: false,
    },
    parentCommentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Review',
      default: null,
      index: true,
    },
    reactions: {
      like: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      dislike: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      love: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      funny: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      surprised: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    },
    isReported: {
      type: Boolean,
      default: false,
    },
    reportCount: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// Prevent duplicate top-level reviews for the same media item by the same user
reviewSchema.index(
  { mediaId: 1, user: 1, parentCommentId: 1, mediaType: 1 },
  { unique: true },
);

// Index to optimize reverse-chronological review retrieval for feeds
reviewSchema.index({
  mediaId: 1,
  mediaType: 1,
  parentCommentId: 1,
  createdAt: -1,
});
reviewSchema.index({ user: 1, createdAt: -1 });

// Virtual populate for nested replies in threaded discussions
reviewSchema.virtual('replies', {
  ref: 'Review',
  foreignField: 'parentCommentId',
  localField: '_id',
});

//Query Middleware: Populate user profile metadata on find queries
reviewSchema.pre(['find', 'findOne'], function () {
  this.populate({
    path: 'user',
    select: 'name firstName username avatar.url badges equippedBadge role',
  });
});

// Static Method: Aggregate average rating and total vote count on Media.
// mediaType is part of the identity so movie 550 and tv 550 never mix.
reviewSchema.statics.calcAverageRatings = async function (mediaId, mediaType) {
  const stats = await this.aggregate([
    {
      $match: {
        mediaId,
        mediaType,
        deletedAt: { $exists: false },
        parentCommentId: null, // replies don't carry a rating
        rating: { $exists: true, $ne: null },
      },
    },
    {
      $group: {
        _id: '$mediaId',
        nRating: { $sum: 1 },
        avgRating: { $avg: '$rating' },
      },
    },
  ]);

  const voteCount = stats.length > 0 ? stats[0].nRating : 0;
  const voteAverage =
    stats.length > 0 ? Math.round(stats[0].avgRating * 10) / 10 : 0;

  // No upsert: Media docs are created by the TMDB cache, not by reviews.
  // If the title isn't cached yet, this is a harmless no-op.
  await mongoose
    .model('Media')
    .findOneAndUpdate(
      { tmdbId: mediaId, mediaType },
      { voteCount, voteAverage },
      { returnDocument: 'after' },
    );
};

// Document Middleware: Recalculate average ratings after saving a review
reviewSchema.post('save', async function () {
  if (this.parentCommentId) return;
  await this.constructor.calcAverageRatings(this.mediaId, this.mediaType);
});

// Query Middleware: Recalculate average ratings after updating or deleting a review
reviewSchema.post(/^findOneAnd/, async (doc) => {
  if (doc) {
    await doc.constructor.calcAverageRatings(doc.mediaId, doc.mediaType);
  }
});

const Review = mongoose.model('Review', reviewSchema);

module.exports = Review;
