const express = require('express');
const auth = require('../middleware/auth');
const pool = require('../db');
const { idempotencyMiddleware, parsePagination, formatPaginated } = require('../middleware/production');
const { enqueueJob } = require('../utils/jobQueue');
const { delPattern } = require('../utils/redis');

const router = express.Router();

// GET /api/v1/bookings?page=1&limit=20&search=&includeSeats=true
router.get('/', auth(['admin', 'manager', 'customer', 'company_admin']), async (req, res) => {
  try {
    const { page, limit, offset, wantPaginated } = parsePagination(req.query);
    const search = String(req.query.search || '').trim();
    const includeSeats = req.query.includeSeats === 'true';

    const where = [];
    const params = [];

    // Row-level scoping: customers/company_admin see only their own bookings
    if (req.user.role === 'customer' || req.user.role === 'company_admin') {
      params.push(req.user.user_id);
      where.push(`b.customer_id = $${params.length}`);
    }

    if (search) {
      params.push(`%${search.toLowerCase()}%`);
      where.push(`(LOWER(COALESCE(b.pickup_location,'')) LIKE $${params.length} OR LOWER(COALESCE(b.drop_location,'')) LIKE $${params.length} OR CAST(b.booking_id AS TEXT) LIKE $${params.length})`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limitSql = wantPaginated ? `LIMIT $${params.length + 1} OFFSET $${params.length + 2}` : '';
    const dataParams = wantPaginated ? [...params, limit, offset] : params;

    const r = await pool.query(
      `SELECT b.* FROM bookings b ${whereSql} ORDER BY b.booking_id DESC ${limitSql}`,
      dataParams
    );

    let rows = r.rows;

    // Eliminate N+1: fetch all booking_seats in ONE batch query when requested
    if (includeSeats && rows.length > 0) {
      const ids = rows.map((row) => row.booking_id);
      const placeholders = ids.map((_, idx) => `$${idx + 1}`).join(',');
      const seatsQ = await pool.query(
        `SELECT * FROM booking_seats WHERE booking_id IN (${placeholders}) ORDER BY id`,
        ids
      );
      const seatsByBooking = new Map();
      for (const seat of seatsQ.rows) {
        if (!seatsByBooking.has(seat.booking_id)) seatsByBooking.set(seat.booking_id, []);
        seatsByBooking.get(seat.booking_id).push(seat);
      }
      rows = rows.map((row) => ({ ...row, seats: seatsByBooking.get(row.booking_id) || [] }));
    }

    if (!wantPaginated) return res.json(rows);

    const countQ = await pool.query(`SELECT COUNT(*)::int AS total FROM bookings b ${whereSql}`, params);
    return res.json(formatPaginated({ rows, total: countQ.rows[0]?.total || 0, page, limit }));
  } catch (e) {
    res.status(500).json({ error: 'Failed to list bookings' });
  }
});

// Logged-in customer's bookings (for My Bookings page)
router.get('/my', auth(['customer', 'company_admin']), async (req, res) => {
  try {
    const { page, limit, offset, wantPaginated } = parsePagination(req.query);
    const params = [req.user.user_id];
    const limitSql = wantPaginated ? 'LIMIT $2 OFFSET $3' : '';
    if (wantPaginated) params.push(limit, offset);

    const r = await pool.query(
      `SELECT booking_id, route_id, schedule_id, vehicle_id, pickup_location, drop_location, status, fare, booking_time
       FROM bookings
       WHERE customer_id = $1
       ORDER BY booking_id DESC ${limitSql}`,
      params
    );

    if (!wantPaginated) return res.json(r.rows);

    const countQ = await pool.query('SELECT COUNT(*)::int AS total FROM bookings WHERE customer_id = $1', [req.user.user_id]);
    return res.json(formatPaginated({ rows: r.rows, total: countQ.rows[0]?.total || 0, page, limit }));
  } catch (e) {
    res.status(500).json({ error: 'Failed to load my bookings' });
  }
});

// Batch seat lookup to eliminate frontend N+1 queries: POST /api/v1/bookings/seats-batch
router.post('/seats-batch', auth(['admin', 'manager', 'agent']), async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.booking_ids)
      ? req.body.booking_ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0).slice(0, 200)
      : [];
    if (!ids.length) return res.json({});

    const placeholders = ids.map((_, idx) => `$${idx + 1}`).join(',');
    const r = await pool.query(
      `SELECT * FROM booking_seats WHERE booking_id IN (${placeholders}) ORDER BY id`,
      ids
    );
    const map = {};
    for (const row of r.rows) {
      if (!map[row.booking_id]) map[row.booking_id] = [];
      map[row.booking_id].push(row);
    }
    res.json(map);
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch batch seats' });
  }
});

