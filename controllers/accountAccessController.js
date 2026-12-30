const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const validator = require('validator');
const User = require('../models/userModel');
const AccountAccess = require('../models/accountAccessModel');
const { sendAccountAccessEmail } = require('../utils/authEmails');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');

exports.requestAccess = catchAsync(async (req, res, next) => {
  const email =
    typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';
  if (!validator.isEmail(email) || email.length > 254) {
    return next(new AppError('Please provide a valid email address.', 400));
  }
  // No account lookup here. Both branches perform exactly the same work.
  const token = crypto.randomBytes(32).toString('hex');
  const challenge = await AccountAccess.create({
    email,
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  });
  try {
    await sendAccountAccessEmail(email, token);
  } catch (err) {
    await AccountAccess.deleteOne({ _id: challenge._id });
    console.error('Account access email delivery failed.', {
      code: err.code,
      responseCode: err.responseCode,
    });
  }
  res.status(202).json({
    status: 'success',
    message:
      'Check your inbox for a link to continue. If it does not arrive, check spam or try again later.',
  });
});

exports.verifyAccess = catchAsync(async (req, res, next) => {
  if (
    typeof req.body.token !== 'string' ||
    !/^[a-f0-9]{64}$/.test(req.body.token)
  ) {
    return next(
      new AppError('This link is invalid or expired. Request a new one.', 400),
    );
  }
  // Atomic consumption makes mailbox links single-use, including concurrent requests.
  const challenge = await AccountAccess.findOneAndDelete({
    tokenHash: crypto.createHash('sha256').update(req.body.token).digest('hex'),
    expiresAt: { $gt: new Date() },
  });
  if (!challenge)
    return next(
      new AppError('This link is invalid or expired. Request a new one.', 400),
    );
  const exists = await User.exists({ email: challenge.email });
  const signupTicket = exists
    ? undefined
    : jwt.sign(
        { purpose: 'signup', email: challenge.email },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '15m' },
      );
  return res.json({
    status: 'success',
    data: {
      email: challenge.email,
      next: exists ? 'password' : 'signup',
      signupTicket,
    },
  });
});
