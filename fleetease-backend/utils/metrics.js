const { logger } = require('./logger');

const MAX_SAMPLES = 1000;
const P95_ALERT_THRESHOLD_MS = Number(process.env.P95_LATENCY_ALERT_MS || 500);

const samples = [];
const routeMetrics = new Map();
const counters = {
  requestsTotal: 0,
  errors5xx: 0,
  errors4xx: 0,
  cacheHits: 0,
  cacheMisses: 0,
  rateLimited: 0,
  jobsEnqueued: 0,
  jobsCompleted: 0,
  jobsFailed: 0,
};

let lastAlertAt = 0;

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = Math.min(
    sortedArr.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedArr.length) - 1)
  );
  return Math.round(sortedArr[idx] * 100) / 100;
}

function recordRequestMetric({ method, route, statusCode, durationMs }) {
  counters.requestsTotal += 1;
  if (statusCode >= 500) counters.errors5xx += 1;
  else if (statusCode >= 400) counters.errors4xx += 1;
  if (statusCode === 429) counters.rateLimited += 1;

  samples.push(durationMs);
  if (samples.length > MAX_SAMPLES) samples.shift();

  const normalizedRoute = String(route || '/')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '/:uuid');
  const key = `${method} ${normalizedRoute}`;

  let bucket = routeMetrics.get(key);
  if (!bucket) {
    bucket = { count: 0, errors: 0, durations: [] };
    routeMetrics.set(key, bucket);
  }
  bucket.count += 1;
  if (statusCode >= 500) bucket.errors += 1;
  bucket.durations.push(durationMs);
  if (bucket.durations.length > 200) bucket.durations.shift();

  if (durationMs > P95_ALERT_THRESHOLD_MS && Date.now() - lastAlertAt > 60000) {
    lastAlertAt = Date.now();
    const summary = getLatencySummary();
    if (summary.p95Ms > P95_ALERT_THRESHOLD_MS) {
      logger.warn('p95_latency_breach', {
        thresholdMs: P95_ALERT_THRESHOLD_MS,
        p95Ms: summary.p95Ms,
        p99Ms: summary.p99Ms,
        triggerRoute: key,
        sampleCount: samples.length,
      });
    }
  }
}

function incrementCounter(name, by = 1) {
  if (Object.prototype.hasOwnProperty.call(counters, name)) {
    counters[name] += by;
  }
}

function getLatencySummary() {
  const sorted = [...samples].sort((a, b) => a - b);
  const avg = sorted.length
    ? Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 100) / 100
    : 0;
  return {
    sampleCount: sorted.length,
    avgMs: avg,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    thresholdMs: P95_ALERT_THRESHOLD_MS,
    healthy: percentile(sorted, 95) <= P95_ALERT_THRESHOLD_MS,
  };
}

function getMetricsSnapshot() {
  const routes = {};
  for (const [key, bucket] of routeMetrics.entries()) {
    const sorted = [...bucket.durations].sort((a, b) => a - b);
    routes[key] = {
      count: bucket.count,
      errors: bucket.errors,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
    };
  }
  const cacheTotal = counters.cacheHits + counters.cacheMisses;
  return {
    timestamp: new Date().toISOString(),
    uptimeSec: Math.floor(process.uptime()),
    memoryMb: {
      rss: Math.round((process.memoryUsage().rss / 1048576) * 10) / 10,
      heapUsed: Math.round((process.memoryUsage().heapUsed / 1048576) * 10) / 10,
      heapTotal: Math.round((process.memoryUsage().heapTotal / 1048576) * 10) / 10,
    },
    latency: getLatencySummary(),
    counters: {
      ...counters,
      cacheHitRatio: cacheTotal ? Math.round((counters.cacheHits / cacheTotal) * 1000) / 10 : 0,
    },
    routes,
  };
}

function toPrometheusText() {
  const snap = getMetricsSnapshot();
  const lines = [
    '# HELP drivio_requests_total Total HTTP requests handled',
    '# TYPE drivio_requests_total counter',
    `drivio_requests_total ${snap.counters.requestsTotal}`,
    '# HELP drivio_errors_5xx_total Total 5xx responses',
    '# TYPE drivio_errors_5xx_total counter',
    `drivio_errors_5xx_total ${snap.counters.errors5xx}`,
    '# HELP drivio_http_latency_ms HTTP request latency percentiles in ms',
    '# TYPE drivio_http_latency_ms gauge',
    `drivio_http_latency_ms{quantile="0.5"} ${snap.latency.p50Ms}`,
    `drivio_http_latency_ms{quantile="0.95"} ${snap.latency.p95Ms}`,
    `drivio_http_latency_ms{quantile="0.99"} ${snap.latency.p99Ms}`,
    '# HELP drivio_cache_hits_total Cache hits',
    '# TYPE drivio_cache_hits_total counter',
    `drivio_cache_hits_total ${snap.counters.cacheHits}`,
    '# HELP drivio_cache_misses_total Cache misses',
    '# TYPE drivio_cache_misses_total counter',
    `drivio_cache_misses_total ${snap.counters.cacheMisses}`,
    '# HELP drivio_process_memory_rss_mb Process RSS memory in MB',
    '# TYPE drivio_process_memory_rss_mb gauge',
    `drivio_process_memory_rss_mb ${snap.memoryMb.rss}`,
  ];
  return lines.join('\n') + '\n';
}

module.exports = {
  recordRequestMetric,
  incrementCounter,
  getLatencySummary,
  getMetricsSnapshot,
  toPrometheusText,
};
