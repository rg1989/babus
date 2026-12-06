/* global L, maplibregl */
import {
  latestPerVehicle, destinationOf, formatAge, formatDuration, decodePolyline,
  parseLines, lineRefOf, isSameRide, rideStatus, strideWindow, placeSubtitle,
} from './lib.js';

const STRIDE = 'https://open-bus-stride-api.hasadna.org.il';
const TRANSITOUS = 'https://api.transitous.org/api';
const REFRESH_MS = 30_000;
// ponytail: buses are fetched for the visible area only, so wide views are blocked.
// If you need a whole city at once, add a server-side filter by line (siri_routes__ids).
const MIN_ZOOM = 13;
const MIN_ZOOM_FILTERED = 11;
const STALE_S = 240;
const TEL_AVIV = [32.0853, 34.7818];
const ISRAEL = L.latLngBounds([28.5, 32.5], [34.5, 37.5]);

const ICONS = {
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.7-3.7"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  bus: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 18v2.5M16 18v2.5M8.5 14.6h.01M15.5 14.6h.01"/></svg>',
  train: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="14" rx="4"/><path d="M5 10h14M9 17l-2 4M15 17l2 4M9.5 13.6h.01M14.5 13.6h.01"/></svg>',
  walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4.5" r="1.6"/><path d="m9 21 2.2-6.2L9.5 12l.9-4.2 3 .7 1.4 2.7 2.7 1M10.4 7.8 7.5 9.6l-.5 3M13 15l2 2.2.6 3.8"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.3-7-11.2a7 7 0 0 1 14 0C19 14.7 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.4"/></svg>',
  locate: '<svg viewBox="0 0 24 24"><path d="M3 11 21 3l-8 18-2.2-7.8z"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.8h.01"/></svg>',
  chevron: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
};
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
let trip = null;          // { dest, from, fromIsMe, itins, sel, error }
let selectedBus = null;   // vehicle ref
let sheetMode = null;     // 'trip' | 'bus' | 'about'
const routes = new Map(); // line_ref -> { name, dest, agency, train }

const isBusLeg = (leg) => (leg.mode === 'BUS' || leg.mode === 'COACH') && lineRefOf(leg.routeId) != null;
const tripBusLegs = () => (trip?.itins?.[trip.sel]?.legs ?? []).filter(isBusLeg);
const wide = matchMedia('(min-width: 760px)');

// ---------- map ----------
const view = store.get('babus.view');
const mapEl = $('map');
const map = L.map(mapEl, { zoomControl: false, zoomSnap: 0, minZoom: 8, maxZoom: 19, maxBounds: ISRAEL, maxBoundsViscosity: 0.8 })
  .setView(view?.c ?? TEL_AVIV, view?.z ?? 15);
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
dark.addEventListener('change', () => { base.getMaplibreMap().setStyle(styleUrl()); syncThemeColor(); if (trip) drawTrip(false); });

const tripLayer = L.layerGroup().addTo(map);
const busLayer = L.layerGroup().addTo(map);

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
  if (first && !userMoved && !trip && ISRAEL.contains([lat, lon])) map.setView([lat, lon], Math.max(map.getZoom(), 16));
}

const GEO = { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 };
if ('geolocation' in navigator) navigator.geolocation.watchPosition(onPosition, () => {}, GEO);

$('locate').addEventListener('click', () => {
  const go = () => map.flyTo([me.lat, me.lon], Math.max(map.getZoom(), 16), { duration: 0.6 });
  if (me) return go();
  if (!('geolocation' in navigator)) return flash('This browser has no location service');
  navigator.geolocation.getCurrentPosition(
    (pos) => { onPosition(pos); go(); },
    () => { haptic('warning'); flash('Location is off. Allow it in the browser settings.'); },
    GEO,
  );
});

// ---------- status pill ----------
const statusEl = $('status');
let lastStatus = ['busy', 'Finding buses…'];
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
statusEl.addEventListener('click', () => showSheet('about'));

