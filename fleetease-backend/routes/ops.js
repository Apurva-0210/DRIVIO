const express = require('express');
const { execFile } = require('child_process');
const path = require('path');
const pool = require('../db');
const auth = require('../middleware/auth');
const { getCacheHealth } = require('../utils/redis');
const { getAllBreakerStatuses } = require('../utils/circuitBreaker');
const { getMetricsSnapshot, toPrometheusText, getLatencySummary } = require('../utils/metrics');
const { getQueueStats, enqueueJob } = require('../utils/jobQueue');
const { getAllFlags, setFlag } = require('../utils/featureFlags');
const { getRecentErrors, getErrorTrackingStatus } = require('../utils/errorTracker');
const { getHashAlgorithm } = require('../utils/password');
const { logger } = require('../utils/logger');

const router = express.Router();

// Liveness probe (process alive)
router.get('/health/live', (_req, res) => {
  res.status(200).json({ status: 'alive', uptime: Math.floor(process.uptime()) });
});

// Readiness probe (dependencies ready)
router.get('/health/ready', async (_req, res) => {
  let dbOk = false;
  let dbError = null;
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DB timeout')), 2000)),
    ]);
    dbOk = true;
  } catch (err) {
    dbError = err.message;
  }

  const cache = getCacheHealth();
  const ready = dbOk;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    database: { ok: dbOk, error: dbError, pool: pool.getPoolStats() },
    cache,
    queue: getQueueStats(),
    latency: getLatencySummary(),
    breakers: getAllBreakerStatuses(),
  });
});

// Detailed health check
router.get('/health', async (_req, res) => {
  let dbStatus = 'disconnected';
  let dbError = null;
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DB timeout')), 2000)),
    ]);
    dbStatus = 'connected';
  } catch (err) {
    dbError = err.message || 'Unable to connect to database';
  }

  res.status(200).json({
    status: 'success',
    message: 'DRIVIO API server is running',
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),
    database: {
      status: dbStatus,
      error: dbError,
      pool: pool.getPoolStats(),
    },
    cache: getCacheHealth(),
    queue: getQueueStats(),
    latency: getLatencySummary(),
    errorTracking: getErrorTrackingStatus(),
    security: {
      passwordHashing: getHashAlgorithm(),
      cookies: 'httpOnly',
    },
    version: process.env.APP_VERSION || '1.0.0',
    env: process.env.NODE_ENV || 'development',
  });
});

// Metrics JSON (admin/manager)
router.get('/metrics', auth(['admin', 'manager']), (_req, res) => {
  res.json({
    ...getMetricsSnapshot(),
    cache: getCacheHealth(),
    pool: pool.getPoolStats(),
    queue: getQueueStats(),
    breakers: getAllBreakerStatuses(),
  });
});

// Prometheus text format scrape endpoint
router.get('/metrics/prometheus', auth(['admin']), (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.send(toPrometheusText());
});

// Feature flags — public read for client UI flags
router.get('/feature-flags', async (_req, res) => {
  const flags = await getAllFlags();
  res.json({ flags });
});

// Feature flags — admin update
router.put('/feature-flags/:key', auth(['admin']), async (req, res) => {
  try {
    const flags = await setFlag(req.params.key, req.body?.enabled);
    enqueueJob('audit.log', { action: 'feature_flag_updated', flag: req.params.key, enabled: Boolean(req.body?.enabled), by: req.user.user_id });
    res.json({ ok: true, flags });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Recent tracked errors (admin only)
router.get('/ops/errors', auth(['admin']), (req, res) => {
  const limit = Number(req.query.limit || 20);
  res.json({ status: getErrorTrackingStatus(), errors: getRecentErrors(limit) });
});

// Queue status (admin only)
router.get('/ops/queue', auth(['admin']), (_req, res) => {
  res.json(getQueueStats());
});

// Trigger database backup job (admin only)
router.post('/ops/backups/trigger', auth(['admin']), (_req, res) => {
  const scriptPath = path.join(__dirname, '../scripts/backup-db.sh');
  logger.info('manual_backup_triggered', { userId: _req.user?.user_id });

  const job = enqueueJob('audit.log', { action: 'backup_triggered', by: _req.user?.user_id });

  if (process.env.DATABASE_URL || process.env.ENABLE_LIVE_BACKUP === 'true') {
    execFile('bash', [scriptPath], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) logger.error('backup_script_failed', { error: err.message, stderr: stderr?.slice(0, 300) });
      else logger.info('backup_script_completed', { output: stdout?.slice(0, 300) });
    });
  }

  res.status(202).json({
    ok: true,
    message: 'Backup job queued',
    jobId: job.id,
  });
});

module.exports = router;
