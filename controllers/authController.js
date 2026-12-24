const { promisify } = require('util');
const crypto = require('crypto');
const User = require('../models/userModel');
const AppError = require('../utils/appError');
const catchAsync = require('../utils/catchAsync');
const jwt = require('jsonwebtoken');
const { sendEmail } = require('../utils/email');

const signToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRY,
  });

exports.signUp = catchAsync(async (req, res) => {
  const newUser = await User.create({
    name: req.body.name,
    email: req.body.email,
    password: req.body.password,
    passwordConfirm: req.body.passwordConfirm,
  });
  const token = signToken(newUser._id);

  res.status(201).json({
    status: 'success',
    token,
    data: {
      user: newUser,
    },
  });
});

exports.login = catchAsync(async (req, res, next) => {
  //checking if the email and password are provided
  const { email, password } = req.body;
  if (!email || !password || !typeof password === String) {
    return next(new AppError('Please provide email and password', 400));
  }
  //checking if the user exists in the db and pass is correct
  const user = await User.findOne({ email }).select('+password');

  if (!user || !(await user.correctPassword(password, user.password))) {
    return next(new AppError('invalid email or password', 401));
  }
  const token = signToken(user._id);
  res.status(200).json({
    status: 'success',
    token,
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

exports.restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(
        new AppError("you don't have access perform this action.", 403),
      );
    }
    next();
  };
};

exports.forgotPassword = catchAsync(async (req, res, next) => {
  //check if userEmail exists
  const user = await User.findOne({ email: req.body.email });
  if (!user) {
    return next(new AppError('User is not found', 404));
  }

  // Generate the reset token; the model hashes it and logs it in development.
  // Later this raw token will be emailed to the user instead of logged.
  const resetToken = user.createPasswordResetToken();
  await user.save({ validateBeforeSave: false });

  if (process.env.NODE_ENV !== 'production') {
    console.log('Password reset requested for:', user.email);
  }

  // http://host/api/v1/users/resetPassword/<raw-token>
  const resetURL = `${req.protocol}://${req.get('host')}/api/v1/users/resetPassword/${resetToken}`;
  const message = `Forgot your password? Submit a PATCH request with your new password and passwordConfirm to: ${resetURL}.\nIf you didn't request this, please ignore this email.`;

  try {
    await sendEmail({
      email: user.email,
      subject: 'Your Scout password reset token (valid for 10 min)',
      message,
    });

    // In production the raw token must only travel by email, never in the response
    res.status(200).json({
      status: 'success',
      message: 'Reset token sent to email',
    });
  } catch (err) {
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
  });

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
  const token = signToken(user._id);

  res.status(200).json({
    status: 'success',
    token,
  });
});
