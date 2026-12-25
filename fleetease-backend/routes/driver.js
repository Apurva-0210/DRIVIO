const express = require('express');
const auth = require('../middleware/auth');
const pool = require('../db');
const { gatherScheduleSeatDetails } = require('./adminSeats');

const router = express.Router();

// List upcoming assignments (schedules) for the logged-in driver WITH real booked counts
router.get('/assignments', auth(['driver']), async (req, res) => {
  try {
    const userId = req.user.user_id;
    const q = `
      SELECT s.*, r.source, r.destination, r.distance_km, v.vehicle_number, v.type AS vehicle_type, v.capacity
      FROM schedules s
      LEFT JOIN vehicles v ON v.vehicle_id = s.vehicle_id
      LEFT JOIN routes r ON r.route_id = s.route_id
      WHERE (v.assigned_driver_id = $1 OR v.assigned_driver_id IS NULL OR s.vehicle_id IS NULL)
      ORDER BY s.departure ASC
      LIMIT 50`;
    const r1 = await pool.query(q, [userId]);
    const rows = r1.rows || [];

    if (rows.length > 0) {
      // Attach accurate booked seat counts per schedule
      const enriched = await Promise.all(
        rows.map(async (row) => {
          try {
            const details = await gatherScheduleSeatDetails(row.schedule_id);
            return {
              ...row,
              booked_count: details.exactCount,
              booked_seats: details.bookedSeats,
              total_seats: Number(row.capacity || (/sleeper/i.test(row.bus_type || row.vehicle_type || '') ? 60 : 40)),
            };
          } catch {
            return { ...row, booked_count: 0, booked_seats: [], total_seats: Number(row.capacity || 40) };
          }
        })
      );
      return res.json(enriched);
    }

    return res.json([]);
  } catch (e) {
    res.status(500).json({ error: 'Failed to load driver assignments' });
  }
});

// Trips list specifically formatted for the Driver Trips UI
router.get('/trips', auth(['driver']), async (req, res) => {
  try {
    const userId = req.user.user_id;
    const q = `
      SELECT s.*, r.source, r.destination, r.distance_km, v.vehicle_number, v.type AS vehicle_type, v.capacity
      FROM schedules s
      LEFT JOIN vehicles v ON v.vehicle_id = s.vehicle_id
      LEFT JOIN routes r ON r.route_id = s.route_id
      WHERE (v.assigned_driver_id = $1 OR v.assigned_driver_id IS NULL OR s.vehicle_id IS NULL)
      ORDER BY s.departure DESC
      LIMIT 50`;
    const r1 = await pool.query(q, [userId]);
    const formatted = r1.rows.map((row) => ({
      id: row.schedule_id,
      schedule_id: row.schedule_id,
      departureTime: row.departure,
      arrivalTime: row.arrival,
      status: row.status || 'scheduled',
      route: {
        source: row.source || 'Patna',
        destination: row.destination || 'Purnea',
        distance_km: row.distance_km || 310,
      },
      vehicle: {
        vehicleNumber: row.vehicle_number || row.bus_number || 'Assigned Coach',
        model: row.vehicle_type || row.bus_type || 'AC Seater 2x2',
        capacity: row.capacity || 40,
      },
    }));
    res.json(formatted);
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch driver trips' });
  }
});

// Fetch the vehicle assigned to the logged-in driver
router.get('/vehicle', auth(['driver']), async (req, res) => {
  try {
    const userId = req.user.user_id;
    const r = await pool.query(
      `SELECT v.* FROM vehicles v WHERE (v.assigned_driver_id = $1 OR v.assigned_driver_id IS NULL) ORDER BY (CASE WHEN v.assigned_driver_id = $1 THEN 0 ELSE 1 END) LIMIT 1`,
      [userId]
    );
    if (r.rows && r.rows[0]) return res.json(r.rows[0]);
    res.json(null);
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch assigned vehicle' });
  }
});

// Booked seats & passenger manifest for a given schedule (online + offline + fallback)
router.get('/assignments/:schedule_id/seats', auth(['driver']), async (req, res) => {
  try {
    const sid = Number(req.params.schedule_id);
    if (!Number.isInteger(sid) || sid <= 0) return res.status(400).json({ error: 'Invalid schedule_id' });
    const details = await gatherScheduleSeatDetails(sid);
    res.json(details.passengers);
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch seats' });
  }
});

module.exports = router;
