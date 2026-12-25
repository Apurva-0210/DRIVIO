require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');
const xss = require('xss-clean');
const hpp = require('hpp');
const cookieParser = require('cookie-parser');
const path = require('path');
const fs = require('fs');

const { parseCorsOrigins, isOriginAllowed } = require('./utils/corsOrigins');
const { ensureAgentTables } = require('./utils/ensureAgentTables');
const { runStartupSeed } = require('./utils/startupSeed');
const { logger } = require('./utils/logger');
const { verifyAuthToken } = require('./utils/security');
const { captureException } = require('./utils/errorTracker');
const { getRedisClient } = require('./utils/redis');
const traceMiddleware = require('./middleware/trace');
const brotliCompression = require('./middleware/brotli');
const { requestTimeout } = require('./middleware/production');

// Import routes
const opsRoutes = require('./routes/ops');
const authRoutes = require('./routes/auth');
const bookingRoutes = require('./routes/bookings');
const tripRoutes = require('./routes/trips');
const gpsRoutes = require('./routes/gps');
const paymentRoutes = require('./routes/payments');
const invoiceRoutes = require('./routes/invoices');
const contactRoutes = require('./routes/contact');
const usersRoutes = require('./routes/users');
const corpBookingsRoutes = require('./routes/corp');
const adminOfflineList = require('./routes/adminOffline');
const { cancelOffline } = require('./routes/adminOfflineActions');
const vehiclesRoutes = require('./routes/vehicles');
const managerRoutes = require('./routes/manager');
const agentRoutes = require('./routes/agent');
const adminSeatsHandler = require('./routes/adminSeats');
const testimonialRoutes = require('./routes/testimonials');
const fareRoutes = require('./routes/fare');
const scheduleRoutes = require('./routes/schedules');
const billRoutes = require('./routes/bills');
const adminSummary = require('./routes/adminSummary');
const galleryRoutes = require('./routes/gallery');
const driverRoutes = require('./routes/driver');
const fastagRoutes = require('./routes/fastag');

// Import middleware
const errorHandler = require('./middleware/errorHandler');
const { AppError } = errorHandler;
const auth = require('./middleware/auth');

const app = express();
app.disable('x-powered-by');

// Trust reverse proxy (Nginx / Load Balancer / Render / Heroku)
if (process.env.NODE_ENV === 'production' || process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

// Security headers (Helmet)
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    hsts: process.env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
  })
);

// Request tracing (X-Request-Id, W3C traceparent, structured JSON logs, P95 metrics)
app.use(traceMiddleware);

// Brotli + gzip compression for API & text responses
app.use(brotliCompression);

// API timeout guard
app.use('/api', requestTimeout(Number(process.env.API_TIMEOUT_MS || 15000)));

