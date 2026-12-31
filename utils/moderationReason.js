const AppError = require('./appError');

module.exports = (value) => {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (!reason || reason.length > 500)
    throw new AppError(
      'Provide a moderation reason of 1 to 500 characters.',
      400,
    );
  return reason;
};