// Create booking (Idempotency-Key protected + RLS owner enforcement)
router.post('/', auth(['admin', 'customer', 'company_admin']), idempotencyMiddleware(), async (req, res) => {
  const { vehicle_id, route_id, schedule_id, pickup_location, drop_location, fare, booking_type } = req.body || {};
  // Only admins may create bookings on behalf of another customer_id
  const ownerId =
    req.user.role === 'admin' && req.body?.customer_id
      ? Number(req.body.customer_id)
      : req.user.user_id;

  const numFare = Number(fare);
  if (!Number.isFinite(numFare) || numFare < 0) {
    return res.status(400).json({ error: 'Invalid fare amount', field: 'fare' });
  }

  try {
    const created = await pool.withUserContext(req.user, async (client) => {
      const r = await client.query(
        `INSERT INTO bookings (customer_id, vehicle_id, route_id, schedule_id, pickup_location, drop_location, fare, booking_type)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          ownerId,
          vehicle_id ? Number(vehicle_id) : null,
          route_id ? Number(route_id) : null,
          schedule_id ? Number(schedule_id) : null,
          String(pickup_location || '').slice(0, 200),
          String(drop_location || '').slice(0, 200),
          numFare,
          booking_type || 'B2C',
        ]
      );
      return r.rows[0];
    });

    enqueueJob('booking.confirmation', { booking_id: created.booking_id, user_id: ownerId, event: 'created' });
    delPattern('schedules:').catch(() => {});

    res.status(201).json(created);
  } catch (e) {
    res.status(500).json({ error: 'Failed to create booking' });
  }
});

router.get('/:id', auth(['admin', 'manager', 'agent', 'customer', 'company_admin']), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid booking id' });

    const r = await pool.query('SELECT * FROM bookings WHERE booking_id=$1', [id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Not found' });
    const bk = r.rows[0];

    // Row-level security check
    if (
      (req.user.role === 'customer' || req.user.role === 'company_admin') &&
      Number(bk.customer_id) !== Number(req.user.user_id)
    ) {
      return res.status(403).json({ error: 'Access denied to this booking', code: 'RLS_DENIED' });
    }

    res.json(bk);
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch booking' });
  }
});

// Get seats and passenger details for a booking
router.get('/:id/seats', async (req, res) => {
  try {
    const bid = Number(req.params.id);
    if (!Number.isInteger(bid) || bid <= 0) return res.status(400).json({ error: 'Invalid booking id' });

    const r = await pool.query('SELECT * FROM booking_seats WHERE booking_id=$1 ORDER BY id', [bid]);
    const seats = Array.isArray(r.rows) ? [...r.rows] : [];

    // Safe allow-listed legacy CSV seat column check
    const ALLOWED_CSV_COLS = new Set(['seats', 'seat_labels', 'selected_seats', 'seat_numbers']);
    const colsQ = await pool.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name='bookings' AND column_name IN ('seats','seat_labels','selected_seats','seat_numbers')
    `);
    const csvCols = colsQ.rows.map((x) => x.column_name).filter((c) => ALLOWED_CSV_COLS.has(c));
    if (csvCols.length) {
      const selectCols = csvCols.map((c) => `COALESCE(${c}, '') AS ${c}`).join(',');
      const bq = await pool.query(`SELECT ${selectCols} FROM bookings WHERE booking_id=$1`, [bid]);
      if (bq.rows[0]) {
        for (const c of csvCols) {
          const raw = bq.rows[0][c];
          if (!raw) continue;
          String(raw).split(',').map((s) => s.trim()).filter(Boolean).forEach((lab, idx) => {
            seats.push({
              id: `${c}-${idx}`,
              booking_id: bid,
              seat_label: lab,
              price: null,
              status: null,
              passenger_name: null,
              passenger_age: null,
              passenger_gender: null,
            });
          });
        }
      }
    }

    res.json(seats);
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch booking seats' });
  }
});

// Save selected seats for a booking (batch INSERT — zero N+1!)
router.post('/:id/seats', auth(['admin', 'customer', 'company_admin']), idempotencyMiddleware(), async (req, res) => {
  try {
    const { seats, prices, passengers } = req.body || {};
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ error: 'Invalid booking id' });
    }
    if (!Array.isArray(seats) || seats.length === 0) {
      return res.status(400).json({ error: 'seats array required' });
    }

    const br = await pool.query('SELECT booking_id, customer_id, schedule_id FROM bookings WHERE booking_id=$1', [bookingId]);
    if (!br.rows.length) return res.status(404).json({ error: 'Booking not found' });
    if (
      (req.user.role === 'customer' || req.user.role === 'company_admin') &&
      Number(br.rows[0].customer_id) !== Number(req.user.user_id)
    ) {
      return res.status(403).json({ error: 'Access denied to this booking', code: 'RLS_DENIED' });
    }

    const sid = br.rows[0]?.schedule_id;
    if (sid) {
      try {
        const lockCheck = await pool.query('SELECT seat_label FROM admin_seat_locks WHERE schedule_id=$1', [sid]);
        const lockedLabels = new Set(lockCheck.rows.map((r) => String(r.seat_label).toUpperCase()));
        for (const s of seats) {
          if (lockedLabels.has(String(s).toUpperCase())) {
            return res.status(400).json({ error: `Seat ${s} is reserved under Admin Quota and cannot be booked.` });
          }
        }
      } catch (_) {}
    }

    // Single batch multi-row INSERT instead of N sequential inserts
    const values = [];
    const tuples = [];
    for (let i = 0; i < seats.length; i++) {
      const label = String(seats[i]).trim().toUpperCase().slice(0, 20);
      const price = Array.isArray(prices) ? Number(prices[i] || 0) : 0;
      const p = Array.isArray(passengers) ? passengers[i] || {} : {};
      const baseIdx = values.length;
      values.push(
        bookingId,
        label,
        price,
        'held',
        p.name ? String(p.name).slice(0, 120) : null,
        p.age ? Number(p.age) : null,
        p.gender ? String(p.gender).slice(0, 20) : null
      );
      tuples.push(`($${baseIdx + 1},$${baseIdx + 2},$${baseIdx + 3},$${baseIdx + 4},$${baseIdx + 5},$${baseIdx + 6},$${baseIdx + 7})`);
    }

    const inserted = await pool.query(
      `INSERT INTO booking_seats (booking_id, seat_label, price, status, passenger_name, passenger_age, passenger_gender)
       VALUES ${tuples.join(',')} RETURNING *`,
      values
    );

    if (sid) {
      try {
        const io = req.app.get('io');
        io && io.to(`schedule_${sid}`).emit('seats_updated');
      } catch (_) {}
    }

    res.json({ ok: true, seats: inserted.rows });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save seats' });
  }
});

