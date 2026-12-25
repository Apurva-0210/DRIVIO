import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import api from '../../utils/api';
import {
  DollarSign,
  Ticket,
  Bus,
  Users,
  Calendar,
  ArrowRight,
  Fuel,
  FileText,
  Receipt,
  ShieldCheck,
  Navigation,
} from 'lucide-react';

export default function AdminDashboard() {
  const [summary, setSummary] = useState(null);
  const [schedules, setSchedules] = useState([]);
  const [seatCounts, setSeatCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const nav = useNavigate();
  const location = useLocation();

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (start) params.set('start', start);
      if (end) params.set('end', end);

      const [sumRes, schRes] = await Promise.all([
        api.get(`/admin/summary${params.toString() ? `?${params.toString()}` : ''}`).catch(() => ({ data: {} })),
        api.get('/schedules').catch(() => ({ data: [] })),
      ]);

      setSummary(sumRes.data || {});
      const list = Array.isArray(schRes.data) ? schRes.data : [];
      setSchedules(list);

      // Load exact booked counts for visible schedules (batch-safe, deduped on server)
      const countEntries = await Promise.all(
        list.slice(0, 6).map(async (s) => {
          try {
            const det = await api.get(`/admin/seats/${s.schedule_id}/details`);
            return [s.schedule_id, {
              booked: Number(det.data?.exactCount || 0),
              seats: Array.isArray(det.data?.bookedSeats) ? det.data.bookedSeats : [],
              locked: Number(det.data?.lockedSeats?.length || 0),
            }];
          } catch {
            return [s.schedule_id, { booked: 0, seats: [], locked: 0 }];
          }
        })
      );
      setSeatCounts(Object.fromEntries(countEntries));
    } finally {
      setLoading(false);
    }
  }, [start, end]);

  useEffect(() => {
    const t = localStorage.getItem('token');
    let role = null;
    try { role = t ? JSON.parse(atob(t.split('.')[1]))?.role : null; } catch {}
    if (role !== 'admin') { nav('/'); return; }
    loadData();
  }, [nav, location, loadData]);

  const s = summary || {};
  const onlineRev = Number(s.online_revenue || 0);
  const offlineRev = Number(s.offline_revenue || 0);
  const totalRev = Number(s.total_revenue || onlineRev + offlineRev);
  const fuelTotal = Number(s.fuel_total || 0);
  const tollTotal = Number(s.toll_total || 0);
  const permitTotal = Number(s.permit_total || 0);
  const totalExpenses = fuelTotal + tollTotal + permitTotal;
  const totalBookings = Number(s.total_bookings || 0);
  const netMargin = totalRev - totalExpenses;
  const onlinePct = totalRev > 0 ? Math.round((onlineRev / totalRev) * 100) : 65;

  const quickLinks = [
    { to: '/admin/schedules', label: 'Schedules & Seat Maps', desc: 'Inspect booked seats and quota locks', icon: Calendar },
    { to: '/admin/bookings', label: 'All Bookings', desc: 'Online tickets, counter sales and refunds', icon: Ticket },
    { to: '/admin/vehicles', label: 'Fleet Vehicles', desc: 'Driver assignments and coach status', icon: Bus },
    { to: '/admin/users', label: 'Users & Roles', desc: 'Manage admin, manager, driver and agent access', icon: Users },
    { to: '/admin/bills', label: 'Bills & Expenses', desc: 'Fuel, toll and state permit records', icon: Receipt },
    { to: '/admin/corporate', label: 'Corporate Charters', desc: 'Approve B2B group travel requests', icon: FileText },
  ];

  return (
    <div className="container py-4" style={{ maxWidth: 1240 }}>
      {/* Clean Executive Header */}
      <div
        className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4 pb-3 border-bottom"
        style={{ borderColor: 'var(--fe-border)' }}
      >
        <div>
          <h1 className="h4 mb-1" style={{ fontWeight: 600, color: 'var(--fe-text-primary)' }}>
            Admin Operations
          </h1>
          <div className="text-muted small">
            Revenue, active departures, seat occupancy, and operating expenses across the network
          </div>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          <input
            type="date"
            className="form-control form-control-sm"
            style={{ width: 145 }}
            value={start}
            onChange={(e) => setStart(e.target.value)}
            aria-label="Filter start date"
          />
          <span className="text-muted small">to</span>
          <input
            type="date"
            className="form-control form-control-sm"
            style={{ width: 145 }}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            aria-label="Filter end date"
          />
          {(start || end) && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={() => { setStart(''); setEnd(''); }}
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Compact KPI Row */}
      <div className="row g-3 mb-4">
        <div className="col-12 col-sm-6 col-xl-3">
          <div className="card p-3 h-100">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <span className="small text-muted">Total revenue</span>
              <DollarSign size={16} color="var(--fe-text-muted)" />
            </div>
            <div className="tabular-nums fw-semibold" style={{ fontSize: '1.625rem', color: 'var(--fe-text-primary)', lineHeight: 1.15 }}>
              ₹{totalRev.toLocaleString()}
            </div>
            <div className="small text-muted mt-1 tabular-nums">
              Online ₹{onlineRev.toLocaleString()} • Counter ₹{offlineRev.toLocaleString()}
            </div>
          </div>
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <div className="card p-3 h-100">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <span className="small text-muted">Active schedules</span>
              <Calendar size={16} color="var(--fe-text-muted)" />
            </div>
            <div className="tabular-nums fw-semibold" style={{ fontSize: '1.625rem', color: 'var(--fe-text-primary)', lineHeight: 1.15 }}>
              {schedules.length}
            </div>
            <div className="small text-muted mt-1">
              {totalBookings} confirmed bookings recorded
            </div>
          </div>
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <div className="card p-3 h-100">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <span className="small text-muted">Operating expenses</span>
              <Fuel size={16} color="var(--fe-text-muted)" />
            </div>
            <div className="tabular-nums fw-semibold" style={{ fontSize: '1.625rem', color: 'var(--fe-text-primary)', lineHeight: 1.15 }}>
              ₹{totalExpenses.toLocaleString()}
            </div>
            <div className="small text-muted mt-1 tabular-nums">
              Fuel ₹{fuelTotal.toLocaleString()} • Tolls ₹{tollTotal.toLocaleString()}
            </div>
          </div>
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <div className="card p-3 h-100">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <span className="small text-muted">Net operating balance</span>
              <ShieldCheck size={16} color="var(--fe-text-muted)" />
            </div>
            <div
              className="tabular-nums fw-semibold"
              style={{ fontSize: '1.625rem', color: netMargin >= 0 ? 'var(--fe-success)' : 'var(--fe-danger)', lineHeight: 1.15 }}
            >
              {netMargin >= 0 ? '' : '-'}₹{Math.abs(netMargin).toLocaleString()}
            </div>
            <div className="small text-muted mt-1">
              Revenue minus fuel, tolls and permits
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Split: Active Departures Table (8 cols) + Channel Split & Quick Actions (4 cols) */}
      <div className="row g-4">
        <div className="col-12 col-xl-8">
          <div className="card p-3 p-md-4 h-100">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <div>
                <h5 className="mb-0" style={{ fontSize: '1rem', fontWeight: 600 }}>Active Departures & Seat Occupancy</h5>
                <div className="small text-muted">Exact booked seats aggregated across online and counter sales</div>
              </div>
              <Link to="/admin/schedules" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1">
                <span>All schedules</span>
                <ArrowRight size={13} />
              </Link>
            </div>

            {loading ? (
              <div className="py-4 text-muted small">Loading schedules…</div>
            ) : schedules.length === 0 ? (
              <div className="py-4 text-muted small">No active schedules published yet.</div>
            ) : (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Corridor</th>
                      <th>Coach</th>
                      <th>Type</th>
                      <th>Booked Seats</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedules.slice(0, 6).map((sc) => {
                      const info = seatCounts[sc.schedule_id] || { booked: 0, seats: [], locked: 0 };
                      return (
                        <tr key={sc.schedule_id}>
                          <td>
                            <div className="fw-medium">{sc.source} → {sc.destination}</div>
                            <div className="text-muted tabular-nums" style={{ fontSize: '0.72rem' }}>
                              #{sc.schedule_id} • {sc.departure ? new Date(sc.departure).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Scheduled'}
                            </div>
                          </td>
                          <td className="tabular-nums small">{sc.bus_number || sc.vehicle_number || `Coach ${sc.vehicle_id || ''}`}</td>
                          <td className="small text-muted">{sc.bus_type || sc.vehicle_type || 'AC Seater'}</td>
                          <td>
                            <div className="fw-medium tabular-nums small" style={{ color: info.booked > 0 ? 'var(--fe-text-primary)' : 'var(--fe-text-muted)' }}>
                              {info.booked} booked{info.locked > 0 ? ` • ${info.locked} locked` : ''}
                            </div>
                            {info.seats.length > 0 && (
                              <div className="text-muted tabular-nums" style={{ fontSize: '0.72rem' }}>
                                {info.seats.slice(0, 6).join(', ')}{info.seats.length > 6 ? ` +${info.seats.length - 6}` : ''}
                              </div>
                            )}
                          </td>
                          <td className="text-end">
                            <div className="d-inline-flex gap-1">
                              <Link
                                to={`/track-bus?bus=${encodeURIComponent(sc.bus_number || '')}&source=${encodeURIComponent(sc.source || '')}&destination=${encodeURIComponent(sc.destination || '')}`}
                                className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 py-0 px-2"
                                style={{ fontSize: '0.75rem' }}
                              >
                                <Navigation size={12} />
                                <span>Track</span>
                              </Link>
                              <Link
                                to="/admin/schedules"
                                className="btn btn-sm btn-accent py-0 px-2"
                                style={{ fontSize: '0.75rem' }}
                              >
                                Seats
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="col-12 col-xl-4">
          <div className="d-flex flex-column gap-4 h-100">
            {/* Revenue Split Card */}
            <div className="card p-3 p-md-4">
              <h5 className="mb-1" style={{ fontSize: '1rem', fontWeight: 600 }}>Channel Revenue Split</h5>
              <div className="small text-muted mb-3">Online bookings vs station counter sales</div>
              <div className="d-flex justify-content-between small mb-1 tabular-nums">
                <span>Online ({onlinePct}%)</span>
                <span>Counter ({100 - onlinePct}%)</span>
              </div>
              <div className="progress mb-3" style={{ height: 8, background: 'var(--fe-surface-raised)' }}>
                <div className="progress-bar" style={{ width: `${onlinePct}%`, background: 'var(--fe-accent)' }} />
              </div>
              <div className="d-flex justify-content-between small text-muted tabular-nums">
                <span>₹{onlineRev.toLocaleString()}</span>
                <span>₹{offlineRev.toLocaleString()}</span>
              </div>
            </div>

            {/* Quick Management Links */}
            <div className="card p-3 p-md-4 flex-grow-1">
              <h5 className="mb-3" style={{ fontSize: '1rem', fontWeight: 600 }}>Operations</h5>
              <div className="d-flex flex-column gap-2">
                {quickLinks.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="text-decoration-none d-flex align-items-center justify-content-between p-2 rounded-2"
                      style={{
                        border: '1px solid var(--fe-border)',
                        background: 'var(--fe-surface-raised)',
                        color: 'var(--fe-text-primary)',
                      }}
                    >
                      <div className="d-flex align-items-center gap-2">
                        <Icon size={15} color="var(--fe-accent)" style={{ flexShrink: 0 }} />
                        <div>
                          <div className="fw-medium" style={{ fontSize: '0.8125rem', lineHeight: 1.2 }}>{item.label}</div>
                          <div className="text-muted" style={{ fontSize: '0.72rem' }}>{item.desc}</div>
                        </div>
                      </div>
                      <ArrowRight size={13} color="var(--fe-text-muted)" />
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
