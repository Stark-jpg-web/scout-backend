const crypto = require('crypto');
const { promisify } = require('util');
const jwt = require('jsonwebtoken');
const validator = require('validator');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { awardEarlyBird } = require('../utils/badgeAwards');
const { validBirthDate } = require('../utils/profileValidation');
const User = require('../models/userModel');
const AppError = require('../utils/appError');
const catchAsync = require('../utils/catchAsync');
const {
  sendWelcomeEmail,
  sendPasswordResetEmail,
} = require('../utils/authEmails');

// Unknown emails still perform a password comparison to reduce timing differences.
const dummyPasswordHash = bcrypt.hash('Scout-account-timing-placeholder', 12);
const bcryptHashPattern = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

function legacyPasswordMatches(candidate, stored) {
  if (typeof candidate !== 'string' || typeof stored !== 'string') return false;
  const candidateBytes = Buffer.from(candidate);
  const storedBytes = Buffer.from(stored);
  return (
    candidateBytes.length === storedBytes.length &&
    crypto.timingSafeEqual(candidateBytes, storedBytes)
  );
}

const signToken = (id, sessionVersion = 0) =>
  jwt.sign({ id, purpose: 'session', sessionVersion }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRY || '7d',
  });

const createJWTToken = (user, statusCode, req, res, extraData = {}) => {
  const cookieDays = Number(process.env.JWT_COOKIE_EXPIRES_IN) || 5;
  const token = signToken(user._id, user.sessionVersion || 0);
  res.cookie('jwt', token, {
    expires: new Date(Date.now() + cookieDays * 24 * 60 * 60 * 1000),
    httpOnly: true,
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    sameSite: 'lax',
  });
  user.password = undefined;
  res.status(statusCode).json({
    status: 'success',
    token,
    data: { ...extraData, user },
  });
};
exports.createJWTToken = createJWTToken;

exports.signUp = catchAsync(async (req, res, next) => {
  let proof;
  try {
    proof = jwt.verify(req.body.signupTicket, process.env.JWT_SECRET, {
      algorithms: ['HS256'],
    });
  } catch (err) {
    return next(
      new AppError('Verify your email before creating an account.', 401),
    );
  }
  if (proof.purpose !== 'signup' || typeof proof.email !== 'string') {
    return next(
      new AppError('Verify your email before creating an account.', 401),
    );
  }
  const { firstName, lastName = '', username, dateOfBirth } = req.body;
  if (
    typeof firstName !== 'string' ||
    !firstName.trim() ||
    firstName.trim().length > 40 ||
    typeof lastName !== 'string' ||
    lastName.trim().length > 40 ||
    typeof username !== 'string' ||
    !/^[a-z0-9_]{3,30}$/.test(username) ||
    !validBirthDate(dateOfBirth) ||
    req.body.acceptPrivacy !== true
  ) {
    return next(
      new AppError(
        'Provide your first name, a valid username, a valid date of birth, and accept the privacy notice.',
        400,
      ),
    );
  }
  if (await User.exists({ email: proof.email })) {
    return next(new AppError('Please sign in to continue.', 409));
  }
  if (await User.exists({ $or: [{ username }, { name: username }] })) {
    return next(new AppError('Please choose another username.', 409));
  }
  const newUser = await User.create({
    // Keep the legacy unique name index compatible without touching existing users.
    name: username,
    username,
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    dateOfBirth,
    emailVerifiedAt: new Date(),
    privacyAcceptedAt: new Date(),
    privacyVersion: '2026-12-30',
    email: proof.email,
    password: req.body.password,
    passwordConfirm: req.body.passwordConfirm,
    preferences: {
      language: req.body.language === 'ar' ? 'ar' : 'en',
      favoritesPrivacy: 'public',
      watchlistPrivacy: 'public',
    },
  });
  // Account creation succeeds even if the optional welcome email fails.
  if (mongoose.connection.readyState === 1) {
    try {
      await awardEarlyBird(newUser.id);
      const updated = await User.findById(newUser.id);
      newUser.badges = updated.badges;
      newUser.equippedBadge = updated.equippedBadge;
    } catch {
      // The badge collection safely retries an incomplete award later.
      console.warn('Signup badge allocation deferred.');
    }
  }
  try {
    await sendWelcomeEmail({
      email: newUser.email,
      name: newUser.firstName || newUser.name,
      preferences: newUser.preferences,
    });
  } catch (err) {
    console.warn('Welcome email delivery failed.');
  }
  createJWTToken(newUser, 201, req, res);
});

