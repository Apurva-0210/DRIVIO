const pool = require('../db');

function cleanSeatLabel(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^SEAT[-_\s]*/, '')
    .replace(/[^A-Z0-9]/g, '');
}

async function gatherScheduleSeatDetails(sid) {
  const passengerMap = new Map(); // normalized seat_label -> passenger detail
  const lockedSeats = [];

  // 1. Direct online bookings linked by schedule_id
  const onlineQ = await pool.query(
    `SELECT bs.seat_label, bs.passenger_name, bs.passenger_age, bs.passenger_gender,
            b.booking_id, b.pickup_location, b.drop_location, b.status
     FROM booking_seats bs
     JOIN bookings b ON b.booking_id = bs.booking_id
     WHERE b.schedule_id = $1
       AND (b.status IS NULL OR b.status != 'cancelled')
     ORDER BY bs.id ASC`,
    [sid]
  ).catch(() => ({ rows: [] }));

  for (const row of onlineQ.rows) {
    const label = cleanSeatLabel(row.seat_label);
    if (!label) continue;
    passengerMap.set(label, {
      seat_label: label,
      passenger_name: row.passenger_name || 'Passenger',
      passenger_age: row.passenger_age || null,
      passenger_gender: row.passenger_gender || null,
      source_type: 'online',
      booking_id: row.booking_id,
      pickup_location: row.pickup_location || '',
      drop_location: row.drop_location || '',
    });
  }

  // 2. Fallback: online bookings linked by vehicle_id / route_id on the same departure date
  const sch = await pool.query('SELECT route_id, vehicle_id, departure, bus_type FROM schedules WHERE schedule_id=$1', [sid]).catch(() => ({ rows: [] }));
  const scheduleRow = sch.rows[0] || null;
  if (scheduleRow?.departure) {
    const fallbackQ = await pool.query(
      `SELECT bs.seat_label, bs.passenger_name, bs.passenger_age, bs.passenger_gender,
              b.booking_id, b.pickup_location, b.drop_location
       FROM booking_seats bs
       JOIN bookings b ON b.booking_id = bs.booking_id
       WHERE ((b.vehicle_id IS NOT NULL AND b.vehicle_id = $1) OR (b.route_id IS NOT NULL AND b.route_id = $2))
         AND DATE(b.booking_time) = DATE($3)
         AND (b.status IS NULL OR b.status != 'cancelled')`,
      [scheduleRow.vehicle_id || null, scheduleRow.route_id || null, scheduleRow.departure]
    ).catch(() => ({ rows: [] }));

    for (const row of fallbackQ.rows) {
      const label = cleanSeatLabel(row.seat_label);
      if (!label || passengerMap.has(label)) continue;
      passengerMap.set(label, {
        seat_label: label,
        passenger_name: row.passenger_name || 'Passenger',
        passenger_age: row.passenger_age || null,
        passenger_gender: row.passenger_gender || null,
        source_type: 'online',
        booking_id: row.booking_id,
        pickup_location: row.pickup_location || '',
        drop_location: row.drop_location || '',
      });
    }
  }

  // 3. Offline counter bookings
  const offQ = await pool.query(
    `SELECT id, customer_name, customer_phone, seats, payment_method
     FROM offline_bookings
     WHERE schedule_id = $1
       AND (status IS NULL OR status != 'cancelled')`,
    [sid]
  ).catch(() => ({ rows: [] }));

  for (const row of offQ.rows) {
    const seatTokens = String(row.seats || '').split(',').map(cleanSeatLabel).filter(Boolean);
    for (const label of seatTokens) {
      if (passengerMap.has(label)) continue;
      passengerMap.set(label, {
        seat_label: label,
        passenger_name: row.customer_name || 'Counter Guest',
        passenger_age: null,
        passenger_gender: null,
        source_type: 'offline',
        booking_id: `OB-${row.id}`,
        pickup_location: 'Terminal Counter',
        drop_location: '',
      });
    }
  }

  // 4. Admin quota locked seats
  const lockQ = await pool.query(
    'SELECT seat_label, reason FROM admin_seat_locks WHERE schedule_id=$1 ORDER BY id ASC',
    [sid]
  ).catch(() => ({ rows: [] }));

  for (const row of lockQ.rows) {
    const label = cleanSeatLabel(row.seat_label);
    if (label) lockedSeats.push({ seat_label: label, reason: row.reason || 'Admin Quota' });
  }

  const bookedSeats = Array.from(passengerMap.keys()).sort();
  const lockedLabels = lockedSeats.map((l) => l.seat_label);

  return {
    schedule_id: sid,
    bus_type: scheduleRow?.bus_type || null,
    bookedSeats,
    exactCount: bookedSeats.length,
    lockedSeats: lockedLabels,
    lockedDetails: lockedSeats,
    passengers: Array.from(passengerMap.values()).sort((a, b) => a.seat_label.localeCompare(b.seat_label)),
  };
}

// Default handler: GET /api/v1/seats/:schedule_id (exact unique booked + locked labels, NO 3x bloat!)
const seatListHandler = async (req, res) => {
  try {
    const sid = Number(req.params.schedule_id);
    if (!Number.isInteger(sid) || sid <= 0) return res.status(400).json({ error: 'Invalid schedule_id' });
    const details = await gatherScheduleSeatDetails(sid);
    const combined = Array.from(new Set([...details.bookedSeats, ...details.lockedSeats]));
    res.json(combined);
  } catch (e) {
    res.status(500).json({ error: 'Failed to load seats', details: e.message });
  }
};

// Detailed manifest handler: GET /api/v1/admin/seats/:schedule_id/details
const seatDetailsHandler = async (req, res) => {
  try {
    const sid = Number(req.params.schedule_id);
    if (!Number.isInteger(sid) || sid <= 0) return res.status(400).json({ error: 'Invalid schedule_id' });
    const details = await gatherScheduleSeatDetails(sid);
    res.json(details);
  } catch (e) {
    res.status(500).json({ error: 'Failed to load seat details', details: e.message });
  }
};

module.exports = seatListHandler;
module.exports.seatDetailsHandler = seatDetailsHandler;
module.exports.gatherScheduleSeatDetails = gatherScheduleSeatDetails;
