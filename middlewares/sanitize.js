const { sanitize } = require('express-mongo-sanitize');

const SANITIZE_OPTIONS = { replaceWith: '_' };

// Express 5 defines req.query as a getter-only property, so we shadow it on the
// request instance instead of assigning to it directly.
module.exports = (req, res, next) => {
  ['body', 'params', 'headers'].forEach((key) => {
    if (req[key]) {
      req[key] = sanitize(req[key], SANITIZE_OPTIONS);
    }
  });

  if (req.query) {
    const sanitizedQuery = sanitize({ ...req.query }, SANITIZE_OPTIONS);
    Object.defineProperty(req, 'query', {
      value: sanitizedQuery,
      configurable: true,
      enumerable: true,
      writable: true,
    });
  }

  next();
};
