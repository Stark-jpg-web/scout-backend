const AppError = require('./appError');

exports.validId = (value) =>
  typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
exports.validateMessage = (body) => {
  if (
    typeof body?.text !== 'string' ||
    !body.text.trim() ||
    body.text.length > 10000 ||
    typeof body.clientId !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,80}$/.test(body.clientId)
  )
    throw new AppError(
      'Enter a message of up to 10000 characters and a valid retry ID.',
      400,
    );
  return { body: body.text.trim(), clientId: body.clientId };
};
exports.contactMode = (preferences, mutual) => {
  const mode = preferences?.messagesFrom || 'everyone';
  if (mode === 'nobody' || (mode === 'mutual' && !mutual))
    throw new AppError('Messaging is unavailable for this account.', 403);
  return mutual ? 'accepted' : 'pending';
};
