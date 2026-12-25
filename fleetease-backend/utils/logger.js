const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');

const traceStorage = new AsyncLocalStorage();

const REDACT_KEYS = new Set([
  'password',
  'password_hash',
  'newPassword',
  'currentPassword',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
  'cookie',
  'set-cookie',
  'secret',
  'totp',
  'otp',
  'mfacode',
  'backupcode',
  'razorpay_signature',
  'api_key',
  'apiKey',
  'x-webhook-signature',
]);

function redactObject(value, depth = 0) {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactObject(item, depth + 1));
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (REDACT_KEYS.has(key.toLowerCase()) || /secret|password|token|authorization/i.test(key)) {
      out[key] = '[REDACTED]';
    } else if (val instanceof Error) {
      out[key] = { name: val.name, message: val.message, code: val.code, stack: val.stack };
    } else {
      out[key] = redactObject(val, depth + 1);
    }
  }
  return out;
}

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, fatal: 50 };
const configuredLevel = LEVELS[process.env.LOG_LEVEL] || (process.env.NODE_ENV === 'test' ? 40 : 20);

function emit(level, message, meta = {}) {
  if ((LEVELS[level] || 20) < configuredLevel) return;
  const ctx = traceStorage.getStore() || {};
  const payload = {
    ts: new Date().toISOString(),
    level,
    service: process.env.SERVICE_NAME || 'drivio-api',
    env: process.env.NODE_ENV || 'development',
    pid: process.pid,
    instanceId: process.env.INSTANCE_ID || process.env.HOSTNAME || 'local',
    ...(ctx.traceId ? { traceId: ctx.traceId } : {}),
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    ...(ctx.spanId ? { spanId: ctx.spanId } : {}),
    ...(ctx.userId ? { userId: ctx.userId } : {}),
    msg: typeof message === 'string' ? message : String(message),
    ...(meta && typeof meta === 'object' ? redactObject(meta) : {}),
  };

  const line = JSON.stringify(payload);
  if (level === 'error' || level === 'fatal') {
    process.stderr.write(line + '\n');
  } else if (level === 'warn') {
    process.stderr.write(line + '\n');
  } else {
    process.stdout.write(line + '\n');
  }
}

const logger = {
  debug: (msg, meta) => emit('debug', msg, meta),
  info: (msg, meta) => emit('info', msg, meta),
  warn: (msg, meta) => emit('warn', msg, meta),
  error: (msg, meta) => emit('error', msg, meta),
  fatal: (msg, meta) => emit('fatal', msg, meta),
  child: (baseMeta = {}) => ({
    debug: (msg, meta) => emit('debug', msg, { ...baseMeta, ...meta }),
    info: (msg, meta) => emit('info', msg, { ...baseMeta, ...meta }),
    warn: (msg, meta) => emit('warn', msg, { ...baseMeta, ...meta }),
    error: (msg, meta) => emit('error', msg, { ...baseMeta, ...meta }),
    fatal: (msg, meta) => emit('fatal', msg, { ...baseMeta, ...meta }),
  }),
};

function generateTraceId() {
  return crypto.randomBytes(16).toString('hex');
}

function generateSpanId() {
  return crypto.randomBytes(8).toString('hex');
}

module.exports = {
  logger,
  traceStorage,
  redactObject,
  generateTraceId,
  generateSpanId,
};
