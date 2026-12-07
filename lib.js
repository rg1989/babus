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

// ---------- stops ----------

/** Metres between two { lat, lon } points. Flat-earth maths, fine inside one country. */
export function metres(a, b) {
  const k = Math.PI / 180;
  const x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  return Math.hypot(x, (b.lat - a.lat) * k) * 6_371_000;
}

export function formatDistance(m) {
  return m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
}

const israelClock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Jerusalem' });

/**
 * Start of a trip in ms. A Transitous trip id holds the Israel clock time of the first
 * stop ("20261207_00:10_il-Israel-MOT_…"), and `stopMs` is the time at a later stop.
 * ponytail: correct for trips under 24 hours with no clock change inside them.
 */
export function tripStartMs(tripId, stopMs) {
  const m = /^\d{8}_(\d{1,2}):(\d{2})_/.exec(tripId ?? '');
  if (!m) return NaN;
  const [h, min] = israelClock.format(stopMs).split(':').map(Number);
  const elapsed = (h * 60 + min - (m[1] * 60 + Number(m[2])) + 2880) % 1440;
  return stopMs - elapsed * MIN;
}

/** One departure of a stop, shaped like a trip leg so isSameRide and rideStatus work on it. */
export function departureOf(st) {
  const time = Date.parse(st.place.departure ?? st.place.scheduledDeparture);
  const start = tripStartMs(st.tripId, Date.parse(st.place.scheduledDeparture ?? st.place.departure));
  return {
    mode: st.mode, routeId: st.routeId, routeShortName: st.routeShortName, displayName: st.displayName,
    headsign: st.headsign ?? '', agencyName: st.agencyName ?? '', tripId: st.tripId, time,
    scheduledStartTime: Number.isNaN(start) ? null : new Date(start).toISOString(),
  };
}

/**
 * Board of a stop: one row for each line and direction, soonest first.
 * A departure that is more than a minute overdue stays only while `stillComing(dep)` is true.
 */
export function stopBoard(stopTimes, nowMs, stillComing = () => false) {
  const rows = new Map();
  for (const st of stopTimes) {
    if (st.cancelled || st.tripCancelled) continue;
    const dep = departureOf(st);
    dep.late = dep.time < nowMs - MIN;
    if (dep.late && !stillComing(dep)) continue;
    const key = `${dep.displayName || dep.routeShortName}|${dep.headsign}`;
    if (!rows.has(key)) rows.set(key, { key, deps: [] });
    rows.get(key).deps.push(dep);
  }
  for (const r of rows.values()) r.deps.sort((a, b) => a.time - b.time);
  return [...rows.values()].sort((a, b) => a.deps[0].time - b.deps[0].time);
}

/**
 * True when a bus was nearer to the stop before and is now moving away.
 * `track` is its recent positions: [{ lat, lon, t }].
 * ponytail: straight-line distance, so a route that bends away before the stop reads
 * as "passed". Compare distance along the route (GTFS shape_dist_traveled) if that hurts.
 */
export function hasPassed(track, stop) {
  if (track.length < 2) return false;
  const dist = [...track].sort((a, b) => a.t - b.t).map((p) => metres(p, stop));
  return dist.at(-1) - Math.min(...dist) > 150;
}

// ---------- trip options ----------

/** Seconds of walking, riding and waiting in one itinerary, and metres of walking. */
export function tripParts(itin) {
  let walk = 0, ride = 0, walkMetres = 0;
  for (const leg of itin.legs) {
    if (leg.mode === 'WALK') { walk += leg.duration; walkMetres += leg.distance ?? 0; } else ride += leg.duration;
  }
  return { walk, ride, wait: Math.max(0, itin.duration - walk - ride), walkMetres: Math.round(walkMetres) };
}

/** Same text for itineraries that use the same lines between the same stops at different times. */
export function routeKey(itin) {
  const rides = itin.legs.filter((l) => l.mode !== 'WALK');
  if (!rides.length) return 'walk';
  return rides.map((l) => `${l.routeId ?? l.routeShortName}:${l.from.stopId ?? l.from.name}>${l.to.stopId ?? l.to.name}`).join('|');
}

/**
 * A label position for each path: the point farthest from every other path, so labels sit
 * where routes differ and do not pile up on a shared street. Paths are arrays of [lat, lon].
 */
