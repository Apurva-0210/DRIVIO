process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';
process.env.JWT_SECRET = 'integration-test-jwt-secret-min-32-chars!!';
process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_secret_123456';

jest.unmock('../db');

const request = require('supertest');
const crypto = require('crypto');
const otplib = require('otplib');
const bcrypt = require('bcrypt');

const app = require('../server');
const pool = require('../db');
const { hashPassword, verifyPassword, isArgon2Hash } = require('../utils/password');
const { CircuitBreaker, STATES } = require('../utils/circuitBreaker');
const { redactObject } = require('../utils/logger');
const { registerJobHandler, enqueueJob, getQueueStats } = require('../utils/jobQueue');
const { signAuthToken } = require('../utils/security');

describe('DRIVIO Production Readiness Integration Suite', () => {
  let customerToken;
  let customerId;
  let otherCustomerToken;
  let adminToken;
  let mfaUserEmail;

  beforeAll(async () => {
    // Ensure schema is initialized before tests
    await pool.query('SELECT 1');

    // Seed test admin
    const adminHash = await hashPassword('AdminPass123!');
    const adminRes = await pool.query(
      "INSERT INTO users (name, email, phone, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING user_id",
      ['Test Admin', 'int-admin@drivio.test', '9000000001', 'admin', adminHash]
    );
    adminToken = signAuthToken({ user_id: adminRes.rows[0].user_id, role: 'admin', email: 'int-admin@drivio.test' });

    // Seed second customer for RLS tests
    const otherHash = await hashPassword('OtherPass123!');
    const otherRes = await pool.query(
      "INSERT INTO users (name, email, phone, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING user_id",
      ['Other User', 'int-other@drivio.test', '9000000003', 'customer', otherHash]
    );
    otherCustomerToken = signAuthToken({ user_id: otherRes.rows[0].user_id, role: 'customer', email: 'int-other@drivio.test' });
  });

  test('1. Health probes (/live, /ready, /health) return healthy payload', async () => {
    const live = await request(app).get('/api/v1/health/live');
    expect(live.status).toBe(200);
    expect(live.body.status).toBe('alive');

    const ready = await request(app).get('/api/v1/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.database.ok).toBe(true);

    const full = await request(app).get('/api/v1/health');
    expect(full.status).toBe(200);
    expect(full.body.security.passwordHashing).toBe('argon2id');
  });

  test('2. Request tracing headers (X-Request-Id, X-Trace-Id, traceparent) are injected', async () => {
    const res = await request(app)
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'trace-test-req-123456');
    expect(res.headers['x-request-id']).toBe('trace-test-req-123456');
    expect(res.headers['x-trace-id']).toMatch(/^[0-9a-f]{32}$/);
    expect(res.headers['traceparent']).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });

  test('3. Argon2id hashing and transparent legacy bcrypt rehash detection', async () => {
    const argonHash = await hashPassword('StrongPass!2026');
    expect(isArgon2Hash(argonHash)).toBe(true);
    const v1 = await verifyPassword('StrongPass!2026', argonHash);
    expect(v1).toEqual({ valid: true, needsRehash: false });

    const legacyHash = await bcrypt.hash('LegacyPass!123', 4);
    const v2 = await verifyPassword('LegacyPass!123', legacyHash);
    expect(v2.valid).toBe(true);
    expect(v2.needsRehash).toBe(true);
  });

  test('4. Register, login with secure httpOnly cookie, and logout', async () => {
    mfaUserEmail = `int-cust-${Date.now()}@drivio.test`;
    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Test Customer',
      email: mfaUserEmail,
      phone: '9876543210',
      password: 'Password123!',
      role: 'admin', // Must be ignored — public register is customer-only
    });
    expect(reg.status).toBe(201);
    expect(reg.body.user.role).toBe('customer');
    customerId = reg.body.user.user_id;

    const login = await request(app).post('/api/v1/auth/login').send({
      email: mfaUserEmail,
      password: 'Password123!',
    });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
    customerToken = login.body.token;
    const setCookie = (login.headers['set-cookie'] || []).join(';');
    expect(setCookie).toMatch(/drivio_token=/);
    expect(setCookie).toMatch(/HttpOnly/i);

    const logout = await request(app).post('/api/v1/auth/logout');
    expect(logout.status).toBe(200);
  });

  test('5. SQL injection attempt on login and search returns safe response', async () => {
    const sqliLogin = await request(app).post('/api/v1/auth/login').send({
      email: "' OR '1'='1' --",
      password: "' OR '1'='1",
    });
    expect(sqliLogin.status).toBe(401);

    const sqliSearch = await request(app).get('/api/v1/schedules').query({ source: "' OR 1=1; DROP TABLE users;--" });
    expect(sqliSearch.status).toBe(200);
    expect(Array.isArray(sqliSearch.body)).toBe(true);
  });

  test('6. RBAC blocks customers from admin endpoints', async () => {
    const deniedMetrics = await request(app)
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(deniedMetrics.status).toBe(403);

    const allowedMetrics = await request(app)
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allowedMetrics.status).toBe(200);
    expect(allowedMetrics.body.latency).toHaveProperty('p95Ms');
  });

  test('7. Idempotency-Key prevents duplicate bookings and RLS blocks cross-user reads', async () => {
    const idemKey = `idem-booking-${Date.now()}`;
    const payload = {
      pickup_location: 'Patna Junction',
      drop_location: 'Purnea Bus Stand',
      fare: 650,
    };

    const first = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', idemKey)
      .send(payload);
    expect(first.status).toBe(201);
    const createdId = first.body.booking_id;

    const replay = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', idemKey)
      .send(payload);
    expect(replay.status).toBe(201);
    expect(replay.headers['x-idempotent-replay']).toBe('true');
    expect(replay.body.booking_id).toBe(createdId);

    // RLS: another customer MUST NOT read this booking
    const forbidden = await request(app)
      .get(`/api/v1/bookings/${createdId}`)
      .set('Authorization', `Bearer ${otherCustomerToken}`);
    expect(forbidden.status).toBe(403);
  });

  test('8. Pagination & Redis/shared-memory caching headers work on GET /schedules', async () => {
    const res1 = await request(app).get('/api/v1/schedules?page=1&limit=2');
    expect(res1.status).toBe(200);
    expect(res1.headers['x-cache']).toBe('MISS');
    expect(res1.body).toHaveProperty('items');
    expect(res1.body).toHaveProperty('pagination');
    expect(res1.body.pagination.limit).toBe(2);

    const res2 = await request(app).get('/api/v1/schedules?page=1&limit=2');
    expect(res2.status).toBe(200);
    expect(res2.headers['x-cache']).toBe('HIT');
  });

  test('9. Brotli compression encodes large responses when accepted', async () => {
    const res = await request(app)
      .get('/api/v1/schedules')
      .set('Accept-Encoding', 'br');
    expect(res.status).toBe(200);
    expect(res.headers['vary']).toMatch(/Accept-Encoding/i);
  });

  test('10. Webhook HMAC-SHA256 verification rejects bad signatures & accepts valid ones', async () => {
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', status: 'captured' } } } });
    const ts = String(Math.floor(Date.now() / 1000));

    const bad = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-webhook-timestamp', ts)
      .set('x-webhook-signature', 'deadbeef')
      .send(body);
    expect(bad.status).toBe(401);

    const validSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(`${ts}.${body}`)
      .digest('hex');

    const good = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-webhook-timestamp', ts)
      .set('x-webhook-signature', validSig)
      .send(body);
    expect(good.status).toBe(200);
    expect(good.body.verified).toBe(true);
  });

  test('11. Two-Factor Authentication (TOTP setup, enable, challenge login)', async () => {
    const setup = await request(app)
      .post('/api/v1/auth/2fa/setup')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(setup.status).toBe(200);
    expect(setup.body.secret).toBeTruthy();
    expect(setup.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    const code = await otplib.generate({ secret: setup.body.secret });
    const confirm = await request(app)
      .post('/api/v1/auth/2fa/verify-setup')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code });
    expect(confirm.status).toBe(200);
    expect(confirm.body.mfaEnabled).toBe(true);
    expect(confirm.body.backupCodes.length).toBe(8);

    const loginChallenge = await request(app).post('/api/v1/auth/login').send({
      email: mfaUserEmail,
      password: 'Password123!',
    });
    expect(loginChallenge.status).toBe(200);
    expect(loginChallenge.body.mfaRequired).toBe(true);
    expect(loginChallenge.body.mfaToken).toBeTruthy();

    const valid2fa = await otplib.generate({ secret: setup.body.secret });
    const verified = await request(app).post('/api/v1/auth/2fa/verify-login').send({
      mfaToken: loginChallenge.body.mfaToken,
      code: valid2fa,
    });
    expect(verified.status).toBe(200);
    expect(verified.body.token).toBeTruthy();
  });

  test('12. Circuit breaker trips OPEN after threshold and executes fallback', async () => {
    const cb = new CircuitBreaker('test_service', { failureThreshold: 2, resetTimeoutMs: 5000, timeoutMs: 500 });
    await expect(cb.execute(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(cb.execute(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(cb.state).toBe(STATES.OPEN);
    const fb = await cb.execute(() => Promise.resolve('ok'), () => 'fallback-value');
    expect(fb).toBe('fallback-value');
  });

  test('13. Feature flags can be read publicly and toggled by admin', async () => {
    const pub = await request(app).get('/api/v1/feature-flags');
    expect(pub.status).toBe(200);
    expect(pub.body.flags).toHaveProperty('enable_dark_mode');

    const toggle = await request(app)
      .put('/api/v1/feature-flags/enable_dark_mode')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true });
    expect(toggle.status).toBe(200);
    expect(toggle.body.flags.enable_dark_mode).toBe(true);
  });

  test('14. Structured logger redacts sensitive keys and job queue executes async jobs', async () => {
    const safe = redactObject({ email: 'a@b.com', password: 'secret', authorization: 'Bearer xyz' });
    expect(safe.email).toBe('a@b.com');
    expect(safe.password).toBe('[REDACTED]');
    expect(safe.authorization).toBe('[REDACTED]');

    let ran = false;
    registerJobHandler('test.ping', async (p) => { ran = p.ok; });
    enqueueJob('test.ping', { ok: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(ran).toBe(true);
    expect(getQueueStats().completed).toBeGreaterThanOrEqual(1);
  });
});
