const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('stream');
const mongoose = require('mongoose');
const { v2: cloudinary } = require('cloudinary');
const database = require('../utils/database');
const storage = require('../utils/avatarStorage');
const app = require('../app');

test('MongoDB shares concurrent connection attempts and retries after failure', async () => {
  const { connect } = mongoose;
  const uri = process.env.DATABASE;
  const password = process.env.DATABASE_PASSWORD;
  let calls = 0;
  let release;
  process.env.DATABASE = 'mongodb://localhost/scout';
  mongoose.connect = (value, options) => {
    calls += 1;
    assert.equal(value, process.env.DATABASE);
    assert.equal(options.maxPoolSize, 5);
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  try {
    const first = database.connect();
    const second = database.connect();
    assert.equal(calls, 1);
    release(mongoose);
    await Promise.all([first, second]);
    mongoose.connect = async () => {
      calls += 1;
      throw new Error('test failure');
    };
    await assert.rejects(database.connect());
    mongoose.connect = async () => {
      calls += 1;
      return mongoose;
    };
    await database.connect();
    assert.equal(calls, 3);
    process.env.DATABASE = 'mongodb://<DB_PASSWORD>@localhost/scout';
    delete process.env.DATABASE_PASSWORD;
    await assert.rejects(database.connect(), /configuration/);
  } finally {
    mongoose.connect = connect;
    if (uri === undefined) delete process.env.DATABASE;
    else process.env.DATABASE = uri;
    if (password === undefined) delete process.env.DATABASE_PASSWORD;
    else process.env.DATABASE_PASSWORD = password;
  }
});

test('Cloudinary uploads processed bytes and deletes only Scout avatar keys', async () => {
  const originals = {
    upload: cloudinary.uploader.upload_stream,
    destroy: cloudinary.uploader.destroy,
    config: cloudinary.config,
  };
  const names = [
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
    'VERCEL',
  ];
  const saved = Object.fromEntries(names.map((key) => [key, process.env[key]]));
  process.env.VERCEL = '1';
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
  let destroyed;
  try {
    await assert.rejects(
      storage.upload(Buffer.from('test')),
      (error) => error.statusCode === 503,
    );
    process.env.CLOUDINARY_CLOUD_NAME = 'scout-test';
    process.env.CLOUDINARY_API_KEY = 'test-only';
    process.env.CLOUDINARY_API_SECRET = 'test-only';
    cloudinary.config = () => {};
    cloudinary.uploader.upload_stream = (options, callback) => {
      assert.equal(options.overwrite, false);
      assert.match(options.public_id, /^scout\/avatars\//);
      const stream = new PassThrough();
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('finish', () => {
        assert.equal(Buffer.concat(chunks).toString(), 'processed-image');
        callback(null, {
          secure_url: `https://res.cloudinary.com/scout-test/image/upload/v1/${options.public_id}.webp`,
        });
      });
      return stream;
    };
    cloudinary.uploader.destroy = async (key, options) => {
      destroyed = key;
      assert.equal(options.invalidate, true);
    };
    const avatar = await storage.upload(Buffer.from('processed-image'));
    assert.match(avatar.url, /^https:\/\/res.cloudinary.com\/scout-test\//);
    await storage.remove(avatar.storageKey);
    assert.equal(destroyed, avatar.storageKey.slice(11));
    destroyed = null;
    await storage.remove('cloudinary:someone-elses-image');
    assert.equal(destroyed, null);
  } finally {
    cloudinary.uploader.upload_stream = originals.upload;
    cloudinary.uploader.destroy = originals.destroy;
    cloudinary.config = originals.config;
    names.forEach((key) => {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    });
  }
});

test('Vercel API waits for MongoDB, health works without it, and failures return 503', async () => {
  const vercel = process.env.VERCEL;
  const secret = process.env.JWT_SECRET;
  const { connect } = database;
  process.env.VERCEL = '1';
  process.env.JWT_SECRET = 'deployment-test-only';
  let calls = 0;
  database.connect = async () => {
    calls += 1;
    throw new Error('private database error');
  };
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    let response = await fetch(`${origin}/api/v1/health`);
    assert.equal(response.status, 200);
    assert.equal(calls, 0);
    response = await fetch(`${origin}/api/v1/users/me`);
    assert.equal(response.status, 503);
    assert.equal(calls, 1);
    assert.doesNotMatch(
      (await response.json()).message,
      /private database error/,
    );
    database.connect = async () => {
      calls += 1;
    };
    response = await fetch(`${origin}/api/v1/users/me`);
    assert.equal(response.status, 401);
    assert.equal(calls, 2);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
    database.connect = connect;
    if (vercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = vercel;
    if (secret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = secret;
  }
});
