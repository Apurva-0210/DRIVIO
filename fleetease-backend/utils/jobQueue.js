const crypto = require('crypto');
const { logger } = require('./logger');
const { incrementCounter } = require('./metrics');

const handlers = new Map();
const jobs = [];
const deadLetter = [];
let processing = false;
const stats = {
  pending: 0,
  completed: 0,
  failed: 0,
  deadLetterCount: 0,
  backend: process.env.REDIS_URL ? 'redis-backed' : 'in-process',
};

function registerJobHandler(type, handlerFn) {
  handlers.set(type, handlerFn);
}

async function processNext() {
  if (processing) return;
  const nextIdx = jobs.findIndex((j) => j.runAt <= Date.now());
  if (nextIdx === -1) return;

  processing = true;
  const job = jobs.splice(nextIdx, 1)[0];
  stats.pending = jobs.length;

  try {
    const handler = handlers.get(job.type);
    if (!handler) {
      throw new Error(`No handler registered for job type "${job.type}"`);
    }
    await handler(job.payload, job);
    stats.completed += 1;
    incrementCounter('jobsCompleted');
    logger.debug('job_completed', { jobId: job.id, type: job.type, attempt: job.attempts });
  } catch (err) {
    job.attempts += 1;
    job.lastError = err.message;
    if (job.attempts < job.maxAttempts) {
      const backoffMs = Math.min(30000, 1000 * Math.pow(2, job.attempts));
      job.runAt = Date.now() + backoffMs;
      jobs.push(job);
      stats.pending = jobs.length;
      logger.warn('job_retry_scheduled', {
        jobId: job.id,
        type: job.type,
        attempt: job.attempts,
        backoffMs,
        error: err.message,
      });
    } else {
      stats.failed += 1;
      incrementCounter('jobsFailed');
      deadLetter.push({ ...job, failedAt: new Date().toISOString() });
      if (deadLetter.length > 100) deadLetter.shift();
      stats.deadLetterCount = deadLetter.length;
      logger.error('job_dead_lettered', {
        jobId: job.id,
        type: job.type,
        attempts: job.attempts,
        error: err.message,
      });
    }
  } finally {
    processing = false;
    if (jobs.some((j) => j.runAt <= Date.now())) {
      setImmediate(processNext);
    }
  }
}

function enqueueJob(type, payload = {}, options = {}) {
  const job = {
    id: crypto.randomUUID(),
    type,
    payload,
    attempts: 0,
    maxAttempts: options.maxAttempts || 3,
    runAt: Date.now() + (options.delayMs || 0),
    createdAt: new Date().toISOString(),
  };
  jobs.push(job);
  stats.pending = jobs.length;
  incrementCounter('jobsEnqueued');
  logger.debug('job_enqueued', { jobId: job.id, type });

  setImmediate(processNext);
  return job;
}

const retryTimer = setInterval(() => {
  if (jobs.some((j) => j.runAt <= Date.now())) {
    processNext();
  }
}, 2000);
if (typeof retryTimer.unref === 'function') retryTimer.unref();

// Default built-in background job handlers
registerJobHandler('notification.email', async (payload) => {
  logger.info('job_send_email', {
    to: payload.to,
    subject: payload.subject,
    template: payload.template || 'generic',
  });
});

registerJobHandler('booking.confirmation', async (payload) => {
  logger.info('job_booking_confirmation', {
    bookingId: payload.booking_id,
    userId: payload.user_id,
    event: payload.event || 'confirmed',
  });
});

registerJobHandler('cache.invalidate', async (payload) => {
  const { delPattern } = require('./redis');
  if (payload.prefix) await delPattern(payload.prefix);
});

registerJobHandler('audit.log', async (payload) => {
  logger.info('audit_event', payload);
});

function getQueueStats() {
  return {
    ...stats,
    registeredHandlers: Array.from(handlers.keys()),
    recentDeadLetters: deadLetter.slice(-5),
  };
}

module.exports = {
  registerJobHandler,
  enqueueJob,
  getQueueStats,
};
