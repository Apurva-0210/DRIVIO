import React from 'react';
import { Check, Disc, Lock } from 'lucide-react';

export function inferSeatLayout(schedule) {
  const raw = `${schedule?.seat_layout || ''} ${schedule?.bus_type || ''} ${schedule?.vehicle_type || ''}`.toLowerCase();
  const hasSleeper = raw.includes('sleeper') || raw.includes('berth');
  const hasSeater = raw.includes('seater') || raw.includes('seat');

  if (raw.includes('luxury') && hasSleeper) {
    return { layoutType: '2x1_luxury', upperDeck: true, modeLabel: 'Sleeper Berths (2x1 Luxury)' };
  }
  if (hasSleeper && !hasSeater) {
    return { layoutType: '2x1_sleeper', upperDeck: true, modeLabel: 'Sleeper Berths (2x1)' };
  }
  if (hasSleeper && hasSeater) {
    return { layoutType: '2x1_sleeper', upperDeck: true, modeLabel: 'Seater & Sleeper (Mixed)' };
  }
  return { layoutType: '2x2', upperDeck: false, modeLabel: 'Seater Chairs (2x2)' };
}

function normalizeToken(raw) {
  return String(raw || '').trim().toUpperCase().replace(/^SEAT[-_\s]*/, '').replace(/[^A-Z0-9]/g, '');
}

function buildSeatMatches(rawList = []) {
  const set = new Set();
  for (const raw of rawList) {
    const clean = normalizeToken(raw);
    if (!clean) continue;
    set.add(clean);
    if (/^[0-9]+[A-Z]$/.test(clean)) {
      set.add(`L${clean}`);
    } else if (/^L[0-9]+[A-Z]$/.test(clean)) {
      set.add(clean.slice(1));
    }
  }
  return set;
}