export function labelSpots(paths) {
  const thin = (p, n) => p.filter((_, i) => i % Math.ceil(p.length / n) === 0);
  return paths.map((path, i) => {
    if (!path.length) return null;
    const others = paths.flatMap((p, j) => (j === i ? [] : thin(p, 150)));
    let best = path[Math.floor(path.length / 2)];
    let bestD = 1e-7; // about 30 m: nearer than this counts as the same street
    for (const pt of others.length ? thin(path, 60) : []) {
      const d = Math.min(...others.map((o) => (o[0] - pt[0]) ** 2 + ((o[1] - pt[1]) * 0.85) ** 2));
      if (d > bestD) { bestD = d; best = pt; }
    }
    return best;
  });
}

// ---------- stop signs ----------

/**
 * Where the sign of each stop goes, so the map stays clean. A sign is a flag on a pole, and the foot of the pole is the stop.
 * `stops` come most important first: [{ x, y, w, h }] in screen pixels. w and h are the size of the flag with its line list.
 * Gives { side: 'right' | 'left', full } for each stop. `full` is false when only the small sign has room.
 * A flag never covers a stop or a flag placed before it, but in a crowd the small signs can overlap.
 */
export function placeSigns(stops, { pole = 8, plateW = 18, plateH = 16 } = {}) {
  const boxes = stops.map((s) => [s.x - 3, s.y - 3, s.x + 3, s.y + 3]); // the foot of each pole
  const free = (b, self) => boxes.every((o, i) => i === self || b[0] >= o[2] || b[2] <= o[0] || b[1] >= o[3] || b[3] <= o[1]);
  const far = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  return stops.map((s, i) => {
    // The flag turns away from the nearest stop, like the flags of two stops across a street.
    // ponytail: looks at each other stop, fine for the few hundred stops of one screen.
    let near = null;
    for (const o of stops) if (o !== s && (!near || far(o, s) < far(near, s))) near = o;
    const sides = near && near.x > s.x ? ['left', 'right'] : ['right', 'left'];
    const box = (side, w, h) => {
      const x = side === 'right' ? s.x : s.x - w;
      return [x, s.y - pole - h, x + w, s.y - pole];
    };
    for (const full of [true, false]) {
      for (const side of sides) {
        const b = full ? box(side, s.w, s.h) : box(side, plateW, plateH);
        if (free(b, i)) { boxes.push(b); return { side, full }; }
      }
    }
    boxes.push(box(sides[0], plateW, plateH)); // no free room: the sign shows all the same
    return { side: sides[0], full: false };
  });
}

// ---------- lines of a stop and their hours (data/lines/<n>.json, made by tools/build_data.py) ----------
// A line is [name, first, last, Friday first, Friday last, Saturday first, Saturday last]: minutes after midnight,
// -1 if the line does not run on that kind of day. A time after midnight is more than 1440.

const DAY_START_MS = 4 * 3_600_000; // a bus at 00:40 is the end of the evening before: the day of the buses starts at 04:00
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Jerusalem' });

/** The kind of day of the buses in Israel at a time: 0 a weekday (Sunday to Thursday), 1 Friday, 2 Saturday. */
export function dayKind(ms) {
  return { Fri: 1, Sat: 2 }[weekday.format(ms - DAY_START_MS)] ?? 0;
}

