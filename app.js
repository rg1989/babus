/* global L, maplibregl */
import {
  latestPerVehicle, destinationOf, formatAge, formatDuration, decodePolyline,
  parseLines, lineRefOf, isSameRide, rideStatus, strideWindow, placeSubtitle,
  metres, formatDistance, departureOf, stopBoard, hasPassed, tripParts, routeKey, labelSpots,
  placeSigns, landmarksAlong, findLandmarks, stopInfo, stopsIn, clockSpan,
  dayKind, lineHours, gtfsId, linesFile,
} from './lib.js';

const STRIDE = 'https://open-bus-stride-api.hasadna.org.il';
const TRANSITOUS = 'https://api.transitous.org/api';
const REFRESH_MS = 30_000;
const STOP_ZOOM = 15;          // stops show from this zoom
const LABEL_ZOOM = 16;         // and their line numbers from this one
// ponytail: a tracked line is fetched for the visible area only, so wide views are blocked.
const MIN_ZOOM_FILTERED = 11;
const OVERDUE_MIN = 20;        // how long a late bus can stay on a stop board
const STALE_S = 240;
const TEL_AVIV = [32.0853, 34.7818];
const ISRAEL = L.latLngBounds([28.5, 32.5], [34.5, 37.5]);

const ICONS = {
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.7-3.7"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  bus: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 18v2.5M16 18v2.5M8.5 14.6h.01M15.5 14.6h.01"/></svg>',
  train: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="14" rx="4"/><path d="M5 10h14M9 17l-2 4M15 17l2 4M9.5 13.6h.01M14.5 13.6h.01"/></svg>',
  tram: '<svg viewBox="0 0 24 24"><rect x="5" y="7" width="14" height="11" rx="3"/><path d="M8.5 3h7M12 3v4M5 12.5h14M9 18l-1.5 3M15 18l1.5 3M9.5 15.3h.01M14.5 15.3h.01"/></svg>',
  walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4.5" r="1.6"/><path d="m9 21 2.2-6.2L9.5 12l.9-4.2 3 .7 1.4 2.7 2.7 1M10.4 7.8 7.5 9.6l-.5 3M13 15l2 2.2.6 3.8"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.3-7-11.2a7 7 0 0 1 14 0C19 14.7 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.4"/></svg>',
  locate: '<svg viewBox="0 0 24 24"><path d="M3 11 21 3l-8 18-2.2-7.8z"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.8h.01"/></svg>',
  sign: '<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="13" rx="2.5"/><path d="M6 8h12M6 12h12M12 16v5"/></svg>',
  chevron: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  wait: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  hospital: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/></svg>',
  school: '<svg viewBox="0 0 24 24"><path d="m3 9 9-4.5L21 9l-9 4.5z"/><path d="M7 11.2V16c1.4 1.3 3.1 2 5 2s3.6-.7 5-2v-4.8M21 9v5"/></svg>',
  shop: '<svg viewBox="0 0 24 24"><path d="M5 8h14l-1 12H6z"/><path d="M9 8V7a3 3 0 0 1 6 0v1"/></svg>',
  park: '<svg viewBox="0 0 24 24"><path d="M12 3 6.5 10h3L5 16h14l-4.5-6h3z"/><path d="M12 16v5"/></svg>',
  sight: '<svg viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
};
const KIND_NAME = { hospital: 'Hospital', train: 'Train station', bus: 'Bus station', school: 'Campus', shop: 'Shopping', park: 'Park', sight: 'Landmark' };
const PIN = '<svg viewBox="0 0 34 42"><path d="M17 41C17 41 3 27.5 3 16.5a14 14 0 0 1 28 0C31 27.5 17 41 17 41z" fill="currentColor" stroke="#fff" stroke-width="2.5"/><circle cx="17" cy="16.5" r="5" fill="#fff"/></svg>';

// ---------- small helpers ----------
const $ = (id) => document.getElementById(id);

/** Build an element. Text from the network must go in as a child string or `text`, never as HTML. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return el;
}
const icon = (name, cls = '') => {
  const el = h('span', { class: `ic ${cls}` });
  el.innerHTML = ICONS[name]; // static markup from this file
  return el;
};
const bdi = (text) => h('bdi', { text });
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } },
};
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' });
const hm = (t) => clock.format(new Date(t));

/** Short vibration. Works on Android. iPhones have no web vibration, so nothing happens there. */
const BUZZ = { tap: 10, select: 18, success: [14, 60, 24], warning: [30, 80, 30] };
function haptic(kind = 'tap') {
  try { navigator.vibrate?.(BUZZ[kind]); } catch { /* not allowed before the first touch */ }
}
// Every button and bus marker gives a light tick.
document.addEventListener('click', (e) => { if (e.target.closest?.('button, .bus')) haptic('tap'); }, true);

/** Show the top loading bar while a load that the user started is running. */
let pending = 0;
function busy(promise) {
  document.body.classList.toggle('loading', ++pending > 0);
  return promise.finally(() => document.body.classList.toggle('loading', --pending > 0));
}

