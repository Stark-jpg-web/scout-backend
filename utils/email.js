const nodemailer = require('nodemailer');

exports.sendEmail = async ({ email, subject, message, html }) => {
  const useResend = Boolean(process.env.SMTP_TOKEN);
  const port = useResend ? 465 : Number(process.env.MAILTRAP_PORT) || 587;
  const transport = nodemailer.createTransport({
    host: useResend ? 'smtp.resend.com' : process.env.MAILTRAP_HOST,
    port,
    secure: port === 465, // 465 uses implicit TLS; 587/2525 use STARTTLS
    connectionTimeout: 10000,
    socketTimeout: 10000,
    auth: {
      user: useResend ? 'resend' : process.env.MAILTRAP_USER,
      pass: useResend ? process.env.SMTP_TOKEN : process.env.MAILTRAP_PASS,
    },
  });

  return transport.sendMail({
    from:
      process.env.EMAIL_FROM ||
      (useResend
        ? 'Scout <scout-onboarding@resend.dev>'
        : 'Scout <no-reply@scout.app>'),
    to: email,
    subject,
    text: message,
    ...(html ? { html } : {}),
  });
};
