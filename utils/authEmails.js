const { sendEmail } = require('./email');
const welcomeEmail = require('./welcomeEmail');
const passwordResetEmail = require('./passwordResetEmail');

exports.sendWelcomeEmail = (user) => sendEmail(welcomeEmail(user));

exports.sendPasswordResetEmail = (user, resetURL) =>
  sendEmail(passwordResetEmail(user, resetURL));

exports.sendAccountAccessEmail = (email, token) => {
  const origin = new URL(
    process.env.CLIENT_URL ||
      process.env.CLIENT_RESET_URL ||
      'http://localhost:5173',
  );
  if (!['http:', 'https:'].includes(origin.protocol))
    throw new Error('Invalid frontend URL');
  const link = `${origin.origin}/auth/continue#token=${token}`;
  return sendEmail({
    email,
    subject: 'Continue to Scout',
    message: `Continue signing in or creating your Scout account.\n\n${link}\n\nThis link expires in 15 minutes and can be used once. If you did not request it, ignore this email. Opening it does not sign you in.`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Continue to Scout</title></head><body style="margin:0;background:#eee5db;font-family:Arial,sans-serif;color:#2a211d;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fffaf4;border-radius:16px;"><tr><td style="background:#171312;padding:32px 28px;border-radius:16px 16px 0 0;"><p style="color:#d7a847;letter-spacing:4px;font-weight:bold;">SCOUT.</p><h1 style="font-family:Georgia,serif;font-weight:normal;color:#f8f4ef;">Your next chapter awaits.</h1></td></tr><tr><td style="padding:28px;font-size:15px;line-height:26px;"><p>Continue signing in or creating your Scout account.</p><p style="margin:28px 0;"><a href="${link}" style="display:inline-block;background:#d7a847;color:#251d18;padding:14px 24px;border-radius:6px;text-decoration:none;font-weight:bold;">Continue to Scout &rarr;</a></p><p>This link expires in <strong>15 minutes</strong> and can be used once. Opening it does not sign you in.</p><p>If you did not request this, you can ignore this email.</p><p style="font-size:12px;word-break:break-all;"><a style="color:#76531a;" href="${link}">${link}</a></p><p>The Scout team</p></td></tr></table></td></tr></table></body></html>`,
  });
};
