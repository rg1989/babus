#!/usr/bin/env python3
"""Build the two data files of Babus.

    data/stops.json       every stop with its place, its name and its lines, busiest first (from the timetable)
    data/landmarks.json   well-known places: hospitals, stations, malls, ... (from OpenStreetMap)

The workflow .github/workflows/publish.yml runs it with --stops one time each week. To run it by hand:

    python3 tools/build_data.py                  # downloads the timetable (about 160 MB) and the landmarks
    python3 tools/build_data.py path/to/gtfs.zip # uses a timetable file that you already have
    python3 tools/build_data.py --stops          # only the stops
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


def write(name, data):
    OUT.mkdir(exist_ok=True)
    path = OUT / name
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{path.name}: {path.stat().st_size // 1024} KB')


def table(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'))


# GTFS route type -> mode of a stop in the file: 0 bus, 1 light rail, 2 train. The app draws them in different colours.
MODE = {'0': 1, '2': 2}
MIN_STOPS = 20000  # Israel has about 30,000 stops. Fewer means a broken download.


def stops(zip_path):
    """[[stop_id, lat, lon, name, stop code, mode, number of lines, busiest line, next busiest, ...], ...]

    Only stops where a trip stops. Busy = trips in a week.
    """
    z = zipfile.ZipFile(zip_path)
    route = {r['route_id']: (r['route_short_name'].strip(), MODE.get(r['route_type'], 0)) for r in table(z, 'routes.txt')}
    days = {r['service_id']: sum(r[d] == '1' for d in WEEK) for r in table(z, 'calendar.txt')}
    trips = {r['trip_id']: (*route.get(r['route_id'], ('', 0)), days.get(r['service_id'], 1)) for r in table(z, 'trips.txt')}
    print(f'{len(route)} routes, {len(trips)} trips. Reading stop times (takes a few minutes)...', flush=True)
    count = defaultdict(lambda: defaultdict(int))
    mode = {}
    with z.open('stop_times.txt') as f:
        # The file has about 30 million simple rows, so a plain split is much faster than the csv module.
        text = io.TextIOWrapper(f, encoding='utf-8-sig')
        head = next(text).strip().split(',')
        ti, si = head.index('trip_id'), head.index('stop_id')
        for row in text:
            c = row.split(',')
            trip = trips.get(c[ti])
            if not trip:
                continue
            name, kind, weight = trip
            stop = c[si]
            if mode.get(stop, -1) < kind:
                mode[stop] = kind
            if name:
                count[stop][name] += weight
    out = []
    for r in table(z, 'stops.txt'):
        sid = r['stop_id']
        if sid not in mode:
            continue
        lines = count.get(sid, {})
        ranked = sorted(lines, key=lambda n: (-lines[n], n))
        number = lambda v: int(v) if v.isdigit() else v  # noqa: E731 - ids and codes are numbers, which keeps the file small
        out.append([number(sid), round(float(r['stop_lat']), 5), round(float(r['stop_lon']), 5),
                    r['stop_name'].replace("''", '"').strip(), number(r['stop_code']), mode[sid], len(ranked), *ranked[:TOP_LINES]])
    if len(out) < MIN_STOPS:
        sys.exit(f'Only {len(out)} stops: the timetable file looks broken. Nothing was written.')
    return out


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
    if '--landmarks' not in args:
        path = next((a for a in args if not a.startswith('-')), None)
        if not path:
            path = str(Path(tempfile.gettempdir()) / 'israel-gtfs.zip')
            print('Downloading the timetable...', flush=True)
            urllib.request.urlretrieve(GTFS_URL, path)
        write('stops.json', stops(path))
    if '--stops' not in args:
        print('Asking OpenStreetMap for landmarks...')
        write('landmarks.json', landmarks())


if __name__ == '__main__':
    main(sys.argv[1:])
