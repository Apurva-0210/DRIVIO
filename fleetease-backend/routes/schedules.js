const express = require('express');
const auth = require('../middleware/auth');
const pool = require('../db');
const { cacheMiddleware, delPattern } = require('../utils/redis');
const { parsePagination, formatPaginated } = require('../middleware/production');
const { enqueueJob } = require('../utils/jobQueue');

const router = express.Router();

const ALLOWED_SORT = {
  departure: 'sc.departure ASC',
  departure_desc: 'sc.departure DESC',
  fare: 'rt.fare_per_km ASC',
  distance: 'rt.distance_km ASC',
};

// GET /api/v1/schedules?source&destination&date(YYYY-MM-DD)&page&limit&sort
router.get('/', cacheMiddleware({ prefix: 'schedules', ttlSeconds: 30 }), async (req, res) => {
  try {
    const { source, destination, date, sort } = req.query;
    const { page, limit, offset, wantPaginated } = parsePagination(req.query);
    const params = [];
    const where = ['1=1'];

    if (source) {
      params.push(String(source).trim());
      where.push(`LOWER(rt.source) LIKE LOWER('%' || $${params.length} || '%')`);
    }
    if (destination) {
      params.push(String(destination).trim());
      where.push(`LOWER(rt.destination) LIKE LOWER('%' || $${params.length} || '%')`);
    }
    if (date) {
      params.push(String(date).trim());
      where.push(`DATE(sc.departure) = $${params.length}`);
    }

    const whereSql = where.join(' AND ');
    const orderSql = ALLOWED_SORT[sort] || 'sc.departure ASC';
    const limitSql = wantPaginated ? `LIMIT $${params.length + 1} OFFSET $${params.length + 2}` : '';
    const dataParams = wantPaginated ? [...params, limit, offset] : params;

    const q = `
      SELECT sc.*, rt.source, rt.destination, rt.distance_km, rt.fare_per_km, v.vehicle_number, v.type AS vehicle_type
      FROM schedules sc
      JOIN routes rt ON rt.route_id = sc.route_id
      LEFT JOIN vehicles v ON v.vehicle_id = sc.vehicle_id
      WHERE ${whereSql}
      ORDER BY ${orderSql} ${limitSql}`;
    const r = await pool.query(q, dataParams);

    if (!wantPaginated) return res.json(r.rows);

    const countQ = await pool.query(
      `SELECT COUNT(*)::int AS total FROM schedules sc JOIN routes rt ON rt.route_id = sc.route_id WHERE ${whereSql}`,
      params
    );
    return res.json(formatPaginated({ rows: r.rows, total: countQ.rows[0]?.total || 0, page, limit }));
  } catch (e) {
    res.status(500).json({ error: 'Failed to list schedules' });
  }
});

// GET one schedule by id with route info (cached)
router.get('/:id', cacheMiddleware({ prefix: 'schedules', ttlSeconds: 30 }), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid schedule id' });
    const q = `SELECT sc.*, rt.source, rt.destination, rt.distance_km, rt.fare_per_km, v.vehicle_number, v.type AS vehicle_type
               FROM schedules sc
               JOIN routes rt ON rt.route_id = sc.route_id
               LEFT JOIN vehicles v ON v.vehicle_id = sc.vehicle_id
               WHERE sc.schedule_id=$1`;
    const r = await pool.query(q, [id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(r.rows[0]);
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch schedule' });
  }
});

// POST /api/v1/schedules (admin only)
router.post('/', auth(['admin', 'manager']), async (req, res) => {
  try {
    const { route_id, vehicle_id, bus_number, bus_type, departure, arrival, status } = req.body || {};
    const q = `INSERT INTO schedules (route_id,vehicle_id,bus_number,bus_type,departure,arrival,status)
               VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`;
    const r = await pool.query(q, [route_id, vehicle_id || null, bus_number, bus_type, departure, arrival || null, status || 'active']);
    await delPattern('schedules:');
    res.status(201).json(r.rows[0]);
  } catch (e) {
    res.status(500).json({ error: 'Failed to create schedule' });
  }
});

// Update schedule (admin/manager)
router.put('/:id', auth(['admin', 'manager']), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { route_id, vehicle_id, bus_number, bus_type, departure, arrival, status } = req.body || {};
    const fieldMap = { route_id, vehicle_id, bus_number, bus_type, departure, arrival, status };
    const entries = Object.entries(fieldMap).filter(([, v]) => v !== undefined);
    if (!entries.length) return res.status(400).json({ error: 'No fields' });

    const setSql = entries.map(([k], i) => `${k}=$${i + 1}`).join(',');
    const vals = entries.map(([, v]) => v);
    const r = await pool.query(
      `UPDATE schedules SET ${setSql} WHERE schedule_id=$${entries.length + 1} RETURNING *`,
      [...vals, id]
    );
    await delPattern('schedules:');
    res.json(r.rows[0] || null);
  } catch (e) {
    res.status(500).json({ error: 'Failed to update schedule' });
  }
});

// Delete schedule (admin only)
router.delete('/:id', auth(['admin']), async (req, res) => {
  try {
    await pool.query('DELETE FROM schedules WHERE schedule_id=$1', [Number(req.params.id)]);
    await delPattern('schedules:');
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete schedule' });
  }
});