export default function SeatMap({
  layoutType = '2x2',
  rows = 10,
  upperDeck = false,
  selected = [],
  onToggle = () => {},
  disabledSeats = [],
  lockedSeats = [],
  compact = false,
  adminMode = false,
}) {
  const isSleeper = layoutType === '2x1_sleeper' || layoutType === '2x1_luxury';
  const seatW = compact ? (isSleeper ? 42 : 36) : (isSleeper ? 52 : 44);
  const seatH = compact ? (isSleeper ? 68 : 38) : (isSleeper ? 82 : 46);

  const buildLayout = (type, rowCount, deckPrefix = '') => {
    const items = [];
    if (type === '2x2') {
      for (let r = 1; r <= rowCount; r++) {
        items.push(`${deckPrefix}${r}A`);
        items.push(`${deckPrefix}${r}B`);
        items.push(null); // aisle
        items.push(`${deckPrefix}${r}C`);
        items.push(`${deckPrefix}${r}D`);
      }
      return { cols: 5, items };
    }
    // 2x1 Sleeper berths: 2 side-by-side berths | aisle | 1 single berth
    for (let r = 1; r <= rowCount; r++) {
      items.push(`${deckPrefix}${r}A`);
      items.push(`${deckPrefix}${r}B`);
      items.push(null); // aisle
      items.push(`${deckPrefix}${r}C`);
    }
    return { cols: 4, items };
  };

  const lower = buildLayout(layoutType, rows, isSleeper ? 'L' : '');
  const upper = upperDeck ? buildLayout(layoutType, rows, 'U') : null;

  const ds = buildSeatMatches(disabledSeats);
  const ls = buildSeatMatches(lockedSeats);
  const selSet = new Set((selected || []).map(normalizeToken));

  const SeatItem = ({ label }) => {
    if (!label) {
      return <div style={{ width: compact ? 18 : 26, height: seatH }} />;
    }
    const clean = normalizeToken(label);
    const isLocked = ls.has(clean);
    const isDis = ds.has(clean);
    const isSel = selSet.has(clean);
    const isBooked = isDis || (!adminMode && isLocked);
    const canClick = adminMode ? !isDis : !isBooked;

    let bg = 'var(--fe-surface)';
    let borderColor = 'var(--fe-border-strong)';
    let textColor = 'var(--fe-text-primary)';
    let pillowColor = 'var(--fe-border)';

    if (isSel) {
      bg = 'var(--fe-accent)';
      borderColor = 'var(--fe-accent)';
      textColor = '#ffffff';
      pillowColor = 'rgba(255,255,255,0.45)';
    } else if (adminMode && isLocked) {
      bg = 'rgba(245, 158, 11, 0.16)';
      borderColor = '#d97706';
      textColor = '#d97706';
      pillowColor = 'rgba(217, 119, 6, 0.35)';
    } else if (isBooked) {
      bg = 'rgba(239, 68, 68, 0.12)';
      borderColor = 'rgba(239, 68, 68, 0.45)';
      textColor = 'var(--fe-danger)';
      pillowColor = 'rgba(239, 68, 68, 0.35)';
    }

    const statusLabel = adminMode && isLocked
      ? 'Admin Quota (Locked)'
      : isBooked
        ? 'Booked'
        : isSel
          ? 'Selected'
          : 'Available';

    return (
      <button
        type="button"
        onClick={() => canClick && onToggle(label, isLocked)}
        disabled={!canClick}
        aria-label={`${isSleeper ? 'Berth' : 'Seat'} ${label}, ${statusLabel}`}
        style={{
          width: seatW,
          height: seatH,
          borderRadius: isSleeper ? 8 : '8px 8px 6px 6px',
          position: 'relative',
          padding: 4,
          background: bg,
          border: `1.5px solid ${borderColor}`,
          color: textColor,
          cursor: canClick ? 'pointer' : 'not-allowed',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: isSleeper ? 'space-between' : 'center',
          transition: 'background-color 140ms ease, border-color 140ms ease, transform 120ms ease',
        }}
        title={`${isSleeper ? 'Berth' : 'Seat'} ${label} (${statusLabel})`}
      >
        {/* Top Pillow (Sleeper) or Headrest Bar (Seater) */}
        <span
          aria-hidden="true"
          style={{
            width: isSleeper ? '72%' : '68%',
            height: isSleeper ? (compact ? 9 : 12) : (compact ? 5 : 6),
            borderRadius: isSleeper ? 4 : 3,
            background: pillowColor,
            display: 'block',
            flexShrink: 0,
            marginBottom: isSleeper ? 2 : 3,
          }}
        />

        <span
          className="tabular-nums"
          style={{
            fontSize: compact ? '0.6875rem' : '0.75rem',
            fontWeight: 600,
            lineHeight: 1,
          }}
        >
          {label}
        </span>

        {isSleeper && (
          <span
            aria-hidden="true"
            style={{
              width: '50%',
              height: 2,
              borderRadius: 2,
              background: pillowColor,
              opacity: 0.7,
            }}
          />
        )}

        {adminMode && isLocked && (
          <span style={{ position: 'absolute', top: 3, right: 3, color: '#d97706' }}>
            <Lock size={9} />
          </span>
        )}
        {isSel && (
          <span
            style={{
              position: 'absolute',
              top: -5,
              right: -5,
              width: 14,
              height: 14,
              borderRadius: '50%',
              background: 'var(--fe-success)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Check size={9} strokeWidth={3} color="#ffffff" />
          </span>
        )}
      </button>
    );
  };

  const Cabin = ({ layout, title }) => (
    <div
      style={{
        background: 'var(--fe-surface)',
        border: '1px solid var(--fe-border)',
        borderRadius: 12,
        padding: compact ? 12 : 20,
      }}
    >
      <div
        className="d-flex align-items-center justify-content-between mb-3 pb-2 border-bottom"
        style={{ borderColor: 'var(--fe-border)' }}
      >
        <div className="d-flex align-items-center gap-2">
          <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--fe-text-primary)' }}>
            {title}
          </span>
          <span className="badge bg-light border text-muted" style={{ fontSize: '0.6875rem', fontWeight: 500 }}>
            {isSleeper ? 'Sleeper' : 'Seater'}
          </span>
        </div>
        <div className="d-flex align-items-center gap-1 text-muted" style={{ fontSize: '0.6875rem' }}>
          <span>Front</span>
          <Disc size={13} color="var(--fe-text-muted)" />
        </div>
      </div>

      <div
        className="d-grid justify-content-center"
        style={{
          gridTemplateColumns: layout.cols === 5
            ? `${seatW}px ${seatW}px ${compact ? 18 : 26}px ${seatW}px ${seatW}px`
            : `${seatW}px ${seatW}px ${compact ? 18 : 26}px ${seatW}px`,
          gap: compact ? 6 : 8,
        }}
      >
        {layout.items.map((lab, idx) => (
          <SeatItem key={lab || `spacer-${idx}`} label={lab} />
        ))}
      </div>
    </div>
  );

  return (
    <div>
      {/* Clean single legend */}
      <div className="d-flex align-items-center gap-3 mb-3 flex-wrap" style={{ fontSize: '0.75rem' }}>
        <div className="d-flex align-items-center gap-2">
          <span style={{ width: 14, height: isSleeper ? 18 : 14, borderRadius: 4, border: '1.5px solid var(--fe-border-strong)', background: 'var(--fe-surface)', display: 'inline-block' }} />
          <span style={{ color: 'var(--fe-text-secondary)' }}>Available</span>
        </div>

        <div className="d-flex align-items-center gap-2">
          <span style={{ width: 14, height: isSleeper ? 18 : 14, borderRadius: 4, background: 'var(--fe-accent)', display: 'inline-block' }} />
          <span style={{ color: 'var(--fe-text-secondary)' }}>Selected</span>
        </div>

        <div className="d-flex align-items-center gap-2">
          <span style={{ width: 14, height: isSleeper ? 18 : 14, borderRadius: 4, background: 'rgba(239, 68, 68, 0.14)', border: '1.5px solid rgba(239, 68, 68, 0.45)', display: 'inline-block' }} />
          <span style={{ color: 'var(--fe-danger)' }}>Booked</span>
        </div>

        {adminMode && (
          <div className="d-flex align-items-center gap-2">
            <span style={{ width: 14, height: isSleeper ? 18 : 14, borderRadius: 4, background: 'rgba(245, 158, 11, 0.18)', border: '1.5px solid #d97706', display: 'inline-block' }} />
            <span style={{ color: '#d97706', fontWeight: 500 }}>Admin Quota</span>
          </div>
        )}
      </div>

      {/* Cabin layouts */}
      <div className="row g-3">
        <div className={upper ? 'col-12 col-lg-6' : 'col-12'}>
          <Cabin layout={lower} title={upper ? 'Lower Deck Berths' : 'Seater Cabin Layout'} />
        </div>
        {upper && (
          <div className="col-12 col-lg-6">
            <Cabin layout={upper} title="Upper Deck Berths" />
          </div>
        )}
      </div>
    </div>
  );
}