/** "05:10 – 00:35": the first and the last time of a line on a kind of day. Empty if it does not run. */
export function lineHours(line, kind) {
  const first = line[1 + 2 * kind] ?? -1;
  if (first < 0) return '';
  const hhmm = (t) => `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  return `${hhmm(first)} – ${hhmm(line[2 + 2 * kind])}`;
}

/** The stop id of the timetable inside the id that Transitous uses ("il-Israel-MOT_45038"). */
export const gtfsId = (stopId) => stopId.slice(stopId.lastIndexOf('_') + 1);

/** The file that has the lines of a stop. The build script puts a stop in file (stop id % 100). */
export const linesFile = (stopId) => `data/lines/${Number(gtfsId(stopId)) % 100 || 0}.json`;

// ---------- landmarks ----------
// A landmark is [lat, lon, kind, rank, name, english name]. Rank 1 is the most useful.

/** [metres from p to the segment a-b, position of the nearest point on it from 0 to 1]. */
function toSegment(p, a, b) {
  const k = Math.cos((p[0] * Math.PI) / 180);
  const ax = (a[1] - p[1]) * k, ay = a[0] - p[0];
  const dx = (b[1] - a[1]) * k, dy = b[0] - a[0];
  const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
  return [Math.hypot(ax + t * dx, ay + t * dy) * 111_195, t];
}

/** The landmarks next to a path ([lat, lon] points), in travel order. Keeps the `max` most useful. */
export function landmarksAlong(path, marks, { within = 250, max = 4 } = {}) {
  if (path.length < 2) return [];
  const pad = within / 90_000; // metres to degrees, rounded up
  let s = 90, w = 180, n = -90, e = -180;
  for (const [lat, lon] of path) { s = Math.min(s, lat); n = Math.max(n, lat); w = Math.min(w, lon); e = Math.max(e, lon); }
  const near = [];
  for (const m of marks) {
    if (m[0] < s - pad || m[0] > n + pad || m[1] < w - pad || m[1] > e + pad) continue;
    let best = Infinity, at = 0;
    for (let i = 1; i < path.length; i++) {
      const [d, t] = toSegment(m, path[i - 1], path[i]);
      if (d < best) { best = d; at = i - 1 + t; }
    }
    if (best <= within) near.push({ m, best, at });
  }
  const seen = new Set();
  return near
    .sort((a, b) => a.m[3] - b.m[3] || a.best - b.best)
    .filter((x) => !seen.has(x.m[4]) && seen.add(x.m[4]))
    .slice(0, max)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.m);
}

// Words that mean a kind of place. Typing one finds the nearest places of that kind.
const KIND_WORDS = {
  hospital: ['hospital', 'בית חולים', 'מרכז רפואי'],
  train: ['train', 'railway', 'רכבת'],
  school: ['university', 'college', 'אוניברסיטה', 'מכללה'],
  shop: ['mall', 'קניון'],
};

/**
 * Landmarks for a search text: by name, or by kind ("hospital"). Nearest to `here` first.
 * A better-known place counts as nearer: rank 2 as 2 times its distance, rank 3 as 3 times.
 */
export function findLandmarks(query, marks, here, max = 4) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  // kind -> the other words of the text. "wolfson hospital" gives hospital -> "wolfson", and "hospital" gives hospital -> "".
  const kinds = new Map();
  for (const k of Object.keys(KIND_WORDS)) {
    const word = q.length >= 3 && KIND_WORDS[k].find((w) => w.startsWith(q) || q.includes(w));
    if (word) kinds.set(k, word.startsWith(q) ? '' : q.replace(word, '').trim());
  }
  // An English name must have a word that starts with the text, so "mall" does not find "Small Garden".
  const named = (m, text) => m[4].includes(text) || ` ${m[5].toLowerCase()}`.includes(` ${text}`);
  return marks
    // With other words, they are the name. With the kind alone, all the places of that kind that are not small.
    .filter((m) => named(m, q) || (kinds.has(m[2]) && (kinds.get(m[2]) ? named(m, kinds.get(m[2])) : m[3] <= 2)))
    .map((m) => ({ m, d: metres(here, { lat: m[0], lon: m[1] }) * m[3] }))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((x) => x.m);
}

// ---------- built-in stop list (data/stops.json, made by tools/build_data.py) ----------
const STOP_MODES = ['BUS', 'TRAM', 'RAIL'];

/** One row of the stop list: [GTFS stop id, lat, lon, name, stop code, mode, number of lines, busiest line, next busiest, ...]. */
export function stopInfo([gtfsId, lat, lon, name, code, mode, count, ...top]) {
  // Transitous knows the stop under the same id, with the name of the feed in front.
  return { id: `il-Israel-MOT_${gtfsId}`, name, lat, lon, code, mode: STOP_MODES[mode] ?? 'BUS', count, top };
}

/** The rows of the stop list that are inside an area. */
export function stopsIn(rows, { south, west, north, east }) {
  return rows.filter((r) => r[1] >= south && r[1] <= north && r[2] >= west && r[2] <= east);
}

/** Seconds between two times as the screen shows them: both clocks lose their seconds, so "01:20 – 01:37" is 17 minutes. */
export function clockSpan(start, end) {
  const minute = (t) => Math.floor(Date.parse(t) / 60_000);
  return (minute(end) - minute(start)) * 60;
}
