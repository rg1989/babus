# Babus design

Date: 2026-12-06. Changed on 2026-12-07: the map shows stops first, not all buses. Research: [israel-bus-app-feasibility.md](../../research/israel-bus-app-feasibility.md).

## Goal

A personal, ad-free web app for two people. It shows bus stops, their departures, and the live buses that matter to the user. It plans trips. It is not commercial. It has no payment.

## Constraints

- No sign-up with any data provider. No backend. No build step.
- The app is a static site. Both phones add it to the home screen.
- Transitous requires an open-source, non-commercial client.

## Data sources (all measured on 2026-12-06)

| Need | Source | Notes |
|---|---|---|
| Live bus positions | Open Bus Stride API (Hasadna) | CORS open, gzip. Positions are 2 to 4 minutes old. One snapshot per minute. |
| Line number, destination, operator | Stride `gtfs_routes/list` | Keyed by `line_ref`. |
| Trip plans | Transitous `/api/v5/plan` | Timetable only, no live delays. The app asks for 6 options. `detailedTransfers=true` gives a walk between two stops its path and its distance. |
| Departures of a stop | Transitous `/api/v5/stoptimes` | The next 100, from 20 minutes before now. Timetable only. Without `exactRadius=true` the answer also has the stop with the same name across the street. |
| Route of one departure | Transitous `/api/v5/trip` | Path and stops of the trip. |
| Stops and their lines | Ministry of Transport GTFS, built into `data/stops.json` | 30,848 stops where a trip stops. Each stop has its place, name, code, mode, and 3 busiest lines. Transitous knows a stop as `il-Israel-MOT_<stop_id>`. |
| All lines of a stop and their hours | Ministry of Transport GTFS, built into `data/lines/<stop_id % 100>.json` | 179,300 pairs of a stop and a line. Each pair has the first and the last time for the 3 kinds of day. |
| Landmarks | OpenStreetMap through Overpass, built into `data/landmarks.json` | About 3,100 places with a kind and a rank from 1 to 3. |
| Place search | Transitous `/api/v1/geocode` | Hebrew and English. |
| Base map | OpenFreeMap vector tiles on OpenStreetMap data | No key. Light and dark styles. Drawn by MapLibre GL inside Leaflet. CARTO tiles were tried first, but they now need an API key. |

Facts the code relies on:

- Stride `line_ref` equals the GTFS `route_id`. Transitous `routeId` is `il-Israel-MOT_<route_id>`.
- A planned trip matches one live bus when the `line_ref` matches and the Stride `siri_ride__scheduled_start_time` equals the Transitous `tripFrom.scheduledDeparture`. Test result: 8 of 8 matches.
- A departure of a stop matches one live bus the same way. The Transitous `tripId` holds the start time of the trip as an Israel clock time. Test result: 12 of 12 matches.
- Stride accepts a list of its route ids in `siri_routes__ids`. One request gets the buses of all lines of a stop.
- Some Stride rows have clock values years in the future. Always send `recorded_at_time_to`.
- Stride `bearing` is degrees clockwise from north. `velocity` is km/h, and 255 is a bad value.

## Features

1. **Stops first.** The map opens on the user's location and shows the stops, not the buses. The stops come from a built-in file, so they show at once. From zoom 15 a stop is a dot. From zoom 16 a stop is a sign on a pole, like the yellow sign on the street. A bus stop is yellow, a light rail stop is green, and a train station is red. At the start, a sign shows only its picture. The "Line numbers" switch below the search box adds the 3 busiest lines, one in each row, and a last row with the count of the other lines. The app keeps the state of the switch on the device. A sign that has no free room shows only its picture.
1a. **All lines of a stop.** When the line numbers are on, a tap on the last row of a sign opens a card on the map. The card lists all the lines of the stop with their first and last bus, for a weekday (Sunday to Thursday), for Friday, or for Saturday. It opens on the kind of day of today. The lines come from one of 100 small files in `data/lines/`, which the app downloads at this tap.
2. **Stop panel.** Tap a stop to see each line, its destination, and its next times. The list has only the departures of this exact stop. The map shows only the buses that go to this stop. A tap on the map makes the panel small. Only the X closes the stop. A late bus stays in the list while its position shows that it did not pass the stop (maximum 20 minutes).
3. **Line route.** Tap a line in the stop panel. The map draws the route from the stop to the last stop. The panel shows the stop count, the last stop, and the landmarks on the way.
4. **Trip planner.** Search for a destination. The map draws all route options at the same time. The list has the earliest arrival first, and the app chooses that option. When the trip closes, the map goes back to where it was. The chosen option has full colour, with a dashed line for a walk and a solid line for a ride. The other options are faded.
5. **Option labels.** Each option has a label on the map with its lines and its duration. A tap on a label, a faded line, or a card chooses the option. A label moves or hides when it covers a different label, a bus, or a control.
6. **Effort of each option.** Each card shows the minutes of walking, waiting, and riding, and the walking distance. Tags mark the option that arrives first and the option with the least walking. The steps of the chosen option list each walk, each wait of 2 minutes or more, and each ride.
7. **Your bus.** In a trip, the map shows the buses that are now on the lines of the chosen option. The app highlights the exact bus for the planned trip. If the trip started more than 6 minutes ago and no bus reports, the app warns that the bus may not be running.
8. **Landmarks.** A ride shows the landmarks that it passes (maximum 4 in a trip, 6 on a line route). The search finds landmarks by name and by kind, for example `hospital`, nearest first. In `Wolfson hospital`, the kind is `hospital` and the other word is the name.
9. **Track a line.** Type line numbers to see the buses of those lines in the map area. This is the only mode that shows buses without a stop or a trip.
10. **Bus card.** Tap a bus to see line, destination, operator, speed, and the age of the position.