// Cancel an entire schedule: bulk SQL operations (ZERO N+1 queries!)
router.post('/:id/cancel', auth(['admin']), async (req, res) => {
  let client;
  try {
    client = await pool.connect();
    const sid = Number(req.params.id);
    await client.query('BEGIN');

    await client.query("UPDATE schedules SET status='cancelled' WHERE schedule_id=$1", [sid]);

    // 1. Bulk update all non-cancelled online bookings in ONE query
    const cancelledOnline = await client.query(
      `UPDATE bookings
       SET status='cancelled',
           cancelled_at=NOW(),
           cancelled_by_role=$1,
           cancelled_by_user=$2,
           cancel_reason='Schedule cancelled by operator',
           refund_amount=COALESCE(fare, 0)
       WHERE schedule_id=$3 AND (status IS DISTINCT FROM 'cancelled')
       RETURNING booking_id, fare`,
      ['admin', req.user.user_id, sid]
    );

    // 2. Bulk delete seats + bulk insert refunds for all cancelled bookings
    if (cancelledOnline.rows.length > 0) {
      const bookingIds = cancelledOnline.rows.map((b) => b.booking_id);
      const placeholders = bookingIds.map((_, i) => `$${i + 1}`).join(',');
      await client.query(`DELETE FROM booking_seats WHERE booking_id IN (${placeholders})`, bookingIds);

      const refundRows = cancelledOnline.rows.filter((b) => Number(b.fare || 0) > 0);
      if (refundRows.length > 0) {
        const refVals = [];
        const refTuples = refundRows.map((b, i) => {
          refVals.push(b.booking_id, Number(b.fare || 0), 'pending', 'Schedule cancelled');
          const o = i * 4;
          return `($${o + 1},$${o + 2},$${o + 3},$${o + 4})`;
        });
        await client.query(
          `INSERT INTO refunds (booking_id, amount, status, reason) VALUES ${refTuples.join(',')}`,
          refVals
        );
      }
    }

    // 3. Bulk cancel all offline bookings in ONE query
    const cancelledOffline = await client.query(
      `UPDATE offline_bookings
       SET status='cancelled', cancelled_at=NOW(), refund_amount=COALESCE(amount, 0)
       WHERE schedule_id=$1 AND (status IS DISTINCT FROM 'cancelled' OR status IS NULL)
       RETURNING id`,
      [sid]
    );

    await client.query('COMMIT');
    await delPattern('schedules:');
    enqueueJob('audit.log', {
      action: 'schedule_cancelled',
      schedule_id: sid,
      cancelled_bookings: cancelledOnline.rows.length,
      cancelled_offline: cancelledOffline.rows.length,
      by: req.user.user_id,
    });

    res.json({
      ok: true,
      cancelled_bookings: cancelledOnline.rows.length,
      cancelled_offline: cancelledOffline.rows.length,
    });
  } catch (e) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) {}
    }
    res.status(500).json({ error: 'Failed to cancel schedule' });
  } finally {
    if (client) client.release();
  }
});

let lockTableReady = false;
async function ensureLockTable() {
  if (lockTableReady) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS admin_seat_locks (
    id SERIAL PRIMARY KEY,
    schedule_id INT NOT NULL,
    seat_label VARCHAR(20) NOT NULL,
    reason TEXT DEFAULT 'Admin Quota',
    locked_by INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(schedule_id, seat_label)
  )`);
  lockTableReady = true;
}

// Admin Quota: Get locked seats for a schedule
router.get('/:id/locked-seats', async (req, res) => {
  try {
    await ensureLockTable();
    const sid = Number(req.params.id);
    const r = await pool.query('SELECT * FROM admin_seat_locks WHERE schedule_id=$1 ORDER BY id ASC', [sid]);
    const lockedList = r.rows.map((row) => String(row.seat_label).toUpperCase());
    res.json({ locked: lockedList, details: r.rows });
  } catch (e) {
    res.json({ locked: [], details: [] });
  }
});

// Admin Quota: Lock a seat
router.post('/:id/lock-seat', auth(['admin']), async (req, res) => {
  try {
    await ensureLockTable();
    const sid = Number(req.params.id);
    const { seat_label, reason = 'Admin Quota' } = req.body || {};
    if (!seat_label) return res.status(400).json({ error: 'seat_label is required' });

    const formattedLabel = String(seat_label).trim().toUpperCase().slice(0, 20);
    const r = await pool.query(
      `INSERT INTO admin_seat_locks (schedule_id, seat_label, reason, locked_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (schedule_id, seat_label) DO UPDATE SET reason = EXCLUDED.reason
       RETURNING *`,
      [sid, formattedLabel, String(reason).slice(0, 120), req.user?.user_id || null]
    );

    try {
      const io = req.app.get('io');
      io && io.to(`schedule_${sid}`).emit('seats_updated');
    } catch (_) {}

    res.json({ ok: true, locked_seat: r.rows[0] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to lock seat', details: e.message });
  }
});

// Admin Quota: Unlock a seat
router.post('/:id/unlock-seat', auth(['admin']), async (req, res) => {
  try {
    await ensureLockTable();
    const sid = Number(req.params.id);
    const { seat_label } = req.body || {};
    if (!seat_label) return res.status(400).json({ error: 'seat_label is required' });

    const formattedLabel = String(seat_label).trim().toUpperCase();
    await pool.query('DELETE FROM admin_seat_locks WHERE schedule_id=$1 AND UPPER(seat_label)=$2', [sid, formattedLabel]);

    try {
      const io = req.app.get('io');
      io && io.to(`schedule_${sid}`).emit('seats_updated');
    } catch (_) {}

    res.json({ ok: true, unlocked_seat: formattedLabel });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unlock seat', details: e.message });
  }
});

module.exports = router;
