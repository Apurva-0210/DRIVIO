const { getJson, setJson } = require('../utils/redis');
const { verifyWebhookHmac } = require('../utils/security');
const { logger } = require('../utils/logger');

/**
 * Idempotency-Key middleware for mutating endpoints (POST, PUT, PATCH).
 * Replays the exact cached status & JSON response when a client retries
 * with the same Idempotency-Key within the TTL window.
 */
function idempotencyMiddleware({ ttlSeconds = 86400, required = false } = {}) {
  return async (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
    const rawKey = req.headers['idempotency-key'] || req.headers['x-idempotency-key'];
    if (!rawKey) {
      if (required) {
        return res.status(400).json({ error: 'Idempotency-Key header is required', code: 'IDEMPOTENCY_KEY_MISSING' });
      }
      return next();
    }

    const key = String(rawKey).trim();
    if (!/^[a-zA-Z0-9._:-]{8,128}$/.test(key)) {
      return res.status(400).json({ error: 'Invalid Idempotency-Key format', code: 'IDEMPOTENCY_KEY_INVALID' });
    }

    const scope = `${req.user?.user_id || req.ip}:${req.method}:${req.originalUrl.split('?')[0]}`;
    const storeKey = `idempotency:${scope}:${key}`;

    try {
      const existing = await getJson(storeKey);
      if (existing) {
        if (existing.status === 'processing') {
          return res.status(409).json({
            error: 'A request with this Idempotency-Key is already in progress',
            code: 'IDEMPOTENCY_CONFLICT',
          });
        }
        res.setHeader('X-Idempotent-Replay', 'true');
        return res.status(existing.statusCode || 200).json(existing.body);
      }

      await setJson(storeKey, { status: 'processing', startedAt: Date.now() }, 60);

      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (res.statusCode < 500) {
          setJson(
            storeKey,
            { status: 'done', statusCode: res.statusCode, body, completedAt: Date.now() },
            ttlSeconds
          ).catch(() => {});
        }
        return originalJson(body);
      };
    } catch (err) {
      logger.warn('idempotency_middleware_fallback', { error: err.message });
    }

    next();
  };
}

/**
 * Request timeout middleware to prevent hung API connections.
 */
function requestTimeout(timeoutMs = Number(process.env.API_TIMEOUT_MS || 15000)) {
  return (req, res, next) => {
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        logger.warn('api_request_timeout', {
          method: req.method,
          path: req.originalUrl,
          timeoutMs,
        });
        res.status(504).json({
          error: 'Request timed out',
          code: 'GATEWAY_TIMEOUT',
          requestId: req.requestId,
        });
      }
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    const clear = () => clearTimeout(timer);
    res.on('finish', clear);
    res.on('close', clear);
    next();
  };
}

/**
 * Verify incoming webhook HMAC-SHA256 signature and optional replay timestamp.
 */
function webhookVerifier(secretEnvName = 'WEBHOOK_SECRET') {
  return (req, res, next) => {
    const secret = process.env[secretEnvName] || process.env.RAZORPAY_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET;
    const signature =
      req.headers['x-webhook-signature'] ||
      req.headers['x-razorpay-signature'] ||
      req.headers['x-signature-256'];
    const timestamp = req.headers['x-webhook-timestamp'] || req.headers['x-timestamp'];

    if (!secret) {
      if (process.env.NODE_ENV === 'production') {
        return res.status(503).json({ error: 'Webhook verification secret not configured' });
      }
      logger.warn('webhook_secret_missing_dev', { envVar: secretEnvName });
      return res.status(401).json({ error: 'Webhook signature verification secret not configured', code: 'WEBHOOK_SECRET_MISSING' });
    }

    const result = verifyWebhookHmac({
      rawBody: req.rawBody || JSON.stringify(req.body || {}),
      signature,
      secret,
      timestamp,
    });

    if (!result.valid) {
      logger.warn('webhook_signature_rejected', { reason: result.reason, ip: req.ip });
      return res.status(401).json({ error: 'Invalid webhook signature', code: 'WEBHOOK_SIGNATURE_INVALID', reason: result.reason });
    }

    req.webhookVerified = true;
    next();
  };
}

/**
 * Shared pagination helper for SQL routes.
 */
function parsePagination(query = {}, defaults = { limit: 20, maxLimit: 100 }) {
  const rawPage = Number(query.page || 1);
  const rawLimit = Number(query.limit || defaults.limit);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1
    ? Math.min(defaults.maxLimit, Math.floor(rawLimit))
    : defaults.limit;
  const offset = (page - 1) * limit;
  const wantPaginated = query.page !== undefined || query.limit !== undefined;
  return { page, limit, offset, wantPaginated };
}

function formatPaginated({ rows, total, page, limit }) {
  const totalCount = Number(total || 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / limit));
  return {
    items: rows,
    pagination: {
      page,
      limit,
      total: totalCount,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
  };
}

module.exports = {
  idempotencyMiddleware,
  requestTimeout,
  webhookVerifier,
  parsePagination,
  formatPaginated,
};
