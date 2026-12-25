const express = require('express');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const pool = require('../db');
const auth = require('../middleware/auth');
const { idempotencyMiddleware, webhookVerifier } = require('../middleware/production');
const { timingSafeEqualStr } = require('../utils/security');
const { CircuitBreaker } = require('../utils/circuitBreaker');
const { enqueueJob } = require('../utils/jobQueue');
const { logger } = require('../utils/logger');

const router = express.Router();
const razorpayBreaker = new CircuitBreaker('razorpay', {
  failureThreshold: 3,
  resetTimeoutMs: 30000,
  timeoutMs: 6000,
});

function getRazorpay() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_id || !key_secret) return null;
  return new Razorpay({ key_id, key_secret });
}

// Create order (idempotent + circuit breaker protected)
router.post('/create-order', auth(), idempotencyMiddleware(), async (req, res) => {
  const { amount, currency = 'INR', receipt = `rcpt_${Date.now()}` } = req.body || {};
  const numAmount = Number(amount);
  if (!Number.isFinite(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: 'Amount must be a positive number' });
  }

  try {
    const rzp = getRazorpay();
    if (!rzp) {
      if (process.env.NODE_ENV === 'production' && process.env.ALLOW_MOCK_PAYMENTS !== 'true') {
        return res.status(503).json({ error: 'Payment gateway not configured' });
      }
      return res.status(200).json({ mock: true, id: `order_mock_${Date.now()}`, amount: numAmount, currency, receipt });
    }
    const order = await razorpayBreaker.execute(() =>
      rzp.orders.create({ amount: Math.round(numAmount * 100), currency, receipt })
    );
    res.json(order);
  } catch (e) {
    logger.error('payment_create_order_failed', { error: e.message });
    res.status(e.statusCode || 500).json({ error: 'Failed to create order' });
  }
});

// Verify payment signature using constant-time comparison + idempotency
router.post('/verify', auth(), idempotencyMiddleware(), async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature, booking_id, amount } = req.body || {};
  if (!booking_id || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    return res.status(400).json({ error: 'Valid booking_id and positive amount are required' });
  }

  try {
    if (process.env.RAZORPAY_KEY_SECRET) {
      if (!razorpay_signature || !razorpay_order_id || !razorpay_payment_id) {
        return res.status(400).json({ error: 'Missing required Razorpay payment signature parameters' });
      }
      const expectedDigest = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');
      if (!timingSafeEqualStr(expectedDigest, String(razorpay_signature))) {
        return res.status(400).json({ error: 'Payment signature verification failed' });
      }
    }

    await pool.query(
      'INSERT INTO payments (booking_id, amount, method, status) VALUES ($1,$2,$3,$4)',
      [Number(booking_id), Number(amount), 'razorpay', 'success']
    );
    await pool.query('UPDATE bookings SET payment_status=$1 WHERE booking_id=$2', ['paid', Number(booking_id)]);

    enqueueJob('booking.confirmation', { booking_id: Number(booking_id), user_id: req.user.user_id, event: 'paid' });
    res.json({ ok: true });
  } catch (e) {
    logger.error('payment_verify_failed', { error: e.message });
    res.status(500).json({ error: 'Payment verify failed' });
  }
});

// Verified webhook endpoint (HMAC-SHA256 + timingSafeEqual + replay protection)
router.post('/webhook', webhookVerifier('RAZORPAY_WEBHOOK_SECRET'), async (req, res) => {
  try {
    const event = req.body?.event || 'unknown';
    const paymentEntity = req.body?.payload?.payment?.entity || {};
    logger.info('payment_webhook_received', {
      event,
      paymentId: paymentEntity.id,
      status: paymentEntity.status,
      verified: true,
    });

    if (event === 'payment.captured' && paymentEntity.notes?.booking_id) {
      const bookingId = Number(paymentEntity.notes.booking_id);
      if (Number.isInteger(bookingId) && bookingId > 0) {
        await pool.query('UPDATE bookings SET payment_status=$1 WHERE booking_id=$2', ['paid', bookingId]);
        enqueueJob('audit.log', { action: 'webhook_payment_captured', bookingId, paymentId: paymentEntity.id });
      }
    }

    res.status(200).json({ received: true, verified: true });
  } catch (err) {
    logger.error('payment_webhook_error', { error: err.message });
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

module.exports = router;
