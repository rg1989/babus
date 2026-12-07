import test from 'node:test';
import assert from 'node:assert/strict';
import {
  latestPerVehicle, destinationOf, formatAge, formatDuration, decodePolyline,
  parseLines, lineRefOf, isSameRide, rideStatus, strideWindow, placeSubtitle,
  metres, formatDistance, tripStartMs, departureOf, stopBoard, hasPassed,
  tripParts, routeKey, labelSpots, placeSigns, landmarksAlong, findLandmarks, stopInfo, stopsIn, clockSpan,
  dayKind, lineHours, gtfsId, linesFile,
} from './lib.js';

const NOW = Date.parse('2026-12-06T21:45:00Z');
const row = (o) => ({
  siri_ride__vehicle_ref: 'v1', recorded_at_time: '2026-12-06T21:42:00+00:00',
  lat: 32.08, lon: 34.78, bearing: 90, velocity: 20,
  siri_route__line_ref: 9842, siri_ride__scheduled_start_time: '2026-12-06T21:00:00+00:00', ...o,
});

test('latestPerVehicle keeps only the newest row of each vehicle', () => {
  const out = latestPerVehicle([
    row({ recorded_at_time: '2026-12-06T21:41:00+00:00', lat: 1 }),
    row({ recorded_at_time: '2026-12-06T21:43:00+00:00', lat: 2 }),
    row({ siri_ride__vehicle_ref: 'v2', lat: 3 }),
  ], NOW);
  assert.deepEqual(out.map((r) => [r.siri_ride__vehicle_ref, r.lat]).sort(), [['v1', 2], ['v2', 3]]);
});

test('latestPerVehicle drops rows with a clock in the future', () => {
  // Seen in real Stride data: some vehicles report dates years ahead.
  const out = latestPerVehicle([
    row({ recorded_at_time: '2037-09-23T10:00:00+00:00', lat: 9 }),
    row({ recorded_at_time: '2026-12-06T21:43:00+00:00', lat: 2 }),
  ], NOW);
  assert.deepEqual(out.map((r) => r.lat), [2]);
});

test('latestPerVehicle drops rows without a position', () => {
  assert.equal(latestPerVehicle([row({ lat: null })], NOW).length, 0);
});

test('destinationOf returns the part after <-> without the direction suffix', () => {
  assert.equal(
    destinationOf('תחנה תפעולית/מסוף גולדה-תל אביב יפו<->מסוף יהוד/הורדה-יהוד מונוסון-10'),
    'מסוף יהוד/הורדה-יהוד מונוסון',
  );
  assert.equal(destinationOf("ת.רק''ל הקוממיות-בת ים<->קריית חינוך-תל אביב יפו-1#"), 'קריית חינוך-תל אביב יפו');
});

test('destinationOf handles missing or odd names', () => {
  assert.equal(destinationOf(null), '');
  assert.equal(destinationOf('Circular line'), 'Circular line');
});

test('formatAge uses seconds, then minutes, then hours', () => {
  assert.equal(formatAge(45), '45 s');
  assert.equal(formatAge(160), '2 min 40 s');
  assert.equal(formatAge(120), '2 min');
  assert.equal(formatAge(3660), '1 h 1 min');
  assert.equal(formatAge(-5), '0 s');
});

test('formatDuration rounds to minutes', () => {
  assert.equal(formatDuration(2760), '46 min');
  assert.equal(formatDuration(4560), '1 h 16 min');
  assert.equal(formatDuration(3600), '1 h');
  assert.equal(formatDuration(20), '1 min');
});

test('decodePolyline decodes the reference example at precision 5', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
});

test('decodePolyline honours the precision it is given', () => {
  // The same text at precision 6 is ten times smaller.
  assert.deepEqual(decodePolyline('_p~iF~ps|U', 6), [[3.85, -12.02]]);
});

