const crypto = require('crypto');
const { traceStorage, logger, generateTraceId, generateSpanId } = require('../utils/logger');
const { recordRequestMetric } = require('../utils/metrics');

function parseTraceparent(header) {
  if (!header || typeof header !== 'string') return null;
  const parts = header.trim().split('-');
  if (parts.length !== 4) return null;
  const [version, traceId, parentSpanId, flags] = parts;
  if (!/^[0-9a-f]{32}$/i.test(traceId)) return null;
  return { version, traceId, parentSpanId, flags };
}

function traceMiddleware(req, res, next) {
  const incomingId = req.headers['x-request-id'] || req.headers['x-correlation-id'];
  const requestId =
    typeof incomingId === 'string' && /^[a-zA-Z0-9._-]{8,128}$/.test(incomingId)
      ? incomingId
      : crypto.randomUUID();

  const parsedTp = parseTraceparent(req.headers['traceparent']);
  const traceId = parsedTp ? parsedTp.traceId : generateTraceId();
  const spanId = generateSpanId();
  const traceparent = `00-${traceId}-${spanId}-01`;

  req.requestId = requestId;
  req.traceId = traceId;
  req.spanId = spanId;
  req.requestTime = new Date().toISOString();

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Trace-Id', traceId);
  res.setHeader('traceparent', traceparent);

  const startHr = process.hrtime.bigint();
  const context = {
    requestId,
    traceId,
    spanId,
    parentSpanId: parsedTp?.parentSpanId || null,
    method: req.method,
    path: req.originalUrl?.split('?')[0] || req.path,
  };

  traceStorage.run(context, () => {
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startHr) / 1e6;
      const routePath = req.route?.path
        ? `${req.baseUrl || ''}${req.route.path}`
        : context.path;

      recordRequestMetric({
        method: req.method,
        route: routePath,
        statusCode: res.statusCode,
        durationMs,
      });

      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      const isHealth = context.path === '/api/health' || context.path === '/api/v1/health' || context.path === '/api/v1/health/live';
      if (!isHealth || res.statusCode >= 400) {
        logger[level]('http_request', {
          method: req.method,
          path: routePath,
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
          ip: req.ip,
          userAgent: req.headers['user-agent']?.slice(0, 120),
          userId: req.user?.user_id || undefined,
          role: req.user?.role || undefined,
        });
      }
    });

    next();
  });
}

module.exports = traceMiddleware;
