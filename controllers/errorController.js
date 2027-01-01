const AppError = require('../utils/appError');

const handleCastErrorDB = (err) => {
  const message = `invalid ${err.path}: ${err.value}`;
  return new AppError(message, 400);
};

const handleValidationErrorDB = (err) => {
  const errors = Object.values(err.errors || {}).map((el) => el.message);
  const message = `Invalid input data: ${errors.join('. ')}`;
  return new AppError(message, 400);
};

const handleDuplicateFieldsDB = (err) => {
  const keyValue = err.keyValue || {};
  const field = Object.keys(keyValue)[0] || 'field';
  const value = keyValue[field];
  const message = `Duplicate value '${value}' for field '${field}'. Please use another value!`;
  return new AppError(message, 400);
};

const JWT_ERROR_MESSAGES = {
  TokenExpiredError: 'Your token has expired! Please log in again.',
  JsonWebTokenError: 'Invalid token. Please log in again!',
  NotBeforeError: 'Token not active yet. Please log in again!',
};

const handleJWTError = (err) => {
  const message =
    JWT_ERROR_MESSAGES[err.name] || 'Invalid token. Please log in again!';
  return new AppError(message, 401);
};

// Translate driver/library errors into operational AppErrors in EVERY environment,
// so development and production behave consistently on bad client input.
const translateError = (err) => {
  let error = {
    ...err,
    message: err.message,
    name: err.name,
    stack: err.stack,
  };

  if (err.type === 'entity.too.large')
    error = new AppError(
      'The uploaded file or request exceeds the size limit.',
      413,
    );
  if (err.name === 'CastError') error = handleCastErrorDB(error);
  if (err.name === 'ValidationError') error = handleValidationErrorDB(error);
  if (err.code === 11000) error = handleDuplicateFieldsDB(error);
  if (err.name === 'VersionError')
    error = new AppError('This account changed. Please try again.', 409);
  if (JWT_ERROR_MESSAGES[err.name]) error = handleJWTError(error);

  return error;
};

const sendErrorDev = (err, res) => {
  res.status(err.statusCode).json({
    status: err.status,
    message: err.message,
    error: err,
    stack: err.stack,
  });
};

// Only operational errors (expected client failures) expose their message in production.
const sendErrorProd = (err, res) => {
  if (err.isOperational) {
    res.status(err.statusCode).json({
      status: err.status,
      message: err.message,
    });
  } else {
    console.error('ERROR 💥', err);
    res.status(500).json({
      status: 'error',
      message: 'Something went wrong :"(',
    });
  }
};

module.exports = (err, req, res, next) => {
  const error = translateError(err);
  error.statusCode = error.statusCode || 500;
  error.status = error.status || (error.statusCode >= 500 ? 'error' : 'fail');

  if (process.env.NODE_ENV === 'production') {
    sendErrorProd(error, res);
  } else {
    sendErrorDev(error, res);
  }
};