test('parseLines splits on spaces and commas and removes duplicates', () => {
  assert.deepEqual(parseLines(' 18, 480  18 ,1א'), ['18', '480', '1א']);
  assert.deepEqual(parseLines(''), []);
  assert.deepEqual(parseLines(null), []);
});

test('lineRefOf takes the route number from a Transitous route id', () => {
  assert.equal(lineRefOf('il-Israel-MOT_9842'), 9842);
  assert.equal(lineRefOf('il-busofash_abc'), null);
  assert.equal(lineRefOf(undefined), null);
});

const leg = {
  mode: 'BUS', routeId: 'il-Israel-MOT_9842',
  tripFrom: { scheduledDeparture: '2026-12-06T21:00:00Z' }, scheduledStartTime: '2026-12-06T21:20:00Z',
};

test('isSameRide matches the route and the trip start time', () => {
  assert.equal(isSameRide(row({}), leg), true);
  assert.equal(isSameRide(row({ siri_route__line_ref: 9843 }), leg), false);
  assert.equal(isSameRide(row({ siri_ride__scheduled_start_time: '2026-12-06T21:20:00+00:00' }), leg), false);
});

test('rideStatus is live when the bus of the trip reports', () => {
  const s = rideStatus(leg, [row({ siri_ride__vehicle_ref: 'x', siri_route__line_ref: 1 }), row({})], NOW);
  assert.equal(s.kind, 'live');
  assert.equal(s.bus.siri_ride__vehicle_ref, 'v1');
  assert.equal(s.age, 180);
});

test('rideStatus is not-started before the trip start time', () => {
  assert.equal(rideStatus(leg, [], Date.parse('2026-12-06T20:50:00Z')).kind, 'not-started');
});

test('rideStatus is pending for the first minutes, because the data is late', () => {
  assert.equal(rideStatus(leg, [], Date.parse('2026-12-06T21:04:00Z')).kind, 'pending');
});

test('rideStatus is missing when the trip started long ago and no bus reports', () => {
  assert.equal(rideStatus(leg, [], NOW).kind, 'missing');
});

test('strideWindow asks for the last 6 minutes and never the future', () => {
  assert.deepEqual(strideWindow(NOW), { from: '2026-12-06T21:39:00Z', to: '2026-12-06T21:46:00Z' });
});

test('placeSubtitle prefers the city of a search result', () => {
  const areas = [
    { name: 'ישראל', adminLevel: 2, default: false },
    { name: 'מחוז חיפה', adminLevel: 4, default: false },
    { name: 'חיפה', adminLevel: 8, default: true },
    { name: 'הדר הכרמל', adminLevel: 10, default: false },
  ];
  assert.equal(placeSubtitle({ type: 'ADDRESS', areas }), 'חיפה');
  assert.equal(placeSubtitle({ type: 'STOP', areas: areas.slice(0, 2) }), 'Stop · מחוז חיפה');
  assert.equal(placeSubtitle({ type: 'PLACE' }), '');
});

test('strideWindow can look further back for a single route', () => {
  assert.equal(strideWindow(NOW, 12).from, '2026-12-06T21:33:00Z');
});

// ---------- stops ----------
// Shape of a real Transitous stop time (2026-12-07, stop 25557, line 14).
const stopTime = (o = {}) => ({
  place: { scheduledDeparture: '2026-12-06T22:33:00Z', departure: '2026-12-06T22:33:00Z' },
  mode: 'BUS', headsign: 'תל אביב יפו_בבלי', agencyName: 'דן',
  routeId: 'il-Israel-MOT_2320', routeShortName: '14', displayName: '14',
  tripId: '20261207_00:10_il-Israel-MOT_585757631_061226', ...o,
});
const at = (hhmm) => ({ scheduledDeparture: `2026-12-06T${hhmm}:00Z`, departure: `2026-12-06T${hhmm}:00Z` });