exports.login = catchAsync(async (req, res, next) => {
  //checking if the email and password are provided
  const email =
    typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';
  const { password } = req.body;
  if (!validator.isEmail(email) || !password || typeof password !== 'string') {
    return next(new AppError('Please provide email and password', 400));
  }
  //checking if the user exists in the db and pass is correct
  const user = await User.findOne({ email }).select(
    '+password +sessionVersion',
  );
  const storedPassword = user?.password;
  const hasBcryptHash =
    typeof storedPassword === 'string' &&
    bcryptHashPattern.test(storedPassword);

  let passwordMatches;
  if (hasBcryptHash) {
    passwordMatches = await user.correctPassword(password, storedPassword);
  } else if (user && legacyPasswordMatches(password, storedPassword)) {
    passwordMatches = true;
  } else {
    passwordMatches = await bcrypt.compare(password, await dummyPasswordHash);
  }
  if (!user || !passwordMatches) {
    return next(new AppError('invalid email or password', 401));
  }
  // Upgrade legacy accounts that still store a plaintext password.
  if (!hasBcryptHash) {
    user.password = password;
    user.passwordConfirm = password;
    await user.save({ validateBeforeSave: false });
  }
  createJWTToken(user, 200, req, res);
});
exports.logout = catchAsync(async (req, res, next) => {
  res.cookie('jwt', 'loggedout', {
    expires: new Date(Date.now() + 10 * 1000),
    httpOnly: true,
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    sameSite: 'lax',
  });

  res.status(200).json({
    status: 'success',
    message: 'you are now logged out',
  });
});

exports.protect = catchAsync(async (req, res, next) => {
  let token;
  //get token
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.cookies && req.cookies.jwt) {
    token = req.cookies.jwt;
  }
  //verify token
  if (!token) {
    next(new AppError('Please log in to gain access', 401));
    return;
  }
  const decoded = await promisify(jwt.verify)(token, process.env.JWT_SECRET, {
    algorithms: ['HS256'],
  });
  if (!decoded.id || (decoded.purpose && decoded.purpose !== 'session')) {
    return next(new AppError('Please log in to gain access', 401));
  }

  //verify if user exists
  const freshUser = await User.findById(decoded.id, '+sessionVersion');

  if (!freshUser) {
    next(new AppError('This user connected to this token does not exist', 401));
    return;
  }
  if ((decoded.sessionVersion || 0) !== (freshUser.sessionVersion || 0))
    return next(new AppError('Please sign in again.', 401));

  //verify if pass has changed
  if (freshUser.changedPasswordAfter(decoded.iat)) {
    return next(
      new AppError(
        'the user has changed their password after the jwt was issued',
        401,
      ),
    );
  }
  //if all previous conditions were passed then user shall be granted access
  req.user = freshUser;
  next();
});

exports.restrictTo =
  (...roles) =>
  (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(
        new AppError("you don't have access perform this action.", 403),
      );
    }
    return next();
  };

// A user may only read/modify their own account; admins may act on any account.
exports.restrictToOwnerOrAdmin = (req, res, next) => {
  if (
    ['admin', 'owner'].includes(req.user.role) ||
    req.user.id === req.params.id
  ) {
    return next();
  }
  return next(
    new AppError("You don't have permission to access this user.", 403),
  );
};

const GENERIC_RESET_MESSAGE =
  'If an account with that email exists, a password reset link has been sent.';

