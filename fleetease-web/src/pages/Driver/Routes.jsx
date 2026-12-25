import React from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import api from '../../utils/api';
import EmptyState from '../../components/EmptyState';
import { Bus, Users, Navigation } from 'lucide-react';

export default function DriverRoutes() {
  const [rows, setRows] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const nav = useNavigate();
  const location = useLocation();

  React.useEffect(() => {
    const t = localStorage.getItem('token');
    let role = null;
    try { role = t ? JSON.parse(atob(t.split('.')[1]))?.role : null; } catch {}
    if (role !== 'driver') { nav('/'); return; }
    (async () => {
      try {
        setLoading(true);
        const r = await api.get('/driver/assignments');
        setRows(Array.isArray(r.data) ? r.data : []);
      } catch {
        setRows([]);
      } finally {
        setLoading(false);
      }
    })();
  }, [nav, location]);

  return (
    <div className="container py-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h3 className="mb-1">Assigned Routes</h3>
          <div className="text-muted small">View scheduled departures, live occupancy, and passenger manifests</div>
        </div>
      </div>

      {loading ? (
        <div className="card p-4 text-muted small">Loading assigned routes…</div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Bus}
          title="No routes assigned"
          description="Your upcoming corridor assignments will appear here once scheduled by fleet operations."
        />
      ) : (
        <div className="card p-3">
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th>Route</th>
                  <th>Coach</th>
                  <th>Layout</th>
                  <th>Departure</th>
                  <th>Booked</th>
                  <th>Status</th>
                  <th className="text-end">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.schedule_id}>
                    <td className="fw-medium">
                      {r.source && r.destination ? `${r.source} → ${r.destination}` : `Route #${r.route_id}`}
                    </td>
                    <td className="tabular-nums">{r.bus_number || r.vehicle_number || `Coach #${r.vehicle_id || 1}`}</td>
                    <td className="small text-muted">{r.bus_type || r.vehicle_type || 'AC Seater 2x2'}</td>
                    <td className="tabular-nums small">
                      {r.departure ? new Date(r.departure).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Scheduled'}
                    </td>
                    <td className="tabular-nums">
                      <span className="badge badge-subtle-primary">
                        {r.booked_count ?? 0} / {r.total_seats ?? 40} booked
                      </span>
                    </td>
                    <td>
                      <span className="badge badge-subtle-success text-capitalize">{r.status || 'active'}</span>
                    </td>
                    <td className="text-end">
                      <div className="d-inline-flex gap-2">
                        <Link
                          to={`/driver/seats/${r.schedule_id}`}
                          className="btn btn-sm btn-accent d-inline-flex align-items-center gap-1"
                        >
                          <Users size={13} />
                          <span>View Seats</span>
                        </Link>
                        <Link
                          to={`/driver/tracker?trip=${r.schedule_id}`}
                          className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                        >
                          <Navigation size={13} />
                          <span>Track</span>
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