test('tripStartMs reads the start of a trip from its id', () => {
  // 22:33 UTC is 00:33 in Israel. The trip left its first stop at 00:10, 23 minutes before.
  assert.equal(tripStartMs('20261207_00:10_il-Israel-MOT_585757631_061226', Date.parse('2026-12-06T22:33:00Z')), Date.parse('2026-12-06T22:10:00Z'));
  // A trip that started before midnight.
  assert.equal(tripStartMs('20261206_23:50_il-Israel-MOT_1_061226', Date.parse('2026-12-06T22:05:00Z')), Date.parse('2026-12-06T21:50:00Z'));
  assert.ok(Number.isNaN(tripStartMs('no-time-here', NOW)));
});

test('departureOf makes a stop time match its live bus', () => {
  const dep = departureOf(stopTime());
  assert.equal(dep.time, Date.parse('2026-12-06T22:33:00Z'));
  assert.equal(dep.routeShortName, '14');
  assert.equal(isSameRide(row({ siri_route__line_ref: 2320, siri_ride__scheduled_start_time: '2026-12-06T22:10:00+00:00' }), dep), true);
  assert.equal(isSameRide(row({ siri_route__line_ref: 2320, siri_ride__scheduled_start_time: '2026-12-06T22:30:00+00:00' }), dep), false);
});

test('stopBoard groups departures by line and direction, soonest first', () => {
  const now = Date.parse('2026-12-06T22:30:00Z');
  const board = stopBoard([
    stopTime({ place: at('22:33') }),
    stopTime({ place: at('22:41'), routeShortName: '79', displayName: '79', headsign: 'עירייה', routeId: 'il-Israel-MOT_43429' }),
    stopTime({ place: at('22:53') }),
    stopTime({ place: at('22:36'), headsign: 'חולון' }),
  ], now);
  assert.deepEqual(board.map((r) => [r.deps[0].routeShortName, r.deps[0].headsign, r.deps.length]), [['14', 'תל אביב יפו_בבלי', 2], ['14', 'חולון', 1], ['79', 'עירייה', 1]]);
});

test('stopBoard keeps an overdue bus only while it is still coming', () => {
  const now = Date.parse('2026-12-06T22:40:00Z');
  const times = [stopTime({ place: at('22:33') }), stopTime({ place: at('22:53') }), stopTime({ place: at('22:58'), cancelled: true })];
  assert.deepEqual(stopBoard(times, now).map((r) => r.deps.map((d) => d.late)), [[false]]);
  const late = stopBoard(times, now, () => true);
  assert.deepEqual(late[0].deps.map((d) => d.late), [true, false]);
});

test('hasPassed is true only when the bus moved away from the stop', () => {
  const stop = { lat: 32.0700, lon: 34.7700 };
  const p = (lat, t) => ({ lat, lon: 34.7700, t });
  assert.equal(hasPassed([p(32.060, 1), p(32.065, 2), p(32.069, 3)], stop), false); // coming
  assert.equal(hasPassed([p(32.069, 3), p(32.072, 4), p(32.075, 5)], stop), true);  // gone
  assert.equal(hasPassed([p(32.075, 5), p(32.069, 3), p(32.072, 4)], stop), true);  // order does not matter
  assert.equal(hasPassed([p(32.0701, 1), p(32.0703, 2)], stop), false);            // waiting at the stop
  assert.equal(hasPassed([p(32.09, 1)], stop), false);
  assert.equal(hasPassed([], stop), false);
});

test('metres and formatDistance', () => {
  const d = metres({ lat: 32.07, lon: 34.77 }, { lat: 32.08, lon: 34.77 });
  assert.ok(d > 1100 && d < 1125, `${d}`);
  assert.equal(formatDistance(347), '350 m');
  assert.equal(formatDistance(4), '10 m');
  assert.equal(formatDistance(1240), '1.2 km');
});