// ---------- live buses ----------
async function fetchBuses(now) {
  const legs = tripBusLegs();
  // One route is a small query, so trip mode looks further back and keeps a bus that reports late.
  const { from, to } = strideWindow(now, legs.length ? 12 : 6);
  const win = { recorded_at_time_from: from, recorded_at_time_to: to, order_by: 'recorded_at_time desc' };
  if (legs.length) {
    // Trip mode: every bus on the routes of the trip, anywhere in the country.
    const refs = [...new Set(legs.map((l) => lineRefOf(l.routeId)))];
    const lists = await Promise.all(refs.map((ref) => getJSON(STRIDE, '/siri_vehicle_locations/list', { ...win, limit: 1000, siri_routes__line_ref: ref })));
    return lists.flat();
  }
  const b = map.getBounds().pad(0.1);
  return getJSON(STRIDE, '/siri_vehicle_locations/list', {
    ...win, limit: 10000,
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

function visibleBuses() {
  const legs = tripBusLegs();
  if (legs.length) {
    // Also hides other lines at once while the first trip query is still on its way.
    const refs = new Set(legs.map((l) => lineRefOf(l.routeId)));
    return buses.filter((b) => refs.has(b.siri_route__line_ref));
  }
  if (!lines.length) return buses;
  const want = new Set(lines);
  return buses.filter((b) => want.has(routes.get(b.siri_route__line_ref)?.name));
}

function describe() {
  const shown = visibleBuses();
  if (!shown.length) {
    const what = tripBusLegs().length ? 'No buses reporting on this route'
      : lines.length ? `No ${lines.join(', ')} buses in view` : 'No buses reporting here now';
    return setStatus('idle', what);
  }
  const newest = Math.min(...shown.map((b) => Date.now() - Date.parse(b.recorded_at_time))) / 1000;
  const count = `${shown.length} ${shown.length === 1 ? 'bus' : 'buses'}`;
  setStatus(newest > 300 ? 'warn' : 'ok', `${count} · positions ~${Math.max(1, Math.round(newest / 60))} min old`);
}

let timer = 0;
let ticket = 0;
async function refresh(auto = false) {
  clearTimeout(timer);
  const my = ++ticket;
  try {
    if (!tripBusLegs().length && map.getZoom() < (lines.length ? MIN_ZOOM_FILTERED : MIN_ZOOM)) {
      buses = [];
      fetchOk = false;
      setStatus('idle', 'Zoom in to see live buses');
    } else {
      const now = Date.now();
      const rows = latestPerVehicle(await (auto ? fetchBuses(now) : busy(fetchBuses(now))), now);
      if (my !== ticket) return;
      await ensureRoutes(rows);
      if (my !== ticket) return;
      buses = rows;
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
    if (my === ticket && !document.hidden) timer = setTimeout(() => refresh(true), REFRESH_MS);
  }
}

const markers = new Map(); // vehicle ref -> Leaflet marker
function render() {
  const now = Date.now();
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
  if (sheetMode === 'bus') renderSheet();
  updateLive();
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
let liveEls = [];   // [{ leg, el, text, btn }] for the bus legs of the open trip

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
  sheetMode = null;
  if (was === 'bus') { selectedBus = null; render(); }
  if (trip) return showSheet('trip');
  sheet.hidden = true;
  syncSheetHeight();
}
$('sheet-close').addEventListener('click', closeSheet);
$('sheet-grab').addEventListener('click', () => {
  sheet.classList.toggle('peek');
  if (sheetMode === 'trip') setTimeout(fitTrip, 320);
});

function renderSheet() {
  ageEl = null;
  liveEls = [];
  const build = { bus: busCard, trip: tripList, about: aboutCard }[sheetMode];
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
    !trip && r.name && h('button', {
      class: `btn${only ? ' quiet' : ''}`, type: 'button',
      text: only ? 'Show all lines' : `Show only line ${r.name}`,
      onclick: () => setLines(only ? [] : [r.name]),
    }),
  ];
}

function aboutCard() {
  $('sheet-title').textContent = 'About the data';
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener', text });
  return h('div', { class: 'about' },
    h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '', width: 44, height: 44 }), 'Babus'),
    h('div', { class: 'p' }, h('div', { class: 'k', text: 'Live buses' }),
      'Positions come from the Ministry of Transport through ', link('https://open-bus-map-search.hasadna.org.il/', 'Open Bus'),
      ' by Hasadna. They arrive 2 to 4 minutes late. Each bus shows how old its position is.'),
    h('div', { class: 'p' }, h('div', { class: 'k', text: 'Trips and search' }),
      'Routes come from ', link('https://transitous.org/sources/', 'Transitous'),
      '. Times are from the timetable, not live.'),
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
    const { leg, el, text, btn } = entry;
    const s = fetchOk ? rideStatus(leg, buses, now) : { kind: 'wait' };
    if (entry.last && entry.last !== s.kind) {
      if (s.kind === 'live') haptic('success');
      if (s.kind === 'missing') haptic('warning');
    }
    entry.last = s.kind;
    el.dataset.k = s.kind;
    text.textContent = {
      live: () => `Live. Seen ${formatAge(s.age)} ago.`,
      'not-started': () => `Starts its route at ${hm(s.start)}. No position yet.`,
      pending: () => 'Just started its route. Waiting for a position.',
      missing: () => 'No live position. This bus may not be running.',
      wait: () => 'Checking the live position…',
    }[s.kind]();
    btn.hidden = s.kind !== 'live';
    btn.onclick = s.bus ? () => { focusBus(s.bus); haptic('select'); } : null;
  }
}
setInterval(updateLive, 1000);

