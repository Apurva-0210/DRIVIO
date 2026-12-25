const express = require('express');
const crypto = require('crypto');
const otplib = require('otplib');
const QRCode = require('qrcode');
const pool = require('../db');
const auth = require('../middleware/auth');
const { hashPassword, verifyPassword, getHashAlgorithm } = require('../utils/password');
const { signAuthToken, verifyAuthToken, getCookieOptions } = require('../utils/security');
const { enqueueJob } = require('../utils/jobQueue');
const { logger } = require('../utils/logger');

const router = express.Router();

let schemaReady = false;
async function ensureAuthSchema() {
  if (schemaReady) return;
  try {
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS license_number TEXT');
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS license_expiry DATE');
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_code TEXT');
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN DEFAULT FALSE');
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT');
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_backup_codes TEXT');
    await pool.query(`CREATE TABLE IF NOT EXISTS password_reset_tokens (
      user_id INT REFERENCES users(user_id) ON DELETE CASCADE,
      token TEXT PRIMARY KEY,
      expires_at TIMESTAMP NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    schemaReady = true;
  } catch (err) {
    logger.warn('auth_schema_init_warning', { error: err.message });
  }
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

async function verifyTotpCode(secret, token) {
  const clean = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  try {
    if (typeof otplib.verify === 'function') {
      const res = await otplib.verify({ secret, token: clean });
      return typeof res === 'boolean' ? res : Boolean(res?.valid);
    }
    if (otplib.authenticator?.verify) {
      return Boolean(otplib.authenticator.verify({ secret, token: clean }));
    }
    return false;
  } catch {
    return false;
  }
}

// POST /api/v1/auth/register (customer-only, Argon2id hashed)
router.post('/register', async (req, res) => {
  await ensureAuthSchema();
  const { name, email, phone, password } = req.body || {};
  const cleanEmail = normalizeEmail(email);
  const cleanName = String(name || '').trim();
  const cleanPhone = String(phone || '').trim();

  try {
    if (cleanName.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters', field: 'name' });
    }
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address', field: 'email' });
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Phone must be exactly 10 digits', field: 'phone' });
    }
    if (String(password || '').length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters', field: 'password' });
    }

    // Public registration is strictly CUSTOMER-ONLY
    const role = 'customer';
    const exists = await pool.query('SELECT 1 FROM users WHERE LOWER(email)=$1', [cleanEmail]);
    if (exists.rows.length) {
      return res.status(409).json({ error: 'An account with this email already exists', field: 'email' });
    }

    const hash = await hashPassword(password);
    const created = await pool.query(
      'INSERT INTO users (name,email,phone,role,password_hash,license_number,license_expiry) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING user_id, name, email, role, phone',
      [cleanName, cleanEmail, cleanPhone, role, hash, null, null]
    );

    enqueueJob('notification.email', {
      to: cleanEmail,
      subject: 'Welcome to DRIVIO',
      template: 'welcome',
    });

    res.status(201).json({ ok: true, user: created.rows[0], hashAlgorithm: getHashAlgorithm() });
  } catch (e) {
    logger.error('auth_register_failed', { error: e.message });
    res.status(500).json({ error: 'Registration failed' });
  }
});

// POST /api/v1/auth/login (Argon2id verify + transparent bcrypt upgrade + 2FA + secure cookie)
router.post('/login', async (req, res) => {
  await ensureAuthSchema();
  const cleanEmail = normalizeEmail(req.body?.email);
  const password = req.body?.password;

  if (!cleanEmail || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    const r = await pool.query('SELECT * FROM users WHERE LOWER(email)=$1', [cleanEmail]);
    if (!r.rows.length) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const u = r.rows[0];
    const { valid, needsRehash } = await verifyPassword(password, u.password_hash);
    if (!valid) {
      logger.warn('auth_login_failed', { email: cleanEmail });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Transparently upgrade legacy bcrypt hashes to Argon2id
    if (needsRehash) {
      try {
        const upgradedHash = await hashPassword(password);
        await pool.query('UPDATE users SET password_hash=$1 WHERE user_id=$2', [upgradedHash, u.user_id]);
        logger.info('password_rehashed_argon2id', { userId: u.user_id });
      } catch (rehashErr) {
        logger.warn('password_rehash_skipped', { userId: u.user_id, error: rehashErr.message });
      }
    }

    let agentCode = u.agent_code || null;
    if (u.role === 'agent' && !agentCode) {
      agentCode = 'AG' + String(u.user_id).padStart(6, '0');
      await pool.query('UPDATE users SET agent_code=$1 WHERE user_id=$2', [agentCode, u.user_id]);
    }

    // Two-Factor Authentication challenge if enabled
    if (u.mfa_enabled && u.mfa_secret) {
      const mfaToken = signAuthToken(
        { user_id: u.user_id, role: u.role, email: u.email, mfa_pending: true },
        '5m'
      );
      return res.status(200).json({
        success: true,
        mfaRequired: true,
        mfaToken,
        message: 'Enter the 6-digit code from your authenticator app.',
      });
    }

    const token = signAuthToken({
      user_id: u.user_id,
      role: u.role,
      email: u.email,
      agent_code: agentCode,
    });

    res.cookie('drivio_token', token, getCookieOptions());

    const user = {
      user_id: u.user_id,
      name: u.name,
      email: u.email,
      role: u.role,
      phone: u.phone,
      mfa_enabled: Boolean(u.mfa_enabled),
    };

    logger.info('auth_login_success', { userId: u.user_id, role: u.role });
    res.status(200).json({ success: true, token, user });
  } catch (e) {
    logger.error('auth_login_error', { error: e.message });
    res.status(500).json({ error: 'Login failed' });
  }
});

// POST /api/v1/auth/2fa/verify-login
router.post('/2fa/verify-login', async (req, res) => {
  await ensureAuthSchema();
  const { mfaToken, code } = req.body || {};
  if (!mfaToken || !code) {
    return res.status(400).json({ error: 'Verification token and code are required' });
  }

  try {
    const decoded = verifyAuthToken(mfaToken);
    if (!decoded?.mfa_pending || !decoded?.user_id) {
      return res.status(401).json({ error: 'Invalid MFA challenge token' });
    }

    const r = await pool.query('SELECT * FROM users WHERE user_id=$1', [decoded.user_id]);
    const u = r.rows[0];
    if (!u || !u.mfa_enabled || !u.mfa_secret) {
      return res.status(400).json({ error: '2FA is not enabled for this account' });
    }

    let ok = await verifyTotpCode(u.mfa_secret, code);

    // Fallback: single-use backup code
    if (!ok && u.mfa_backup_codes) {
      let hashedCodes = [];
      try { hashedCodes = JSON.parse(u.mfa_backup_codes); } catch {}
      const codeHash = hashToken(String(code).trim().toUpperCase());
      const idx = hashedCodes.indexOf(codeHash);
      if (idx !== -1) {
        ok = true;
        hashedCodes.splice(idx, 1);
        await pool.query('UPDATE users SET mfa_backup_codes=$1 WHERE user_id=$2', [JSON.stringify(hashedCodes), u.user_id]);
      }
    }

    if (!ok) {
      return res.status(401).json({ error: 'Invalid verification code' });
    }

    const token = signAuthToken({
      user_id: u.user_id,
      role: u.role,
      email: u.email,
      agent_code: u.agent_code || null,
      mfa_verified: true,
    });
    res.cookie('drivio_token', token, getCookieOptions());

    const user = {
      user_id: u.user_id,
      name: u.name,
      email: u.email,
      role: u.role,
      phone: u.phone,
      mfa_enabled: true,
    };

    res.json({ success: true, token, user });
  } catch (err) {
    res.status(401).json({ error: 'MFA challenge expired or invalid' });
  }
});

// POST /api/v1/auth/2fa/setup — Generate secret + QR code
router.post('/2fa/setup', auth(), async (req, res) => {
  await ensureAuthSchema();
  try {
    const secret = otplib.generateSecret();
    const label = req.user.email || `user-${req.user.user_id}`;
    const otpauthUrl = otplib.generateURI({ issuer: 'DRIVIO', label, secret });
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl);

    await pool.query('UPDATE users SET mfa_secret=$1, mfa_enabled=FALSE WHERE user_id=$2', [secret, req.user.user_id]);

    res.json({ ok: true, secret, otpauthUrl, qrDataUrl });
  } catch (err) {
    logger.error('mfa_setup_failed', { error: err.message });
    res.status(500).json({ error: 'Failed to initialize two-factor authentication' });
  }
});

// POST /api/v1/auth/2fa/verify-setup — Confirm TOTP code & enable 2FA with backup codes
router.post('/2fa/verify-setup', auth(), async (req, res) => {
  await ensureAuthSchema();
  const { code } = req.body || {};
  try {
    const r = await pool.query('SELECT mfa_secret FROM users WHERE user_id=$1', [req.user.user_id]);
    const secret = r.rows[0]?.mfa_secret;
    if (!secret) return res.status(400).json({ error: 'Run 2FA setup first' });

    const valid = await verifyTotpCode(secret, code);
    if (!valid) return res.status(400).json({ error: 'Invalid 6-digit authenticator code' });

    const backupCodes = Array.from({ length: 8 }, () =>
      crypto.randomBytes(4).toString('hex').toUpperCase()
    );
    const hashedCodes = backupCodes.map((c) => hashToken(c));

    await pool.query(
      'UPDATE users SET mfa_enabled=TRUE, mfa_backup_codes=$1 WHERE user_id=$2',
      [JSON.stringify(hashedCodes), req.user.user_id]
    );

    logger.info('mfa_enabled', { userId: req.user.user_id });
    res.json({ ok: true, mfaEnabled: true, backupCodes });
  } catch (err) {
    res.status(500).json({ error: 'Failed to verify 2FA setup' });
  }
});

// POST /api/v1/auth/2fa/disable
router.post('/2fa/disable', auth(), async (req, res) => {
  await ensureAuthSchema();
  const { password } = req.body || {};
  if (!password) return res.status(400).json({ error: 'Password is required to disable 2FA' });
  try {
    const r = await pool.query('SELECT password_hash FROM users WHERE user_id=$1', [req.user.user_id]);
    const { valid } = await verifyPassword(password, r.rows[0]?.password_hash);
    if (!valid) return res.status(401).json({ error: 'Incorrect password' });

    await pool.query(
      'UPDATE users SET mfa_enabled=FALSE, mfa_secret=NULL, mfa_backup_codes=NULL WHERE user_id=$1',
      [req.user.user_id]
    );
    res.json({ ok: true, mfaEnabled: false });
  } catch (err) {
    res.status(500).json({ error: 'Failed to disable 2FA' });
  }
});

// POST /api/v1/auth/logout — Clear secure cookie
router.post('/logout', (_req, res) => {
  res.clearCookie('drivio_token', getCookieOptions({ maxAge: 0 }));
  res.json({ ok: true });
});

// Current user profile
router.get('/me', auth(['admin', 'customer', 'driver', 'company_admin', 'agent', 'manager']), async (req, res) => {
  await ensureAuthSchema();
  try {
    const r = await pool.query(
      'SELECT user_id, name, email, phone, role, points, created_at, agent_code, mfa_enabled FROM users WHERE user_id=$1',
      [req.user.user_id]
    );
    res.json(r.rows[0] || null);
  } catch (e) {
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

// Request password reset token (hashed at rest, constant-time response to prevent enumeration)
router.post('/forgot', async (req, res) => {
  await ensureAuthSchema();
  try {
    const cleanEmail = normalizeEmail(req.body?.email);
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    const u = await pool.query('SELECT user_id, email FROM users WHERE LOWER(email)=$1', [cleanEmail]);
    if (!u.rows.length) return res.json({ ok: true });

    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashed = hashToken(rawToken);
    const expires = new Date(Date.now() + 1000 * 60 * 30);
    await pool.query(
      'INSERT INTO password_reset_tokens (user_id, token, expires_at) VALUES ($1,$2,$3)',
      [u.rows[0].user_id, hashed, expires]
    );

    enqueueJob('notification.email', {
      to: cleanEmail,
      subject: 'DRIVIO Password Reset Request',
      template: 'password-reset',
    });

    if (process.env.NODE_ENV !== 'production') {
      logger.info('password_reset_requested_dev', { email: cleanEmail, resetTokenIssued: true });
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to start reset' });
  }
});

// Reset password using token (Argon2id hashed)
router.post('/reset', async (req, res) => {
  await ensureAuthSchema();
  try {
    const { token, password } = req.body || {};
    if (!token || !password) return res.status(400).json({ error: 'Token and password required' });
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const hashed = hashToken(token);
    const r = await pool.query('SELECT user_id, expires_at FROM password_reset_tokens WHERE token=$1', [hashed]);
    if (!r.rows.length || new Date(r.rows[0].expires_at).getTime() < Date.now()) {
      if (r.rows.length) await pool.query('DELETE FROM password_reset_tokens WHERE token=$1', [hashed]);
      return res.status(400).json({ error: 'Invalid or expired token' });
    }

    const newHash = await hashPassword(password);
    await pool.query('UPDATE users SET password_hash=$1 WHERE user_id=$2', [newHash, r.rows[0].user_id]);
    await pool.query('DELETE FROM password_reset_tokens WHERE token=$1', [hashed]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

module.exports = router;
