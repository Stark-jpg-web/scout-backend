const test = require('node:test');
const assert = require('node:assert/strict');
const APIFeatures = require('../utils/apiFeatures');
const app = require('../app');
const errorController = require('../controllers/errorController');

const mockQuery = () => ({
  calls: {},
  find(condition) {
    this.calls.filter = condition;
    return this;
  },
  sort(value) {
    this.calls.sort = value;
    return this;
  },
  select(value) {
    this.calls.select = value;
    return this;
  },
  skip(value) {
    this.calls.skip = value;
    return this;
  },
  limit(value) {
    this.calls.limit = value;
    return this;
  },
});

const mockResponse = () => {
  const res = {
    statusCode: 200,
    body: null,
  };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
};

test('APIFeatures.filter allows only whitelisted comparison operators', () => {
  const query = mockQuery();
  new APIFeatures(query, {
    voteAverage: { gte: '8' },
    title: 'Arrival',
  }).filter();
  assert.deepEqual(query.calls.filter, {
    voteAverage: { $gte: '8' },
    title: 'Arrival',
  });

  assert.throws(
    () => new APIFeatures(mockQuery(), { role: { _ne: 'admin' } }).filter(),
    /Invalid filter operator/,
  );
  assert.throws(
    () => new APIFeatures(mockQuery(), { role: { $where: '1==1' } }).filter(),
    /Invalid field or parameter|Invalid filter operator/,
  );
  assert.throws(
    () => new APIFeatures(mockQuery(), { 'role.name': 'admin' }).filter(),
    /Invalid field or parameter/,
  );
});

test('APIFeatures sort/fields reject injection and paginate clamps values', () => {
  const query = mockQuery();
  new APIFeatures(query, {
    sort: '-voteAverage,title',
    fields: 'title,voteAverage',
    page: '-5',
    limit: '999',
  })
    .sort()
    .limitFields()
    .paginate();

  assert.equal(query.calls.sort, '-voteAverage title');
  assert.equal(query.calls.select, 'title voteAverage');
  assert.equal(query.calls.skip, 0);
  assert.equal(query.calls.limit, 100);

  assert.throws(
    () => new APIFeatures(mockQuery(), { sort: 'title;drop' }).sort(),
    /Invalid field or parameter/,
  );
  assert.throws(
    () => new APIFeatures(mockQuery(), { fields: '+password' }).limitFields(),
    /Invalid field or parameter/,
  );
});

test('errorController translates Mongoose/JWT errors in development too', () => {
  const originalEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  try {
    const validationRes = mockResponse();
    errorController(
      {
        name: 'ValidationError',
        errors: { email: { message: 'please provide a valid email address' } },
      },
      {},
      validationRes,
      () => {},
    );
    assert.equal(validationRes.statusCode, 400);
    assert.equal(validationRes.body.status, 'fail');
    assert.match(validationRes.body.message, /Invalid input data/);

    const jwtRes = mockResponse();
    errorController(
      { name: 'TokenExpiredError', message: 'jwt expired' },
      {},
      jwtRes,
      () => {},
    );
    assert.equal(jwtRes.statusCode, 401);
    assert.match(jwtRes.body.message, /expired/);
  } finally {
    process.env.NODE_ENV = originalEnv;
  }
});

test('errorController hides stack and internals in production, and never hangs when NODE_ENV is unset', () => {
  const originalEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const prodRes = mockResponse();
    errorController(
      { name: 'CastError', path: '_id', value: 'bad', stack: 'SECRET STACK' },
      {},
      prodRes,
      () => {},
    );
    assert.equal(prodRes.statusCode, 400);
    assert.equal(prodRes.body.stack, undefined);

    const unknownRes = mockResponse();
    errorController(new Error('internal db secret'), {}, unknownRes, () => {});
    assert.equal(unknownRes.statusCode, 500);
    assert.equal(unknownRes.body.message, 'Something went wrong :"(');

    delete process.env.NODE_ENV;
    const fallbackRes = mockResponse();
    errorController(new Error('unexpected'), {}, fallbackRes, () => {});
    assert.equal(fallbackRes.statusCode, 500);
  } finally {
    process.env.NODE_ENV = originalEnv;
  }
});

test('app security baseline, auth guards, and no header logging', async () => {
  const originalEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  const logged = [];
  const originalLog = console.log;
  console.log = (...args) => logged.push(args.join(' '));

  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const notFound = await fetch(`${base}/api/v1/does-not-exist`);
    assert.equal(notFound.status, 404);
    assert.equal(notFound.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(notFound.headers.get('x-powered-by'), null);

    const forbiddenOrigin = await fetch(`${base}/api/v1/does-not-exist`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(forbiddenOrigin.status, 403);

    const allowedOrigin = await fetch(`${base}/api/v1/does-not-exist`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(allowedOrigin.status, 404);
    assert.equal(
      allowedOrigin.headers.get('access-control-allow-origin'),
      'http://localhost:5173',
    );

    const injection = await fetch(
      `${base}/api/v1/media?voteAverage%5B%24ne%5D=0`,
    );
    assert.equal(injection.status, 400);

    const badSort = await fetch(`${base}/api/v1/media?sort=title%3Bdrop`);
    assert.equal(badSort.status, 400);

    const unauthenticatedWrite = await fetch(`${base}/api/v1/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tmdbId: 1 }),
    });
    assert.equal(unauthenticatedWrite.status, 401);

    const fakeBearer = 'Bearer super-secret-token-value';
    await fetch(`${base}/api/v1/users/me`, {
      headers: { Authorization: fakeBearer },
    });
    assert.ok(
      !logged.some((line) => line.includes('super-secret-token-value')),
      'Authorization header must never be logged',
    );
  } finally {
    console.log = originalLog;
    process.env.NODE_ENV = originalEnv;
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});