// ---------- trip options ----------
const walkLeg = (duration, distance) => ({ mode: 'WALK', duration, distance, from: { name: 'a' }, to: { name: 'b' } });
const rideLeg = (routeId, from, to, duration = 600) => ({ mode: 'BUS', routeId, duration, from: { stopId: from }, to: { stopId: to } });

test('tripParts adds up walking, waiting and riding', () => {
  const it = { duration: 2400, legs: [walkLeg(120, 110), rideLeg('r1', 's1', 's2', 900), walkLeg(60, 50), rideLeg('r2', 's3', 's4', 600), walkLeg(540, 600)] };
  assert.deepEqual(tripParts(it), { walk: 720, ride: 1500, wait: 180, walkMetres: 760 });
  assert.deepEqual(tripParts({ duration: 900, legs: [walkLeg(900, 1100)] }), { walk: 900, ride: 0, wait: 0, walkMetres: 1100 });
});

test('routeKey is the same for a later departure of the same route', () => {
  const a = { legs: [walkLeg(120, 100), rideLeg('r1', 's1', 's2'), walkLeg(60, 50)] };
  const later = { legs: [walkLeg(130, 100), rideLeg('r1', 's1', 's2'), walkLeg(60, 50)] };
  const other = { legs: [walkLeg(120, 100), rideLeg('r9', 's1', 's2'), walkLeg(60, 50)] };
  assert.equal(routeKey(a), routeKey(later));
  assert.notEqual(routeKey(a), routeKey(other));
  assert.equal(routeKey({ legs: [walkLeg(900, 1100)] }), 'walk');
});

test('labelSpots puts each label where its route is alone', () => {
  const shared = Array.from({ length: 20 }, (_, i) => [32, 34.70 + i * 0.001]);
  const north = Array.from({ length: 20 }, (_, i) => [32 + i * 0.001, 34.72]);
  const south = Array.from({ length: 20 }, (_, i) => [32 - i * 0.001, 34.72]);
  const [a, b] = labelSpots([[...shared, ...north], [...shared, ...south]]);
  assert.ok(a[0] > 32.005, `north label at ${a}`);
  assert.ok(b[0] < 31.995, `south label at ${b}`);
  // Two routes on the same streets: the label goes to the middle. No route: no label.
  assert.deepEqual(labelSpots([shared, shared, []]), [shared[10], shared[10], null]);
});

// ---------- stop signs ----------
// A sign is a flag on a pole. The foot of the pole is the stop. w and h are the size of the flag with its line list.
const flag = { w: 28, h: 68 };

test('placeSigns gives a stop with free room a flag with its line list', () => {
  assert.deepEqual(placeSigns([{ x: 100, y: 200, ...flag }]), [{ side: 'right', full: true }]);
});

test('placeSigns turns the flags of two stops across a street away from each other', () => {
  const out = placeSigns([{ x: 100, y: 200, ...flag }, { x: 122, y: 200, ...flag }]);
  assert.deepEqual(out, [{ side: 'left', full: true }, { side: 'right', full: true }]);
});

test('placeSigns leaves out the line list when it would cover a stop', () => {
  // The second stop is 50 px above the first one, where the long flag of the first one would be.
  const out = placeSigns([{ x: 100, y: 200, ...flag }, { x: 100, y: 150, ...flag }]);
  assert.deepEqual(out, [{ side: 'right', full: false }, { side: 'right', full: true }]);
});

test('placeSigns gives each stop of a crowd a sign', () => {
  const out = placeSigns([{ x: 100, y: 100, ...flag }, { x: 104, y: 100, ...flag }, { x: 108, y: 100, ...flag }]);
  assert.deepEqual(out, [{ side: 'left', full: true }, { side: 'right', full: true }, { side: 'right', full: false }]);
});

