const { logger, traceStorage } = require('./logger');

const recentErrors = [];
const MAX_ERRORS = 50;

function captureException(err, context = {}) {
  const store = traceStorage.getStore() || {};
  const entry = {
    id: store.requestId || `err_${Date.now()}`,
    timestamp: new Date().toISOString(),
    name: err?.name || 'Error',
    message: err?.message || String(err),
    code: err?.code || null,
    statusCode: err?.statusCode || 500,
    traceId: store.traceId || null,
    path: context.path || store.path || null,
    method: context.method || store.method || null,
    userId: context.userId || null,
  };

  recentErrors.unshift(entry);
  if (recentErrors.length > MAX_ERRORS) recentErrors.pop();

  logger.error('error_tracked', {
    ...entry,
    stack: process.env.NODE_ENV === 'production' ? undefined : err?.stack?.split('\n').slice(0, 6).join('\n'),
  });

  // Optional Sentry webhook/ingest when SENTRY_DSN is configured
  const sentryDsn = process.env.SENTRY_DSN;
  if (sentryDsn && process.env.NODE_ENV !== 'test') {
    try {
      const url = new URL(sentryDsn);
      const projectId = url.pathname.replace('/', '');
      const envelopeUrl = `${url.protocol}//${url.host}/api/${projectId}/store/`;
      const body = JSON.stringify({
        event_id: entry.id.replace(/[^0-9a-f]/gi, '').padEnd(32, '0').slice(0, 32),
        timestamp: entry.timestamp,
        platform: 'node',
        level: 'error',
        logger: 'drivio-api',
        exception: {
          values: [{ type: entry.name, value: entry.message }],
        },
        tags: {
          env: process.env.NODE_ENV || 'development',
          traceId: entry.traceId || 'none',
        },
        extra: context,
      });

      fetch(envelopeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${url.username}`,
        },
        body,
        signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    } catch {
      // Never crash app on error reporter failure
    }
  }

  return entry;
}

function getRecentErrors(limit = 20) {
  return recentErrors.slice(0, Math.min(limit, MAX_ERRORS));
}

function getErrorTrackingStatus() {
  return {
    provider: process.env.SENTRY_DSN ? 'sentry' : 'structured-logs',
    sentryConfigured: Boolean(process.env.SENTRY_DSN),
    capturedInWindow: recentErrors.length,
  };
}

module.exports = {
  captureException,
  getRecentErrors,
  getErrorTrackingStatus,
};
