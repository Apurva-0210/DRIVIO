const Razorpay = require('razorpay');
const crypto = require('crypto');
const { timingSafeEqualStr } = require('./security');

function getRazorpay() {
  const { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET } = process.env;
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) return null;
  return new Razorpay({ key_id: RAZORPAY_KEY_ID, key_secret: RAZORPAY_KEY_SECRET });
}

async function createOrder(amountPaise, receipt) {
  const rz = getRazorpay();
  if (!rz) return { id: `order_mock_${Date.now()}`, amount: amountPaise, currency: 'INR', receipt, mock: true };
  return rz.orders.create({ amount: amountPaise, currency: 'INR', receipt });
}

function verifySignature({ order_id, payment_id, signature }) {
  if (!process.env.RAZORPAY_KEY_SECRET) {
    return process.env.NODE_ENV !== 'production';
  }
  if (!order_id || !payment_id || !signature) return false;
  const h = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET);
  h.update(`${order_id}|${payment_id}`);
  const expected = h.digest('hex');
  return timingSafeEqualStr(expected, String(signature));
}

module.exports = { getRazorpay, createOrder, verifySignature };
