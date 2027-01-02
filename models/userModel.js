const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const validator = require('validator');
const { validBirthDate } = require('../utils/profileValidation');
const { publicBadge } = require('../utils/badgeCatalog');

const userSchema = new mongoose.Schema(
  {
    reportedDeletionCount: { type: Number, default: 0, select: false },
    firstName: { type: String, trim: true, maxlength: 40 },
    lastName: { type: String, trim: true, maxlength: 40 },
    username: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true,
      match: /^[a-z0-9_]{3,30}$/,
    },
    dateOfBirth: {
      type: Date,
      validate: {
        validator: (v) => !v || validBirthDate(v.toISOString().slice(0, 10)),
        message: 'Invalid date of birth',
      },
    },
    avatar: { url: String, storageKey: { type: String, select: false } },
    bio: { type: String, trim: true, maxlength: 160 },
    status: {
      emoji: String,
      text: { type: String, maxlength: 60 },
      expiresAt: Date,
      updatedAt: Date,
      mediaTitle: { type: String, maxlength: 300 },
      mediaId: Number,
      mediaType: { type: String, enum: ['movie', 'tv'] },
    },
    banner: {
      artwork: { type: String, enum: ['scout-black-hole'] },
      mediaId: Number,
      mediaType: { type: String, enum: ['movie', 'tv'] },
      backdropPath: String,
      position: Number,
    },
    favoriteMovies: [Number],
    favoriteShows: [Number],
    favoriteGenres: [Number],
    socialVersion: { type: Number, default: 0, select: false },
    preferences: {
      messagesFrom: {
        type: String,
        enum: ['everyone', 'mutual', 'nobody'],
        default: 'everyone',
      },
      followMode: {
        type: String,
        enum: ['everyone', 'approval'],
        default: 'everyone',
      },
      followersPrivacy: {
        type: String,
        enum: ['public', 'followers', 'only_me'],
        default: 'public',
      },
      followingPrivacy: {
        type: String,
        enum: ['public', 'followers', 'only_me'],
        default: 'public',
      },
      followNotifications: { type: Boolean, default: true },
      theme: { type: String, enum: ['light', 'dark', 'system'] },
      language: { type: String, enum: ['en', 'ar'] },
      reducedMotion: Boolean,
      accentColor: { type: String, enum: ['gold', 'sage', 'rose', 'blue'] },
      activityPrivacy: {
        type: String,
        enum: ['public', 'friends', 'followers', 'only_me'],
        default: 'public',
      },
      favoritesPrivacy: {
        type: String,
        enum: ['public', 'friends', 'followers', 'only_me'],
        default: 'only_me',
      },
      watchlistPrivacy: {
        type: String,
        enum: ['public', 'friends', 'followers', 'only_me'],
        default: 'only_me',
      },
    },
    // Legacy self-reported age retained for compatibility. New accounts use dateOfBirth.
    // Age is self-reported at registration, not a date of birth or age check.
    age: {
      type: Number,
      min: 1,
      max: 120,
      validate: {
        validator: Number.isInteger,
        message: 'Age must be a whole number',
      },
    },
    ageRecordedAt: Date,
    emailVerifiedAt: Date,
    privacyAcceptedAt: Date,
    privacyVersion: String,
    name: {
      type: String,
      required: [true, 'Please provide your name'],
      trim: true,
      maxlength: [40, 'Your name must not exceed 40 characters'],
      minlength: [3, 'Your name must be at least 3 characters long'],
      unique: true,
    },
    email: {
      type: String,
      required: [true, 'Please provide your email'],
      trim: true,
      lowercase: true,
      unique: true,
      validate: [validator.isEmail, 'please provide a valid email address'],
    },
    password: {
      type: String,
      required: [true, 'Please provide your password'],
      trim: true,
      minlength: [8, 'Your password must be at least 8 characters long'],
      maxlength: [128, 'Your password must not exceed 128 characters'],
      select: false,
    },
    passwordConfirm: {
      type: String,
      required: [true, 'Please provide your password confirm'],
      trim: true,
      minlength: [8, 'Your password must be at least 8 characters long'],
      maxlength: [128, 'Your password must not exceed 128 characters'],
      select: false,
      validate: {
        validator: function (el) {
          return el === this.password;
        },
        message: `Password and passwordConfirm do not match`,
      },
    },
    changedPasswordAt: Date,
    passwordResetToken: {
      type: String,
      select: false,
    },
    passwordResetExpiry: {
      type: Date,
      select: false,
    },
    role: {
      type: String,
      enum: ['user', 'moderator', 'admin', 'owner'],
      default: 'user',
    },
    badges: [
      {
        _id: false,
        key: String,
        awardedAt: { type: Date, default: Date.now },
        editionNumber: Number,
      },
    ],
    equippedBadge: { type: String, default: null },
    sessionVersion: { type: Number, default: 0, select: false },
    active: {
      type: Boolean,
      default: true,
      select: false,
    },
    accountRemoval: {
      type: {
        actor: mongoose.Schema.Types.ObjectId,
        reason: String,
        at: Date,
      },
      select: false,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: {
      transform(doc, ret) {
        delete ret.password;
        delete ret.passwordConfirm;
        delete ret.passwordResetToken;
        delete ret.passwordResetExpiry;
        delete ret.sessionVersion;
        delete ret.accountRemoval;
        ret.badge = publicBadge(ret);
        if (ret.avatar) delete ret.avatar.storageKey;
        if (
          ret.status?.expiresAt &&
          new Date(ret.status.expiresAt) <= new Date()
        )
          delete ret.status;
        if (ret.dateOfBirth) {
          const now = new Date();
          const dob = new Date(ret.dateOfBirth);
          ret.age =
            now.getUTCFullYear() -
            dob.getUTCFullYear() -
            (now.getUTCMonth() < dob.getUTCMonth() ||
            (now.getUTCMonth() === dob.getUTCMonth() &&
              now.getUTCDate() < dob.getUTCDate())
              ? 1
              : 0);
        }
        return ret;
      },
    },
  },
);

