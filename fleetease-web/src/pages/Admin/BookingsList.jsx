import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import api, { withIdempotency } from '../../utils/api';
import { API_URL } from '../../config/env';
import { toast, toastUndo } from '../../components/Toast';
import { TableSkeleton } from '../../components/Skeleton';
import EmptyState from '../../components/EmptyState';
import Pagination from '../../components/Pagination';
import { useDebounce } from '../../hooks/useDebounce';
import { Search, Ticket } from 'lucide-react';

const PAGE_SIZE = 15;

export default function BookingsList() {
  const [items, setItems] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState('all'); // all | online | offline
  const [timeFilter, setTimeFilter] = React.useState('all'); // all | upcoming | past
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [page, setPage] = React.useState(1);
  const [schedMap, setSchedMap] = React.useState({});
  const [modal, setModal] = React.useState({ open: false, item: null, working: false, result: null });
  const nav = useNavigate();
  const location = useLocation();

  const loadBookings = React.useCallback(async () => {
    try {
      setLoading(true);
      const [onlineRes, offlineRes, schedulesRes] = await Promise.all([
        api.get('/bookings'),
        api.get('/admin/offline-bookings'),
        api.get('/schedules').catch(() => ({ data: [] })),
      ]);

      const onlineBase = Array.isArray(onlineRes.data)
        ? onlineRes.data
        : Array.isArray(onlineRes.data?.items)
          ? onlineRes.data.items
          : [];
      const offlineBase = Array.isArray(offlineRes.data) ? offlineRes.data : [];
      const schedulesList = Array.isArray(schedulesRes.data)
        ? schedulesRes.data
        : Array.isArray(schedulesRes.data?.items)
          ? schedulesRes.data.items
          : [];

      // ZERO N+1: batch fetch all seats in ONE POST call
      const onlineIds = onlineBase.map((b) => b.booking_id).filter(Boolean);
      let seatsMap = {};
      if (onlineIds.length > 0) {
        try {
          const batchRes = await api.post('/bookings/seats-batch', { booking_ids: onlineIds });
          seatsMap = batchRes.data || {};
        } catch {
          seatsMap = {};
        }
      }

      const onlineWithSeats = onlineBase.map((b) => ({
        ...b,
        seats: seatsMap[b.booking_id] || [],
        _type: 'online',
      }));

      const offlineItems = offlineBase.map((ob) => ({
        booking_id: `OB-${ob.id}`,
        vehicle_id: ob.schedule_id || '-',
        route_id: ob.route_id || '-',
        pickup_location: '—',
        drop_location: '—',
        fare: ob.amount,
        status: ob.status || 'confirmed',
        seats: String(ob.seats || '')
          .split(',')
          .filter(Boolean)
          .map((lab, i) => ({ id: `ob${ob.id}-${i}`, seat_label: lab, passenger_name: ob.customer_name })),
        _type: 'offline',
        created_at: ob.created_at,
      }));

      const merged = [...onlineWithSeats, ...offlineItems].sort(
        (a, b) => new Date(b.created_at || b.booking_time || 0) - new Date(a.created_at || a.booking_time || 0)
      );
      setItems(merged);

      // ZERO N+1: index schedules from the single /schedules fetch
      const sMap = {};
      for (const s of schedulesList) {
        if (s?.schedule_id) sMap[s.schedule_id] = s;
      }
      setSchedMap(sMap);
    } catch {
      setItems([]);
      setSchedMap({});
      toast('Failed to load bookings', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    const t = localStorage.getItem('token');
    let role = null;
    try { role = t ? JSON.parse(atob(t.split('.')[1]))?.role : null; } catch {}
    if (role !== 'admin') { nav('/'); return; }
    loadBookings();
  }, [nav, location, loadBookings]);

  const openCancel = (it) => setModal({ open: true, item: it, working: false, result: null });

  // Optimistic cancellation with Undo toast + automatic rollback on error
  const doCancel = async () => {
    const target = modal.item;
    if (!target) return;
    const prevItems = items;
    setModal((m) => ({ ...m, working: true }));

    // Optimistic UI update
    setItems((curr) =>
      curr.map((it) => (it.booking_id === target.booking_id ? { ...it, status: 'cancelled' } : it))
    );

    try {
      if (target._type === 'online') {
        const r = await api.post(
          `/bookings/${target.booking_id}/cancel`,
          { reason: 'Admin requested' },
          withIdempotency()
        );
        setModal({ open: false, item: null, working: false, result: null });
        toastUndo(
          `Booking #${target.booking_id} cancelled (Refund: ₹${r.data?.refund ?? 0})`,
          async () => {
            try {
              await api.post(`/bookings/${target.booking_id}/restore`);
              setItems((curr) =>
                curr.map((it) => (it.booking_id === target.booking_id ? { ...it, status: 'confirmed' } : it))
              );
              toast(`Booking #${target.booking_id} restored`, 'success');
            } catch {
              toast('Could not restore booking', 'error');
            }
          }
        );
      } else {
        const id = String(target.booking_id || '').replace('OB-', '');
        await api.post(`/admin/offline-bookings/${id}/cancel`, { reason: 'Admin requested' });
        setModal({ open: false, item: null, working: false, result: null });
        toast(`Offline booking ${target.booking_id} cancelled`, 'success');
      }
    } catch {
      // Roll back optimistic change
      setItems(prevItems);
      toast('Failed to cancel booking — changes reverted', 'error');
      setModal((m) => ({ ...m, working: false }));
    }
  };

  const classify = (b) => {
    const sc = b.schedule_id ? schedMap[b.schedule_id] : null;
    const dep = sc?.departure ? new Date(sc.departure) : null;
    const arr = sc?.arrival ? new Date(sc.arrival) : null;
    const status = sc?.status || b.status || '';
    const now = new Date();
    const isPast =
      (arr && now > arr) ||
      (!arr && dep && now > new Date(dep.getTime() + 6 * 60 * 60 * 1000)) ||
      ['arrived', 'completed', 'cancelled'].includes(String(status));
    return isPast ? 'past' : 'upcoming';
  };

  const filtered = React.useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return items
      .filter((it) => (filter === 'all' ? true : it._type === filter))
      .filter((it) => (timeFilter === 'all' ? true : classify(it) === timeFilter))
      .filter((it) => {
        if (!q) return true;
        return `${it.booking_id} ${it.pickup_location} ${it.drop_location} ${it.status || ''}`
          .toLowerCase()
          .includes(q);
      });
  }, [items, filter, timeFilter, debouncedSearch, schedMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  React.useEffect(() => {
    setPage(1);
  }, [filter, timeFilter, debouncedSearch]);

  if (loading) {
    return (
      <div className="container py-4">
        <div className="skeleton skeleton-line mb-3" style={{ width: 240, height: 24 }} />
        <div className="card p-3">
          <TableSkeleton rows={8} cols={7} />
        </div>
      </div>
    );
  }

  return (
    <div className="container py-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
        <h3 className="mb-0">Admin — Bookings</h3>
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <div className="input-group input-group-sm" style={{ width: 210 }}>
            <span className="input-group-text bg-transparent"><Search size={13} /></span>
            <input
              type="search"
              className="form-control"
              placeholder="Search booking or route…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search bookings"
            />
          </div>
          <div className="btn-group btn-group-sm">
            <button className={`btn ${filter === 'all' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => setFilter('all')}>All</button>
            <button className={`btn ${filter === 'online' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => setFilter('online')}>Online</button>
            <button className={`btn ${filter === 'offline' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => setFilter('offline')}>Offline</button>
          </div>
          <div className="btn-group btn-group-sm">
            <button className={`btn ${timeFilter === 'all' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => setTimeFilter('all')}>All Time</button>
            <button className={`btn ${timeFilter === 'upcoming' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => setTimeFilter('upcoming')}>Upcoming</button>
            <button className={`btn ${timeFilter === 'past' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => setTimeFilter('past')}>Past</button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Ticket}
          title="No bookings found"
          description="No bookings matched your current search and filter criteria."
          actionLabel="Reset filters"
          onAction={() => { setFilter('all'); setTimeFilter('all'); setSearch(''); }}
        />
      ) : (
        <div className="card p-3">
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Vehicle</th>
                  <th>Route</th>
                  <th>Pickup / Drop</th>
                  <th>Fare</th>
                  <th>Seats / Passengers</th>
                  <th>Status</th>
                  <th>Invoice</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((b) => (
                  <tr key={b.booking_id}>
                    <td className="tabular-nums">
                      #{b.booking_id}{' '}
                      <span className={`badge ms-1 ${b._type === 'offline' ? 'bg-secondary' : 'badge-subtle-primary'}`}>
                        {b._type}
                      </span>
                    </td>
                    <td>{b.vehicle_id || '-'}</td>
                    <td>{b.route_id || '-'}</td>
                    <td><div className="small">{b.pickup_location} → {b.drop_location}</div></td>
                    <td className="tabular-nums">₹{b.fare}</td>
                    <td>
                      {b.seats?.length ? (
                        <ul className="mb-0 ps-3">
                          {b.seats.map((s) => (
                            <li key={s.id} className="small">
                              {s.seat_label}: {s.passenger_name || '—'}
                              {s.passenger_age ? `, ${s.passenger_age}` : ''}
                              {s.passenger_gender ? `, ${s.passenger_gender}` : ''}
                            </li>
                          ))}
                        </ul>
                      ) : <span className="text-muted">—</span>}
                    </td>
                    <td>
                      <span className={`badge text-capitalize ${b.status === 'cancelled' ? 'bg-danger-subtle text-danger' : 'badge-subtle-success'}`}>
                        {b.status || 'confirmed'}
                      </span>
                    </td>
                    <td>
                      {b._type === 'online' ? (
                        <div className="d-flex gap-1">
                          <a className="btn btn-outline-secondary btn-sm py-0 px-2" href={`${API_URL}/invoices/${b.booking_id}`} target="_blank" rel="noreferrer">JSON</a>
                          <a className="btn btn-accent btn-sm py-0 px-2" href={`${API_URL}/invoices/${b.booking_id}/pdf`} target="_blank" rel="noreferrer">PDF</a>
                        </div>
                      ) : <span className="text-muted small">—</span>}
                    </td>
                    <td>
                      <div className="btn-group btn-group-sm">
                        {b._type === 'online' && (
                          <button className="btn btn-outline-secondary btn-sm" onClick={() => nav(`/booking/${b.booking_id}`)}>
                            View
                          </button>
                        )}
                        {b.status !== 'cancelled' && (
                          <button className="btn btn-outline-danger btn-sm" onClick={() => openCancel(b)}>
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={safePage}
            totalPages={totalPages}
            total={filtered.length}
            onPageChange={setPage}
          />
        </div>
      )}

      {modal.open && (
        <div
          className="position-fixed top-0 start-0 w-100 h-100"
          style={{ background: 'var(--fe-surface-overlay)', zIndex: 1050 }}
          onClick={() => setModal({ open: false, item: null, working: false, result: null })}
        >
          <div
            className="position-absolute top-50 start-50 translate-middle p-3 rounded-3 border"
            style={{ width: 'min(90vw, 520px)', background: 'var(--fe-surface)', borderColor: 'var(--fe-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="d-flex justify-content-between align-items-center mb-2">
              <div className="fw-semibold">Cancel Booking #{modal.item?.booking_id}</div>
              <button className="btn btn-sm btn-outline-secondary" onClick={() => setModal({ open: false, item: null, working: false, result: null })}>
                Close
              </button>
            </div>
            <div className="small text-muted mb-3">
              Policy: &gt;24h → 100% − ₹25, 12–24h → 50% − ₹25, &lt;12h → 0%. You can undo immediately after cancelling.
            </div>
            <div className="d-flex justify-content-end gap-2">
              <button className="btn btn-outline-secondary btn-sm" onClick={() => setModal({ open: false, item: null, working: false, result: null })}>
                Keep Booking
              </button>
              <button className="btn btn-danger btn-sm" disabled={modal.working} onClick={doCancel}>
                {modal.working ? 'Cancelling…' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