// ---------- lines of a stop and their hours (data/lines/<n>.json) ----------
test('dayKind gives the kind of day in Israel: weekday, Friday or Saturday', () => {
  assert.equal(dayKind(Date.parse('2026-12-07T10:00:00Z')), 0); // Monday
  assert.equal(dayKind(Date.parse('2026-12-11T10:00:00Z')), 1); // Friday
  assert.equal(dayKind(Date.parse('2026-12-12T10:00:00Z')), 2); // Saturday
  assert.equal(dayKind(Date.parse('2026-12-11T22:30:00Z')), 1); // 00:30 on Saturday in Israel: still the Friday of the buses
  assert.equal(dayKind(Date.parse('2026-12-12T03:00:00Z')), 2); // 05:00 on Saturday in Israel
});

test('lineHours gives the first and the last time of a line on a kind of day', () => {
  const line = ['61', 310, 1475, 320, 990]; // no Saturday
  assert.equal(lineHours(line, 0), '05:10 – 00:35');
  assert.equal(lineHours(line, 1), '05:20 – 16:30');
  assert.equal(lineHours(line, 2), '');
  const night = ['9', -1, -1, -1, -1, 1260, 1430]; // Saturday evening only
  assert.equal(lineHours(night, 0), '');
  assert.equal(lineHours(night, 2), '21:00 – 23:50');
});

test('linesFile gives the file that has the lines of a stop', () => {
  assert.equal(gtfsId('il-Israel-MOT_45038'), '45038');
  assert.equal(linesFile('il-Israel-MOT_45038'), 'data/lines/38.json');
  assert.equal(linesFile('il-Israel-MOT_abc'), 'data/lines/0.json');
});

// ---------- landmarks ----------
// A straight street going east at latitude 32. 0.001 degrees of longitude is about 94 m.
const street = Array.from({ length: 11 }, (_, i) => [32, 34.80 + i * 0.002]);
const marks = [
  [32.0006, 34.816, 'shop', 1, 'קניון', 'Big Mall'],
  [32.0005, 34.803, 'hospital', 1, 'בית חולים', 'General Hospital'],
  [32.0100, 34.810, 'school', 1, 'אוניברסיטה', 'Far University'],   // 1.1 km from the street
  [32.0004, 34.811, 'park', 3, 'גן', 'Small Garden'],
  [32.0004, 34.807, 'sight', 2, 'מוזיאון', 'City Museum'],
];

test('landmarksAlong lists the places near a route in travel order', () => {
  assert.deepEqual(landmarksAlong(street, marks).map((m) => m[5]), ['General Hospital', 'City Museum', 'Small Garden', 'Big Mall']);
  // With room for two, the two most important stay.
  assert.deepEqual(landmarksAlong(street, marks, { max: 2 }).map((m) => m[5]), ['General Hospital', 'Big Mall']);
  // The route is two long segments here. A place next to the middle of a segment still counts.
  assert.deepEqual(landmarksAlong([street[0], street[5], street[10]], marks, { max: 1 }).map((m) => m[5]), ['General Hospital']);
  assert.deepEqual(landmarksAlong([], marks), []);
});

test('findLandmarks matches a name or a kind of place, nearest first', () => {
  const here = { lat: 32, lon: 34.815 };
  assert.deepEqual(findLandmarks('mall', marks, here).map((m) => m[5]), ['Big Mall']);
  assert.deepEqual(findLandmarks('בית חולים', marks, here).map((m) => m[5]), ['General Hospital']);
  // "hospital" is also a kind of place, so a hospital with another name is found too.
  const more = [...marks, [32.02, 34.815, 'hospital', 1, 'איכילוב', 'Ichilov']];
  assert.deepEqual(findLandmarks('Hospital', more, here).map((m) => m[5]), ['General Hospital', 'Ichilov']);
  assert.deepEqual(findLandmarks('zzz', marks, here), []);
  assert.deepEqual(findLandmarks('m', marks, here), []); // too short to mean anything
});

