const rotate = require('./rotatingEmail');
const variants = require('./emailVariants');

const appOrigin = () => {
  const url = new URL(
    process.env.CLIENT_URL ||
      process.env.CLIENT_RESET_URL ||
      'http://localhost:5173',
  );
  if (!['https:', 'http:'].includes(url.protocol))
    throw new Error('Invalid frontend URL');
  return url.origin;
};
exports.sendWelcomeEmail = (user) =>
  rotate('welcome', user.email, (index) =>
    variants('welcome', user, appOrigin(), index),
  );
exports.sendPasswordResetEmail = (user, resetURL) =>
  rotate('reset', user.email, (index) =>
    variants('reset', user, resetURL, index),
  );
exports.sendAccountAccessEmail = (email, token, language = 'en') =>
  rotate('access', email, (index) =>
    variants(
      'access',
      { email, language },
      `${appOrigin()}/auth/continue#token=${encodeURIComponent(token)}`,
      index,
    ),
  );
exports.sendBadgeAwardedEmail = (user, badge, giver) => {
  const context = {
    email: user.email,
    firstName: user.firstName,
    name: user.name,
    language: user.language,
    preferences: { language: user.preferences?.language },
    badge,
    giver: {
      username: giver?.username,
      firstName: giver?.firstName,
      name: giver?.name,
    },
  };
  return rotate('badge', user.email, (index) =>
    variants('badge', context, `${appOrigin()}/profile?tab=badges`, index),
  );
};
