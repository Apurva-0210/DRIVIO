const { Pool } = require('pg');
const { createInMemoryDb } = require('./utils/inMemoryDb');
const { CircuitBreaker } = require('./utils/circuitBreaker');
const { logger } = require('./utils/logger');
require('dotenv').config();

let activePool = null;
let isInMemory = false;
let realPool = null;

const dbBreaker = new CircuitBreaker('postgres', {
  failureThreshold: 5,
  resetTimeoutMs: 20000,
  timeoutMs: Number(process.env.DB_QUERY_TIMEOUT_MS || 8000),
});

function createRealPool() {
  const poolConfig = {
    max: Number(process.env.DB_POOL_MAX || 20),
    min: Number(process.env.DB_POOL_MIN || 2),
    idleTimeoutMillis: Number(process.env.DB_POOL_IDLE_MS || 30000),
    connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 2500),
    statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS || 8000),
    application_name: process.env.SERVICE_NAME || 'drivio-api',
  };

  if (process.env.DATABASE_URL) {
    const useSsl =
      process.env.DB_SSL === 'true' ||
      /render\.com|amazonaws\.com|supabase/i.test(process.env.DATABASE_URL);

    return new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      ...poolConfig,
    });
  }

  return new Pool({
    user: process.env.DB_USER || 'postgres',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'fleetease',
    password: process.env.DB_PASS || 'postgres',
    port: Number(process.env.DB_PORT || 5432),
    ...poolConfig,
  });
}

realPool = createRealPool();
activePool = realPool;

realPool.on('error', (err) => {
  logger.error('pg_pool_idle_error', { error: err.message, code: err.code });
});

// Asynchronously test PostgreSQL availability and activate fallback if unreachable
if (process.env.USE_IN_MEMORY_DB === 'true') {
  isInMemory = true;
  activePool = createInMemoryDb();
} else {
  realPool.query('SELECT 1')
    .then(() => {
      logger.info('postgres_connected', {
        host: process.env.DB_HOST || 'url',
        poolMax: Number(process.env.DB_POOL_MAX || 20),
      });
    })
    .catch((err) => {
      logger.warn('postgres_unreachable_fallback', {
        code: err.code || err.message,
      });
      isInMemory = true;
      activePool = createInMemoryDb();
    });
}

function isDdlQuery(text) {
  const trimmed = (text || '').trim().toUpperCase();
  return (
    trimmed.startsWith('CREATE ') ||
    trimmed.startsWith('ALTER ') ||
    trimmed.startsWith('DROP ') ||
    trimmed.startsWith('DO $$') ||
    trimmed.startsWith('DO $') ||
    trimmed.startsWith('SET LOCAL ')
  );
}

function activateFallback() {
  if (!isInMemory) {
    logger.warn('postgres_switching_to_in_memory', {});
    isInMemory = true;
    activePool = createInMemoryDb();
  }
}

function wrapClient(client) {
  const origQuery = client.query.bind(client);
  client.query = async (t, p) => {
    try {
      return await origQuery(t, p);
    } catch (e) {
      if (isDdlQuery(t)) return { rows: [], rowCount: 0 };
      throw e;
    }
  };
  return client;
}

const proxyPool = {
  query: async function (text, params) {
    if (isInMemory) {
      try {
        return await activePool.query(text, params);
      } catch (memErr) {
        if (isDdlQuery(text)) return { rows: [], rowCount: 0 };
        throw memErr;
      }
    }

    try {
      return await dbBreaker.execute(() => activePool.query(text, params));
    } catch (err) {
      if (
        err.code === 'ECONNREFUSED' ||
        err.code === 'ENOTFOUND' ||
        err.message?.includes('ECONNREFUSED')
      ) {
        activateFallback();
        try {
          return await activePool.query(text, params);
        } catch (memErr) {
          if (isDdlQuery(text)) return { rows: [], rowCount: 0 };
          throw memErr;
        }
      }
      throw err;
    }
  },

  connect: async function () {
    if (isInMemory) {
      return wrapClient(await activePool.connect());
    }
    try {
      return await activePool.connect();
    } catch (err) {
      if (
        err.code === 'ECONNREFUSED' ||
        err.code === 'ENOTFOUND' ||
        err.message?.includes('ECONNREFUSED')
      ) {
        activateFallback();
        return wrapClient(await activePool.connect());
      }
      throw err;
    }
  },

  /**
   * Executes a callback inside a transaction with PostgreSQL Row-Level Security
   * session variables (app.user_id, app.user_role) bound via SET LOCAL.
   */
  withUserContext: async function (user, fn) {
    const client = await proxyPool.connect();
    try {
      await client.query('BEGIN');
      if (!isInMemory && user) {
        const uid = String(Number(user.user_id) || 0);
        const role = String(user.role || 'anon').replace(/[^a-z_]/gi, '');
        await client.query(`SELECT set_config('app.user_id', $1, true), set_config('app.user_role', $2, true)`, [uid, role]);
      }
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  },

  getPoolStats: function () {
    return {
      engine: isInMemory ? 'in-memory-pg-mem' : 'postgresql',
      totalCount: realPool?.totalCount ?? 0,
      idleCount: realPool?.idleCount ?? 0,
      waitingCount: realPool?.waitingCount ?? 0,
      max: Number(process.env.DB_POOL_MAX || 20),
      breaker: dbBreaker.getStatus(),
    };
  },

  on: function (event, handler) {
    if (activePool && typeof activePool.on === 'function') {
      activePool.on(event, handler);
    }
  },

  end: function () {
    if (activePool && typeof activePool.end === 'function') {
      return activePool.end();
    }
  },
};

module.exports = proxyPool;
