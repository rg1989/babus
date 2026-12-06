# Babus

A personal web app for buses in Israel. It shows where the buses are now and it plans trips. It has no ads, no accounts, and no tracking.

Live app: <https://rg1989.github.io/babus/>

## Start the app

1. Open a terminal in this folder.
2. Start a local web server:

   ```bash
   python3 -m http.server 5173
   ```

3. Open <http://localhost:5173> in a browser.
4. Allow location access when the browser asks.

Do not open `index.html` directly from the disk. The browser blocks the scripts on `file://` pages.

## Use it

- **See buses.** Each circle is a bus with its line number. The small arrow shows the direction. A faded circle has a position that is more than 4 minutes old.
- **Filter lines.** Type line numbers in the "All lines" box, for example `18 480`.
- **Inspect a bus.** Tap a bus to see its destination, operator, speed, and the age of its position.
- **Plan a trip.** Type a place in "Where to?" and select a result. Select a route option to draw it on the map.
- **Find your bus.** For a bus leg, the app marks the exact bus of the planned trip in colour. Tap "Show" to go to it. If the trip started and no bus reports a position, the app tells you that the bus may not be running.
- **Feel it.** On Android the app gives a short vibration on each tap, when it finds your bus, and when your bus stops reporting. iPhones do not support vibration from web apps.

## Test it

Run the automatic tests (Node 20 or later):

```bash
node --test
```

Do these manual checks in the browser:

1. The map shows bus circles, and the pill at the bottom shows a bus count.
2. Tap a bus. A card opens. The "Position from" value counts up each second.
3. Tap "Show only line …". Only that line stays on the map. Empty the line box to see all buses again.
4. Search for a place (Hebrew or English) and select a result. Route options appear.
5. Select an option with a bus. The step list shows a live line for the bus. "Show" moves the map to the bus.
6. Close the panel. The route disappears and all buses come back.

## Put it on your phones

GitHub Pages hosts the app from the `main` branch. A push to `main` updates the site in about one minute. The page asks search engines not to list it.

Open <https://rg1989.github.io/babus/> on the phone, then:

- iPhone (Safari): Share, then "Add to Home Screen".
- Android (Chrome): menu, then "Add to Home screen".

## Data and limits

| Data | Source | Limit |
|---|---|---|
| Live bus positions | [Open Bus](https://open-bus-map-search.hasadna.org.il/) by Hasadna (Ministry of Transport data) | Positions are 2 to 4 minutes old. |
| Trip plans and place search | [Transitous](https://transitous.org/) | Times come from the timetable, not from live data. |
| Map | [OpenFreeMap](https://openfreemap.org), OpenMapTiles, OpenStreetMap | |

- Volunteers run these services. They can be slow or down.
- Transitous permits open-source, non-commercial apps only. It asks for contact before heavy use (more than 720 trip plans each day).
- The app cannot sell tickets. Use an approved payment app for that.
- To see buses on the map without a line filter, zoom in to a neighbourhood.

## Files

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Page and styles. |
| `app.js` | Map, network calls, and screens. |
| `lib.js`, `lib.test.js` | Logic without a browser, and its tests. |
| `docs/research/` | Research on data sources and payment. |
| `docs/superpowers/specs/` | Design notes. |

## Licence

MIT. See `LICENSE`.