userSchema.pre('save', async function () {
  if (!this.isModified('password')) {
    return;
  }
  if (!this.isNew) this.changedPasswordAt = Date.now();
  this.password = await bcrypt.hash(this.password, 12);
  this.passwordConfirm = undefined;
});

// Hide soft-deleted accounts from every normal read/update query.
// $ne: false also matches existing documents created before `active` existed.
// Mongoose 9 / Kareem removed callback-style `next`: hooks are plain async functions.
userSchema.pre(/^find/, async function () {
  if (!this.getOptions().includeInactive)
    this.where({ active: { $ne: false } });
});

userSchema.methods.correctPassword = async function (
  candidatePassword,
  userPassword,
) {
  return await bcrypt.compare(candidatePassword, userPassword);
};

userSchema.methods.changedPasswordAfter = function (JWTTimeStamp) {
  // Compare the JWT issue time with the last password change time.
  // If the token was issued before the password changed, access is denied.
  if (this.changedPasswordAt) {
    const changedPasswordTimeStamp = Math.floor(
      this.changedPasswordAt.getTime() / 1000,
      10,
    );
    return JWTTimeStamp < changedPasswordTimeStamp;
  }
  return false;
};

userSchema.methods.createPasswordResetToken = function () {
  // Generate a random, URL-safe token to send to the user's email
  const resetToken = crypto.randomBytes(32).toString('hex');

  // Store only the SHA-256 hash of the token in the database
  this.passwordResetToken = crypto
    .createHash('sha256')
    .update(resetToken)
    .digest('hex');

  // Token expires after 10 minutes (Date.now() is in milliseconds)
  this.passwordResetExpiry = new Date(Date.now() + 10 * 60 * 1000);

  return resetToken;
};
const User = mongoose.model('User', userSchema);

module.exports = User;