// CORS
const allowedOrigins = parseCorsOrigins();
const corsOptions = {
  origin(origin, callback) {
    if (isOriginAllowed(origin, allowedOrigins)) {
      callback(null, true);
    } else {
      callback(new Error('CORS blocked'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Idempotency-Key', 'X-Request-Id', 'traceparent'],
  exposedHeaders: ['X-Request-Id', 'X-Trace-Id', 'X-Cache', 'X-Cache-Backend', 'X-Idempotent-Replay'],
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Body parser with rawBody capture for HMAC webhook verification
app.use(
  express.json({
    limit: '64kb',
    verify: (req, _res, buf) => {
      if (req.originalUrl?.includes('/webhook')) {
        req.rawBody = buf;
      }
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '64kb' }));
app.use(cookieParser());

// Optional Redis-backed rate-limit store for horizontal scaling
function createRateLimitStore(prefix) {
  try {
    const client = getRedisClient();
    if (client && process.env.REDIS_URL) {
      const { RedisStore } = require('rate-limit-redis');
      return new RedisStore({
        sendCommand: (...args) => client.call(...args),
        prefix: `rl:${prefix}:`,
      });
    }
  } catch {}
  return undefined;
}

// Tiered rate limiters
const apiLimiter = rateLimit({
  max: Number(process.env.RATE_LIMIT_MAX || 1000),
  windowMs: 15 * 60 * 1000,
  standardHeaders: true,
  legacyHeaders: false,
  store: createRateLimitStore('api'),
  message: { error: 'Too many requests from this IP, please try again shortly.', code: 'RATE_LIMITED' },
});

const authLimiter = rateLimit({
  max: Number(process.env.AUTH_RATE_LIMIT_MAX || 60),
  windowMs: 15 * 60 * 1000,
  standardHeaders: true,
  legacyHeaders: false,
  store: createRateLimitStore('auth'),
  message: { error: 'Too many authentication attempts. Please try again in 15 minutes.', code: 'AUTH_RATE_LIMITED' },
});

app.use('/api', apiLimiter);
app.use('/api/v1/auth/login', authLimiter);
app.use('/api/v1/auth/register', authLimiter);
app.use('/api/v1/auth/forgot', authLimiter);
app.use('/api/v1/auth/2fa/verify-login', authLimiter);

// Sanitization defenses
app.use(mongoSanitize());
app.use(xss());
app.use(hpp({
  whitelist: ['duration', 'ratingsQuantity', 'ratingsAverage', 'maxGroupSize', 'difficulty', 'price', 'page', 'limit', 'sort'],
}));

// Static files with aggressive CDN-friendly caching for hashed/media assets
app.use(
  express.static(path.join(__dirname, 'public'), {
    maxAge: process.env.NODE_ENV === 'production' ? '7d' : '0',
    etag: true,
  })
);

// HTTP server & Socket.IO
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin(origin, callback) {
      if (isOriginAllowed(origin, allowedOrigins)) {
        callback(null, true);
      } else {
        callback(new Error('CORS not allowed'));
      }
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
});
app.set('io', io);

// Health, Readiness, Metrics, Feature Flags & Ops routes
app.use('/api', opsRoutes);
app.use('/api/v1', opsRoutes);

// Domain API Routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/bookings', bookingRoutes);
app.use('/api/v1/trips', tripRoutes);
app.use('/api/v1/gps', gpsRoutes);
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/invoices', invoiceRoutes);
app.use('/api/v1/contact', contactRoutes);
app.use('/api/v1/testimonials', testimonialRoutes);
app.use('/api/v1/fare', fareRoutes);
app.use('/api/v1/schedules', scheduleRoutes);
app.use('/api/v1/routes', tripRoutes);
app.use('/api/v1/bills', billRoutes);
app.use('/api/v1/users', usersRoutes);
app.use('/api/v1/corp-bookings', corpBookingsRoutes);
app.use('/api/v1/vehicles', vehiclesRoutes);
app.use('/api/v1/manager', managerRoutes);
app.use('/api/v1/agent', agentRoutes);
app.use('/api/v1/driver', driverRoutes);
app.use('/api/v1/fastag', fastagRoutes);
app.use('/api/v1/gallery', galleryRoutes);
app.get('/api/v1/seats/:schedule_id', adminSeatsHandler);
app.get('/api/v1/seats/:schedule_id/details', adminSeatsHandler.seatDetailsHandler);
app.get('/api/v1/admin/seats/:schedule_id', adminSeatsHandler);
app.get('/api/v1/admin/seats/:schedule_id/details', auth(['admin', 'manager', 'driver', 'agent']), adminSeatsHandler.seatDetailsHandler);
app.get('/api/v1/admin/summary', auth(['admin']), adminSummary);
app.get('/api/v1/admin/offline-bookings', auth(['admin']), adminOfflineList);
app.post('/api/v1/admin/offline-bookings/:id/cancel', auth(['admin']), cancelOffline);

// Serve frontend in production (unified full-stack deployment) with CDN cache headers
const clientBuildPath = path.join(__dirname, '../fleetease-web/build');
if (fs.existsSync(clientBuildPath)) {
  app.use(
    '/static',
    express.static(path.join(clientBuildPath, 'static'), {
      maxAge: '1y',
      immutable: true,
    })
  );
  app.use(express.static(clientBuildPath, { maxAge: '1h', index: false }));
  app.get('*', (req, res, next) => {
    if (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/socket.io')) {
      return next();
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientBuildPath, 'index.html'));
  });
}

// 404 handler for API routes
app.all('*', (req, res, next) => {
  next(new AppError(`Can't find ${req.originalUrl} on this server!`, 404, 'NOT_FOUND'));
});

// Socket.IO auth using centralized verifyAuthToken (no hardcoded secret!)
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    socket.user = { role: 'guest' };
    return next();
  }
  try {
    socket.user = verifyAuthToken(token);
    next();
  } catch {
    socket.user = { role: 'guest' };
    next();
  }
});

const activeConnections = new Map();

io.on('connection', (socket) => {
  const userId = socket.user?.user_id;
  logger.debug('socket_connected', { socketId: socket.id, userId: userId || 'guest' });
  activeConnections.set(socket.id, { userId, role: socket.user?.role, connectedAt: new Date(), rooms: new Set() });

  socket.on('join_vehicle', (vehicleId) => {
    if (typeof vehicleId !== 'string' && typeof vehicleId !== 'number') {
      return socket.emit('error', { message: 'Invalid vehicle ID' });
    }
    const room = `vehicle_${vehicleId}`;
    socket.join(room);
    activeConnections.get(socket.id)?.rooms.add(room);
  });

  socket.on('join_schedule', (scheduleId) => {
    if (typeof scheduleId !== 'string' && typeof scheduleId !== 'number') {
      return socket.emit('error', { message: 'Invalid schedule ID' });
    }
    const room = `schedule_${scheduleId}`;
    socket.join(room);
    activeConnections.get(socket.id)?.rooms.add(room);
  });

  socket.on('ping', (cb) => {
    if (typeof cb === 'function') cb({ serverTime: Date.now() });
  });

  socket.on('disconnect', (reason) => {
    logger.debug('socket_disconnected', { socketId: socket.id, reason });
    activeConnections.delete(socket.id);
  });

  socket.on('error', (error) => {
    logger.warn('socket_error', { socketId: socket.id, error: error.message });
  });
});

const pingInterval = setInterval(() => {
  io.emit('ping', { timestamp: Date.now() });
}, 30000);
if (typeof pingInterval.unref === 'function') pingInterval.unref();

// Global Error Handler (must be last)
app.use(errorHandler);

const DEFAULT_PORT = parseInt(process.env.PORT, 10) || 5001;

function startServer(portToTry) {
  server.listen(portToTry, async () => {
    logger.info('server_started', {
      port: portToTry,
      env: process.env.NODE_ENV || 'development',
      apiUrl: `http://localhost:${portToTry}/api/v1`,
    });
    try {
      await ensureAgentTables();
      await runStartupSeed();
      logger.info('startup_seed_verified', {});
    } catch (err) {
      logger.warn('startup_seed_warning', { error: err.message });
    }
  });

  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && portToTry === 5000) {
      logger.warn('port_5000_in_use_retry_5001', {});
      startServer(5001);
    } else {
      logger.fatal('server_listen_error', { port: portToTry, error: err.message });
    }
  });
}

if (require.main === module) {
  startServer(DEFAULT_PORT);
}

// Graceful shutdown handlers
function shutdown(signal) {
  logger.info('graceful_shutdown_started', { signal });
  server.close(() => {
    try {
      const pool = require('./db');
      pool.end && pool.end();
    } catch {}
    logger.info('graceful_shutdown_complete', { signal });
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('unhandledRejection', (err) => {
  captureException(err, { origin: 'unhandledRejection' });
  shutdown('unhandledRejection');
});

process.on('uncaughtException', (err) => {
  captureException(err, { origin: 'uncaughtException' });
  process.exit(1);
});

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = app;
module.exports.server = server;
module.exports.app = app;
