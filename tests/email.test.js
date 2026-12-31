const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const { sendEmail } = require('../utils/email');

test('Gmail SMTP can be selected explicitly while a Resend token remains configured', async () => {
  const fields = [
    'EMAIL_PROVIDER',
    'SMTP_TOKEN',
    'SMTP_HOST',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_PORT',
    'EMAIL_FROM',
  ];
  const previous = Object.fromEntries(
    fields.map((field) => [field, process.env[field]]),
  );
  const originalTransport = nodemailer.createTransport;
  const originalFetch = global.fetch;
  let options;
  let delivered;
  try {
    Object.assign(process.env, {
      EMAIL_PROVIDER: 'smtp',
      SMTP_TOKEN: 'unused-resend-token',
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_USER: 'scout.seven.app@gmail.com',
      SMTP_PASS: 'test-app-password',
      SMTP_PORT: '465',
      EMAIL_FROM: 'Scout <scout.seven.app@gmail.com>',
    });
    global.fetch = async () => {
      throw new Error('Gmail must not use the Resend API');
    };
    nodemailer.createTransport = (config) => {
      options = config;
      return {
        sendMail: async (message) => {
          delivered = message;
          return { messageId: 'gmail-test' };
        },
      };
    };
    await sendEmail({
      email: 'recipient@example.com',
      subject: 'Scout',
      message: 'A test',
    });
    assert.equal(options.host, 'smtp.gmail.com');
    assert.equal(options.secure, true);
    assert.equal(options.auth.user, 'scout.seven.app@gmail.com');
    assert.equal(delivered.from, 'Scout <scout.seven.app@gmail.com>');
  } finally {
    nodemailer.createTransport = originalTransport;
    global.fetch = originalFetch;
    fields.forEach((field) => {
      if (previous[field] === undefined) delete process.env[field];
      else process.env[field] = previous[field];
    });
  }
});

test('SMTP settings work when the HTTPS token is absent', async () => {
  const keys = [
    'SMTP_TOKEN',
    'SMTP_HOST',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_PORT',
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const transport = nodemailer.createTransport;
  let settings;
  try {
    delete process.env.SMTP_TOKEN;
    process.env.SMTP_HOST = 'smtp.resend.com';
    process.env.SMTP_USER = 'resend';
    process.env.SMTP_PASS = 'test-only-key';
    process.env.SMTP_PORT = '465';
    nodemailer.createTransport = (options) => {
      settings = options;
      return { sendMail: async () => ({ messageId: 'smtp-test' }) };
    };
    await sendEmail({
      email: 'test@example.com',
      subject: 'Test',
      message: 'Test',
    });
    assert.equal(settings.host, 'smtp.resend.com');
    assert.equal(settings.port, 465);
    assert.equal(settings.secure, true);
    assert.deepEqual(settings.auth, { user: 'resend', pass: 'test-only-key' });
  } finally {
    nodemailer.createTransport = transport;
    keys.forEach((key) => {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    });
  }
});

test('Resend uses the HTTPS API with SMTP_TOKEN and preserves email contents and provider failures', async () => {
  const originalFetch = global.fetch;
  const token = process.env.SMTP_TOKEN;
  const from = process.env.EMAIL_FROM;
  try {
    process.env.SMTP_TOKEN = 'test-token';
    delete process.env.EMAIL_FROM;
    let request;
    global.fetch = async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'test' }),
      };
    };
    assert.deepEqual(
      await sendEmail({
        email: 'user@example.com',
        subject: 'Reset',
        message: 'Reset link',
        html: '<p>Reset link</p>',
      }),
      { messageId: 'test' },
    );
    assert.equal(request.url, 'https://api.resend.com/emails');
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers.Authorization, 'Bearer test-token');
    assert.deepEqual(request.body, {
      from: 'Scout <onboarding@resend.dev>',
      to: ['user@example.com'],
      subject: 'Reset',
      text: 'Reset link',
      html: '<p>Reset link</p>',
    });

    global.fetch = async () => ({
      ok: false,
      status: 403,
      json: async () => ({
        message: 'You can only send testing emails to your own email address.',
      }),
    });
    await assert.rejects(sendEmail({ email: 'user@example.com' }), {
      code: 'ERESEND',
      responseCode: 403,
      message: /own email address/,
    });
  } finally {
    global.fetch = originalFetch;
    if (token === undefined) delete process.env.SMTP_TOKEN;
    else process.env.SMTP_TOKEN = token;
    if (from === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = from;
  }
});
