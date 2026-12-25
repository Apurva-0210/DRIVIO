const { logger } = require('./logger');
const { CircuitBreaker } = require('./circuitBreaker');
const { incrementCounter } = require('./metrics');

let redisClient = null;
let redisConnected = false;
let redisInitialized = false;
const memoryStore = new Map();
const memoryTtl = new Map();
const breaker = new CircuitBreaker('redis', {
  failureThreshold: 3,
  resetTimeoutMs: 15000,
  timeoutMs: 1500,
});

function cleanupExpired() {
  const now = Date.now();
  for (const [k, exp] of memoryTtl.entries()) {
    if (exp <= now) {
      memoryStore.delete(k);
      memoryTtl.delete(k);
    }
  }
}

const cleanupTimer = setInterval(cleanupExpired, 60000);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

function initRedis() {
  if (redisInitialized) return redisClient;
  redisInitialized = true;

  const redisUrl = process.env.REDIS_URL;
  const redisHost = process.env.REDIS_HOST;
  if (!redisUrl && !redisHost) {
    logger.info('redis_fallback_mode', { reason: 'REDIS_URL not configured; using shared in-memory store' });
    return null;
  }

  try {
    const Redis = require('ioredis');
    const opts = {
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      connectTimeout: 2000,
      lazyConnect: true,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 500, 2000)),
    };

    redisClient = redisUrl
      ? new Redis(redisUrl, opts)
      : new Redis({
          ...opts,
          host: redisHost,
          port: Number(process.env.REDIS_PORT || 6379),
          password: process.env.REDIS_PASSWORD || undefined,
        });

    redisClient.on('ready', () => {
      redisConnected = true;
      logger.info('redis_connected', { mode: 'redis' });
    });

    redisClient.on('error', (err) => {
      if (redisConnected) {
        logger.warn('redis_error', { error: err.message });
      }
      redisConnected = false;
    });

    redisClient.on('close', () => {
      redisConnected = false;
    });

    redisClient.connect().catch((err) => {
      redisConnected = false;
      logger.warn('redis_unavailable_fallback', { error: err.message });
    });
  } catch (err) {
    logger.warn('redis_init_skipped', { error: err.message });
    redisClient = null;
  }

  return redisClient;
}

async function getRaw(key) {
  initRedis();
  if (redisClient && redisConnected) {
    return breaker.execute(
      async () => redisClient.get(key),
      () => {
        const exp = memoryTtl.get(key);
        if (exp && exp <= Date.now()) {
          memoryStore.delete(key);
          memoryTtl.delete(key);
          return null;
        }
        return memoryStore.has(key) ? memoryStore.get(key) : null;
      }
    );
  }
  const exp = memoryTtl.get(key);
  if (exp && exp <= Date.now()) {
    memoryStore.delete(key);
    memoryTtl.delete(key);
    return null;
  }
  return memoryStore.has(key) ? memoryStore.get(key) : null;
}

async function setRaw(key, value, ttlSeconds = 60) {
  initRedis();
  const strVal = typeof value === 'string' ? value : JSON.stringify(value);
  if (redisClient && redisConnected) {
    await breaker.execute(
      async () => redisClient.set(key, strVal, 'EX', ttlSeconds),
      () => {
        memoryStore.set(key, strVal);
        memoryTtl.set(key, Date.now() + ttlSeconds * 1000);
      }
    );
    return;
  }
  memoryStore.set(key, strVal);
  memoryTtl.set(key, Date.now() + ttlSeconds * 1000);
}

async function delKey(key) {
  initRedis();
  memoryStore.delete(key);
  memoryTtl.delete(key);
  if (redisClient && redisConnected) {
    await breaker.execute(() => redisClient.del(key), () => null);
  }
}

async function delPattern(prefix) {
  initRedis();
  for (const key of Array.from(memoryStore.keys())) {
    if (key.startsWith(prefix)) {
      memoryStore.delete(key);
      memoryTtl.delete(key);
    }
  }
  if (redisClient && redisConnected) {
    await breaker.execute(async () => {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redisClient.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length) await redisClient.del(...keys);
      } while (cursor !== '0');
    }, () => null);
  }
}

async function getJson(key) {
  const raw = await getRaw(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function setJson(key, obj, ttlSeconds = 60) {
  await setRaw(key, JSON.stringify(obj), ttlSeconds);
}

// Express cache middleware for GET endpoints
function cacheMiddleware({ prefix = 'cache', ttlSeconds = 60, keyFn = null } = {}) {
  return async (req, res, next) => {
    if (req.method !== 'GET') return next();
    if (req.headers['cache-control']?.includes('no-cache')) return next();

    const customKey = typeof keyFn === 'function' ? keyFn(req) : `${req.originalUrl}`;
    const cacheKey = `${prefix}:${customKey}`;

    try {
      const cached = await getJson(cacheKey);
      if (cached !== null) {
        incrementCounter('cacheHits');
        res.setHeader('X-Cache', 'HIT');
        res.setHeader('X-Cache-Backend', redisConnected ? 'redis' : 'memory');
        return res.status(200).json(cached);
      }
      incrementCounter('cacheMisses');
      res.setHeader('X-Cache', 'MISS');
      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          setJson(cacheKey, body, ttlSeconds).catch(() => {});
        }
        return originalJson(body);
      };
    } catch {
      // Never block request if cache fails
    }
    next();
  };
}

function getCacheHealth() {
  return {
    backend: redisConnected ? 'redis' : 'memory',
    connected: redisConnected,
    configured: Boolean(process.env.REDIS_URL || process.env.REDIS_HOST),
    memoryKeys: memoryStore.size,
    breaker: breaker.getStatus(),
  };
}

function getRedisClient() {
  initRedis();
  return redisClient;
}

module.exports = {
  initRedis,
  getRedisClient,
  getRaw,
  setRaw,
  getJson,
  setJson,
  delKey,
  delPattern,
  cacheMiddleware,
  getCacheHealth,
};
