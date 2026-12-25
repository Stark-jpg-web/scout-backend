const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const validator = require('validator');

const userSchema = new mongoose.Schema(
  {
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
      enum: ['user', 'moderator', 'admin'],
      default: 'user',
    },
    active: {
      type: Boolean,
      default: true,
      select: false,
    },
  },
  {
    toJSON: {
      transform(doc, ret) {
        delete ret.password;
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
  this.find({ active: { $ne: false } });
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

  if (process.env.LOG_RESET_TOKEN === 'true') {
    console.log('Raw reset token:', resetToken);
    console.log('Hashed reset token in DB:', this.passwordResetToken);
  }

  return resetToken;
};
const User = mongoose.model('User', userSchema);

module.exports = User;
