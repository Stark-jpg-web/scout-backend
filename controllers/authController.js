const crypto = require('crypto');
const { promisify } = require('util');
const jwt = require('jsonwebtoken');
const User = require('../models/userModel');
const AppError = require('../utils/appError');
const catchAsync = require('../utils/catchAsync');
const { sendEmail } = require('../utils/email');

const signToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRY,
  });

const createJWTToken = (user, statusCode, req, res) => {
  const cookieDays = Number(process.env.JWT_COOKIE_EXPIRES_IN) || 5;
  const token = signToken(user._id);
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
    data: { user },
  });
};

exports.signUp = catchAsync(async (req, res) => {
  const newUser = await User.create({
    name: req.body.name,
    email: req.body.email,
    password: req.body.password,
    passwordConfirm: req.body.passwordConfirm,
  });
  createJWTToken(newUser, 201, req, res);
});

exports.login = catchAsync(async (req, res, next) => {
  //checking if the email and password are provided
  const { email, password } = req.body;
  if (!email || !password || typeof password !== 'string') {
    return next(new AppError('Please provide email and password', 400));
  }
  //checking if the user exists in the db and pass is correct
  const user = await User.findOne({ email }).select('+password');

  if (!user || !(await user.correctPassword(password, user.password))) {
    return next(new AppError('invalid email or password', 401));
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
  const decoded = await promisify(jwt.verify)(token, process.env.JWT_SECRET);

  //verify if user exists
  const freshUser = await User.findById(decoded.id);

  if (!freshUser) {
    next(new AppError('This user connected to this token does not exist', 401));
    return;
  }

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
  if (req.user.role === 'admin' || req.user.id === req.params.id) {
    return next();
  }
  return next(
    new AppError("You don't have permission to access this user.", 403),
  );
};

const GENERIC_RESET_MESSAGE =
  'If an account with that email exists, a password reset link has been sent.';

exports.forgotPassword = catchAsync(async (req, res, next) => {
  // Always respond identically so callers cannot enumerate registered emails.
  const user = await User.findOne({ email: req.body.email }).select(
    '+passwordResetToken +passwordResetExpiry',
  );

  if (user) {
    // The model hashes the raw token and only logs it when LOG_RESET_TOKEN=true.
    const resetToken = user.createPasswordResetToken();
    await user.save({ validateBeforeSave: false });

    const resetURLBase =
      process.env.CLIENT_RESET_URL ||
      `${req.protocol}://${req.get('host')}/api/v1/users/resetPassword`;
    const resetURL = `${resetURLBase}/${resetToken}`;
    const message = `Forgot your password? Open this link to choose a new password (valid for 10 min): ${resetURL}\nIf you didn't request this, please ignore this email.`;

    try {
      await sendEmail({
        email: user.email,
        subject: 'Your Scout password reset token (valid for 10 min)',
        message,
      });
    } catch (err) {
      // Never leave a live reset token behind when delivery fails.
      user.passwordResetToken = undefined;
      user.passwordResetExpiry = undefined;
      await user.save({ validateBeforeSave: false });

      return next(
        new AppError(
          'Something went wrong sending the reset email. Please try again later.',
          500,
        ),
      );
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
  }).select('+passwordResetToken +passwordResetExpiry');

  //check if user exists
  if (!user) {
    return next(new AppError(`User dosen't exist or token expired.`, 400));
  }

  //update password
  user.password = req.body.password;
  user.passwordConfirm = req.body.passwordConfirm;
  user.passwordResetExpiry = undefined;
  user.passwordResetToken = undefined;

  await user.save();
  //log user in (send new jwt token to client)
  createJWTToken(user, 200, req, res);
});

exports.updateMyPassword = catchAsync(async (req, res, next) => {
  const user = await User.findById(req.user.id).select('+password');

  if (
    !user ||
    !(await user.correctPassword(req.body.currentPassword, user.password)) ||
    !(req.body.password === req.body.passwordConfirm)
  ) {
    return next(new AppError('Invalid Password or password Confirmation', 401));
  }
  user.password = req.body.password;
  user.passwordConfirm = req.body.passwordConfirm;
  await user.save();
  createJWTToken(user, 200, req, res);
});
