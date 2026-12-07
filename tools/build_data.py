#!/usr/bin/env python3
"""Build the data files of Babus.

    data/stops.json       every stop with its place, its name and its 3 busiest lines (from the timetable)
    data/lines/<n>.json   all lines of each stop with their first and last time, in 100 small files (from the timetable)
    data/landmarks.json   well-known places: hospitals, stations, malls, ... (from OpenStreetMap)

The workflow .github/workflows/publish.yml runs it with --stops one time each week. To run it by hand:

    python3 tools/build_data.py                  # downloads the timetable (about 160 MB) and the landmarks
    python3 tools/build_data.py path/to/gtfs.zip # uses a timetable file that you already have
    python3 tools/build_data.py --stops          # only the stops and their lines
    python3 tools/build_data.py --landmarks      # only the landmarks

Sources: Ministry of Transport GTFS, and OpenStreetMap through the Overpass API.
"""
import csv
import hashlib
import io
import json
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

GTFS_URL = 'https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip'
# Public Overpass servers. They are often busy, so the next one is tried when one fails.
OVERPASS = (
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
)
OUT = Path(__file__).resolve().parent.parent / 'data'
WEEK = ('sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday')
TOP_LINES = 3  # the app shows 3 lines next to a stop, and the count of the others
LINE_FILES = 100  # the lines of a stop are in data/lines/<stop id % 100>.json, so the app downloads only a small file


def write(name, data, quiet=False):
    path = OUT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    if not quiet:
        print(f'{path.name}: {path.stat().st_size // 1024} KB')


