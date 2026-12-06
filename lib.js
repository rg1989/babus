// Pure helpers for Babus. No DOM, no network. Tests: node --test

const MIN = 60_000;

/** Newest row of each vehicle. Drops rows with no position or a clock in the future. */
export function latestPerVehicle(rows, nowMs) {
  const best = new Map();
  for (const r of rows) {
    const t = Date.parse(r.recorded_at_time);
    if (r.lat == null || r.lon == null || !(t <= nowMs + 2 * MIN)) continue;
    const id = r.siri_ride__vehicle_ref;
    const cur = best.get(id);
    if (!cur || t > Date.parse(cur.recorded_at_time)) best.set(id, r);
  }
  return [...best.values()];
}

/** "origin-city<->destination-city-1#" -> "destination-city" */
export function destinationOf(routeLongName) {
  if (!routeLongName) return '';
  const parts = routeLongName.split('<->');
  if (parts.length < 2) return routeLongName.trim();
  return parts[1].replace(/-\d\S?$/, '').trim();
}

export function formatAge(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`;
  return formatDuration(s);
}

export function formatDuration(seconds) {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/** Google encoded polyline -> [[lat, lon], ...] */
export function decodePolyline(str, precision) {
  const factor = 10 ** precision;
  const out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let result = 0, shift = 0, b;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    lat += next();
    lon += next();
    out.push([lat / factor, lon / factor]);
  }
  return out;
}

export function parseLines(text) {
  return [...new Set((text ?? '').split(/[\s,]+/).filter(Boolean))];
}

/** "il-Israel-MOT_9842" -> 9842. The ministry route id is the Stride line_ref. */
export function lineRefOf(routeId) {
  const m = /^il-Israel-MOT_(\d+)$/.exec(routeId ?? '');
  return m ? Number(m[1]) : null;
}

const tripStart = (leg) => Date.parse(leg.tripFrom?.scheduledDeparture ?? leg.scheduledStartTime);

/** True when a Stride row is the vehicle that runs the planned trip of this leg. */
export function isSameRide(row, leg) {
  return row.siri_route__line_ref === lineRefOf(leg.routeId)
    && Math.abs(Date.parse(row.siri_ride__scheduled_start_time) - tripStart(leg)) < MIN;
}

/**
 * Live state of the bus for a planned leg.
 * ponytail: "missing" after 6 minutes is a rule of thumb for data that is
 * 2 to 4 minutes late. Tune PENDING_MS if it warns too early.
 */
const PENDING_MS = 6 * MIN;
export function rideStatus(leg, buses, nowMs) {
  const bus = buses.find((b) => isSameRide(b, leg));
  if (bus) return { kind: 'live', bus, age: (nowMs - Date.parse(bus.recorded_at_time)) / 1000 };
  const start = tripStart(leg);
  if (nowMs < start) return { kind: 'not-started', start };
  return { kind: nowMs - start < PENDING_MS ? 'pending' : 'missing', start };
}

/** Time window for a Stride query. The upper bound removes rows with bad clocks. */
export function strideWindow(nowMs, minutes = 6) {
  const iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z';
  return { from: iso(nowMs - minutes * MIN), to: iso(nowMs + MIN) };
}

/** Second line of a search result: the city, or the nearest larger area. */
export function placeSubtitle(match) {
  const areas = match.areas ?? [];
  const area = areas.find((a) => a.default)
    ?? areas.filter((a) => a.adminLevel <= 8).sort((a, b) => b.adminLevel - a.adminLevel)[0];
  return [match.type === 'STOP' ? 'Stop' : '', area?.name ?? ''].filter(Boolean).join(' · ');
}
