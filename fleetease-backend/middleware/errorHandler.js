const { isCelebrateError } = require('celebrate');
const { captureException } = require('../utils/errorTracker');

class AppError extends Error {
  constructor(message, statusCode, code = null) {
    super(message);
    this.statusCode = statusCode;
    this.status = `${statusCode}`.startsWith('4') ? 'fail' : 'error';
    this.code = code;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

const handleValidationError = (err) => {
  const errors = Object.values(err.errors || {}).map((el) => el.message);
  return new AppError(`Invalid input data: ${errors.join('. ')}`, 400, 'VALIDATION_ERROR');
};

const handleJWTError = () =>
  new AppError('Invalid token. Please log in again.', 401, 'AUTH_INVALID');

const handleJWTExpiredError = () =>
  new AppError('Your session has expired. Please log in again.', 401, 'AUTH_EXPIRED');

const handlePgError = (err) => {
  if (err.code === '23505') {
    return new AppError('A record with that unique value already exists.', 409, 'DUPLICATE_ENTRY');
  }
  if (err.code === '23503') {
    return new AppError('Referenced record does not exist or is in use.', 400, 'FOREIGN_KEY_VIOLATION');
  }
  if (err.code === '22P02') {
    return new AppError('Invalid identifier or input format.', 400, 'INVALID_SYNTAX');
  }
  if (err.code === '57014') {
    return new AppError('Database query timed out.', 504, 'DB_TIMEOUT');
  }
  return null;
};

module.exports = (err, req, res, _next) => {
  let error = err;
  if (!(error instanceof AppError)) {
    const pgMapped = handlePgError(err);
    if (pgMapped) error = pgMapped;
    else if (err.name === 'ValidationError') error = handleValidationError(err);
    else if (err.name === 'JsonWebTokenError') error = handleJWTError();
    else if (err.name === 'TokenExpiredError') error = handleJWTExpiredError();
    else if (isCelebrateError(err)) {
      const msgs = [];
      err.details.forEach((v) => v.details.forEach((d) => msgs.push(d.message)));
      error = new AppError(`Validation error: ${msgs.join('. ')}`, 400, 'VALIDATION_ERROR');
    }
  }

  const statusCode = error.statusCode || 500;
  const status = error.status || (`${statusCode}`.startsWith('4') ? 'fail' : 'error');

  if (statusCode >= 500 || !error.isOperational) {
    captureException(error, {
      path: req.originalUrl,
      method: req.method,
      userId: req.user?.user_id,
    });
  }

  if (res.headersSent) return;

  const isDev = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  const payload = {
    status,
    error: error.isOperational || isDev ? error.message : 'Something went wrong. Please try again later.',
    message: error.isOperational || isDev ? error.message : 'Something went wrong. Please try again later.',
    ...(error.code ? { code: error.code } : {}),
    ...(req.requestId ? { requestId: req.requestId } : {}),
    ...(req.traceId ? { traceId: req.traceId } : {}),
    ...(isDev && statusCode >= 500 ? { stack: error.stack } : {}),
  };

  return res.status(statusCode).json(payload);
};

module.exports.AppError = AppError;
