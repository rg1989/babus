# Babus

A personal web app for buses in Israel. It shows the bus stops near you, their next departures, and the live position of your bus. It also plans trips. It has no ads, no accounts, and no tracking.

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

### Stops

- **See the stops.** The map opens on the stops near you. The stops are built into the app, so they show at once. A stop is a small sign on a pole, like the sign on the street. A yellow sign is a bus stop, a green sign is a light rail stop, and a red sign is a train station.
- **Show the line numbers.** At first, a sign shows only its picture. Tap "Line numbers" below the search box. The 3 busiest lines of each stop then show under the picture, one in each row. The last row, for example `+20`, tells you that 20 more lines use the stop. If the map has no room for the rows, only the picture shows. Zoom in to see the rows. Tap "Line numbers" again to hide the rows. The app keeps your selection.
- **See all lines and their hours.** Turn on "Line numbers". Then tap the last row of a sign. A card opens on the map with all the lines of the stop. Each line shows its first bus and its last bus. Select "Sun – Thu", "Fri" or "Sat" to see a different kind of day. The card opens on the kind of day of today.
- **Find the stops.** If the map is too far out, the status pill says "Tap here to zoom in to the stops". Tap it.
- **See the departures.** Tap a stop. The panel lists each line, its destination, and its next departure times. The list has only the buses of this stop. The stop on the other side of the street has its own list.
- **See the buses that come.** When a stop is open, the map shows only the buses that go to that stop. A line that has a live bus shows "Live" and the distance of the bus.
- **See where a line goes.** Tap a line in the panel. The map draws the route from this stop to the last stop. The panel shows the number of stops, the last stop, and the landmarks on the way. On a phone, tap "Show the line on the map" to make the panel small.
- **Get more map.** Tap the map. The panel of the stop becomes small. To close the stop, tap the X.

### Trips

- **Plan a trip.** Type a place in "Where to?" and select a result. The map draws all route options at the same time.
- **Compare the options.** The option that arrives first is at the top of the list, and the app chooses it. The chosen option has full colour. The other options are faded. Each option has a label on the map with its lines and its duration. If there is no room for a label, the app hides it.
- **Choose an option.** Tap a label, a faded line, or a card in the list.
- **See the effort.** Each card shows the minutes of walking, of waiting, and of riding. It also shows the walking distance. The tags "Arrives first" and "Least walking" mark the best options.
- **Follow the steps.** The chosen card lists each walk, each wait of 2 minutes or more, and each ride. A walk between two stops shows its distance.
- **Read the map.** A dashed line is a walk. A solid line is a ride.
- **Find your bus.** The map shows the buses that are now on the lines of the chosen option. The exact bus of your trip has a ring around it. Tap "Show" to go to it. If the trip started and no bus reports a position, the app tells you that the bus may not be running.

### Landmarks

- **Search by type.** Type `hospital`, `mall`, `train`, or `university` in "Where to?". The app lists the nearest ones first. Hebrew words work too, for example `קניון`.
- **Search by name.** Type the name of a hospital, a mall, a station, a museum, or a park. A type and a name together work too, for example `Wolfson hospital`.
- **See them on a route.** A ride shows the landmarks that it passes, on the map and in the step list.

### Other

- **Track a line.** Type line numbers in the "Track a line" box, for example `18 480`. The map shows the buses of those lines in the visible area. To stop, tap the X in the box.
- **Read the legend.** Tap the status pill at the bottom. The panel explains the map and names the data sources.
- **Inspect a bus.** Tap a bus to see its destination, operator, speed, and the age of its position.
- **Feel it.** On Android the app gives a short vibration on each tap, when it finds your bus, and when your bus stops reporting. iPhones do not support vibration from web apps.

## Test it

Run the automatic tests (Node 20 or later):

```bash
node --test
```

Do these manual checks in the browser:

1. The map shows stops as small signs without line numbers. No bus shows.
2. Tap "Line numbers". The signs show their lines, one in each row.
3. Tap the last row of a sign (`+20` or an arrow). A card opens with all the lines of the stop and their hours. Tap "Fri". The hours change.
4. Tap a stop. A panel opens with lines and times. The status pill counts the buses that come to the stop.
5. Tap a line in the panel. The map draws its route from the stop.
6. Tap the map. The panel becomes small and stays open.
7. Close the panel. Search for a place (Hebrew or English) and select a result. Route options appear on the map and in the list. The first card has the earliest arrival.
8. Tap a faded route on the map. That option gets the full colour, and its card opens in the list.
9. Select an option with a bus. The step list shows a live line for the bus. "Show" moves the map to the bus.
10. Search for `hospital`. The first results are the nearest hospitals.
11. Close the panel. The route disappears, and the map goes back to where it was.

