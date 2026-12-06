# Babus design

Date: 2026-12-06. Research: [israel-bus-app-feasibility.md](../../research/israel-bus-app-feasibility.md).

## Goal

A personal, ad-free web app for two people. It shows live bus positions in Israel and plans trips. It is not commercial. It has no payment.

## Constraints

- No sign-up with any data provider. No backend. No build step.
- The app is a static site. Both phones add it to the home screen.
- Transitous requires an open-source, non-commercial client.

## Data sources (all measured on 2026-12-06)

| Need | Source | Notes |
|---|---|---|
| Live bus positions | Open Bus Stride API (Hasadna) | CORS open, gzip. Positions are 2 to 4 minutes old. One snapshot per minute. |
| Line number, destination, operator | Stride `gtfs_routes/list` | Keyed by `line_ref`. |
| Trip plans | Transitous `/api/v5/plan` | Timetable only, no live delays. |
| Place search | Transitous `/api/v1/geocode` | Hebrew and English. |
| Base map | OpenFreeMap vector tiles on OpenStreetMap data | No key. Light and dark styles. Drawn by MapLibre GL inside Leaflet. CARTO tiles were tried first, but they now need an API key. |

Facts the code relies on:

- Stride `line_ref` equals the GTFS `route_id`. Transitous `routeId` is `il-Israel-MOT_<route_id>`.
- A planned trip matches one live bus when the `line_ref` matches and the Stride `siri_ride__scheduled_start_time` equals the Transitous `tripFrom.scheduledDeparture`. Test result: 8 of 8 matches.
- Some Stride rows have clock values years in the future. Always send `recorded_at_time_to`.
- Stride `bearing` is degrees clockwise from north. `velocity` is km/h, and 255 is a bad value.

## Features

1. **Live map.** Opens on the user's location. Shows buses in view as round markers with the line number and a direction arrow. Refreshes every 30 s. Stops when the page is hidden.
2. **Line filter.** Type line numbers to show only those lines.
3. **Bus card.** Tap a bus to see line, destination, operator, speed, and the age of the position.
4. **Trip planner.** Search for a destination. The app lists route options from the user's location. The selected option is drawn on the map.
5. **Your bus.** For each bus leg of the selected option, the app fetches all buses on that route (no map-area limit) and highlights the exact bus for the planned trip. If the trip started more than 6 minutes ago and no bus reports, the app warns that the bus may not be running.

## Structure

| File | Purpose |
|---|---|
| `index.html` | Page shell. Loads Leaflet and MapLibre GL from a CDN with integrity hashes. |
| `style.css` | All styles. Light and dark. Bottom sheet on phones, side panel on wide screens. |
| `lib.js` | Pure functions: de-duplicate bus rows, parse names, decode polylines, match a ride, format times. |
| `lib.test.js` | Tests for `lib.js`. Run with `node --test`. |
| `app.js` | Map, network calls, rendering. |
| `manifest.webmanifest`, `icon.*` | Home-screen install. |

## Error handling

- Network calls time out after 20 s. The status pill shows the failure and the app tries again on the next cycle.
- Text from the APIs goes into the page with `textContent` only.
- Below zoom 13 (11 with a line filter) the app does not fetch. It asks the user to zoom in.

## Not included

- Payment. Stop timetables. Trip start points other than the current location. Offline use. Live train positions (the ministry does not publish them).

## Known limits

- Positions are 2 to 4 minutes old. The ministry's own feed is 15 to 30 s fresh, but it needs registration and a server.
- Both services are run by volunteers and can be down.
- Trip times come from the timetable.
