const mongoose = require('mongoose');

const librarySchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Library item must belong to a user'],
    },
    mediaId: {
      type: Number,
      required: [true, 'Library item must reference a TMDB media ID'],
      min: [1, 'TMDB ID must be a positive number'],
    },
    mediaType: {
      type: String,
      required: [true, 'Library item must specify a media type'],
      enum: {
        values: ['movie', 'tv'],
        message: 'Media type must be either movie or tv',
      },
    },
    // Display snapshot supplied by the client or hydrated from the TMDB cache.
    title: {
      type: String,
      trim: true,
      default: '',
    },
    posterPath: {
      type: String,
      trim: true,
      default: '',
    },
    releaseDate: {
      type: String,
      trim: true,
      default: '',
    },
    genreIds: [Number],
    voteAverage: {
      type: Number,
      min: [0, 'Average vote must be at least 0'],
      max: [10, 'Average vote cannot exceed 10'],
      default: null,
    },
    isWatched: { type: Boolean, default: false },
    watchedAt: { type: Date, default: null },
    isFavorite: {
      type: Boolean,
      default: false,
    },
    isWatchlisted: {
      type: Boolean,
      default: false,
    },
    userRating: {
      type: Number,
      min: [1, 'Rating must be at least 1'],
      max: [10, 'Rating cannot exceed 10'],
      default: null,
    },
    personalNotes: {
      type: String,
      trim: true,
      maxlength: [2000, 'Personal notes must not exceed 2000 characters'],
      default: '',
    },
    favoriteAt: {
      type: Date,
      default: null,
    },
    watchlistAt: {
      type: Date,
      default: null,
    },
    ratedAt: {
      type: Date,
      default: null,
    },
    addedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// One document per (user, media): favorites, watchlist, and ratings share it.
// mediaType is part of the key because TMDB movie 550 and TV 550 are distinct.
librarySchema.index({ user: 1, mediaId: 1, mediaType: 1 }, { unique: true });
librarySchema.index({ user: 1, _id: 1 });
librarySchema.index({ user: 1, addedAt: -1 });
librarySchema.index({ user: 1, updatedAt: -1 });
librarySchema.index({ user: 1, isFavorite: 1, addedAt: -1 });
librarySchema.index({ user: 1, isWatchlisted: 1, addedAt: -1 });
librarySchema.index({ user: 1, userRating: 1 });

librarySchema.index({ user: 1, isWatched: 1, watchedAt: -1, _id: -1 });
module.exports = mongoose.model('Library', librarySchema);
