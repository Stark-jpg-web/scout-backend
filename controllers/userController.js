const User = require('../models/userModel');
const APIfeatures = require('../utils/apiFeatures');
const AppError = require('../utils/appError');
const catchAsync = require('../utils/catchAsync');
const moderationReason = require('../utils/moderationReason');

// Email changes require a separate mailbox-verification flow.
const ALLOWED_UPDATE_FIELDS = ['firstName', 'lastName'];

// Extract only explicitly allowed fields from req.body.
// This prevents mass assignment of password, role, _id, etc.
const pickAllowedFields = (body, allowedFields) => {
  const updates = {};
  allowedFields.forEach((field) => {
    if (body[field] !== undefined) updates[field] = body[field];
  });
  return updates;
};

exports.getAllUsers = catchAsync(async (req, res) => {
  const features = new APIfeatures(User.find(), req.query, {
    defaultSort: '_id',
  })
    .filter()
    .limitFields()
    .sort()
    .paginate();

  const users = await features.query.lean();
  res.status(200).json({
    status: 'success',
    results: users.length,
    data: { users },
  });
});

exports.getUser = catchAsync(async (req, res, next) => {
  // Do not call filter()/sort()/paginate() here: they switch the query to `find`,
  // which would return an array instead of a single user document.
  const features = new APIfeatures(User.findById(req.params.id), req.query, {
    defaultSort: '_id',
  }).limitFields();
  const user = await features.query.lean();

  if (!user) {
    return next(new AppError('No user found with that ID', 404));
  }

  return res.status(200).json({
    status: 'success',
    data: { user },
  });
});

// Self-service profile update: identity comes from the verified JWT, never from params.
exports.updateMe = catchAsync(async (req, res, next) => {
  const updates = pickAllowedFields(req.body, ALLOWED_UPDATE_FIELDS);

  if (Object.keys(updates).length === 0) {
    return next(new AppError('No allowed fields provided for update', 400));
  }

  const user = await User.findByIdAndUpdate(req.user.id, updates, {
    new: true,
    runValidators: true,
    context: 'query',
  });

  if (!user) {
    return next(new AppError('No user found with that ID', 404));
  }

  return res.status(200).json({
    status: 'success',
    data: { user },
  });
});

// Owner-or-admin update by :id (guarded by restrictToOwnerOrAdmin in userRoutes).
exports.updateUser = catchAsync(async (req, res, next) => {
  const updates = pickAllowedFields(req.body, ALLOWED_UPDATE_FIELDS);

  if (Object.keys(updates).length === 0) {
    return next(new AppError('No allowed fields provided for update', 400));
  }

  const user = await User.findByIdAndUpdate(req.params.id, updates, {
    new: true,
    runValidators: true,
    context: 'query',
  });

  if (!user) {
    return next(new AppError('No user found with that ID', 404));
  }

  return res.status(200).json({
    status: 'success',
    data: { user },
  });
});

// Soft-delete the authenticated user's own account.
exports.deleteMe = catchAsync(async (req, res) => {
  await User.findByIdAndUpdate(req.user.id, { active: false });
  res.status(204).send();
});

const removableAccount = (req) => {
  const { id } = req.params;
  if (!/^[a-f0-9]{24}$/i.test(id))
    throw new AppError('No user found with that ID', 404);
  if (id.toLowerCase() === req.user.id)
    throw new AppError('You cannot delete your own account here.', 403);
  return { _id: id, role: { $in: ['user', null] }, active: { $ne: false } };
};

exports.deletionEligibility = catchAsync(async (req, res) => {
  const target = await User.exists(removableAccount(req));
  res.json({ status: 'success', data: { canDelete: !!target } });
});

exports.deleteUser = catchAsync(async (req, res, next) => {
  const filter = removableAccount(req);
  const reason = moderationReason(req.body?.reason);
  const { username, password } = req.body;
  const target = await User.findOne(filter).select('username name');
  if (!target)
    return next(new AppError('This account cannot be deleted.', 403));
  if (
    typeof username !== 'string' ||
    username.trim() !== (target.username || target.name)
  )
    return next(new AppError('Type the current username to confirm.', 400));

  const admin = await User.findOne({ _id: req.user.id, role: 'admin' }).select(
    '+password',
  );
  if (
    !admin ||
    typeof password !== 'string' ||
    !password ||
    password.length > 256 ||
    !(await admin.correctPassword(password, admin.password))
  )
    return next(
      new AppError('Enter your current administrator password.', 403),
    );

  const user = await User.findOneAndUpdate(
    {
      ...filter,
      username: target.username ?? null,
      ...(target.username ? {} : { name: target.name }),
    },
    {
      $set: {
        active: false,
        accountRemoval: { actor: req.user.id, reason, at: new Date() },
      },
      $unset: { passwordResetToken: 1, passwordResetExpiry: 1 },
    },
  );

  if (!user) {
    return next(
      new AppError(
        'This account can no longer be deleted with this confirmation.',
        409,
      ),
    );
  }

  res.status(204).send();
});

// req.user was already loaded by authController.protect — no extra DB round-trip.
exports.getMe = (req, res) => {
  res.status(200).json({
    status: 'success',
    data: { user: req.user },
  });
};