async function getJSON(base, path, params) {
  const res = await fetch(`${base}${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

document.querySelectorAll('[data-ic]').forEach((el) => { el.innerHTML = ICONS[el.dataset.ic]; });

// ---------- state ----------
let me = null;            // { lat, lon } once the browser gives a position
let buses = [];           // newest Stride row per vehicle
let fetchOk = false;      // false until a live fetch succeeds
let lines = parseLines(store.get('babus.lines'));
let trip = null;          // { dest, from, fromIsMe, itins, keys, sel, error }
let stop = null;          // selected stop: { id, name, lat, lon, code, times, board, error }
let showRows = store.get('babus.rows') === true; // line numbers on the signs. Off until the user turns them on.
let openSign = null;      // stop whose list of all lines is open on the map: { ...stop, side, kind, lines, failed }
let tracks = new Map();   // vehicle ref -> recent positions [{ lat, lon, t }]
let selectedBus = null;   // vehicle ref
let sheetMode = null;     // 'trip' | 'stop' | 'bus' | 'about'
const routes = new Map(); // line_ref -> { name, dest, agency, train }
const siriIds = new Map(); // line_ref -> Stride route ids

const isBusLeg = (leg) => (leg.mode === 'BUS' || leg.mode === 'COACH') && lineRefOf(leg.routeId) != null;
const tripBusLegs = () => (trip?.itins?.[trip.sel]?.legs ?? []).filter(isBusLeg);
const wide = matchMedia('(min-width: 700px)'); // also a phone on its side

// ---------- map ----------
const view = store.get('babus.view');
const mapEl = $('map');
const map = L.map(mapEl, { zoomControl: false, zoomSnap: 0, minZoom: 8, maxZoom: 19, maxBounds: ISRAEL, maxBoundsViscosity: 0.8 })
  .setView(view?.c ?? TEL_AVIV, view?.z ?? 16);
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');

const dark = matchMedia('(prefers-color-scheme: dark)');
// Vector base map from OpenFreeMap: free, no key. Hebrew labels need the right-to-left plugin.
const styleUrl = () => `https://tiles.openfreemap.org/styles/${dark.matches ? 'dark' : 'positron'}`;
maplibregl.setRTLTextPlugin('https://unpkg.com/@mapbox/mapbox-gl-rtl-text@0.2.3/mapbox-gl-rtl-text.min.js', true);
const base = L.maplibreGL({
  style: styleUrl(),
  attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
// The launch screen stays until the base map has drawn, or 4 seconds at most.
let splashDone = false;
const syncThemeColor = () => { if (splashDone) $('theme-color').content = css('--map-bg'); };
function hideSplash() {
  if (splashDone) return;
  splashDone = true;
  $('splash').classList.add('done');
  syncThemeColor();
}
base.getMaplibreMap().once('load', hideSplash);
setTimeout(hideSplash, 4000);
dark.addEventListener('change', () => {
  base.getMaplibreMap().setStyle(styleUrl());
  syncThemeColor();
  stops.forEach((m) => m.setStyle(stopStyle(m.stop)));
  if (trip) drawTrip(false);
});

const stopLayer = L.layerGroup();
const labelLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const tripLayer = L.layerGroup().addTo(map);
const busLayer = L.layerGroup().addTo(map);
let optLabels = []; // labels of the route options on the map, the chosen one first

// Built-in data, made by tools/build_data.py. The phone keeps a copy, so the stops show at once.
let allStops = [];    // rows of data/stops.json, see stopInfo() in lib.js
let landmarks = [];   // [lat, lon, kind, rank, name, english name]
let stopsFailed = false;
const DATA_CACHE = 'babus-data-1'; // change the number when the shape of a data file changes
const DAY_MS = 86_400_000;

/**
 * Give a data file to `use`. The copy that the phone keeps comes first, at once.
 * Then the site is asked for a newer file, at most once a day.
 */
async function loadData(file, use) {
  const cache = await globalThis.caches?.open(DATA_CACHE).catch(() => null);
  let saved = await cache?.match(file);
  try { if (saved) use(await saved.json()); } catch { saved = null; }
  const checked = `babus.checked.${file}`;
  if (saved && Date.now() - (store.get(checked) ?? 0) < DAY_MS) return;
  const res = await fetch(file, { cache: 'no-cache' }); // the site says if the file changed, and sends it only then
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const stamp = (r) => r.headers.get('etag') ?? r.headers.get('last-modified');
  if (!saved || stamp(res) !== stamp(saved)) {
    cache?.put(file, res.clone()).catch(() => {});
    use(await res.json());
  }
  store.set(checked, Date.now());
}

/** A landmark on the map: a small icon with its name, drawn like a label of the map itself. */
function landmarkMarker(m) {
  const el = h('div', { class: 'mark-pin' }, icon(m[2], 'small'), h('span', { dir: 'auto', text: m[4] }));
  return L.marker([m[0], m[1]], { icon: L.divIcon({ className: 'lbl-wrap', html: el, iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: -200 });
}
const landmarkChips = (marks) => h('div', { class: 'passes' }, h('span', { class: 'passes-k', text: 'Passes' }),
  marks.map((m) => h('span', { class: 'mark', title: KIND_NAME[m[2]] }, icon(m[2], 'small'), bdi(m[4]))));

// Markers glide to new positions, except while Leaflet runs its own zoom animation.
mapEl.classList.add('glide');
map.on('zoomstart', () => mapEl.classList.remove('glide'));
map.on('zoomend', () => setTimeout(() => mapEl.classList.add('glide'), 150));

// ---------- my location ----------
let meMarker = null;
let meRing = null;
let userMoved = false;
map.on('dragstart', () => { userMoved = true; });

function onPosition(pos) {
  const { latitude: lat, longitude: lon, accuracy } = pos.coords;
  const first = !me;
  me = { lat, lon };
  const radius = Math.min(accuracy, 300);
  if (!meMarker) {
    meRing = L.circle([lat, lon], { radius, stroke: false, fillColor: '#2563eb', fillOpacity: 0.12, interactive: false }).addTo(map);
    meMarker = L.marker([lat, lon], {
      icon: L.divIcon({ className: 'me-wrap', html: '<div class="me"></div>', iconSize: [0, 0] }),
      interactive: false, keyboard: false, zIndexOffset: 2000,
    }).addTo(map);
  } else {
    meMarker.setLatLng([lat, lon]);
    meRing.setLatLng([lat, lon]).setRadius(radius);
  }
  if (first && !userMoved && !trip && !stop && ISRAEL.contains([lat, lon])) map.setView([lat, lon], Math.max(map.getZoom(), 16));
}

const GEO = { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 };
if ('geolocation' in navigator) navigator.geolocation.watchPosition(onPosition, () => {}, GEO);

$('locate').addEventListener('click', () => {
  const go = () => map.flyTo([me.lat, me.lon], Math.max(map.getZoom(), 16), { duration: 0.6 });
  if (me) return go();
  if (!('geolocation' in navigator)) return flash('This browser has no location service');
  navigator.geolocation.getCurrentPosition(
    (pos) => { onPosition(pos); go(); },
    () => { haptic('warning'); flash('Location is off. Turn it on in the settings.'); },
    GEO,
  );
});

// ---------- status pill ----------
const statusEl = $('status');
let lastStatus = ['busy', 'Finding stops…'];
let flashTimer = 0;
function setStatus(kind, text) {
  lastStatus = [kind, text];
  if (flashTimer) return;
  statusEl.dataset.s = kind;
  $('status-text').textContent = text;
}
function flash(text) {
  clearTimeout(flashTimer);
  statusEl.dataset.s = 'warn';
  $('status-text').textContent = text;
  flashTimer = setTimeout(() => { flashTimer = 0; setStatus(...lastStatus); }, 4000);
}
statusEl.addEventListener('click', () => {
  // Zoomed out with nothing open, the pill is the way back to the stops.
  if (!trip && !stop && !lines.length && map.getZoom() < STOP_ZOOM) return map.flyTo(me ? [me.lat, me.lon] : map.getCenter(), 16, { duration: 0.6 });
  showSheet('about');
});

// ---------- stops ----------
const stops = new Map();    // stop id -> Leaflet marker
// A stop is a dot on a canvas, in the colour of its sign. From LABEL_ZOOM the sign stands on the dot (see syncLabels).
// The tolerance makes a small dot easy to hit with a finger.
const stopCanvas = L.canvas({ padding: 0.3, tolerance: 12 });
const stopRadius = () => (map.getZoom() >= LABEL_ZOOM ? 3 : 4.5);
const signColor = (mode) => css(mode === 'TRAM' ? '--sign-tram' : mode === 'RAIL' ? '--sign-rail' : '--sign');
const signIcon = (mode) => (mode === 'TRAM' ? 'tram' : mode === 'RAIL' ? 'train' : 'bus');
const stopStyle = (s) => ({
  renderer: stopCanvas, radius: stopRadius(), weight: 1.5, bubblingMouseEvents: false,
  color: css('--sign-ink'), fillColor: signColor(s.mode), fillOpacity: 1,
});

function addStop(row) {
  const info = stopInfo(row);
  if (stops.has(info.id)) return;
  const m = L.circleMarker([info.lat, info.lon], stopStyle(info));
  m.stop = info;
  // Dots can overlap, so the tap goes to the stop nearest to the finger.
  m.on('click', (e) => selectStop(nearestStop(e.latlng) ?? info));
  stops.set(info.id, m.addTo(stopLayer));
}

function nearestStop(latlng) {
  const at = { lat: latlng.lat, lon: latlng.lng };
  let best = null;
  let bestD = Infinity;
  for (const m of stops.values()) {
    const d = metres(at, m.stop);
    if (d < bestD) { bestD = d; best = m.stop; }
  }
  return best;
}

let stopsArea = null;     // area whose stops are on the map
/** Show the stops of the visible area. They hide when zoomed out and while a trip is open. */
function syncStops() {
  const show = !trip && map.getZoom() >= STOP_ZOOM;
  if (show) stopLayer.addTo(map); else stopLayer.remove();
  if (show && allStops.length && !stopsArea?.contains(map.getBounds())) {
    stopsArea = map.getBounds().pad(0.3);
    stopsIn(allStops, { south: stopsArea.getSouth(), west: stopsArea.getWest(), north: stopsArea.getNorth(), east: stopsArea.getEast() }).forEach(addStop);
  }
  syncLabels();
  if (fetchOk) describe();
}
map.on('zoomend', () => { const r = stopRadius(); stops.forEach((m) => m.setRadius(r)); });

const PLATE_H = 16, ROW_H = 14, MORE_H = 15; // heights of the parts of a sign, the same as in style.css

/**
 * The sign of each stop in view: a flag on a pole, like the yellow sign on the street. If the user turns on
 * "Line numbers", the busiest lines are under the picture, one in each row, and a last row opens the list of all lines.
 * A list that has no free room is left out.
 */
function syncLabels() {
  labelLayer.clearLayers();
  if (!map.hasLayer(stopLayer) || map.getZoom() < LABEL_ZOOM) return closeLines();
  const view = map.getBounds();
  // The open stop has a large pin. Its own sign and the signs right next to it would sit under that pin.
  const pin = stop && map.latLngToContainerPoint([stop.lat, stop.lon]);
  const items = [];
  for (const m of stops.values()) {
    const { count, top } = m.stop;
    if (m.stop.id === openSign?.id || !view.contains(m.getLatLng())) continue;
    const at = map.latLngToContainerPoint(m.getLatLng());
    if (pin && at.distanceTo(pin) < 44) continue;
    const rows = showRows ? top.slice(0, 3) : [];
    // The last row opens the list: "+20" if the stop has more lines, an arrow if it does not.
    const more = count > rows.length ? `+${count - rows.length}` : '';
    const w = rows.length ? Math.max(24, 10 + 6.8 * Math.max(more.length, ...rows.map((t) => t.length))) : 18;
    items.push({ stop: m.stop, rows, more, x: at.x, y: at.y, w, h: PLATE_H + (rows.length && ROW_H * rows.length + MORE_H) });
  }
  // Stops with the most lines choose first, so they keep their list when space is short.
  items.sort((a, b) => b.stop.count - a.stop.count);
  placeSigns(items, { plateH: PLATE_H }).forEach(({ side, full }, i) => {
    const { stop: s, rows, more, w } = items[i];
    const list = full && rows.length > 0;
    const el = h('div', { class: `sign ${side} m-${s.mode.toLowerCase()}${list ? ' full' : ''}`, style: list && `--w:${w}px` },
      h('div', { class: 'flag' },
        h('div', { class: 'plate' }, icon(signIcon(s.mode))),
        list && rows.map((t) => h('div', { class: 'row', text: t })),
        list && h('button', {
          class: 'more', type: 'button', 'aria-label': `All ${s.count} lines of this stop and their hours`,
          onclick: (e) => { e.stopPropagation(); openLines(s); }, // not a tap on the stop
        }, more || icon('chevron'))),
      h('i', { class: 'pole' }));
    L.marker([s.lat, s.lon], { icon: L.divIcon({ className: 'lbl-wrap', html: el, iconSize: [0, 0] }), keyboard: false, zIndexOffset: list ? 100 : 0 })
      .on('click', () => selectStop(s)).addTo(labelLayer);
  });
}

const rowsToggle = $('rows-toggle');
rowsToggle.setAttribute('aria-pressed', showRows);
rowsToggle.addEventListener('click', () => {
  showRows = !showRows;
  store.set('babus.rows', showRows);
  rowsToggle.setAttribute('aria-pressed', showRows);
  // The rows show from LABEL_ZOOM. Without the zoom, a tap farther out changes nothing that the user can see.
  if (showRows && map.getZoom() < LABEL_ZOOM) map.setZoom(LABEL_ZOOM);
  if (!showRows) closeLines();
  syncLabels();
});

// ---------- all lines of a stop and their hours, on the map ----------
const signCard = L.marker([0, 0], { icon: L.divIcon({ className: 'lbl-wrap', iconSize: [0, 0] }), keyboard: false, zIndexOffset: 900 });
const lineFiles = new Map(); // file name -> promise of its content
const DAY_KINDS = ['Sun – Thu', 'Fri', 'Sat'];

/** All lines of a stop, busiest first, with their hours. The lines are in 100 small files, so one tap downloads little. */
function stopLines(s) {
  const file = linesFile(s.id);
  if (!lineFiles.has(file)) {
    lineFiles.set(file, fetch(file).then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${file}: HTTP ${res.status}`))))
      .catch((err) => { lineFiles.delete(file); throw err; })); // so the next tap tries again
  }
  return lineFiles.get(file).then((all) => all[gtfsId(s.id)] ?? []);
}

async function openLines(s) {
  haptic('select');
  showResults(null);
  // The card opens to the side of the screen that has more room.
  const side = map.latLngToContainerPoint([s.lat, s.lon]).x > map.getSize().x / 2 ? 'left' : 'right';
  openSign = { ...s, side, kind: dayKind(Date.now()), lines: null, failed: false };
  syncLabels();
  drawLines(true);
  try {
    const found = await stopLines(s);
    if (openSign?.id !== s.id) return;
    openSign.lines = found;
  } catch (err) {
    console.warn('The lines of the stop did not load', err);
    if (openSign?.id !== s.id) return;
    openSign.failed = true;
  }
  drawLines(true);
}

function closeLines() {
  if (!openSign) return;
  openSign = null;
  signCard.remove();
  syncLabels();
}

function drawLines(reveal) {
  const s = openSign;
  const today = dayKind(Date.now());
  // Until the file is here, the card shows the lines that the map knows.
  const rows = s.lines ?? s.top.map((name) => [name]);
  const scroll = signCard.getElement()?.querySelector('.sc-rows')?.scrollTop ?? 0;
  const box = h('div', { class: 'sc-box' },
    h('div', { class: 'sc-head' },
      h('span', { class: 'plate' }, icon(signIcon(s.mode))),
      h('div', { class: 'sc-name' }, h('b', { dir: 'auto', text: s.name }), h('span', { text: [s.code && `Stop ${s.code}`, s.count > 0 && `${s.count} ${s.count === 1 ? 'line' : 'lines'}`].filter(Boolean).join(' · ') })),
      h('button', { class: 'sc-x', type: 'button', 'aria-label': 'Close the list of lines', onclick: closeLines }, icon('x'))),
    h('div', { class: 'sc-days', role: 'group', 'aria-label': 'Kind of day' }, DAY_KINDS.map((name, kind) => h('button', {
      class: kind === s.kind ? 'on' : '', type: 'button', 'aria-pressed': String(kind === s.kind),
      onclick: () => { haptic('tap'); s.kind = kind; drawLines(false); },
    }, name, kind === today && h('i', { text: 'today' })))),
    h('div', { class: 'sc-rows' }, rows.map((line) => {
      const hours = s.lines && lineHours(line, s.kind);
      return h('div', { class: 'sc-row' },
        h('b', { text: line[0] }),
        h('span', { class: hours ? '' : 'off', text: hours || (s.lines ? 'No service' : s.failed ? '' : '…') }));
    })),
    h('p', { class: 'sc-note', role: 'status', text: s.failed ? 'The list did not load. Close it and try again.'
      : !s.lines ? 'Loading all the lines…' : rows.length ? 'First and last bus, from the timetable. Holidays can be different.' : 'The timetable has no line numbers for this stop.' }),
    h('button', { class: 'sc-go', type: 'button', onclick: () => selectStop(s) }, 'Next departures', icon('chevron', 'small')));
  const el = h('div', { class: `sign-card ${s.side} m-${s.mode.toLowerCase()}` }, box, h('i', { class: 'pole' }));
  // Taps and scrolling inside the card must not move the map or close the card.
  L.DomEvent.disableClickPropagation(el);
  L.DomEvent.disableScrollPropagation(el);
  signCard.setLatLng([s.lat, s.lon]).setIcon(L.divIcon({ className: 'lbl-wrap', html: el, iconSize: [0, 0] })).addTo(map);
  box.querySelector('.sc-rows').scrollTop = scroll;
  if (!reveal) return;
  // Move the map if the card does not fit between the search box and the edges of the screen.
  // The sizes come from the layout, because the card grows with an animation when it opens.
  const size = map.getSize();
  const at = map.latLngToContainerPoint([s.lat, s.lon]);
  const { paddingTopLeft: [padLeft, top] } = freePart();
  const min = wide.matches && !sheet.hidden ? padLeft : 10;
  const w = box.offsetWidth;
  const left = s.side === 'right' ? at.x - 1 : at.x + 1 - w;
  const dx = left < min ? left - min : left + w > size.x - 10 ? left + w - size.x + 10 : 0;
  const dy = Math.min(0, at.y - 10 - box.offsetHeight - top);
  if (dx || dy) map.panBy([dx, dy], { duration: 0.3 });
}

const stopPin = L.marker([0, 0], {
  icon: L.divIcon({ className: 'pin-wrap', html: `<div class="stop-pin">${ICONS.bus}</div>`, iconSize: [0, 0] }),
  interactive: false, keyboard: false, zIndexOffset: 500,
});

function selectStop(info) {
  haptic('select');
  showResults(null);
  closeLines();
  if (!stop) zoomBefore = map.getZoom();
  stop = { ...info, times: null, board: [], open: null, error: null };
  selectedBus = null;
  resetLive();
  routeLayer.clearLayers();
  stopPin.setLatLng([info.lat, info.lon]).addTo(map);
  showSheet('stop');
  setStatus('busy', 'Finding the buses of this stop…');
  // Zoom in so the stops on the two sides of a street are easy to tell apart, and keep the stop clear of the panel.
  const z = Math.max(map.getZoom(), 17);
  const shift = wide.matches ? [-200, 0] : [0, map.getSize().y * 0.2];
  map.flyTo(map.unproject(map.project([info.lat, info.lon], z).add(shift), z), z, { duration: 0.5 });
  render();
  refresh();
}

let zoomBefore = 16;   // zoom of the map before a stop opened
function clearStop() {
  // A line route can leave the map far out, where no stop shows. Go back to this stop, as close as before.
  if (stop && map.getZoom() < STOP_ZOOM) map.flyTo([stop.lat, stop.lon], Math.max(zoomBefore, 16), { duration: 0.5 });
  stop = null;
  selectedBus = null;
  stopPin.remove();
  routeLayer.clearLayers();
  resetLive();
  sheetMode = null;
  sheet.hidden = true;
  syncSheetHeight();
  render();
  refresh();
}

// ---------- live buses ----------
/** What the map follows now: the buses of the chosen trip option, of the open stop, or of the tracked lines. */
function liveMode() {
  if (tripBusLegs().length) return 'trip';
  if (trip) return null;
  return stop ? 'stop' : lines.length ? 'lines' : null;
}

/** Forget the buses of the screen before, so the next one starts at "checking" and not with old data. */
function resetLive() {
  buses = [];
  tracks = new Map();
  fetchOk = false;
}

const liveWindow = (now, minutes) => {
  const { from, to } = strideWindow(now, minutes);
  return { recorded_at_time_from: from, recorded_at_time_to: to, order_by: 'recorded_at_time desc' };
};

/** Every bus on the routes of the chosen trip option, anywhere in the country. */
async function fetchTripBuses(now) {
  // One route is a small query, so this looks further back and keeps a bus that reports late.
  const refs = [...new Set(tripBusLegs().map((l) => lineRefOf(l.routeId)))];
  // The trip plan knows the line numbers, so each bus shows its number even if Open Bus has no name for the route.
  for (const l of tripBusLegs()) {
    const ref = lineRefOf(l.routeId);
    if (!routes.has(ref)) routes.set(ref, { name: l.routeShortName ?? '', dest: (l.headsign ?? '').replace('_', ', '), agency: l.agencyName ?? '', train: false });
  }
  const lists = await Promise.all(refs.map((ref) => getJSON(STRIDE, '/siri_vehicle_locations/list', { ...liveWindow(now, 12), limit: 1000, siri_routes__line_ref: ref })));
  return lists.flat();
}

/** The timetable of the open stop, then every bus on the lines that call there. */
async function fetchStopBuses(now) {
  const my = stop;
  try {
    // The list starts in the past, so a late bus is still in it.
    // ponytail: 100 departures. At the largest terminals that is under an hour; page with nextPageCursor if needed.
    const data = await getJSON(TRANSITOUS, '/v5/stoptimes', { stopId: my.id, n: 100, exactRadius: true, time: new Date(now - OVERDUE_MIN * 60_000).toISOString() });
    // Without this, the stop with the same name across the street comes along. Its buses go the other way.
    my.times = (data.stopTimes ?? []).filter((t) => !t.place?.stopId || t.place.stopId === my.id);
    my.error = null;
  } catch (err) {
    console.warn('Stop times failed', err);
    if (!my.times) my.error = 'The timetable is not answering.';
  }
  if (stop !== my) return [];
  render(); // the timetable shows before the live positions arrive
  const deps = (my.times ?? []).map(departureOf).filter(isBusLeg);
  for (const d of deps) {
    const ref = lineRefOf(d.routeId);
    if (!routes.has(ref)) routes.set(ref, { name: d.routeShortName ?? '', dest: d.headsign.replace('_', ', '), agency: d.agencyName, train: false });
  }
  // Stride filters several lines in one query only by its own route ids, so look those up once.
  const refs = [...new Set(deps.map((d) => lineRefOf(d.routeId)))];
  const unknown = refs.filter((r) => !siriIds.has(r));
  if (unknown.length) {
    const found = await getJSON(STRIDE, '/siri_routes/list', { line_refs: unknown.join(','), limit: 1000 });
    for (const r of unknown) siriIds.set(r, []);
    for (const f of found) siriIds.get(f.line_ref)?.push(f.id);
  }
  const ids = refs.flatMap((r) => siriIds.get(r));
  if (!ids.length) return [];
  return getJSON(STRIDE, '/siri_vehicle_locations/list', { ...liveWindow(now, 10), limit: 10000, siri_routes__ids: ids.join(',') });
}

/** Every bus in the visible area. The tracked lines are picked out of it afterwards. */
function fetchAreaBuses(now) {
  const b = map.getBounds().pad(0.1);
  return getJSON(STRIDE, '/siri_vehicle_locations/list', {
    ...liveWindow(now, 6), limit: 10000,
    lat__greater_or_equal: b.getSouth().toFixed(4), lat__lower_or_equal: b.getNorth().toFixed(4),
    lon__greater_or_equal: b.getWest().toFixed(4), lon__lower_or_equal: b.getEast().toFixed(4),
  });
}

/** Load line number, destination and operator for line refs that are not known yet. */
async function ensureRoutes(rows) {
  const missing = [...new Set(rows.map((r) => r.siri_route__line_ref))].filter((ref) => !routes.has(ref));
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const chunks = [];
  for (let i = 0; i < missing.length; i += 150) chunks.push(missing.slice(i, i + 150));
  await Promise.all(chunks.map(async (chunk) => {
    const found = await getJSON(STRIDE, '/gtfs_routes/list', {
      line_refs: chunk.join(','), date_from: day(Date.now() - 864e5), date_to: day(Date.now()),
      order_by: 'date desc', limit: chunk.length * 2,
    });
    for (const r of found) {
      // Routes with no line number come back as the text "NaN".
      const name = r.route_short_name && r.route_short_name !== 'NaN' ? r.route_short_name : '';
      if (!routes.has(r.line_ref)) routes.set(r.line_ref, { name, dest: destinationOf(r.route_long_name), agency: r.agency_name ?? '', train: r.route_type === '2' });
    }
    for (const ref of chunk) if (!routes.has(ref)) routes.set(ref, { name: '', dest: '', agency: '' });
  }));
}

const trackKey = (row) => `${row.siri_ride__vehicle_ref}|${row.siri_ride__id}`;

/** The buses to draw. Everything that does not belong to the open trip, stop or tracked line stays off the map. */
function visibleBuses() {
  const mode = liveMode();
  if (mode === 'trip') {
    const refs = new Set(tripBusLegs().map((l) => lineRefOf(l.routeId)));
    return buses.filter((b) => refs.has(b.siri_route__line_ref));
  }
  if (mode === 'stop') {
    // Only the buses that are on their way to this stop.
    const deps = stop.board.flatMap((r) => r.deps);
    return buses.filter((b) => deps.some((d) => isSameRide(b, d)));
  }
  if (mode === 'lines') {
    const want = new Set(lines);
    return buses.filter((b) => want.has(routes.get(b.siri_route__line_ref)?.name));
  }
  return [];
}

function describe() {
  const mode = liveMode();
  if (trip && !mode) {
    if (trip.error) return setStatus('err', 'The trip planner is not answering');
    if (!trip.itins) return setStatus('busy', 'Finding routes…');
    return setStatus('idle', trip.itins.length ? 'This option has no bus to follow' : 'No route found');
  }
  if (!mode) {
    if (map.getZoom() < STOP_ZOOM) return setStatus('idle', 'Tap here to zoom in to the stops');
    if (!allStops.length) return stopsFailed ? setStatus('err', 'The stops did not load. Close the app and open it again.') : setStatus('busy', 'Finding stops…');
    return setStatus('idle', 'Tap a stop to see its buses');
  }
  if (mode === 'stop' && stop.error) return setStatus('err', 'The timetable is not answering');
  const shown = visibleBuses();
  if (!shown.length) {
    return setStatus('idle', {
      trip: 'No bus is reporting on these lines yet', stop: 'No bus is reporting for this stop yet', lines: `No line ${lines.join(', ')} buses in view`,
    }[mode]);
  }
  const newest = Math.min(...shown.map((b) => Date.now() - Date.parse(b.recorded_at_time))) / 1000;
  const count = `${shown.length} ${shown.length === 1 ? 'bus' : 'buses'}`;
  const age = `~${Math.max(1, Math.round(newest / 60))} min old`;
  // In a trip the map shows every bus on the lines of the chosen option, not only the one of the trip.
  setStatus(newest > 300 ? 'warn' : 'ok', mode === 'trip' ? `${count} on ${tripBusLegs().length === 1 ? 'this line' : 'these lines'} · ${age}` : `${count}${mode === 'stop' ? ' on the way' : ''} · positions ${age}`);
}

let timer = 0;
let ticket = 0;
async function refresh(auto = false) {
  clearTimeout(timer);
  const my = ++ticket;
  const mode = liveMode();
  syncStops();
  try {
    if (!mode) {
      resetLive();
      fetchOk = true; // nothing to fetch, so nothing is pending
    } else if (mode === 'lines' && map.getZoom() < MIN_ZOOM_FILTERED) {
      resetLive();
      setStatus('idle', `Zoom in to see line ${lines.join(', ')}`);
    } else {
      const now = Date.now();
      const load = { trip: fetchTripBuses, stop: fetchStopBuses, lines: fetchAreaBuses }[mode](now);
      const raw = await (auto ? load : busy(load));
      if (my !== ticket) return;
      const rows = latestPerVehicle(raw, now);
      await ensureRoutes(rows);
      if (my !== ticket) return;
      buses = rows;
      tracks = new Map();
      for (const r of raw) {
        if (r.lat == null) continue;
        if (!tracks.has(trackKey(r))) tracks.set(trackKey(r), []);
        tracks.get(trackKey(r)).push({ lat: r.lat, lon: r.lon, t: Date.parse(r.recorded_at_time) });
      }
      fetchOk = true;
    }
    render();
  } catch (err) {
    if (my !== ticket) return;
    fetchOk = false;
    console.warn('Live data failed', err);
    setStatus('err', navigator.onLine === false ? 'You are offline' : 'Live data is not answering. Trying again…');
    updateLive();
  } finally {
    if (my === ticket && !document.hidden && mode) timer = setTimeout(() => refresh(true), REFRESH_MS);
  }
}

const markers = new Map(); // vehicle ref -> Leaflet marker
function render() {
  const now = Date.now();
  if (stop) {
    // A late bus stays on the board until it is seen moving away from the stop.
    const coming = (dep) => {
      const bus = buses.find((b) => isSameRide(b, dep));
      return !!bus && !hasPassed(tracks.get(trackKey(bus)) ?? [], stop);
    };
    stop.board = stop.times ? stopBoard(stop.times, now, coming) : [];
  }
  const legs = tripBusLegs();
  const keep = new Set();
  for (const b of visibleBuses()) {
    const id = b.siri_ride__vehicle_ref;
    keep.add(id);
    let m = markers.get(id);
    if (!m) {
      const label = h('span');
      const arrow = h('i', { class: 'arrow' });
      const el = h('div', { class: 'bus' }, arrow, label);
      m = L.marker([b.lat, b.lon], { icon: L.divIcon({ className: 'bus-wrap', html: el, iconSize: [0, 0] }), keyboard: false });
      m.parts = { el, label, arrow };
      m.on('click', () => selectBus(id));
      m.addTo(busLayer);
      markers.set(id, m);
    } else {
      m.setLatLng([b.lat, b.lon]);
    }
    const route = routes.get(b.siri_route__line_ref);
    const name = route?.name ?? '';
    const mine = legs.some((l) => isSameRide(b, l));
    const age = (now - Date.parse(b.recorded_at_time)) / 1000;
    const { el, label, arrow } = m.parts;
    if (name) label.textContent = name;
    else if (!label.firstElementChild) label.replaceChildren(icon(route?.train ? 'train' : 'bus', 'small'));
    el.dataset.len = Math.min(name.length, 4);
    el.className = `bus${mine ? ' mine' : ''}${age > STALE_S ? ' stale' : ''}${id === selectedBus ? ' sel' : ''}`;
    arrow.hidden = b.bearing == null;
    arrow.style.setProperty('--b', `${b.bearing ?? 0}deg`);
    m.setZIndexOffset(mine ? 1500 : id === selectedBus ? 1000 : 0);
  }
  for (const [id, m] of markers) {
    if (!keep.has(id)) { m.remove(); markers.delete(id); }
  }
  if (fetchOk) describe();
  if (sheetMode === 'bus' || sheetMode === 'stop') renderSheet();
  updateLive();
  untangleLabels();
}

function selectBus(id) {
  selectedBus = id;
  showSheet('bus');
  render();
}

function focusBus(bus) {
  selectedBus = bus.siri_ride__vehicle_ref;
  if (!wide.matches) $('sheet').classList.add('peek');
  map.flyTo([bus.lat, bus.lon], Math.max(map.getZoom(), 15), { duration: 0.7 });
  render();
}

// ---------- sheet ----------
const sheet = $('sheet');
const sheetBody = $('sheet-body');
let ageEl = null;   // text node of the bus card that shows the position age
let liveEls = [];   // [{ leg, el, text, btn, near }] for the bus legs of the open trip or the lines of the open stop

function syncSheetHeight() {
  const px = sheet.hidden || wide.matches ? 0 : sheet.getBoundingClientRect().height;
  document.documentElement.style.setProperty('--sheet-h', `${Math.round(px)}px`);
  document.body.classList.toggle('sheet-open', !sheet.hidden);
}
new ResizeObserver(syncSheetHeight).observe(sheet);
wide.addEventListener('change', syncSheetHeight);

function showSheet(mode) {
  sheetMode = mode;
  sheet.hidden = false;
  sheet.classList.remove('peek');
  sheet.classList.toggle('trip', mode === 'trip');
  renderSheet();
  sheetBody.scrollTop = 0;
  syncSheetHeight();
}

function closeSheet() {
  const was = sheetMode;
  if (was === 'trip') return clearTrip();
  if (was === 'stop') return clearStop();
  sheetMode = null;
  if (was === 'bus') { selectedBus = null; render(); }
  if (trip) return showSheet('trip');
  if (stop) return showSheet('stop');
  sheet.hidden = true;
  syncSheetHeight();
}
$('sheet-close').addEventListener('click', closeSheet);
$('sheet-grab').addEventListener('click', () => {
  sheet.classList.toggle('peek');
  // The map fits again when the panel is at its new height.
  setTimeout(() => (sheetMode === 'trip' ? fitTrip() : sheetMode === 'stop' && drawRoute(true)), 320);
});

function renderSheet() {
  ageEl = null;
  liveEls = [];
  const build = { bus: busCard, trip: tripList, stop: stopCard, about: aboutCard }[sheetMode];
  sheetBody.replaceChildren(...[build()].flat(Infinity).filter(Boolean));
  updateLive();
}

function busCard() {
  const b = buses.find((x) => x.siri_ride__vehicle_ref === selectedBus);
  if (!b) {
    $('sheet-title').textContent = 'Bus';
    return h('p', { class: 'note', text: 'This bus is no longer reporting a position.' });
  }
  const r = routes.get(b.siri_route__line_ref) ?? {};
  const mine = tripBusLegs().some((l) => isSameRide(b, l));
  const kind = r.train ? 'Train' : 'Bus';
  $('sheet-title').textContent = mine ? 'Your bus' : r.name ? `Line ${r.name}` : kind;
  ageEl = h('div', { class: 'v' });
  const speed = b.velocity > 0 && b.velocity < 150 ? `${Math.round(b.velocity)} km/h` : b.velocity === 0 ? 'Stopped' : '–';
  const only = lines.length === 1 && lines[0] === r.name;
  return [
    h('div', { class: 'bus-card' },
      h('div', { class: `bubble-lg${mine ? ' mine' : ''}` }, r.name || icon(r.train ? 'train' : 'bus')),
      h('div', { style: 'min-width:0' },
        h('div', { class: 'to' }, 'To ', bdi(r.dest || 'unknown')),
        h('div', { class: 'by' }, bdi(r.agency || ''))),
    ),
    h('div', { class: 'kv' },
      h('div', null, h('div', { class: 'k', text: 'Position from' }), ageEl),
      h('div', null, h('div', { class: 'k', text: 'Speed' }), h('div', { class: 'v', text: speed })),
      h('div', null, h('div', { class: 'k', text: 'Route started' }), h('div', { class: 'v', text: hm(b.siri_ride__scheduled_start_time) })),
    ),
    trip && !mine && h('p', { class: 'fine', text: `A different bus of line ${r.name || 'this route'}. It is not the bus of your trip.` }),
    !trip && !stop && r.name && h('button', {
      class: `btn${only ? ' quiet' : ''}`, type: 'button',
      text: only ? `Stop tracking line ${r.name}` : `Track line ${r.name}`,
      onclick: () => { setLines(only ? [] : [r.name]); if (only) closeSheet(); },
    }),
  ];
}

// ---------- stop panel ----------
function dueText(dep, now) {
  if (dep.late) return `Late · ${hm(dep.time)}`;
  const mins = Math.round((dep.time - now) / 60_000);
  return mins <= 0 ? 'Now' : mins < 60 ? `${mins} min` : hm(dep.time);
}

function stopCard() {
  $('sheet-title').textContent = stop.name;
  if (stop.error) {
    return [
      h('p', { class: 'note', text: stop.error }),
      h('button', { class: 'btn', type: 'button', text: 'Try again', onclick: () => refresh() }),
    ];
  }
  if (!stop.times) return [1, 2, 3, 4].map(() => h('div', { class: 'skel short' }));
  if (!stop.board.length) return h('p', { class: 'note', text: 'No more departures from this stop for now.' });
  const now = Date.now();
  const more = (stop.count ?? 0) - new Set(stop.board.map((row) => lineLabel(row.deps[0]))).size;
  return [
    h('p', { class: 'note', text: `${stop.code ? `Stop ${stop.code} · ` : ''}Lines that leave from here` }),
    stop.board.slice(0, 16).map((row) => depRow(row, now)),
    more > 0 && h('p', { class: 'fine', text: `${more} more ${more === 1 ? 'line uses' : 'lines use'} this stop. ${more === 1 ? 'It has' : 'They have'} no departure soon.` }),
    h('p', { class: 'fine', text: 'Times are from the timetable. A green line means the bus reports its position: tap Show to see it on the map.' }),
  ];
}

function depRow(row, now) {
  const [first, ...later] = row.deps;
  const then = later.slice(0, 2).map((d) => dueText(d, now)).join(', ');
  // A headsign is "city_place". The place says more, so it goes first.
  const [city, place] = first.headsign.split('_');
  const open = stop.open?.key === row.key ? stop.open : null;
  return h('div', { class: `dep${open ? ' open' : ''}` },
    h('button', { class: 'dep-top', type: 'button', 'aria-expanded': String(!!open), 'aria-label': `Line ${lineLabel(first)} to ${place || city}. Show its route.`, onclick: () => toggleRoute(row) },
      badge(first),
      h('span', { class: 'dep-to' },
        h('span', { dir: 'auto', text: place || city }),
        place && h('small', { dir: 'auto', text: city })),
      h('span', { class: 'dep-when' },
        h('span', { class: `dep-due${first.late ? ' late' : ''}`, text: dueText(first, now) }),
        then && h('span', { class: 'dep-then', text: `then ${then}` })),
      icon('chevron', 'dep-more')),
    isBusLeg(first) && liveLine(first, stop),
    open && routeInfo(open));
}

/** What a line does after this stop: the places it passes and where it ends. */
function routeInfo(open) {
  if (open.error) return h('div', { class: 'route-info' }, h('span', { class: 'route-sub', text: open.error }));
  if (!open.route) return h('div', { class: 'route-info row' }, h('span', { class: 'spin' }), h('span', { class: 'route-sub', text: 'Loading the route…' }));
  const { marks, stopsLeft, end, arrive } = open.route;
  const count = stopsLeft == null ? '' : `${stopsLeft} ${stopsLeft === 1 ? 'stop' : 'stops'} from here · `;
  return h('div', { class: 'route-info' },
    marks.length > 0 && landmarkChips(marks),
    h('div', { class: 'route-sub' }, `${count}ends ${hm(arrive)} at `, bdi(end.name)),
    wide.matches
      ? h('div', { class: 'route-sub', text: 'The line is on the map now.' })
      : h('button', { class: 'route-go', type: 'button', text: 'Show the line on the map', onclick: () => { sheet.classList.add('peek'); setTimeout(() => drawRoute(true), 320); } }));
}

/** Open or close the route of one line of the stop board. The route is drawn from this stop to its end. */
async function toggleRoute(row) {
  const my = stop;
  if (my.open?.key === row.key) {
    my.open = null;
    drawRoute(false);
    return renderSheet();
  }
  const open = my.open = { key: row.key, route: null, error: null };
  drawRoute(false);
  renderSheet();
  try {
    const leg = (await busy(getJSON(TRANSITOUS, '/v5/trip', { tripId: row.deps[0].tripId }))).legs[0];
    const pts = decodePolyline(leg.legGeometry.points, leg.legGeometry.precision);
    // Keep the part after this stop: from the point of the line that is nearest to it.
    let from = 0;
    let best = Infinity;
    pts.forEach((p, i) => { const d = metres({ lat: p[0], lon: p[1] }, my); if (d < best) { best = d; from = i; } });
    const calls = [leg.from, ...(leg.intermediateStops ?? []), leg.to];
    const here = calls.findIndex((c) => c.stopId === my.id);
    const rest = pts.slice(from);
    open.route = {
      pts: rest, color: modeColor(leg.mode), end: leg.to, arrive: leg.to.scheduledArrival ?? leg.endTime,
      stopsLeft: here < 0 ? null : calls.length - 1 - here,
      marks: landmarksAlong(rest, landmarks, { max: 6 }),
    };
  } catch (err) {
    console.warn('Route failed', err);
    open.error = 'The route is not answering. Try again.';
  }
  if (stop !== my || my.open !== open) return;
  renderSheet(); // first, so the map fit below knows the height of the panel
  drawRoute(true);
}

function drawRoute(fit) {
  routeLayer.clearLayers();
  const route = stop?.open?.route;
  if (!route || route.pts.length < 2) return;
  L.polyline(route.pts, { color: css('--ring'), weight: 10, opacity: 0.9, interactive: false }).addTo(routeLayer);
  L.polyline(route.pts, { color: route.color, weight: 6, interactive: false }).addTo(routeLayer);
  L.circleMarker(route.pts.at(-1), { radius: 6, color: route.color, weight: 3.5, fillColor: css('--solid'), fillOpacity: 1, interactive: false }).addTo(routeLayer);
  route.marks.forEach((m) => landmarkMarker(m).addTo(routeLayer));
  untangleLabels();
  if (fit) fitTo(L.latLngBounds(route.pts));
}

function aboutCard() {
  $('sheet-title').textContent = 'About Babus';
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener', text });
  return h('div', { class: 'about' },
    h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '', width: 44, height: 44 }), 'Babus'),
    h('div', { class: 'p' }, h('div', { class: 'k', text: 'Reading the map' }),
      'A yellow sign is a bus stop, a green sign is a light rail stop, and a red sign is a train station. Turn on "Line numbers" to see the lines of each stop under its sign, the busiest first. Then tap the last row, for example "+4", to see all the lines of the stop and their first and last bus. In a trip, a dashed line is a walk and a solid line is a ride. The bus of your trip has a ring around it.'),
    h('div', { class: 'p' }, h('div', { class: 'k', text: 'Live buses' }),
      'Positions come from the Ministry of Transport through ', link('https://open-bus-map-search.hasadna.org.il/', 'Open Bus'),
      ' by Hasadna. They arrive 2 to 4 minutes late. Each bus shows how old its position is.'),
    h('div', { class: 'p' }, h('div', { class: 'k', text: 'Times and trips' }),
      'Departure times, routes and search come from ', link('https://transitous.org/sources/', 'Transitous'),
      '. Times are from the timetable, not live.'),
    h('div', { class: 'p' }, h('div', { class: 'k', text: 'Stops and landmarks' }),
      'The stops and the line numbers next to them come from the Ministry of Transport timetable, busiest line first. Hospitals, stations, malls and other landmarks come from OpenStreetMap. Both lists are built into the app, so they show at once. The app looks for newer lists one time each day.'),
    h('div', { class: 'p' }, h('div', { class: 'k', text: 'Map' }),
      link('https://openfreemap.org', 'OpenFreeMap'), ', © ', link('https://www.openmaptiles.org', 'OpenMapTiles'), ', data from ', link('https://www.openstreetmap.org/copyright', 'OpenStreetMap'), ' contributors.'),
    h('p', { class: 'fine', text: 'Babus is a personal project. It has no ads and no tracking. Both data services are run by volunteers and can be down.' }),
  );
}

/** Update the texts that change every second: position ages and live states. */
function updateLive() {
  const now = Date.now();
  if (ageEl) {
    const b = buses.find((x) => x.siri_ride__vehicle_ref === selectedBus);
    if (b) ageEl.textContent = `${formatAge((now - Date.parse(b.recorded_at_time)) / 1000)} ago`;
  }
  for (const entry of liveEls) {
    const { leg, el, text, btn, near } = entry;
    const s = fetchOk ? rideStatus(leg, buses, now) : { kind: 'wait' };
    if (entry.last && entry.last !== s.kind) {
      if (s.kind === 'live') haptic('success');
      if (s.kind === 'missing') haptic('warning');
    }
    entry.last = s.kind;
    el.dataset.k = s.kind;
    text.textContent = {
      live: () => `Live${near ? `, ${formatDistance(metres(s.bus, near))} away` : ''}. Seen ${formatAge(s.age)} ago.`,
      'not-started': () => `Starts its route at ${hm(s.start)}. No position yet.`,
      pending: () => 'Just started its route. Waiting for a position.',
      missing: () => 'No live position. This bus may not be running.',
      wait: () => 'Checking the live position…',
    }[s.kind]();
    btn.hidden = s.kind !== 'live';
    // On a stop board, a bus that has not started matters only when it is due soon.
    el.hidden = !!near && s.kind === 'not-started' && leg.time - now > 30 * 60_000;
    btn.onclick = s.bus ? () => { focusBus(s.bus); haptic('select'); } : null;
  }
}
setInterval(updateLive, 1000);

// ---------- line filter ----------
const linesInput = $('lines');
function showLines() {
  $('lines-chip').classList.toggle('on', lines.length > 0);
  $('lines-clear').hidden = !lines.length;
}
function setLines(next) {
  lines = next;
  store.set('babus.lines', lines.join(' '));
  if (document.activeElement !== linesInput) linesInput.value = lines.join(' ');
  showLines();
  resetLive(); // so the status waits for the new answer and does not say "no buses" too early
  if (lines.length && !trip && !stop) setStatus('busy', `Finding line ${lines.join(', ')} buses…`);
  render();
  refresh();
}
linesInput.value = lines.join(' ');
showLines();
linesInput.addEventListener('input', debounce(() => setLines(parseLines(linesInput.value)), 350));
linesInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') linesInput.blur(); });
// The box looks like a button until it has the focus. Then it says what to type.
linesInput.addEventListener('focus', () => { linesInput.placeholder = 'Lines, e.g. 5 18'; });
linesInput.addEventListener('blur', () => { linesInput.placeholder = 'Track a line'; });
$('lines-clear').addEventListener('click', (e) => { e.preventDefault(); linesInput.value = ''; setLines([]); });

// ---------- search ----------
const q = $('q');
const results = $('results');
let searchSeq = 0;
let found = [];

function showResults(list, note) {
  found = list ?? [];
  results.hidden = !list && !note;
  results.replaceChildren(...(note ? [h('li', { class: 'r-empty', text: note })] : found.map((m) => h('li', null,
    h('button', { type: 'button', onclick: () => planTo({ name: m.name, lat: m.lat, lon: m.lon }) },
      h('span', { class: `r-ic${m.kind ? ' known' : ''}` }, icon(m.kind ?? (m.type === 'STOP' ? 'bus' : 'pin'))),
      h('span', { class: 'r-text', dir: /[\u0590-\u06FF]/.test(m.name) ? 'rtl' : 'ltr' },
        h('div', { class: 'r-title', text: m.name }),
        h('div', { class: 'r-sub', text: m.sub ?? placeSubtitle(m) })),
    )))));
}

/** Well-known places from the built-in list: by name, or the nearest of a kind ("hospital", "קניון"). */
function localPlaces(text, c) {
  const latin = /[a-z]/i.test(text);
  return findLandmarks(text, landmarks, c, 3).map((m) => ({
    name: latin && m[5] ? m[5] : m[4], lat: m[0], lon: m[1], kind: m[2],
    sub: `${KIND_NAME[m[2]]} · ${formatDistance(metres(c, { lat: m[0], lon: m[1] }))} ${me ? 'away' : 'from the centre of the map'}`,
  }));
}

const searchBusy = (on) => $('search').classList.toggle('busy', on);
const runSearch = debounce(async () => {
  const text = q.value.trim();
  const my = ++searchSeq;
  if (text.length < 2) { searchBusy(false); return showResults(null); }
  searchBusy(true);
  // The search is biased to about 1 km around you. The exact position is not sent.
  const c = me ?? { lat: map.getCenter().lat, lon: map.getCenter().lng };
  // The built-in places need no network, so they show at once.
  const local = localPlaces(text, c);
  if (local.length) showResults(local);
  try {
    const list = await getJSON(TRANSITOUS, '/v1/geocode', { text, place: `${c.lat.toFixed(2)},${c.lon.toFixed(2)}` });
    if (my !== searchSeq) return;
    const known = new Set(local.map((m) => m.name));
    const all = [...local, ...list.filter((m) => (!m.country || m.country === 'IL') && !known.has(m.name))].slice(0, 6);
    showResults(all, all.length ? null : 'No places found');
  } catch (err) {
    console.warn('Search failed', err);
    if (my === searchSeq && !local.length) showResults(null, 'Search is not answering. Try again.');
  } finally {
    if (my === searchSeq) searchBusy(false);
  }
}, 280);

q.addEventListener('input', () => { $('q-clear').hidden = !q.value; searchBusy(q.value.trim().length >= 2); runSearch(); });
$('search').addEventListener('submit', (e) => {
  e.preventDefault();
  if (found[0]) planTo({ name: found[0].name, lat: found[0].lat, lon: found[0].lon });
});
$('q-clear').addEventListener('click', () => {
  q.value = '';
  $('q-clear').hidden = true;
  searchSeq++;
  searchBusy(false);
  showResults(null);
  if (trip) clearTrip(); else q.focus();
});

// ---------- trip planner ----------
const modeColor = (mode) => css(mode === 'TRAM' ? '--tram' : /RAIL|SUBWAY|METRO/.test(mode) ? '--rail' : '--accent');
const modeIcon = (mode) => (mode === 'WALK' ? 'walk' : mode === 'BUS' || mode === 'COACH' ? 'bus' : mode === 'TRAM' ? 'tram' : 'train');
const lineLabel = (leg) => {
  const name = leg.displayName || leg.routeShortName || '';
  return name.length <= 6 ? name : isBusLeg(leg) ? name.slice(0, 6) : 'Train';
};
const badge = (leg) => h('span', { class: 'badge', style: `--c:${modeColor(leg.mode)}` }, icon(modeIcon(leg.mode)), bdi(lineLabel(leg)));
const shownLegs = (it) => it.legs.filter((l) => l.mode !== 'WALK' || l.duration >= 60);

async function planTo(dest) {
  searchSeq++;
  searchBusy(false);
  haptic('select');
  showResults(null);
  q.value = dest.name;
  q.blur();
  $('q-clear').hidden = false;
  const from = me ?? { lat: map.getCenter().lat, lon: map.getCenter().lng };
  if (!trip) viewBefore = { c: map.getCenter(), z: stop ? Math.max(zoomBefore, 16) : map.getZoom() };
  const my = trip = { dest, from, fromIsMe: !!me, itins: null, keys: [], tags: [], sel: 0, error: null };
  stop = null;
  stopPin.remove();
  routeLayer.clearLayers();
  selectedBus = null;
  $('chips').hidden = true;
  showSheet('trip');
  drawTrip(false);
  refresh(); // clears the map: no stops and no buses while a trip is open
  try {
    const data = await busy(getJSON(TRANSITOUS, '/v5/plan', {
      fromPlace: `${from.lat.toFixed(6)},${from.lon.toFixed(6)}`,
      toPlace: `${dest.lat.toFixed(6)},${dest.lon.toFixed(6)}`,
      numItineraries: 6, detailedTransfers: true, // true: a walk between two stops comes with its path and its distance
    }));
    if (trip !== my) return;
    // Offer a walk of up to 30 minutes too. The option that arrives first is on top, and it is the chosen one.
    const walk = (data.direct ?? []).find((d) => d.duration <= 1800);
    const itins = trip.itins = [...(walk ? [walk] : []), ...(data.itineraries ?? [])]
      .sort((a, b) => Date.parse(a.endTime) - Date.parse(b.endTime) || a.duration - b.duration);
    trip.keys = itins.map(routeKey);
    // Small labels that help to choose: who arrives first, and who walks least (if that saves 2 minutes of walking or more).
    const walks = itins.map((it) => tripParts(it).walk);
    const least = walks.indexOf(Math.min(...walks));
    trip.tags = itins.map((_, i) => [
      itins.length > 1 && i === 0 && 'Arrives first',
      i === least && walks[0] - walks[i] >= 120 && 'Least walking',
    ].filter(Boolean));
  } catch (err) {
    if (trip !== my) return;
    console.warn('Plan failed', err);
    trip.error = 'The trip planner is not answering.';
  }
  renderSheet();
  syncSheetHeight();
  drawTrip(true);
  render();
  refresh();
}

/** Choose one of the route options, from its card in the list or from its label or line on the map. */
function selectItin(i, fromMap = false) {
  trip.sel = i;
  selectedBus = null;
  resetLive();
  renderSheet();
  syncSheetHeight();
  drawTrip(false); // the map stays where it is if the option fits in it, so the options are easy to compare
  render();
  refresh();
  if (fromMap) sheetBody.querySelector('.itin.sel')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

let viewBefore = null;   // centre and zoom of the map before a trip opened
function clearTrip() {
  // The trip can leave the map far out. Go back to where the user was.
  if (viewBefore) map.flyTo(viewBefore.c, viewBefore.z, { duration: 0.5 });
  viewBefore = null;
  trip = null;
  selectedBus = null;
  resetLive();
  tripLayer.clearLayers();
  q.value = '';
  $('q-clear').hidden = true;
  $('chips').hidden = false;
  sheetMode = null;
  sheet.hidden = true;
  syncSheetHeight();
  render();
  refresh();
}

let tripBounds = null;
/** Draw every route option. The chosen one is in full colour, the others are faded and can be tapped. */
function drawTrip(fit) {
  tripLayer.clearLayers();
  tripBounds = null;
  optLabels = [];
  if (!trip) return;
  const { dest } = trip;
  L.marker([dest.lat, dest.lon], {
    icon: L.divIcon({ className: 'pin-wrap', html: `<div class="pin">${PIN}</div>`, iconSize: [0, 0] }),
    interactive: false, keyboard: false, zIndexOffset: 900,
  }).addTo(tripLayer);
  // Without a location, the trip starts at the centre of the map. A dot shows where that was.
  if (!trip.fromIsMe) {
    L.circleMarker([trip.from.lat, trip.from.lon], { radius: 5, color: css('--walk'), weight: 3, fillColor: css('--solid'), fillOpacity: 1, interactive: false }).addTo(tripLayer);
    L.marker([trip.from.lat, trip.from.lon], { icon: L.divIcon({ className: 'lbl-wrap', html: '<div class="mark-pin start"><span>Start</span></div>', iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: -200 }).addTo(tripLayer);
  }
  const itins = trip.itins ?? [];
  if (!itins.length) {
    // No route to draw: show at least where the place is.
    if (fit) map.flyTo([dest.lat, dest.lon], Math.max(map.getZoom(), 15), { duration: 0.7 });
    return;
  }
  const paths = itins.map((it) => it.legs.map((leg) => ({ leg, pts: decodePolyline(leg.legGeometry.points, leg.legGeometry.precision) })));
  // A later departure of the same route runs on the same streets, so each route is drawn once.
  const shown = new Map(); // route key -> option drawn for it
  itins.forEach((_, i) => { if (i === trip.sel || !shown.has(trip.keys[i])) shown.set(trip.keys[i], i); });
  const order = [...shown.values()].sort((a, b) => (a === trip.sel) - (b === trip.sel)); // chosen one last, on top
  for (const i of order) drawOption(paths[i], i);
  const rideOf = (segs) => {
    const ride = segs.filter((s) => s.leg.mode !== 'WALK').flatMap((s) => s.pts);
    return ride.length ? ride : segs.flatMap((s) => s.pts);
  };
  labelSpots(order.map((i) => rideOf(paths[i]))).forEach((at, n) => at && optionLabel(order[n], at));
  untangleLabels();
  // The view frames the chosen option and the options that are about as fast. A long detour may run off the screen.
  const quick = Math.min(...itins.map((it) => it.duration)) * 1.5;
  const boundsOf = (list) => L.latLngBounds(list.flat().flatMap((s) => s.pts)).extend([dest.lat, dest.lon]);
  tripBounds = boundsOf(paths.filter((_, i) => i === trip.sel || itins[i].duration <= quick));
  if (fit || !inView(boundsOf([paths[trip.sel]]))) fitTrip();
}

function drawOption(segs, i) {
  const sel = i === trip.sel;
  const line = (pts, opts) => L.polyline(pts, { interactive: false, ...opts }).addTo(tripLayer);
  for (const { leg, pts } of segs) {
    const walk = leg.mode === 'WALK';
    const color = walk ? css('--walk') : modeColor(leg.mode);
    // Walking is a dashed line. A ride is a solid line.
    const dash = walk ? { dashArray: sel ? '7 8' : '5 8', lineCap: 'butt' } : {};
    if (!sel) { line(pts, { color, weight: walk ? 4 : 5, opacity: 0.42, ...dash }); continue; }
    line(pts, { color: css('--ring'), weight: walk ? 9 : 10, opacity: 0.9 });
    line(pts, { color, weight: walk ? 5 : 6, ...dash });
    if (walk) continue;
    landmarksAlong(pts, landmarks).forEach((m) => landmarkMarker(m).addTo(tripLayer));
    for (const end of [leg.from, leg.to]) {
      L.circleMarker([end.lat, end.lon], { radius: 6, color, weight: 3.5, fillColor: css('--solid'), fillOpacity: 1, interactive: false }).addTo(tripLayer);
    }
  }
  // A wide invisible line makes a faded route easy to tap.
  if (!sel) line(segs.flatMap((s) => s.pts), { opacity: 0, weight: 28, interactive: true, bubblingMouseEvents: false }).on('click', () => { haptic('tap'); selectItin(i, true); });
}

/** Label on the map for one route option: its lines, how long it takes, and its times. */
function optionLabel(i, at) {
  const it = trip.itins[i];
  const sel = i === trip.sel;
  const rides = it.legs.filter((l) => l.mode !== 'WALK');
  const el = h('button', { class: `opt${sel ? ' sel' : ''}`, type: 'button', 'aria-pressed': String(sel) },
    h('span', { class: 'opt-top' },
      rides.length ? h('b', null, rides.map((l, n) => [n > 0 && ' › ', bdi(lineLabel(l))])) : icon('walk', 'small'),
      formatDuration(clockSpan(it.startTime, it.endTime))),
    h('span', { class: 'opt-sub', text: `${hm(it.startTime)} – ${hm(it.endTime)}` }));
  L.marker(at, { icon: L.divIcon({ className: 'opt-wrap', html: el, iconSize: [0, 0] }), keyboard: false, zIndexOffset: sel ? 1400 : 1200 })
    .on('click', () => selectItin(i, true)).addTo(tripLayer);
  optLabels[sel ? 'unshift' : 'push'](el); // the chosen option gets the first pick of a place
}

/** Each label takes the first place near its line that covers nothing. Runs again when the map or the buses move. */
const LABEL_SPOTS = ['', 'below', 'to-right', 'to-left', 'below to-right', 'below to-left'];
function untangleLabels() {
  // Labels also keep clear of the destination pin, the buses, and the controls over the map.
  // A bus glides to its place, so its box comes from the map.
  const taken = [...document.querySelectorAll('.pin, .stop-pin, #search, #status, #locate, #sheet:not([hidden])')].map((el) => el.getBoundingClientRect());
  const box = map.getContainer().getBoundingClientRect();
  for (const m of markers.values()) {
    const p = map.latLngToContainerPoint(m.getLatLng());
    taken.push({ left: box.left + p.x - 20, right: box.left + p.x + 20, top: box.top + p.y - 20, bottom: box.top + p.y + 20 });
  }
  const free = (el) => {
    const a = el.getBoundingClientRect();
    if (a.left < box.left + 6 || a.right > box.right - 6) return false; // cut off by the edge of the screen
    return !taken.some((b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
  };
  for (const el of optLabels) {
    const sel = el.classList.contains('sel');
    el.hidden = false;
    const placed = LABEL_SPOTS.some((spot) => { el.className = `opt${sel ? ' sel' : ''} ${spot}`; return free(el); });
    // A label with no free place hides until the next zoom. Its line and its card still choose the option.
    if (!placed) { el.className = `opt${sel ? ' sel' : ''}`; el.hidden = !sel; }
    if (!el.hidden) taken.push(el.getBoundingClientRect());
  }
  // A landmark name shows only where it covers nothing.
  for (const el of document.querySelectorAll('.mark-pin')) {
    el.hidden = false;
    el.hidden = !free(el);
    if (!el.hidden) taken.push(el.getBoundingClientRect());
  }
}
map.on('zoomend moveend', untangleLabels);

function fitTrip() {
  if (tripBounds && trip) fitTo(tripBounds);
}

/** The part of the map that the panel and the search box leave free, as Leaflet paddings. */
function freePart() {
  const size = map.getSize();
  const sheetPx = sheet.hidden ? 0 : sheet.getBoundingClientRect().height;
  return wide.matches
    ? { paddingTopLeft: [Math.min(430, size.x * 0.5), 40], paddingBottomRight: [40, 96] }
    // Top: the search box, and the row of chips when it shows. Bottom: the panel, and the status pill above it (84).
    : { paddingTopLeft: [36, $('chips').hidden ? 96 : 144], paddingBottomRight: [36, Math.min(sheetPx + 84, size.y * 0.66)] };
}

function fitTo(bounds) {
  map.flyToBounds(bounds, { ...freePart(), maxZoom: 16, duration: 0.7 });
}

/** True when an area shows in the free part of the map (with 24 px to spare around it). */
function inView(bounds) {
  const { paddingTopLeft: [left, top], paddingBottomRight: [right, bottom] } = freePart();
  const size = map.getSize();
  return L.latLngBounds(map.containerPointToLatLng([left - 24, top - 24]), map.containerPointToLatLng([size.x - right + 24, size.y - bottom + 24])).contains(bounds);
}

function tripList() {
  $('sheet-title').textContent = trip.dest.name;
  if (trip.error) {
    return [
      h('p', { class: 'note', text: trip.error }),
      h('button', { class: 'btn', type: 'button', text: 'Try again', onclick: () => planTo(trip.dest) }),
    ];
  }
  if (!trip.itins) return [1, 2, 3].map(() => h('div', { class: 'skel' }));
  if (!trip.itins.length) return h('p', { class: 'note', text: 'No route found now. Try a stop near the place, or try later.' });
  return [
    h('p', { class: 'note' },
      !trip.fromIsMe && 'From the centre of the map, because your location is off. ',
      trip.itins.length > 1 && `${trip.itins.length} options, the earliest arrival first. Tap a card, or a route on the map, to choose.`),
    trip.itins.map(itinCard),
    h('p', { class: 'fine', text: 'Times are from the timetable. The map shows every bus that is now on the lines of the chosen option. The bus of your trip has a ring around it.' }),
  ];
}

function itinCard(it, i) {
  const sel = i === trip.sel;
  const legs = shownLegs(it);
  const transit = legs.filter((l) => l.mode !== 'WALK');
  const mins = Math.round((Date.parse(it.startTime) - Date.now()) / 60_000);
  const leaves = mins <= 0 ? 'Leave now' : mins < 60 ? `Leave in ${mins} min` : `Leave at ${hm(it.startTime)}`;
  // Each arrow stays with the leg after it, so a new row never ends with a lone arrow.
  const chips = legs.map((leg, n) => h('span', { class: 'leg' },
    n > 0 && icon('chevron', 'sep'),
    leg.mode === 'WALK'
      ? h('span', { class: 'leg-walk' }, icon('walk'), `${Math.round(leg.duration / 60)}`)
      : badge(leg)));
  // How the time splits up, to compare options: less walking in the rain, or less waiting.
  const p = tripParts(it);
  const span = (sec) => (sec < 30 ? '0 min' : formatDuration(sec));
  const part = (ic, value, label) => h('div', null, h('div', { class: 'part-v', text: value }), h('div', { class: 'part-k' }, icon(ic, 'small'), label));
  return h('div', { class: `itin${sel ? ' sel' : ''}` },
    h('button', { class: 'itin-main', type: 'button', 'aria-expanded': String(sel), onclick: () => selectItin(i) },
      trip.tags[i]?.length > 0 && h('div', { class: 'tags' }, trip.tags[i].map((t) => h('span', { class: 'tag', text: t }))),
      h('div', { class: 'itin-top' },
        h('span', { class: 'itin-time', text: `${hm(it.startTime)} – ${hm(it.endTime)}` }),
        h('span', { class: 'itin-dur', text: formatDuration(clockSpan(it.startTime, it.endTime)) })),
      h('div', { class: 'legs' }, chips),
      h('div', { class: `parts${transit.length ? '' : ' one'}` },
        part('walk', span(p.walk), p.walkMetres >= 10 ? `walk · ${formatDistance(p.walkMetres)}` : 'walk'),
        transit.length > 0 && part('wait', span(p.wait), 'wait'),
        transit.length > 0 && part(transit.some(isBusLeg) ? 'bus' : 'train', span(p.ride), 'ride')),
      h('div', { class: 'itin-sub' },
        h('span', { class: 'leaves', text: leaves }),
        h('span', { class: 'from', dir: 'auto', text: transit[0] ? transit[0].from.name : 'Walk all the way' })),
    ),
    sel && steps(it, legs),
  );
}

function steps(it, legs) {
  const step = (time, cls, color, ...main) => h('div', { class: `step ${cls}`, style: color ? `--c:${color}` : null },
    h('div', { class: 'step-time', text: time }), h('div', { class: 'step-rail' }), h('div', { class: 'step-main' }, main));
  const rows = legs.flatMap((leg) => {
    if (leg.mode === 'WALK') {
      const to = leg.to.name === 'END' ? trip.dest.name : leg.to.name;
      const metres = leg.distance ? `${Math.max(10, Math.round(leg.distance / 10) * 10)} m to ` : 'To ';
      return step(hm(leg.startTime), 'walk', null,
        h('div', { class: 'step-title', text: `Walk ${formatDuration(leg.duration)}` }),
        h('div', { class: 'step-sub' }, metres, bdi(to)));
    }
    const stops = (leg.intermediateStops?.length ?? 0) + 1;
    const marks = landmarksAlong(decodePolyline(leg.legGeometry.points, leg.legGeometry.precision), landmarks, { max: Math.min(4, stops) });
    // The time at the stop before the bus comes is a step too, when it is 2 minutes or more.
    const before = it.legs[it.legs.indexOf(leg) - 1];
    const waitFrom = before ? before.endTime : it.startTime;
    const wait = clockSpan(waitFrom, leg.startTime);
    return [wait >= 120 && step(hm(waitFrom), 'walk', null,
      h('div', { class: 'step-title', text: `Wait ${formatDuration(wait)}` }),
      h('div', { class: 'step-sub' }, 'At ', bdi(leg.from.name))),
    step(hm(leg.startTime), '', modeColor(leg.mode),
      h('div', { class: 'step-title' }, badge(leg), ' ', bdi((leg.headsign ?? '').replace('_', ', '))),
      h('div', { class: 'step-sub' }, 'Board at ', bdi(leg.from.name)),
      h('div', { class: 'step-sub' }, `${stops} ${stops === 1 ? 'stop' : 'stops'} · ${formatDuration(leg.duration)} · get off ${hm(leg.endTime)} at `, bdi(leg.to.name)),
      marks.length > 0 && landmarkChips(marks),
      isBusLeg(leg) ? liveLine(leg) : h('div', { class: 'live' }, h('span', { text: 'No live position for rail lines.' })))];
  });
  rows.push(step(hm(it.endTime), 'end', null, h('div', { class: 'step-title' }, 'Arrive at ', bdi(trip.dest.name))));
  return h('div', { class: 'steps' }, rows.filter(Boolean));
}

/** Live state of the bus of one leg. `near` adds the distance from that place (the open stop). */
function liveLine(leg, near = null) {
  const text = h('span');
  const btn = h('button', { type: 'button', text: 'Show', hidden: true });
  const el = h('div', { class: 'live' }, text, btn);
  liveEls.push({ leg, el, text, btn, near });
  return el;
}

// ---------- wiring ----------
const refreshSoon = debounce(() => refresh(), 400);
const syncStopsSoon = debounce(syncStops, 300);
map.on('moveend', () => {
  store.set('babus.view', { c: [map.getCenter().lat, map.getCenter().lng], z: map.getZoom() });
  // Only tracked lines depend on the visible area. A trip or a stop keeps its own buses.
  if (liveMode() === 'lines') refreshSoon(); else syncStopsSoon();
});
map.on('click', () => {
  showResults(null);
  closeLines();
  if (sheetMode === 'bus') closeSheet();
  // A tap on the map makes room for the map. It does not close the stop: the X does that.
  else if (sheetMode === 'stop' && !wide.matches) sheet.classList.add('peek');
});
document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : refresh()));
addEventListener('online', () => refresh());

loadData('data/stops.json', (rows) => { allStops = rows; stopsArea = null; syncStops(); })
  .catch((err) => { console.warn('The stops did not load', err); stopsFailed = !allStops.length; describe(); });
loadData('data/landmarks.json', (marks) => { landmarks = marks; }).catch((err) => console.warn('No landmarks', err));
// Data that an older version of the app kept is of no use now.
globalThis.caches?.keys().then((names) => names.filter((n) => n.startsWith('babus-data-') && n !== DATA_CACHE).forEach((n) => caches.delete(n)));

refresh();