// ---------- line filter ----------
const linesInput = $('lines');
function setLines(next) {
  lines = next;
  store.set('babus.lines', lines.join(' '));
  if (document.activeElement !== linesInput) linesInput.value = lines.join(' ');
  $('lines-chip').classList.toggle('on', lines.length > 0);
  render();
  refresh();
}
linesInput.value = lines.join(' ');
$('lines-chip').classList.toggle('on', lines.length > 0);
linesInput.addEventListener('input', debounce(() => setLines(parseLines(linesInput.value)), 350));
linesInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') linesInput.blur(); });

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
      h('span', { class: 'r-ic' }, icon(m.type === 'STOP' ? 'bus' : 'pin')),
      h('span', { class: 'r-text', dir: /[\u0590-\u06FF]/.test(m.name) ? 'rtl' : 'ltr' },
        h('div', { class: 'r-title', text: m.name }),
        h('div', { class: 'r-sub', text: placeSubtitle(m) })),
    )))));
}

const searchBusy = (on) => $('search').classList.toggle('busy', on);
const runSearch = debounce(async () => {
  const text = q.value.trim();
  const my = ++searchSeq;
  if (text.length < 2) { searchBusy(false); return showResults(null); }
  searchBusy(true);
  // The search is biased to about 1 km around you. The exact position is not sent.
  const c = me ?? { lat: map.getCenter().lat, lon: map.getCenter().lng };
  try {
    const list = await getJSON(TRANSITOUS, '/v1/geocode', { text, place: `${c.lat.toFixed(2)},${c.lon.toFixed(2)}` });
    if (my !== searchSeq) return;
    const inIsrael = list.filter((m) => !m.country || m.country === 'IL').slice(0, 7);
    showResults(inIsrael, inIsrael.length ? null : 'No places found');
  } catch (err) {
    console.warn('Search failed', err);
    if (my === searchSeq) showResults(null, 'Search is not answering. Try again.');
  } finally {
    if (my === searchSeq) searchBusy(false);
  }
}, 280);

q.addEventListener('input', () => { $('q-clear').hidden = !q.value; runSearch(); });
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
const modeIcon = (mode) => (mode === 'WALK' ? 'walk' : mode === 'BUS' || mode === 'COACH' ? 'bus' : 'train');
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
  const my = trip = { dest, from, fromIsMe: !!me, itins: null, sel: 0, error: null };
  selectedBus = null;
  $('lines-chip').hidden = true;
  showSheet('trip');
  drawTrip(false);
  try {
    const data = await busy(getJSON(TRANSITOUS, '/v5/plan', {
      fromPlace: `${from.lat.toFixed(6)},${from.lon.toFixed(6)}`,
      toPlace: `${dest.lat.toFixed(6)},${dest.lon.toFixed(6)}`,
      numItineraries: 5, detailedTransfers: false,
    }));
    if (trip !== my) return;
    // Offer a walk of up to 30 minutes. A short walk goes first, a long one goes last.
    const walk = (data.direct ?? []).find((d) => d.duration <= 1800);
    const rides = data.itineraries ?? [];
    trip.itins = !walk ? rides : walk.duration <= 720 ? [walk, ...rides] : [...rides, walk];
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

function selectItin(i) {
  trip.sel = i;
  selectedBus = null;
  renderSheet();
  syncSheetHeight();
  drawTrip(true);
  render();
  refresh();
}

function clearTrip() {
  trip = null;
  selectedBus = null;
  tripLayer.clearLayers();
  q.value = '';
  $('q-clear').hidden = true;
  $('lines-chip').hidden = false;
  sheetMode = null;
  sheet.hidden = true;
  syncSheetHeight();
  render();
  refresh();
}

let tripBounds = null;
function drawTrip(fit) {
  tripLayer.clearLayers();
  tripBounds = null;
  if (!trip) return;
  const { dest } = trip;
  L.marker([dest.lat, dest.lon], {
    icon: L.divIcon({ className: 'pin-wrap', html: `<div class="pin">${PIN}</div>`, iconSize: [0, 0] }),
    interactive: false, keyboard: false, zIndexOffset: 900,
  }).addTo(tripLayer);
  const it = trip.itins?.[trip.sel];
  if (!it) return;
  const all = [];
  for (const leg of it.legs) {
    const pts = decodePolyline(leg.legGeometry.points, leg.legGeometry.precision);
    all.push(...pts);
    if (leg.mode === 'WALK') {
      L.polyline(pts, { color: css('--walk'), weight: 5, dashArray: '1 10', lineCap: 'round', interactive: false }).addTo(tripLayer);
      continue;
    }
    const color = modeColor(leg.mode);
    L.polyline(pts, { color: css('--ring'), weight: 10, opacity: 0.9, interactive: false }).addTo(tripLayer);
    L.polyline(pts, { color, weight: 6, interactive: false }).addTo(tripLayer);
    for (const stop of [leg.from, leg.to]) {
      L.circleMarker([stop.lat, stop.lon], { radius: 6, color, weight: 3.5, fillColor: css('--solid'), fillOpacity: 1, interactive: false }).addTo(tripLayer);
    }
  }
  if (all.length) tripBounds = L.latLngBounds(all).extend([dest.lat, dest.lon]);
  if (fit) fitTrip();
}

function fitTrip() {
  if (!tripBounds || !trip) return;
  const size = map.getSize();
  const sheetPx = sheet.hidden ? 0 : sheet.getBoundingClientRect().height;
  const pad = wide.matches
    ? { paddingTopLeft: [Math.min(430, size.x * 0.5), 40], paddingBottomRight: [40, 60] }
    : { paddingTopLeft: [36, 96], paddingBottomRight: [36, Math.min(sheetPx + 24, size.y * 0.6)] };
  map.flyToBounds(tripBounds, { ...pad, maxZoom: 16, duration: 0.7 });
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
    !trip.fromIsMe && h('p', { class: 'note', text: 'Starting from the centre of the map, because your location is off.' }),
    trip.itins.map(itinCard),
    h('p', { class: 'fine', text: 'Times are from the timetable. The map shows where the bus really is.' }),
  ];
}

