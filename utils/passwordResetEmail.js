const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ],
  );

module.exports = (user, resetURL) => {
  const url = new URL(resetURL);
  if (!['https:', 'http:'].includes(url.protocol)) {
    throw new Error('Password reset link must be an HTTP or HTTPS URL.');
  }
  const name = user.name || 'there';
  const link = escapeHtml(url.href);

  const spamNotice =
    'Important: Emails from Scout may arrive in your Spam or Junk folder. Please check there and mark us as not spam so you don’t miss future messages.';

  return {
    email: user.email,
    subject: 'Reset your Scout password',
    message: [
      `Hi ${name},`,
      'We received a request to reset the password for your Scout account.',
      `Choose a new password using this link. It expires in 10 minutes and can be used once.\n${url.href}`,
      'If the link has expired, request a new one.',
      'If you did not request this, ignore this email. Your password will stay the same.',
      spamNotice,
      'Keep this link private. Anyone with access to it can reset your password.',
      'The Scout team',
    ].join('\n\n'),
    html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Reset your Scout password</title>
</head>
<body style="margin:0;padding:0;background-color:#eee5db;color:#2a211d;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
  <div style="display:none;font-size:1px;color:#eee5db;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Choose a new password for your Scout account. Your reset link expires in 10 minutes.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#eee5db">
    <tr><td align="center" style="padding:32px 12px;">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#fffaf4;border:1px solid #e4d8ca;border-radius:16px;">
        <tr><td bgcolor="#171312" style="padding:32px 28px 36px;border-radius:16px 16px 0 0;">
          <p style="margin:0 0 32px;font-size:22px;line-height:28px;font-weight:bold;letter-spacing:4px;color:#d7a847;">SCOUT.</p>
          <p style="margin:0 0 12px;font-size:11px;line-height:18px;letter-spacing:2px;font-weight:bold;color:#d7a847;">YOUR ACCOUNT</p>
          <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:36px;line-height:43px;font-weight:normal;color:#f8f4ef;">Reset your password.</h1>
          <p style="margin:20px 0 0;font-size:16px;line-height:26px;color:#b8aba3;">A fresh start for your next great watch.</p>
        </td></tr>
        <tr><td style="padding:32px 28px 0;">
          <p style="margin:0 0 14px;font-size:18px;line-height:28px;font-weight:bold;">Hi ${escapeHtml(name)},</p>
          <p style="margin:0;font-size:16px;line-height:27px;color:#62534b;">We received a request to reset the password for your Scout account. Use the button below to choose a new one.</p>
        </td></tr>
        <tr><td style="padding:28px 28px 0;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
            <td bgcolor="#d7a847" style="border-radius:6px;mso-padding-alt:16px 28px;">
              <a href="${link}" style="display:inline-block;padding:16px 28px;border:1px solid #d7a847;border-radius:6px;font-size:15px;line-height:20px;font-weight:bold;color:#251d18;text-decoration:none;">Reset password &rarr;</a>
            </td>
          </tr></table>
          <p style="margin:16px 0 0;font-size:13px;line-height:22px;color:#62534b;">This link expires in <strong style="color:#2a211d;">10 minutes</strong> and can be used once. If it has expired, request a new one.</p>
        </td></tr>
        <tr><td style="padding:24px 28px 0;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#eee5db" style="padding:20px;border-radius:8px;">
            <h2 style="margin:0 0 8px;font-size:14px;line-height:22px;">Didn’t request a password reset?</h2>
            <p style="margin:0;font-size:13px;line-height:22px;color:#62534b;">You can ignore this email. Your password will stay the same unless you use the link to set a new one.</p>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:20px 28px 0;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#fff3d6" style="padding:14px 16px;border-left:4px solid #b98524;border-radius:6px;">
            <p style="margin:0;font-size:13px;line-height:22px;color:#2a211d;"><strong>${escapeHtml(spamNotice)}</strong></p>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:24px 28px 0;">
          <p style="margin:0 0 8px;font-size:12px;line-height:20px;color:#62534b;">If the button doesn’t work, copy and paste this link into your browser.</p>
          <p style="margin:0;font-size:12px;line-height:20px;word-break:break-all;overflow-wrap:anywhere;"><a href="${link}" style="color:#76531a;text-decoration:underline;word-break:break-all;">${link}</a></p>
        </td></tr>
        <tr><td style="padding:28px;">
          <p style="margin:0;font-size:14px;line-height:24px;">The Scout team</p>
        </td></tr>
      </table>
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;"><tr><td align="center" style="padding:24px 20px 0;">
        <p style="margin:0;font-size:11px;line-height:18px;color:#62534b;">Keep this link private. Anyone with access to it can reset your password.</p>
        <p style="margin:12px 0 0;font-size:11px;line-height:18px;color:#62534b;">SCOUT &nbsp;&middot;&nbsp; Discover. Collect. Remember.</p>
      </td></tr></table>
    </td></tr>
  </table>
</body>
</html>`,
  };
};
