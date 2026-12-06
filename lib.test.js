import test from 'node:test';
import assert from 'node:assert/strict';
import {
  latestPerVehicle, destinationOf, formatAge, formatDuration, decodePolyline,
  parseLines, lineRefOf, isSameRide, rideStatus, strideWindow, placeSubtitle,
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