// Cancel booking with refund policy
router.post('/:id/cancel', auth(['admin', 'customer', 'company_admin']), idempotencyMiddleware(), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid booking id' });

    const br = await pool.query('SELECT * FROM bookings WHERE booking_id=$1', [id]);
    if (!br.rows.length) return res.status(404).json({ error: 'Not found' });
    const bk = br.rows[0];

    if (req.user.role === 'customer' && bk.customer_id && Number(bk.customer_id) !== Number(req.user.user_id)) {
      return res.status(403).json({ error: 'Forbidden', code: 'RLS_DENIED' });
    }
    if (bk.status === 'cancelled') return res.json({ ok: true, booking: bk });

    const schedule = bk.schedule_id
      ? await pool.query('SELECT departure, status FROM schedules WHERE schedule_id=$1', [bk.schedule_id])
      : { rows: [] };
    const dep = schedule.rows[0]?.departure ? new Date(schedule.rows[0].departure) : null;
    const now = new Date();
    let pct = 0;
    if (dep) {
      const hours = (dep.getTime() - now.getTime()) / (1000 * 60 * 60);
      if (hours > 24) pct = 1.0;
      else if (hours >= 12) pct = 0.5;
      else pct = 0.0;
    }

    const base = Number(bk.fare || 0);
    let refund = Math.max(0, Math.round((base * pct - 25) * 100) / 100);
    if (pct === 0) refund = 0;

    const reason = String(req.body?.reason || 'User requested').slice(0, 240);
    const updated = await pool.query(
      `UPDATE bookings SET status='cancelled', cancelled_at=NOW(), cancelled_by_role=$1, cancelled_by_user=$2, cancel_reason=$3, refund_amount=$4
       WHERE booking_id=$5 RETURNING *`,
      [req.user.role, req.user.user_id, reason, refund, id]
    );
    await pool.query('DELETE FROM booking_seats WHERE booking_id=$1', [id]);

    if (refund > 0) {
      await pool.query('INSERT INTO refunds (booking_id, amount, status, reason) VALUES ($1,$2,$3,$4)', [id, refund, 'pending', reason]);
    }

    if (bk.schedule_id) {
      try {
        const io = req.app.get('io');
        io && io.to(`schedule_${bk.schedule_id}`).emit('seats_updated');
      } catch (_) {}
    }

    enqueueJob('booking.confirmation', { booking_id: id, user_id: bk.customer_id, event: 'cancelled' });
    res.json({ ok: true, booking: updated.rows[0], refund });
  } catch (e) {
    res.status(500).json({ error: 'Failed to cancel booking' });
  }
});

// Undo recent cancellation (within 60s window for admin/owner)
router.post('/:id/restore', auth(['admin', 'customer', 'company_admin']), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid booking id' });

    const br = await pool.query('SELECT * FROM bookings WHERE booking_id=$1', [id]);
    if (!br.rows.length) return res.status(404).json({ error: 'Not found' });
    const bk = br.rows[0];
    if (req.user.role !== 'admin' && Number(bk.customer_id) !== Number(req.user.user_id)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (bk.status !== 'cancelled') return res.json({ ok: true, booking: bk });

    const cancelledAt = bk.cancelled_at ? new Date(bk.cancelled_at).getTime() : 0;
    if (req.user.role !== 'admin' && Date.now() - cancelledAt > 60000) {
      return res.status(400).json({ error: 'Undo window has expired (60 seconds)' });
    }

    const updated = await pool.query(
      `UPDATE bookings SET status='confirmed', cancelled_at=NULL, cancel_reason=NULL, refund_amount=0 WHERE booking_id=$1 RETURNING *`,
      [id]
    );
    await pool.query("DELETE FROM refunds WHERE booking_id=$1 AND status='pending'", [id]);
    res.json({ ok: true, booking: updated.rows[0] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to restore booking' });
  }
});

module.exports = router;
