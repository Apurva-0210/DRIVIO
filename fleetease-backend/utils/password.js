const bcrypt = require('bcrypt');
const { logger } = require('./logger');

let argon2 = null;
try {
  argon2 = require('argon2');
} catch (err) {
  logger.warn('argon2_unavailable_fallback_bcrypt', { error: err.message });
}

const ARGON2_OPTIONS = {
  type: argon2 ? argon2.argon2id : undefined,
  memoryCost: Number(process.env.ARGON2_MEMORY_KB || 65536), // 64 MiB
  timeCost: Number(process.env.ARGON2_TIME_COST || 3),
  parallelism: Number(process.env.ARGON2_PARALLELISM || 1),
};

async function hashPassword(plaintext) {
  if (argon2) {
    return argon2.hash(String(plaintext), ARGON2_OPTIONS);
  }
  return bcrypt.hash(String(plaintext), 12);
}

function isArgon2Hash(hash) {
  return typeof hash === 'string' && hash.startsWith('$argon2');
}

function isBcryptHash(hash) {
  return typeof hash === 'string' && /^\$2[aby]\$/.test(hash);
}

/**
 * Verifies password against Argon2id (preferred) or legacy bcrypt hash.
 * Returns { valid: boolean, needsRehash: boolean } so callers can
 * transparently upgrade bcrypt hashes to Argon2id upon successful login.
 */
async function verifyPassword(plaintext, storedHash) {
  if (!plaintext || !storedHash) {
    return { valid: false, needsRehash: false };
  }
  try {
    if (isArgon2Hash(storedHash)) {
      if (!argon2) return { valid: false, needsRehash: false };
      const valid = await argon2.verify(storedHash, String(plaintext));
      const needsRehash = valid && argon2.needsRehash(storedHash, ARGON2_OPTIONS);
      return { valid, needsRehash };
    }
    if (isBcryptHash(storedHash)) {
      const valid = await bcrypt.compare(String(plaintext), storedHash);
      return { valid, needsRehash: valid && Boolean(argon2) };
    }
    return { valid: false, needsRehash: false };
  } catch (err) {
    logger.warn('password_verify_error', { error: err.message });
    return { valid: false, needsRehash: false };
  }
}

function getHashAlgorithm() {
  return argon2 ? 'argon2id' : 'bcrypt';
}

module.exports = {
  hashPassword,
  verifyPassword,
  isArgon2Hash,
  isBcryptHash,
  getHashAlgorithm,
};
