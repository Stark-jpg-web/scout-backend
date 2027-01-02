const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ],
  );

// Keep email links tied to server configuration, never request headers.
const getAppURL = () => {
  const url = new URL(
    process.env.CLIENT_URL ||
      process.env.CLIENT_RESET_URL ||
      'http://localhost:5173',
  );
  if (!['https:', 'http:'].includes(url.protocol)) {
    throw new Error('CLIENT_URL must be an HTTP or HTTPS URL.');
  }
  return url.origin;
};

module.exports = (user) => {
  const name = user.name || 'there';
  const appURL = getAppURL();
  const features = [
    {
      number: '01',
      title: 'Find your next great watch',
      description:
        'Explore trending picks, new releases and genre collections. Switch between movies and TV, or search for a title you already have in mind.',
    },
    {
      number: '02',
      title: 'Make room for the ones you love',
      description:
        'Save interesting titles to your Watchlist for later. Add standouts to Favorites, then filter your collections to find the right pick.',
    },
    {
      number: '03',
      title: 'Keep your own film journal',
      description:
        'Give a title a personal rating from 1 to 10 and add a note about what stayed with you. Open its details to explore trailers, cast and more.',
    },
  ];
  const note =
    'Your watchlist, favorites, ratings and notes are saved securely to your Scout account. Sign in on another device to access your collection.';
  const spamNotice =
    'Important: Emails from Scout may arrive in your Spam or Junk folder. Please check there and mark us as not spam so you don’t miss future messages.';

  return {
    email: user.email,
    subject: 'Welcome to Scout',
    message: [
      `Hi ${name},`,
      'Your Scout account is ready.',
      'Your next great watch starts here.',
      ...features.map((feature) => `${feature.title}\n${feature.description}`),
      `Start exploring ${appURL}`,
      `Watchlist ${appURL}/watchlist`,
      `Favorites ${appURL}/favorites`,
      'Make Scout feel like home. Switch between English and Arabic or choose a light or dark theme in Settings.',
      note,
      spamNotice,
      'Happy watching,\nThe Scout team',
      'You received this welcome email because an account was created with your email address. If this was not you, you can ignore this message.',
    ].join('\n\n'),
    html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Welcome to Scout</title>
</head>
<body style="margin:0;padding:0;background-color:#eee5db;color:#2a211d;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
  <div style="display:none;font-size:1px;color:#eee5db;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Discover your next watch. Save your favorites. Keep your story of every film.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#eee5db">
    <tr><td align="center" style="padding:32px 12px;">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#fffaf4;border:1px solid #e4d8ca;border-radius:16px;">
        <tr><td bgcolor="#171312" style="padding:32px 28px 36px;border-radius:16px 16px 0 0;">
          <p style="margin:0 0 32px;font-size:22px;line-height:28px;font-weight:bold;letter-spacing:4px;color:#d7a847;">SCOUT<span style="color:#d7a847;">.</span></p>
          <p style="margin:0 0 12px;font-size:11px;line-height:18px;letter-spacing:2px;font-weight:bold;color:#d7a847;">YOUR PERSONAL FILM JOURNAL</p>
          <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:36px;line-height:43px;font-weight:normal;color:#f8f4ef;">Your next great watch<br>starts here.</h1>
          <p style="margin:20px 0 0;font-size:16px;line-height:26px;color:#b8aba3;">A place for the films you love,<br>and the ones you haven’t found yet.</p>
        </td></tr>
        <tr><td style="padding:32px 28px 12px;">
          <p style="margin:0 0 14px;font-size:18px;line-height:28px;font-weight:bold;">Hi ${escapeHtml(name)},</p>
          <p style="margin:0;font-size:16px;line-height:27px;color:#62534b;">Your Scout account is ready. Whether you’re chasing your next favorite film or planning a weekend series, here’s where to begin.</p>
        </td></tr>
        <tr><td style="padding:12px 28px 8px;">
          ${features
            .map(
              (
                feature,
              ) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td width="42" valign="top" style="padding:20px 0;border-bottom:1px solid #e4d8ca;font-size:12px;line-height:25px;font-weight:bold;color:#8a6019;">${feature.number}</td>
              <td valign="top" style="padding:20px 0;border-bottom:1px solid #e4d8ca;">
                <h2 style="margin:0 0 7px;font-size:17px;line-height:25px;color:#2a211d;">${feature.title}</h2>
                <p style="margin:0;font-size:14px;line-height:23px;color:#62534b;">${feature.description}</p>
              </td>
            </tr>
          </table>`,
            )
            .join('')}
        </td></tr>
        <tr><td style="padding:24px 28px 12px;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
            <td bgcolor="#d7a847" style="border-radius:6px;mso-padding-alt:16px 28px;">
              <a href="${escapeHtml(appURL)}" style="display:inline-block;padding:16px 28px;border:1px solid #d7a847;border-radius:6px;font-size:15px;line-height:20px;font-weight:bold;color:#251d18;text-decoration:none;">Start exploring Scout &rarr;</a>
            </td>
          </tr></table>
          <p style="margin:18px 0 0;font-size:13px;line-height:23px;"><a href="${escapeHtml(appURL)}/watchlist" style="color:#76531a;text-decoration:underline;">Your Watchlist</a> &nbsp;&middot;&nbsp; <a href="${escapeHtml(appURL)}/favorites" style="color:#76531a;text-decoration:underline;">Your Favorites</a></p>
        </td></tr>
        <tr><td style="padding:20px 28px 0;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#eee5db" style="padding:20px;border-radius:8px;">
            <h2 style="margin:0 0 8px;font-size:14px;line-height:22px;">Make Scout feel like home</h2>
            <p style="margin:0;font-size:13px;line-height:22px;color:#62534b;">Browse in English or Arabic and choose a light or dark theme from Settings.</p>
          </td></tr></table>
          <p style="margin:18px 0 0;font-size:12px;line-height:20px;color:#62534b;">${note}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:16px;"><tr><td bgcolor="#fff3d6" style="padding:14px 16px;border-left:4px solid #b98524;border-radius:6px;">
            <p style="margin:0;font-size:13px;line-height:22px;color:#2a211d;"><strong>${escapeHtml(spamNotice)}</strong></p>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:24px 28px 32px;">
          <p style="margin:0;font-size:14px;line-height:24px;">Happy watching,<br><strong>The Scout team</strong></p>
        </td></tr>
      </table>
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;"><tr><td align="center" style="padding:24px 20px 0;">
        <p style="margin:0;font-size:11px;line-height:18px;color:#62534b;">You received this welcome email because an account was created with your email address. If this was not you, you can ignore this message.</p>
        <p style="margin:12px 0 0;font-size:11px;line-height:18px;color:#62534b;">SCOUT &nbsp;&middot;&nbsp; Discover. Collect. Remember.</p>
      </td></tr></table>
    </td></tr>
  </table>
</body>
</html>`,
  };
};
