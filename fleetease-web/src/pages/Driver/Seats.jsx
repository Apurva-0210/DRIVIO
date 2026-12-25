import React from 'react';
import { useNavigate, useParams, useLocation, Link } from 'react-router-dom';
import api from '../../utils/api';
import SeatMap, { inferSeatLayout } from '../../components/SeatMap';
import { socket } from '../../utils/socket';
import EmptyState from '../../components/EmptyState';
import { Users, ArrowLeft } from 'lucide-react';

export default function DriverSeats() {
  const [schedules, setSchedules] = React.useState([]);
  const [activeSchedule, setActiveSchedule] = React.useState(null);
  const [details, setDetails] = React.useState({ bookedSeats: [], lockedSeats: [], passengers: [], exactCount: 0 });
  const [loading, setLoading] = React.useState(true);
  const nav = useNavigate();
  const location = useLocation();
  const { schedule_id } = useParams();

  const loadSeatDetails = React.useCallback(async (sid) => {
    if (!sid) return;
    const res = await api.get(`/admin/seats/${sid}/details`).catch(() => ({
      data: { bookedSeats: [], lockedSeats: [], passengers: [], exactCount: 0 },
    }));
    setDetails({
      bookedSeats: Array.isArray(res.data?.bookedSeats) ? res.data.bookedSeats : [],
      lockedSeats: Array.isArray(res.data?.lockedSeats) ? res.data.lockedSeats : [],
      passengers: Array.isArray(res.data?.passengers) ? res.data.passengers : [],
      exactCount: Number(res.data?.exactCount || 0),
    });
  }, []);

  React.useEffect(() => {
    const t = localStorage.getItem('token');
    let role = null;
    try { role = t ? JSON.parse(atob(t.split('.')[1]))?.role : null; } catch {}
    if (role !== 'driver') { nav('/'); return; }

    (async () => {
      try {
        setLoading(true);
        const asgRes = await api.get('/driver/assignments').catch(() => ({ data: [] }));
        const list = Array.isArray(asgRes.data) ? asgRes.data : [];
        setSchedules(list);

        const targetId = schedule_id ? Number(schedule_id) : list[0]?.schedule_id;
        const found = list.find((s) => Number(s.schedule_id) === Number(targetId)) || list[0] || null;
        setActiveSchedule(found);
        if (targetId) {
          await loadSeatDetails(targetId);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [nav, location, schedule_id, loadSeatDetails]);

  React.useEffect(() => {
    const sid = activeSchedule?.schedule_id;
    if (!sid) return;
    socket.emit('join_schedule', sid);
    const handler = () => loadSeatDetails(sid);
    socket.on('seats_updated', handler);
    return () => socket.off('seats_updated', handler);
  }, [activeSchedule?.schedule_id, loadSeatDetails]);

  const layoutMeta = inferSeatLayout(activeSchedule);

  return (
    <div className="container py-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
        <div>
          <Link to="/driver/routes" className="text-decoration-none small d-inline-flex align-items-center gap-1 mb-1">
            <ArrowLeft size={13} />
            <span>Back to assigned routes</span>
          </Link>
          <h3 className="mb-1">Passenger Manifest & Booked Seats</h3>
          {activeSchedule && (
            <div className="text-muted small">
              {activeSchedule.source} → {activeSchedule.destination} • {activeSchedule.bus_number || activeSchedule.vehicle_number} • {layoutMeta.modeLabel}
            </div>
          )}
        </div>

        {schedules.length > 1 && (
          <select
            className="form-select form-select-sm"
            style={{ width: 'auto', minWidth: 220 }}
            value={activeSchedule?.schedule_id || ''}
            onChange={(e) => {
              const sid = Number(e.target.value);
              const found = schedules.find((s) => Number(s.schedule_id) === sid);
              setActiveSchedule(found || null);
              loadSeatDetails(sid);
            }}
          >
            {schedules.map((s) => (
              <option key={s.schedule_id} value={s.schedule_id}>
                #{s.schedule_id} {s.source} → {s.destination} ({s.bus_number})
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <div className="card p-4 text-muted small">Loading seat manifest…</div>
      ) : !activeSchedule ? (
        <EmptyState
          icon={Users}
          title="No assigned schedule"
          description="Open Assigned Routes once a trip is assigned to inspect booked seats."
        />
      ) : (
        <div className="row g-4">
          <div className="col-12 col-lg-7">
            <div className="card p-3 p-md-4 h-100">
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                <div className="fw-semibold">Coach Layout</div>
                <span className="badge badge-subtle-danger tabular-nums" style={{ background: 'var(--fe-danger-subtle)', color: 'var(--fe-danger)', border: '1px solid var(--fe-danger-border)' }}>
                  {details.exactCount} booked
                </span>
              </div>
              <SeatMap
                layoutType={layoutMeta.layoutType}
                rows={10}
                upperDeck={layoutMeta.upperDeck}
                selected={[]}
                onToggle={() => {}}
                disabledSeats={details.bookedSeats}
                lockedSeats={details.lockedSeats}
              />
            </div>
          </div>

          <div className="col-12 col-lg-5">
            <div className="card p-3 p-md-4 h-100">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <div className="fw-semibold">Booked Seats ({details.exactCount})</div>
              </div>

              {details.bookedSeats.length === 0 ? (
                <div className="text-muted small py-3">No passengers booked on this departure yet.</div>
              ) : (
                <>
                  <div className="d-flex flex-wrap gap-2 mb-3">
                    {details.bookedSeats.map((lab) => (
                      <span
                        key={lab}
                        className="badge tabular-nums"
                        style={{
                          background: 'var(--fe-danger-subtle)',
                          color: 'var(--fe-danger)',
                          border: '1px solid var(--fe-danger-border)',
                          fontSize: '0.75rem',
                        }}
                      >
                        {lab}
                      </span>
                    ))}
                  </div>

                  <div className="table-responsive">
                    <table className="table table-sm align-middle mb-0">
                      <thead>
                        <tr>
                          <th>Seat</th>
                          <th>Passenger</th>
                          <th>Boarding</th>
                          <th>Source</th>
                        </tr>
                      </thead>
                      <tbody>
                        {details.passengers.map((p, i) => (
                          <tr key={`${p.seat_label}-${i}`}>
                            <td className="fw-semibold tabular-nums">{p.seat_label}</td>
                            <td>
                              <div>{p.passenger_name || 'Passenger'}</div>
                              {(p.passenger_age || p.passenger_gender) && (
                                <div className="text-muted" style={{ fontSize: '0.72rem' }}>
                                  {[p.passenger_age ? `${p.passenger_age}y` : '', p.passenger_gender || ''].filter(Boolean).join(', ')}
                                </div>
                              )}
                            </td>
                            <td className="small text-muted">{p.pickup_location || 'Central Terminal'}</td>
                            <td>
                              <span className="badge bg-light border text-capitalize" style={{ fontSize: '0.6875rem' }}>
                                {p.source_type || 'online'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