function itinCard(it, i) {
  const sel = i === trip.sel;
  const legs = shownLegs(it);
  const transit = legs.filter((l) => l.mode !== 'WALK');
  const mins = Math.round((Date.parse(it.startTime) - Date.now()) / 60_000);
  const leaves = mins <= 0 ? 'Leave now' : mins < 60 ? `Leave in ${mins} min` : `Leave at ${hm(it.startTime)}`;
  const chips = legs.flatMap((leg, n) => [
    n > 0 && icon('chevron', 'sep'),
    leg.mode === 'WALK'
      ? h('span', { class: 'leg-walk' }, icon('walk'), `${Math.round(leg.duration / 60)}`)
      : badge(leg),
  ]);
  return h('div', { class: `itin${sel ? ' sel' : ''}` },
    h('button', { class: 'itin-main', type: 'button', 'aria-expanded': String(sel), onclick: () => selectItin(i) },
      h('div', { class: 'itin-top' },
        h('span', { class: 'itin-time', text: `${hm(it.startTime)} – ${hm(it.endTime)}` }),
        h('span', { class: 'itin-dur', text: formatDuration(it.duration) })),
      h('div', { class: 'legs' }, chips),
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
  const rows = legs.map((leg) => {
    if (leg.mode === 'WALK') {
      const to = leg.to.name === 'END' ? trip.dest.name : leg.to.name;
      const metres = leg.distance ? `${Math.max(10, Math.round(leg.distance / 10) * 10)} m to ` : 'To ';
      return step(hm(leg.startTime), 'walk', null,
        h('div', { class: 'step-title', text: `Walk ${formatDuration(leg.duration)}` }),
        h('div', { class: 'step-sub' }, metres, bdi(to)));
    }
    const stops = (leg.intermediateStops?.length ?? 0) + 1;
    return step(hm(leg.startTime), '', modeColor(leg.mode),
      h('div', { class: 'step-title' }, badge(leg), ' ', bdi((leg.headsign ?? '').replace('_', ', '))),
      h('div', { class: 'step-sub' }, 'Board at ', bdi(leg.from.name)),
      h('div', { class: 'step-sub' }, `${stops} ${stops === 1 ? 'stop' : 'stops'} · ${formatDuration(leg.duration)} · get off ${hm(leg.endTime)} at `, bdi(leg.to.name)),
      isBusLeg(leg) ? liveLine(leg) : h('div', { class: 'live' }, h('span', { text: 'No live position for rail lines.' })));
  });
  rows.push(step(hm(it.endTime), 'end', null, h('div', { class: 'step-title' }, 'Arrive at ', bdi(trip.dest.name))));
  return h('div', { class: 'steps' }, rows);
}

function liveLine(leg) {
  const text = h('span');
  const btn = h('button', { type: 'button', text: 'Show', hidden: true });
  const el = h('div', { class: 'live' }, text, btn);
  liveEls.push({ leg, el, text, btn });
  return el;
}

// ---------- wiring ----------
const refreshSoon = debounce(() => refresh(), 400);
map.on('moveend', () => {
  store.set('babus.view', { c: [map.getCenter().lat, map.getCenter().lng], z: map.getZoom() });
  if (!tripBusLegs().length) refreshSoon(); // trip mode does not depend on the visible area
});
map.on('click', () => {
  showResults(null);
  if (sheetMode === 'bus') closeSheet();
});
document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : refresh()));
addEventListener('online', () => refresh());

refresh();
