const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { logger } = require('./logger');

let ephemeralDevSecret = null;

function getJwtSecret() {
  const envSecret = process.env.JWT_SECRET;
  if (envSecret && envSecret.length >= 16) return envSecret;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: JWT_SECRET environment variable must be set (min 16 chars) in production');
  }

  if (process.env.NODE_ENV === 'test') {
    return envSecret || 'test-secret-for-jest-only';
  }

  if (envSecret) {
    logger.warn('jwt_secret_weak', { length: envSecret.length });
    return envSecret;
  }

  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
    logger.warn('jwt_secret_ephemeral_dev', {
      msg: 'JWT_SECRET not set; generated ephemeral dev secret (sessions reset on restart)',
    });
  }
  return ephemeralDevSecret;
}

function getCookieOptions(overrides = {}) {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd || process.env.FORCE_SECURE_COOKIES === 'true',
    sameSite: isProd ? 'strict' : 'lax',
    path: '/',
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    ...overrides,
  };
}

function signAuthToken(payload, expiresIn = process.env.JWT_EXPIRES_IN || '1d') {
  return jwt.sign(
    {
      ...payload,
      jti: crypto.randomUUID(),
    },
    getJwtSecret(),
    { expiresIn, algorithm: 'HS256' }
  );
}

function verifyAuthToken(token) {
  return jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyWebhookHmac({ rawBody, signature, secret, timestamp, toleranceSec = 300 }) {
  if (!secret || !signature) return { valid: false, reason: 'missing_secret_or_signature' };
  if (timestamp) {
    const tsMs = Number(timestamp) > 1e12 ? Number(timestamp) : Number(timestamp) * 1000;
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > toleranceSec * 1000) {
      return { valid: false, reason: 'timestamp_out_of_tolerance' };
    }
  }
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const signedPayload = timestamp ? `${timestamp}.${bodyStr}` : bodyStr;
  const expectedHex = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  const provided = String(signature).replace(/^sha256=/i, '').trim();
  const valid = timingSafeEqualStr(expectedHex, provided);
  return { valid, reason: valid ? 'ok' : 'signature_mismatch' };
}

module.exports = {
  getJwtSecret,
  getCookieOptions,
  signAuthToken,
  verifyAuthToken,
  timingSafeEqualStr,
  verifyWebhookHmac,
};