def table(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'))


# GTFS route type -> mode of a stop in the file: 0 bus, 1 light rail, 2 train. The app draws them in different colours.
MODE = {'0': 1, '2': 2}
MIN_STOPS = 20000  # Israel has about 30,000 stops. Fewer means a broken download.


# The 3 kinds of day in the timetable of a line: 0 a weekday (Sunday to Thursday), 1 Friday, 2 Saturday.
DAY_KIND = (0, 0, 0, 0, 0, 1, 2)  # in the order of WEEK
SLOT = 30  # minutes. The script looks for the pause of a line in steps of this size.
SLOTS = 1440 // SLOT
# For a line that has no pause. The timetable as a whole has the fewest buses between 04:00 and 04:30.
DAY_START = 4 * 60
NEVER = 9999


def day_start(mask):
    """The minute at which the day of a line starts: the end of its longest pause.

    A bus at 00:40 is the end of the evening before, not the start of the day. A night line starts in the evening
    and ends in the morning. `mask` has one bit for each half hour of the clock in which the line has a bus.
    """
    best, start, pause = 0, DAY_START, 0
    for i in range(2 * SLOTS):  # two times around the clock, so a pause across midnight is one pause
        if mask >> (i % SLOTS) & 1:
            if pause > best:
                best, start = pause, (i % SLOTS) * SLOT
            pause = 0
        else:
            pause += 1
    return start


def stop_times(z, trips):
    """The rows of stop_times.txt that belong to a known trip: (trip, stop id, minutes after midnight)."""
    with z.open('stop_times.txt') as f:
        # The file has millions of simple rows, so a plain split is much faster than the csv module.
        text = io.TextIOWrapper(f, encoding='utf-8-sig')
        head = next(text).strip().split(',')
        ti, si, di = head.index('trip_id'), head.index('stop_id'), head.index('departure_time')
        for row in text:
            c = row.split(',')
            trip = trips.get(c[ti])
            if trip:
                hh, mm = c[di].split(':')[:2]
                yield trip, c[si], int(hh) * 60 + int(mm)


def stops(zip_path):
    """(stop rows, line files).

    Stop rows: [[stop_id, lat, lon, name, stop code, mode, number of lines, busiest line, next busiest, third], ...]
    Line files: {n: {stop_id: [[line, first, last, Friday first, Friday last, Saturday first, Saturday last], ...]}}
    The times are minutes after midnight, and -1 if the line does not run on that kind of day. A time after
    midnight is more than 1440. Pairs of -1 at the end of a line are left out.

    Only stops where a trip stops. Busy = trips in a week.
    """
    z = zipfile.ZipFile(zip_path)
    route = {r['route_id']: (r['route_short_name'].strip(), MODE.get(r['route_type'], 0)) for r in table(z, 'routes.txt')}
    # service -> (days in a week, then the kinds of: the days before its days, its days, the days after its days)
    days = {}
    for r in table(z, 'calendar.txt'):
        on = [i for i, d in enumerate(WEEK) if r[d] == '1']
        days[r['service_id']] = (len(on), tuple(tuple({DAY_KIND[(i + move) % 7] for i in on}) for move in (-1, 0, 1)))
    trips = {r['trip_id']: (*route.get(r['route_id'], ('', 0)), *days.get(r['service_id'], (1, ((0,), (0,), (0,))))) for r in table(z, 'trips.txt')}
    print(f'{len(route)} routes, {len(trips)} trips. Reading stop times two times (about 40 seconds)...', flush=True)

    # First time: the lines of each stop, how busy they are, and the half hours in which they have a bus.
    lines = defaultdict(dict)  # stop -> line -> [trips in a week, half hours, then first and last for each kind of day]
    mode = {}
    for (name, kind, weight, _), stop, t in stop_times(z, trips):
        if mode.get(stop, -1) < kind:
            mode[stop] = kind
        if not name:
            continue
        rec = lines[stop].get(name)
        if rec is None:
            rec = lines[stop][name] = [0, 0, NEVER, -1, NEVER, -1, NEVER, -1]
        rec[0] += weight
        rec[1] |= 1 << (t % 1440 // SLOT)
    for mine in lines.values():
        for rec in mine.values():
            rec[1] = day_start(rec[1])

    # Second time: the first and the last bus of each line. A time before the start of the day of the line
    # is the end of the day before.
    for (name, _, _, kinds), stop, t in stop_times(z, trips):
        if not name:
            continue
        rec = lines[stop][name]
        day = 1  # 0: the day before the days of the service, 1: its days, 2: the day after
        if t >= 1440:
            t -= 1440
            day = 2
        if t < rec[1]:
            t += 1440
            day -= 1
        for k in kinds[day]:
            if t < rec[2 + 2 * k]:
                rec[2 + 2 * k] = t
            if t > rec[3 + 2 * k]:
                rec[3 + 2 * k] = t

    out = []
    files = defaultdict(dict)
    for r in table(z, 'stops.txt'):
        sid = r['stop_id']
        if sid not in mode:
            continue
        mine = lines.get(sid, {})
        ranked = sorted(mine, key=lambda n: (-mine[n][0], n))
        number = lambda v: int(v) if v.isdigit() else v  # noqa: E731 - ids and codes are numbers, which keeps the file small
        out.append([number(sid), round(float(r['stop_lat']), 5), round(float(r['stop_lon']), 5),
                    r['stop_name'].replace("''", '"').strip(), number(r['stop_code']), mode[sid], len(ranked), *ranked[:TOP_LINES]])
        rows = []
        for n in ranked:
            times = [-1 if t == NEVER else t for t in mine[n][2:]]
            while len(times) > 2 and times[-2:] == [-1, -1]:
                del times[-2:]
            rows.append([n, *times])
        if rows:
            files[int(sid) % LINE_FILES if sid.isdigit() else 0][sid] = rows
    if len(out) < MIN_STOPS:
        sys.exit(f'Only {len(out)} stops: the timetable file looks broken. Nothing was written.')
    return out, files


# Israel and the West Bank. Places outside it are harmless: no bus line of the timetable passes them.
BBOX = '(29.4,34.2,33.35,35.9)'
# Places that are always worth a mention, and places that count only when they are well known
# (OpenStreetMap links those to Wikidata). One small query each, because the public servers are slow.
FILTERS = (
    '["amenity"="hospital"]',
    '["amenity"~"^(university|college)$"]',
    '["amenity"~"^(bus_station|marketplace)$"]',
    '["shop"="mall"]',
    '["railway"="station"]',
    '["leisure"="stadium"]',
    '["tourism"~"^(museum|zoo|theme_park)$"]',
    '["aeroway"="terminal"]',
    '["wikidata"]["amenity"~"^(school|theatre|library|townhall|courthouse|place_of_worship|arts_centre)$"]',
    '["wikidata"]["leisure"~"^(park|garden|nature_reserve)$"]',
    '["wikidata"]["tourism"~"^(attraction|gallery)$"]',
    '["wikidata"]["place"="square"]',
    '["wikidata"]["natural"="beach"]',
)


def overpass(query):
    """Ask Overpass, with patience. Answers are kept in the temp folder, so a second run goes on where the first stopped."""
    cache = Path(tempfile.gettempdir()) / f'babus-overpass-{hashlib.md5(query.encode()).hexdigest()}.json'
    if cache.exists():
        return json.loads(cache.read_text())
    for attempt in range(8):
        for url in OVERPASS:
            try:
                req = urllib.request.Request(url, data=urllib.parse.urlencode({'data': query}).encode(), headers={'User-Agent': 'babus-data-build'})
                with urllib.request.urlopen(req, timeout=300) as r:
                    elements = json.load(r)['elements']
                cache.write_text(json.dumps(elements))
                return elements
            except Exception as err:  # noqa: BLE001 - any failure means "try the next server"
                print(f'  {url}: {err}', flush=True)
        time.sleep(30)
    sys.exit('No Overpass server answered. Run the same command again later: finished parts are kept.')


def kind_of(t):
    """(kind, rank). Rank 1 is the most useful landmark, 3 the least."""
    a = t.get('amenity')
    if a == 'hospital':
        # OpenStreetMap also tags many small clinics as hospitals. A well-known hospital has a Wikidata link.
        return 'hospital', 1 if 'wikidata' in t else 2
    if t.get('railway') == 'station':
        return ('train', 1) if t.get('station') not in ('light_rail', 'subway', 'monorail', 'funicular') else None
    if a == 'bus_station':
        return 'bus', 2
    if a in ('university', 'college', 'school'):
        return 'school', {'university': 1, 'college': 2, 'school': 3}[a]
    if t.get('shop') == 'mall':
        return 'shop', 1
    if a == 'marketplace':
        return 'shop', 2
    if t.get('aeroway') == 'terminal':
        return 'sight', 1
    if t.get('leisure') in ('park', 'garden', 'nature_reserve') or t.get('natural') == 'beach':
        return 'park', 3
    if t.get('leisure') == 'stadium' or t.get('tourism') in ('museum', 'zoo', 'theme_park'):
        return 'sight', 2
    return 'sight', 3


def landmarks():
    """[[lat, lon, kind, rank, name, english name or ""], ...]"""
    elements = []
    for f in FILTERS:
        found = overpass(f'[out:json][timeout:240];nwr["name"]{f}{BBOX};out center tags;')
        print(f'  {len(found):5} {f}', flush=True)
        elements += found
    best = {}
    for e in elements:
        t = e.get('tags', {})
        pos = e if 'lat' in e else e.get('center')
        kind = kind_of(t)
        if not pos or not kind:
            continue
        name = (t.get('name:he') or t['name']).strip()
        # One place is often drawn twice (a building and its grounds). Keep the better entry.
        key = (name, round(pos['lat'], 2), round(pos['lon'], 2))
        if key not in best or kind[1] < best[key][3]:
            best[key] = [round(pos['lat'], 5), round(pos['lon'], 5), kind[0], kind[1], name, t.get('name:en', '').strip()]
    return sorted(best.values(), key=lambda m: (m[3], m[4]))


def main(args):
    if '-h' in args or '--help' in args:
        return print(__doc__)
    if '--landmarks' not in args:
        path = next((a for a in args if not a.startswith('-')), None)
        if not path:
            path = str(Path(tempfile.gettempdir()) / 'israel-gtfs.zip')
            print('Downloading the timetable...', flush=True)
            urllib.request.urlretrieve(GTFS_URL, path)
        rows, files = stops(path)
        write('stops.json', rows)
        for n in range(LINE_FILES):
            write(f'lines/{n}.json', files.get(n, {}), quiet=True)
        print(f'lines/: {LINE_FILES} files, {sum(f.stat().st_size for f in (OUT / "lines").iterdir()) // 1024} KB')
    if '--stops' not in args:
        print('Asking OpenStreetMap for landmarks...')
        write('landmarks.json', landmarks())


def check():
    """Small check of the pause logic. Runs at each start."""
    slots = lambda first, last: sum(1 << (t % 1440 // SLOT) for t in range(first, last, SLOT))  # noqa: E731
    assert day_start(slots(5 * 60 + 30, 24 * 60 + 60)) == 5 * 60 + 30  # 05:30 to 01:00: the day starts at 05:30
    assert day_start(slots(23 * 60 + 30, 29 * 60)) == 23 * 60 + 30     # a night line, 23:30 to 05:00
    assert day_start((1 << SLOTS) - 1) == DAY_START                    # no pause


if __name__ == '__main__':
    check()
    main(sys.argv[1:])
