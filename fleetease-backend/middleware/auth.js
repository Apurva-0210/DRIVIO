const { verifyAuthToken } = require('../utils/security');
const { traceStorage } = require('../utils/logger');

// Centralized RBAC permission matrix
const ROLE_PERMISSIONS = {
  admin: new Set([
    '*',
    'users:read',
    'users:write',
    'vehicles:read',
    'vehicles:write',
    'schedules:read',
    'schedules:write',
    'bookings:read',
    'bookings:write',
    'bookings:cancel',
    'bills:read',
    'bills:write',
    'refunds:read',
    'refunds:write',
    'flags:read',
    'flags:write',
    'metrics:read',
    'backups:trigger',
    'webhooks:manage',
    'audit:read',
  ]),
  manager: new Set([
    'vehicles:read',
    'vehicles:write',
    'schedules:read',
    'schedules:write',
    'bookings:read',
    'drivers:read',
    'metrics:read',
  ]),
  agent: new Set([
    'schedules:read',
    'bookings:read',
    'bookings:create',
    'offline_bookings:write',
  ]),
  driver: new Set([
    'schedules:read',
    'gps:write',
    'seats:read',
    'trips:read',
  ]),
  company_admin: new Set([
    'schedules:read',
    'bookings:create',
    'bookings:read_own',
    'bookings:cancel_own',
    'corp:write',
    'corp:read_own',
  ]),
  customer: new Set([
    'schedules:read',
    'bookings:create',
    'bookings:read_own',
    'bookings:cancel_own',
    'profile:read_own',
    'profile:write_own',
  ]),
};

function hasPermission(role, permission) {
  const perms = ROLE_PERMISSIONS[role];
  if (!perms) return false;
  if (perms.has('*')) return true;
  return perms.has(permission);
}

function extractToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  // Prefer secure httpOnly cookie when Authorization header is absent
  if (req.cookies?.drivio_token) return req.cookies.drivio_token;
  return null;
}

const auth = (allowedRoles = []) => (req, res, next) => {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required', code: 'AUTH_MISSING' });
  }
  try {
    const payload = verifyAuthToken(token);
    if (payload.mfa_pending) {
      return res.status(401).json({ error: 'Two-factor verification required', code: 'MFA_REQUIRED' });
    }
    req.user = payload;
    const store = traceStorage.getStore();
    if (store) store.userId = payload.user_id;

    if (allowedRoles.length && !allowedRoles.includes(payload.role)) {
      return res.status(403).json({
        error: 'Insufficient role privileges for this resource',
        code: 'RBAC_FORBIDDEN',
      });
    }
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token', code: 'AUTH_INVALID' });
  }
};

auth.requirePermission = (permission) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required', code: 'AUTH_MISSING' });
  }
  if (!hasPermission(req.user.role, permission)) {
    return res.status(403).json({
      error: `Missing required permission: ${permission}`,
      code: 'RBAC_PERMISSION_DENIED',
    });
  }
  next();
};

auth.requireOwnerOrRole = (getOwnerId, bypassRoles = ['admin', 'manager']) => async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required', code: 'AUTH_MISSING' });
  }
  if (bypassRoles.includes(req.user.role)) return next();
  try {
    const ownerId = await getOwnerId(req);
    if (ownerId !== null && ownerId !== undefined && Number(ownerId) === Number(req.user.user_id)) {
      return next();
    }
    return res.status(403).json({ error: 'Access denied to this record', code: 'RLS_DENIED' });
  } catch (err) {
    return next(err);
  }
};

auth.ROLE_PERMISSIONS = ROLE_PERMISSIONS;
auth.hasPermission = hasPermission;
auth.extractToken = extractToken;

module.exports = auth;