## Put it on your phones

A workflow publishes the app to GitHub Pages (`.github/workflows/publish.yml`). A push to `main` updates the site in about one minute. The page asks search engines not to list it.

Open <https://rg1989.github.io/babus/> on the phone, then:

- iPhone (Safari): Share, then "Add to Home Screen".
- Android (Chrome): menu, then "Add to Home screen".

## Data and limits

| Data | Source | Limit |
|---|---|---|
| Live bus positions | [Open Bus](https://open-bus-map-search.hasadna.org.il/) by Hasadna (Ministry of Transport data) | Positions are 2 to 4 minutes old. |
| Departures, trip plans, and place search | [Transitous](https://transitous.org/) | Times come from the timetable, not from live data. |
| Stops and their lines (`data/stops.json`) | Ministry of Transport timetable (GTFS) | Built into the app. About 30,800 stops. |
| All lines of each stop and their hours (`data/lines/`) | Ministry of Transport timetable (GTFS) | 100 small files. The app downloads one file when you open the lines of a stop. |
| Landmarks (`data/landmarks.json`) | [OpenStreetMap](https://www.openstreetmap.org/copyright) through the Overpass API | Built into the app. About 3,100 places. |
| Map | [OpenFreeMap](https://openfreemap.org), OpenMapTiles, OpenStreetMap | |

- Volunteers run these services. They can be slow or down.
- Transitous permits open-source, non-commercial apps only. It asks for contact before heavy use (more than 720 trip plans each day).
- The app cannot sell tickets. Use an approved payment app for that.
- Stops show only at street level.
- A stop lists its next 100 departures.
- The first bus and the last bus of a line are for a usual week. On a holiday the hours can be different.
- A bus after midnight counts as the end of the evening before. A night line shows the hours of its night.
- A late bus stays in the list of its stop for a maximum of 20 minutes. It stays only while its live position shows that it did not pass the stop.
- Hospitals, stations, malls, universities, stadiums, and museums are all in the landmark list. Schools, parks, and other places are in the list only if they are well known (OpenStreetMap links them to Wikidata).

## Built-in data

The stops and the landmarks are files in `data/`. The app does not ask a server for them on each start.

- The first start downloads the two files (about 0.8 MB). The browser keeps a copy.
- The next starts use the copy. The stops show at once.
- One time each day the app asks the site if the files changed. It downloads a file only if it changed.
- The lines of each stop and their hours are in 100 small files in `data/lines/`. The app downloads one of them (about 20 KB) when you open the lines of a stop.

### Update the files

**Stops and lines.** The workflow builds `data/stops.json` and the files in `data/lines/` again each Sunday. If a file changed, the workflow commits it to `main` and publishes the site. You do not need to do anything.

- To build the files at a different time, open the Actions tab of the repository. Select "Publish", then "Run workflow".
- The workflow commits to `main`. Do `git pull` before you change a local copy.
- GitHub stops the schedule of a public repository after 60 days without activity. If the stops on the site get old, enable the workflow again in the Actions tab.

**Landmarks.** Landmarks change slowly, and the public Overpass servers are often busy. Build this file by hand, about two times each year:

1. Run the script. It needs Python 3 and no other packages.

   ```bash
   python3 tools/build_data.py --landmarks
   ```

2. Run the tests.
3. Commit `data/landmarks.json` and push.

To build all the files by hand, run the script with no flag. It downloads the timetable (about 160 MB). If you have the file, give its path: `python3 tools/build_data.py path/to/gtfs.zip`. To build only the stops and their lines, add `--stops`.

If the timetable gives fewer than 20,000 stops, the script stops and writes nothing.

The public Overpass servers are often busy. The script tries again for some minutes. If it stops, run it again. It keeps the parts that it downloaded.

## Files

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Page and styles. |
| `app.js` | Map, network calls, and screens. |
| `lib.js`, `lib.test.js` | Logic without a browser, and its tests. |
| `data/` | Built-in data: the stops, the lines of each stop with their hours, and the landmarks. |
| `tools/build_data.py` | Builds the files in `data/`. |
| `.github/workflows/publish.yml` | Publishes the site. Builds the stop files again each week. |
| `docs/research/` | Research on data sources and payment. |
| `docs/superpowers/specs/` | Design notes. |

## Licence

MIT. See `LICENSE`.