Live data refreshes every 30 s. It stops when the page is hidden. When no stop, trip, or tracked line is active, the app does not get live data.

## Structure

| File | Purpose |
|---|---|
| `index.html` | Page shell. Loads Leaflet and MapLibre GL from a CDN with integrity hashes. |
| `style.css` | All styles. Light and dark. Bottom sheet on phones, side panel on wide screens. |
| `lib.js` | Pure functions: de-duplicate bus rows, parse names, decode polylines, match a ride, format times, build the list of a stop, measure the parts of a trip, place labels, find landmarks. |
| `lib.test.js` | Tests for `lib.js`. Run with `node --test`. |
| `app.js` | Map, network calls, rendering. |
| `data/stops.json`, `data/landmarks.json` | Built-in data. Without `stops.json` the map has no stops. Without `landmarks.json` the app has no landmarks. |
| `tools/build_data.py` | Builds the files in `data/` from the GTFS file and from Overpass. |
| `manifest.webmanifest`, `icon.*` | Home-screen install. |

## Built-in data

- The app keeps the two data files in the Cache Storage of the browser (`babus-data-1`). At the start it uses this copy at once.
- If the last check is more than 24 hours old, the app asks the site for the file with a conditional request. It replaces the copy only if the `ETag` (or `Last-Modified`) value changed.
- If the shape of a data file changes, change the number in the cache name. The app then deletes the old copies.
- A stop that the ministry removed stays on the map until the next build of the file. A tap on it shows a timetable error.
- The workflow `.github/workflows/publish.yml` publishes the site after each push to `main`. Each Sunday it first builds `data/stops.json` again and commits the file if it changed. For this, GitHub Pages uses "GitHub Actions" as its source: a push that a workflow makes does not start the old branch build.
- The landmarks have no schedule, because the public Overpass servers fail too often for an automatic job.
- The day of a line starts at the end of its longest pause, found in steps of 30 minutes. So a bus at 00:40 is the last bus of the evening before, and a night line has hours such as 23:30 to 04:59. The timetable writes some times after midnight as 00:40 and some as 24:40. The build script reads the two forms.
- The app does not keep a copy of the files in `data/lines/`. The cache of the browser is sufficient for files of 50 KB.

## Error handling

- Network calls time out after 20 s. The status pill shows the failure and the app tries again on the next cycle.
- Text from the APIs goes into the page with `textContent` only.
- Below zoom 15 the app does not show stops. It asks the user to zoom in. Tracked lines need zoom 11 or more.
- If the stop file does not load and the browser has no copy, the status pill tells the user to open the app again.

## Not included

- Payment. Trip start points other than the current location. A choice of the departure time. Offline use. Live train positions (the ministry does not publish them).

## Known limits

- Positions are 2 to 4 minutes old. The ministry's own feed is 15 to 30 s fresh, but it needs registration and a server.
- Both services are run by volunteers and can be down.
- Trip times and stop times come from the timetable.
- The first and the last bus of a line are for a usual week. The script does not read the holiday dates of the timetable.
- A night line whose first bus is after midnight shows under the kind of day of that morning, not of the evening before.
- A label of a route option hides when the map has no room for it. The card in the list stays.
- A first-time-user test with an agent that did not know the app gave 6 of 10 for ease and 6 of 10 for polish. Its findings are fixed, but the test did not run again.
- The app decides that a bus passed a stop from the straight-line distance between them. On a route that goes near the stop two times, this can be wrong.
- The landmark file gets old. Build it again by hand about two times each year. The stop file is at most one week old.
- A place that is drawn two times in OpenStreetMap can show as two landmarks.