exports.forgotPassword = catchAsync(async (req, res, next) => {
  const email =
    typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';
  if (!validator.isEmail(email))
    return next(new AppError('Please provide a valid email address.', 400));
  // Always respond identically so callers cannot enumerate registered emails.
  const user = await User.findOne({ email }).select(
    '+passwordResetToken +passwordResetExpiry',
  );

  if (user) {
    if (user.passwordResetToken && user.passwordResetExpiry > new Date())
      return res
        .status(200)
        .json({ status: 'success', message: GENERIC_RESET_MESSAGE });
    // Persist only the token hash; never log mailbox credentials.
    const resetToken = user.createPasswordResetToken();
    try {
      await user.save({ validateBeforeSave: false });
    } catch (error) {
      if (error.name !== 'VersionError') throw error;
      return res
        .status(200)
        .json({ status: 'success', message: GENERIC_RESET_MESSAGE });
    }

    const resetURLBase =
      process.env.CLIENT_RESET_URL ||
      `${(process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '')}/reset-password`;
    const resetURL = `${resetURLBase}/${resetToken}`;

    try {
      await sendPasswordResetEmail(user, resetURL);
    } catch (err) {
      // Log delivery diagnostics without credentials, recipient addresses or tokens.
      const providerResponse = String(err.response || err.message || '');
      let hint = 'Check the email provider dashboard for the delivery failure.';
      if (/only send.*(testing|own)|verify a domain/i.test(providerResponse)) {
        hint =
          'Resend test sender requires the recipient to be your Resend account email. Other recipients require a verified sender domain.';
      } else if (err.code === 'EAUTH') {
        hint =
          'Check SMTP_USER and SMTP_PASS for the configured SMTP_HOST, then redeploy the backend.';
      } else if (['EDNS', 'ECONNECTION', 'ETIMEDOUT'].includes(err.code)) {
        hint =
          'Cannot reach the SMTP server. Check DNS, firewall and network access.';
      }
      console.error('Password reset email delivery failed.', {
        code: err.code,
        responseCode: err.responseCode,
        command: err.command,
        hint,
      });
      // Never leave a live reset token behind when delivery fails.
      user.passwordResetToken = undefined;
      user.passwordResetExpiry = undefined;
      await user.save({ validateBeforeSave: false });

      // Keep the public response identical for registered and unknown addresses,
      // including provider rejection (for example Resend test-sender restrictions).
    }
  }

  res.status(200).json({
    status: 'success',
    message: GENERIC_RESET_MESSAGE,
  });
});

exports.resetPassword = catchAsync(async (req, res, next) => {
  //get user based on the token sent .. we need to hash the token first
  const hashedToken = crypto
    .createHash('sha256')
    .update(req.params.token)
    .digest('hex');

  //get user
  const user = await User.findOne({
    passwordResetToken: hashedToken,
    passwordResetExpiry: { $gt: Date.now() },
  }).select('+passwordResetToken +passwordResetExpiry +sessionVersion');

  //check if user exists
  if (!user) {
    return next(new AppError(`User dosen't exist or token expired.`, 400));
  }

  //update password
  user.password = req.body.password;
  user.passwordConfirm = req.body.passwordConfirm;
  user.passwordResetExpiry = undefined;
  user.passwordResetToken = undefined;
  user.sessionVersion = (user.sessionVersion || 0) + 1;

  await user.save();
  //log user in (send new jwt token to client)
  createJWTToken(user, 200, req, res);
});

exports.updateMyPassword = catchAsync(async (req, res, next) => {
  const user = await User.findById(req.user.id).select(
    '+password +sessionVersion',
  );

  if (
    !user ||
    !(await user.correctPassword(req.body.currentPassword, user.password)) ||
    !(req.body.password === req.body.passwordConfirm)
  ) {
    return next(new AppError('Invalid Password or password Confirmation', 401));
  }
  user.password = req.body.password;
  user.passwordConfirm = req.body.passwordConfirm;
  user.sessionVersion = (user.sessionVersion || 0) + 1;
  await user.save();
  createJWTToken(user, 200, req, res);
});
