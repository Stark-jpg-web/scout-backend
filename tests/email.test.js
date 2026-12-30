const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const { sendEmail } = require('../utils/email');

test('Resend uses SMTP_TOKEN and preserves email contents and provider failures', async () => {
  const original = nodemailer.createTransport;
  const token = process.env.SMTP_TOKEN;
  const from = process.env.EMAIL_FROM;
  try {
    process.env.SMTP_TOKEN = 'test-token';
    delete process.env.EMAIL_FROM;
    let config;
    let mail;
    nodemailer.createTransport = (options) => {
      config = options;
      return {
        sendMail: async (message) => {
          mail = message;
          return { messageId: 'test' };
        },
      };
    };
    assert.deepEqual(
      await sendEmail({
        email: 'user@example.com',
        subject: 'Reset',
        message: 'Reset link',
      }),
      { messageId: 'test' },
    );
    assert.equal(config.host, 'smtp.resend.com');
    assert.equal(config.port, 465);
    assert.equal(config.secure, true);
    assert.deepEqual(config.auth, { user: 'resend', pass: 'test-token' });
    assert.deepEqual(mail, {
      from: 'Scout <scout-onboarding@resend.dev>',
      to: 'user@example.com',
      subject: 'Reset',
      text: 'Reset link',
    });
    const failure = new Error('Delivery failed');
    nodemailer.createTransport = () => ({
      sendMail: async () => {
        throw failure;
      },
    });
    await assert.rejects(sendEmail({ email: 'user@example.com' }), failure);
  } finally {
    nodemailer.createTransport = original;
    if (token === undefined) delete process.env.SMTP_TOKEN;
    else process.env.SMTP_TOKEN = token;
    if (from === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = from;
  }
});