test('findLandmarks puts a well-known place before a small one that is a little nearer', () => {
  const here = { lat: 32.0853, lon: 34.7818 };
  const places = [
    [32.0853, 34.7909, 'hospital', 2, 'מרפאות', 'Clinics'],          // about 860 m away
    [32.0853, 34.7920, 'hospital', 1, 'איכילוב', 'Ichilov Hospital'], // about 960 m away
    [32.0853, 34.7828, 'hospital', 2, 'מרפאה קרובה', 'Near Clinic'], // about 95 m away: still first
  ];
  assert.deepEqual(findLandmarks('hospital', places, here).map((m) => m[5]), ['Near Clinic', 'Ichilov Hospital', 'Clinics']);
});

test('findLandmarks uses the other words of the text as the name: "Wolfson hospital"', () => {
  const here = { lat: 32.0853, lon: 34.7818 };
  const places = [
    [32.0853, 34.7920, 'hospital', 1, 'איכילוב', 'Ichilov Hospital'],              // near
    [32.03501, 34.76354, 'hospital', 1, 'מרכז רפואי וולפסון', 'Wolfson Medical Center'], // far
    [32.03639, 34.76251, 'shop', 1, 'קניון וולפסון', 'Wolfson Mall'],
  ];
  assert.deepEqual(findLandmarks('Wolfson hospital', places, here).map((m) => m[5]), ['Wolfson Medical Center']);
  assert.deepEqual(findLandmarks('hospital wolfson', places, here).map((m) => m[5]), ['Wolfson Medical Center']);
  assert.deepEqual(findLandmarks('בית חולים וולפסון', places, here).map((m) => m[5]), ['Wolfson Medical Center']);
  // A part of the kind word alone still means "the nearest ones".
  assert.deepEqual(findLandmarks('hosp', places, here).map((m) => m[5]), ['Ichilov Hospital', 'Wolfson Medical Center']);
});

test('stopInfo reads one row of the built-in stop list', () => {
  assert.deepEqual(stopInfo([13559, 32.08532, 34.78181, 'אבן גבירול/ארלוזורוב', 21234, 0, 5, '79', '14', '5']), {
    id: 'il-Israel-MOT_13559', name: 'אבן גבירול/ארלוזורוב', lat: 32.08532, lon: 34.78181, code: 21234, mode: 'BUS', count: 5, top: ['79', '14', '5'],
  });
  // A train station has no line numbers. Its mode gives it a different colour.
  const station = stopInfo([17038, 32.0837, 34.7982, 'תל אביב סבידור מרכז', 17038, 2, 0]);
  assert.equal(station.mode, 'RAIL');
  assert.deepEqual(station.top, []);
  assert.equal(stopInfo([1, 32, 34, 'רכבת קלה', 2, 1, 1, 'R1']).mode, 'TRAM');
});

test('stopsIn keeps the stops of an area', () => {
  const rows = [[1, 32.08, 34.78, 'a', 1, 0, 0], [2, 32.2, 34.78, 'north of it', 2, 0, 0], [3, 32.08, 34.9, 'east of it', 3, 0, 0]];
  assert.deepEqual(stopsIn(rows, { south: 32.07, west: 34.77, north: 32.09, east: 34.79 }).map((r) => r[0]), [1]);
  assert.deepEqual(stopsIn([], { south: 0, west: 0, north: 90, east: 90 }), []);
});

test('clockSpan agrees with the two clock times that the screen shows', () => {
  // 01:20:10 to 01:37:40 is 17.5 minutes, but the screen shows 01:20 and 01:37: that is 17 minutes.
  assert.equal(clockSpan('2026-12-06T23:20:10Z', '2026-12-06T23:37:40Z'), 17 * 60);
  assert.equal(clockSpan('2026-12-06T23:20:50Z', '2026-12-06T23:21:05Z'), 60);
  assert.equal(clockSpan('2026-12-06T23:20:00Z', '2026-12-06T23:20:59Z'), 0);
});
