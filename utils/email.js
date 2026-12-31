const nodemailer = require('nodemailer');

const RESEND_API_URL = 'https://api.resend.com/emails';
const EMAIL_TIMEOUT_MS = 10000;

const resendFailure = (message, responseCode, response) => {
  const error = new Error(message);
  error.code = 'ERESEND';
  error.responseCode = responseCode;
  error.response = response || '';
  return error;
};

// Resend's HTTPS API uses port 443, so it works on hosts that block outbound
// SMTP ports (25/465/587/2525) such as many free managed app platforms.
const sendWithResend = async ({ email, subject, message, html, token }) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS);
  try {
    const response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || 'Scout <onboarding@resend.dev>',
        to: [email],
        subject,
        text: message,
        ...(html ? { html } : {}),
      }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const detail =
        data?.message ||
        (Array.isArray(data?.errors) && data.errors[0]?.message) ||
        `Resend API request failed with status ${response.status}`;
      throw resendFailure(detail, response.status, detail);
    }
    return { messageId: data?.id };
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutError = new Error('Resend API request timed out.');
      timeoutError.code = 'ETIMEDOUT';
      throw timeoutError;
    }
    if (err instanceof TypeError) {
      const networkError = new Error(
        `Could not reach the Resend API: ${err.message}`,
      );
      networkError.code = 'ECONNECTION';
      throw networkError;
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
};

const sendWithSmtp = async ({ email, subject, message, html }) => {
  const port =
    Number(process.env.SMTP_PORT || process.env.MAILTRAP_PORT) || 587;
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST || process.env.MAILTRAP_HOST,
    port,
    secure: port === 465, // 465 uses implicit TLS; 587/2525 use STARTTLS
    requireTLS: port !== 465,
    greetingTimeout: EMAIL_TIMEOUT_MS,
    connectionTimeout: EMAIL_TIMEOUT_MS,
    socketTimeout: EMAIL_TIMEOUT_MS,
    auth: {
      user: process.env.SMTP_USER || process.env.MAILTRAP_USER,
      pass: process.env.SMTP_PASS || process.env.MAILTRAP_PASS,
    },
  });

  return transport.sendMail({
    from: process.env.EMAIL_FROM || 'Scout <no-reply@scout.app>',
    to: email,
    subject,
    text: message,
    ...(html ? { html } : {}),
  });
};

exports.sendEmail = async ({ email, subject, message, html }) => {
  const token = process.env.SMTP_TOKEN;
  const provider = process.env.EMAIL_PROVIDER || 'auto';
  if (!['auto', 'resend', 'smtp'].includes(provider)) {
    throw new Error('EMAIL_PROVIDER must be auto, resend or smtp.');
  }
  if (provider === 'resend' && !token) {
    throw new Error('Resend requires SMTP_TOKEN.');
  }
  if (
    provider === 'smtp' &&
    ![
      process.env.SMTP_HOST,
      process.env.SMTP_USER,
      process.env.SMTP_PASS,
    ].every(Boolean)
  ) {
    throw new Error('SMTP requires SMTP_HOST, SMTP_USER and SMTP_PASS.');
  }
  if (provider !== 'smtp' && token) {
    return sendWithResend({ email, subject, message, html, token });
  }
  return sendWithSmtp({ email, subject, message, html });
};
