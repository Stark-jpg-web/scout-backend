const nodemailer = require('nodemailer');

exports.sendEmail = async ({ email, subject, message }) => {
  const port = Number(process.env.MAILTRAP_PORT) || 587;
  const transport = nodemailer.createTransport({
    host: process.env.MAILTRAP_HOST,
    port,
    secure: port === 465, // 465 uses implicit TLS; 587/2525 use STARTTLS
    connectionTimeout: 10000,
    socketTimeout: 10000,
    auth: {
      user: process.env.MAILTRAP_USER,
      pass: process.env.MAILTRAP_PASS,
    },
  });

  return transport.sendMail({
    from: process.env.EMAIL_FROM || 'Scout <no-reply@scout.app>',
    to: email,
    subject,
    text: message,
  });
};
