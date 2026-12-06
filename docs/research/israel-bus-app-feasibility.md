# Israel bus app feasibility: real-time data, trip planning, in-app payment

Research date: 2026-12-06. All web pages were read on this date.

Confidence labels used in this file:

- **[P]** Confirmed from a primary source (the body that owns the fact).
- **[S]** Secondary source only (news, blog, search snippet). Not confirmed.
- **[M]** Measured by me against a live public endpoint on 2026-12-06.
- **[?]** Could not verify.
- **[I]** My inference from primary facts. Not stated by any source.

Source numbers like [12] point to section 8.

---

## 1. TL;DR

| Feature | Verdict | Why |
|---|---|---|
| 1. Live bus locations and real-time arrivals | **Feasible with caveats** | The Ministry of Transport (MOT) gives a SIRI-SM real-time feed with vehicle positions and predicted arrivals. Access needs a signed form, a static IP, and a key sent by email. The form asks for a corporation name and number, so it is not clear that a private person can register. No fee is mentioned. [P] |
| 2. Trip planning | **Feasible** | MOT publishes a national static GTFS feed every night. OpenTripPlanner 2 and MOTIS are open source and can run Israel on one rented server. Real-time routing needs your own SIRI-SM to GTFS-RT converter. [P] |
| 3. In-app payment | **Not feasible for an indie dev** (directly) | Only MOT-approved operators can validate and charge fares. The only approval procedure found (21/19, 2019, now closed) required an Israeli company, an existing payment app with 20,000+ active accounts or transactions, a call centre, and a ₪200,000 bank guarantee. No public payment API exists. Realistic options: open an approved app, or a B2B deal with an approved operator. [P] |

---

## 2. Live bus locations and real-time data

### 2.1 MOT data layers

MOT publishes 3 data layers for buses and trains [1][4][7] [P]:

1. **Static GTFS**: operators, lines, timetables, stop order, shapes, for the coming weeks.
2. **Special notices**: changes for the current day, sent as **GTFS-Realtime Service Alerts**.
3. **Real-time**: SIRI-SM data from trip start, and up to 4 hours before the planned departure.

### 2.2 SIRI-SM real-time feed (the main source)

Facts from the MOT page [4], the registration form [5], and the interface spec ICD SM v2.8 sub-version 32, dated 12/5/2025 [6] [P]:

- **Coverage.** All public transport operators, including Israel Railways. The Jerusalem light rail is not included "at this stage". Vehicle location is not given for Israel Railways.
- **Content.** Predicted arrival time at a stop, current vehicle location (after the trip starts), line number, `trip_id`, vehicle number. Version 2.8 also gives bearing, speed, and predictions for all next stops (`OnwardCalls`).
- **Protocol.** "SIRI-Lite": HTTP GET with URL parameters. Response format is XML or JSON. Gzip is supported. URL pattern: `<base address>/2.8/json?Key=...&MonitoringRef=...`. Only version 2.8 is supported. Version 2.7 reached end of life on 12/5/2025.
- **Snapshot mode** (whole country in one request, JSON only) [6, sections 7.13 to 7.18]:
  - `MonitoringRef=AllActiveTripsFilter` with `StopVisitDetailLevel=normal`: all vehicles on active trips with positions, no predictions. MOT rebuilds it every **15 s**. The ICD says it "resembles" GTFS-RT VehiclePositions.
  - Same filter with `StopVisitDetailLevel=calls`: positions plus predictions for all unvisited stops. Rebuilt every **30 s**. The ICD says it "resembles" GTFS-RT TripUpdates.
  - `AllPlannedTripsFilter`: trips that start within 4 hours. Rebuilt every **60 s**.
  - Rate limit: one snapshot request every 15 s or more.
- **Authentication.** IP authentication. "Call from an unknown address will result in an error." The base address and `RequestorRef` (user name) arrive by email [6, sections 7.4, 11].
- **ID mapping.** SIRI uses `stop_code`, not `stop_id`. Trip IDs map to GTFS through `TripIdToDate.txt` [6, section 4.4].

**How to get access** [4][5] [P]:

1. Fill in the form "קבלת מידע בזמן אמת SIRI SM". It asks for the requester name, corporation name, corporation number, email, phone, a **static IP address**, and the purpose of use.
2. Sign the form.
3. Send it to `ptsupport@mot.gov.il`.
4. MOT replies with a user code (the access key).

**Cost, terms, limits** [4][5][6]:

- No fee is mentioned on the page or the form. [P for "not mentioned"]. That it is free is [I].
- The form terms are a liability disclaimer only. MOT is not liable for damage, errors, or out-of-date data. [P]
- The ICD says developers can use the data to show expected arrivals, to track vehicles in an app, "or any other use". [P]
- No SLA, uptime promise, or per-stop request limit is stated. [?]

**Consequence for app design** [I]: the key is tied to one static IP. The phone app cannot call MOT directly. You need a backend that polls MOT and serves your app.

### 2.3 GTFS-Realtime from MOT

- MOT does **not** publish GTFS-RT TripUpdates or VehiclePositions. It publishes SIRI-SM snapshots that resemble them [6]. [P]
- MOT **does** publish **GTFS-RT Service Alerts** through the same registration. The page (updated 18.02.2024) says this interface is still "in integration and testing". Contact `ptsupport@mot.gov.il` to start [7]. [P]
- The open-source project `bus-alerts` (public domain) uses this MOT GTFS-RT alerts feed with a MOT key. It says MOT uses custom GTFS-RT extensions that major apps do not support [20]. [P for the project's own claim]

### 2.4 Hasadna "Open Bus" / Stride

The Public Knowledge Workshop (Hasadna) runs a pipeline [10][11][12][13] [P]:

- `siri-requester` downloads SIRI snapshots from MOT around the clock. `siri-etl` loads them into a database. The Stride REST API serves them at `https://open-bus-stride-api.hasadna.org.il/docs`.
- Raw snapshots are browsable at `https://open-bus-siri-requester.hasadna.org.il/`.
- API code license: MIT [11]. No data license, rate limit, SLA, or terms of use found in the README or OpenAPI description [11][14]. [?]
- The API limits results to 100 rows per query by default, up to 500,000. It asks users to filter to reduce database load [14]. [P]

**Freshness** [M]: I queried `/siri_snapshots/list` and `/siri_vehicle_locations/list` [15][16]. Stride stores **one snapshot per minute** (IDs `2026/12/06/21/22`, `.../21/23`, `.../21/24`). Each snapshot finished loading 25 to 35 s after its minute. A vehicle record from snapshot `21/32` had `recorded_at_time` 21:31:37 UTC. Total delay is about **1 to 2 minutes**.

**Verdict on Stride** [I]: good for prototypes, history, and analysis. Not suitable as the live source for a public app. It is 1 to 2 minutes behind, has 1-minute resolution (MOT has 15 to 30 s), is volunteer-run, and has no SLA or published usage terms.

### 2.5 data.gov.il

- data.gov.il has 51 datasets for the search "תחבורה ציבורית" [9]. MOT datasets include bus stops (quarterly, WGS84), bus fleet (daily), bus line licensing, Rav-Kav validation counts (monthly, and by stop keyed to GTFS stop IDs), and rail plan vs. actual [9]. [P]
- None of them is a real-time feed. The GTFS feed is not on data.gov.il. It is on `gtfs.mot.gov.il` [2][3]. [P]
- data.gov.il license (updated 30/08/2025): worldwide, royalty-free. Commercial and non-commercial use is allowed. You must name the source. You must not imply state endorsement. Data is "as is" [8]. A dataset-specific license overrides it. [P]

---

## 3. Trip planning

### 3.1 Static GTFS feed

- **URL:** `https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip` [2][3]. [P]
- **Update frequency:** "transferred every night" [2]. The directory listing showed the file dated 12/5/2026, 151,038,543 bytes [3]. [P]
- **FTP:** removed. The changelog entry for 01/2/2023 says "FTP option is not available" [2]. [P]
- **Format transition:** MOT also publishes `Gtfs_10_days.zip` (331 MB) in a new format. MOT says it is for development and testing only. Use `israel-public-transportation.zip` for production and public apps "until further notice" [1][2]. [P]
- **Extra files:** `TripIdToDate.zip` (needed for SIRI trip mapping), `RouteNetworksByDate`, `Tariff.zip`, `zones_2022.zip`, `ChargingRavKav.zip` (Rav-Kav top-up points) [2][3]. [P] Note: the GTFS doc changelog (01/9/2025) says `TripIdToDate` is removed in the new format. It is still in the directory today. Plan for this during the transition. [P + I]
- **Terms of use** [1] [P]: by downloading, you accept the terms. MOT can change the terms at any time without notice. MOT is not liable for errors or damage. The page gives **no explicit license grant** and **no attribution rule**. Support: `gtfs-support@avivamcg.com`.

### 3.2 Routing engines

| Engine | License | Real-time input | Hosting notes | Fit |
|---|---|---|---|---|
| **OpenTripPlanner 2** | LGPL-3.0+ [19] [P] | GTFS-RT TripUpdates (`stop-time-updater`), `vehicle-positions`, alerts, SIRI-ET, SIRI-SX, MQTT GTFS-RT [18] [P]. No SIRI-SM. | Whole graph in RAM. Finland with all data needs "a bit over 10 GB". Germany needs 95 GB [17] [P]. No Israel figure found [?]. | Mature. Good choice. |
| **MOTIS 2** | MIT [21] [P] | GTFS-RT, SIRI-ET, SIRI-SX, SIRI-FM, VDV 454 [21] [P]. No SIRI-SM. | Single `motis` executable with `import` and `server`. Built for "planet-sized deployments on affordable hardware" [21] [P]. No RAM figures published [?]. | Good choice. Same engine as Transitous. |
| **Navitia** | AGPL-3.0 [22] [P] | Not stated in README [?] | 3 components (C++ core, Python frontend, PostgreSQL preprocessing). README notice: Hove will gradually close its GitHub repositories [22]. [P] | Avoid. Navitia also dropped Israel coverage [24]. |
| **R5** | MIT [23] [P] | None stated | Built for accessibility analysis, not passenger trip requests. Conveyal gives no support to third-party deployments [23]. [P] | Not for a consumer app. |

**Israel RAM estimate** [I]: the zipped GTFS is 151 MB. Finland needs about 10 GB. Plan for 8 to 16 GB for OTP2 with Israel GTFS plus an Israel OSM extract. Confirm with a test build.

**Real-time routing** [I]: neither engine reads SIRI-SM. Write a small converter. Poll `AllActiveTripsFilter` with `calls` every 30 s. Map `DatedVehicleJourneyRef` to GTFS `trip_id` with `TripIdToDate`, and `StopPointRef` to `stop_code`. Output GTFS-RT TripUpdates and VehiclePositions. No ready-made Israeli converter was found. [?]

### 3.3 Transitous (hosted MOTIS)

- **Israel coverage:** yes. The `feeds/il.json` file loads MOT static GTFS daily, plus the Tel Aviv weekend "busofash" GTFS and a "Sababus" GTFS [25]. [P]
- **Israel real-time:** only for "busofash", through a GTFS-RT export at `api.busnear.by` (Bus Nearby). No MOT real-time is configured [25]. [P] So Transitous routes Israel mostly on the schedule.
- **API policy** [26] [P]:
  - Your project must be open source and **not commercial**.
  - Send a `User-Agent` with app name, version, and contact.
  - Show a link to `https://transitous.org/sources/`. Follow OSM attribution.
  - More than 720 requests per 24 h of type `/plan`, "many users", or automated requests: coordinate first in their Matrix channel.
  - Best effort. They can stop service to any consumer at any time.
  - Endpoint: `https://api.transitous.org/api/`. Do not use staging or internal hosts.
- **Verdict** [I]: fine for a prototype or a small FOSS app. A public app with many users must coordinate with Transitous or self-host MOTIS.

### 3.4 Recommendation

Self-host **OTP2** or **MOTIS** with MOT GTFS plus an Israel OSM extract. Add your SIRI-SM to GTFS-RT converter for live delays. Use Transitous only for early prototyping, under its policy. [I]

---

## 4. In-app payment

### 4.1 How payment works today

From the National Public Transport Authority site bus.gov.il [27][28][29] [P]:

- **Payment methods:** Rav-Kav card, approved validation apps, or a credit card on selected lines. No cash on board.
- **Approved apps** (current list on bus.gov.il): **Moovit, HopOn Rav-Pass, Pango, Cello, egg** [27][28].
- **App flow:** set a payment method once. On a bus, scan the barcode (QR) at the start of the trip. The app charges once a month for trips actually taken. Charges are capped at the daily or monthly pass price. Profile discounts (seniors, students, etc.) apply [28].
- **Billing date:** the mobile-payment page says the 25th of the month [28]. The how-to-pay page says the 24th [27]. Moovit's terms define the month as the 25th to the 24th [32]. Minor inconsistency on official pages.
- **Rav-Kav top-up:** through the HopOn Rav-Pass app, Rav-Kav Online, machines, or "Al HaKav" centres [27].

### 4.2 Who operates the approved apps

The 5 app brands seem to sit on fewer licensed operators:

- **Moovit and Pango:** the same operator, "מוביט-פנגו תשלומי תחבורה ציבורית בע"מ" (Moovit-Pango Public Transport Payments Ltd). Its terms (updated 5/11/25) name both apps [32]. [P]
- **HopOn Rav-Pass:** operator HopOn Mobility Israel Ltd [33]. [P]
- **Cello:** Cello's own website hosts the Rav-Pass terms of use, which name HopOn as the app operator [33]. This suggests Cello runs on HopOn's approval. [I, not confirmed]
- **egg:** published by Egged. Developer replies in the App Store send Rav-Kav charge issues to a `hopon.co.il` email [34]. This suggests HopOn is the backend. [I, not confirmed]
- **Earlier apps:** news reports say the 2020 launch also had ANY-WAY (Isracard) and the government app "HaTachana" [S]. Neither is on the current list [27]. [P]

### 4.3 What a new payment operator needs

The only approval procedure found is **MOT procedure 21/19** (tender listing 636384), published 08/07/2019, deadline 15/09/2019, status **closed** [30]. Key terms from the procedure document [31] [P]:

- **Who:** an Israeli-registered corporation, or a foreign corporation that sets up an Israeli special-purpose company. Public transport line operators may not apply (stated in the 2015 RFI [36] and in the Q&A [35]).
- **Number of approvals:** up to 3 operators "in the first stage". MOT may add more or cancel at any time.
- **Experience thresholds** (all must be met):
  - 4.1: run an active payment app with 20,000+ transactions per year, **or** 20,000+ active accounts per month on average, for at least 1 of the last 2 years.
  - 4.2: 2 of the last 3 years running one of these: a card-transaction system with 500,000+ transactions per year, a recurring-billing system for 5,000+ customers, or an account system with 5,000+ active customers.
  - 4.3: a customer-service centre with 500+ inquiries per month on average (own or contracted).
- **Guarantee:** an autonomous bank guarantee of **₪200,000**, index-linked. MOT can raise it to 10% of the engagement value.
- **Compliance:** MOT ticketing procedures [37], and Bank of Israel and credit-card company directives for charges, refunds, and chargebacks.
- **Integration:** MOT tests the system with scripts, test passengers, and checks. A CPA audit of the app's correctness can be required [35].
- **Term:** 1 year, renewable each year, 5 years maximum.

**Newer procedure:** none found. I searched mr.gov.il, gov.il, and bus.gov.il for 2021 to 2026. [?] How Pango, Cello, and egg joined is not documented in any primary source I found (see 4.2).

**Verdict** [I]: an individual developer cannot meet these thresholds. Even a small company cannot, unless it already runs a large payment business.

### 4.4 Open-loop EMV (credit card at the validator)

From bus.gov.il [29] [P]:

- Visa or Mastercard cards and digital wallets (NFC phones and watches) work **on selected lines only**: Dan and Superbus lines in Gush Dan, and Egged lines in the Haifa-Krayot cluster, Jerusalem, and Eilat.
- Single ride only. No 90-minute free transfer. Cannot combine with light rail. No profile discounts.
- An app has no role in this flow. It can only tell users which lines accept cards. [I]

### 4.5 Realistic options for an indie app

1. **Open an approved app.** Add a "Pay" button that opens Moovit, Pango, HopOn Rav-Pass, Cello, or egg (or its store page). This needs no partnership. No documented deep link into a validation screen was found for any of them. [?]
2. **B2B partnership with an approved operator.** The Moovit-Pango shared operator, and the likely Cello/egg arrangements, show that white-label deals exist [32][33][34]. HopOn says it works B2B with operators in Europe [S]. No public partner program or price list was found. [?]
3. **Show card-payment info.** List the lines that accept EMV [29].
4. **Public payment API:** **none exists**. I found no public API for app validation, Rav-Kav top-up, or Rav-Kav Online. [?, absence]

---

## 5. Existing open or ad-free alternatives

| Product | Ads? | Data and engine | Notes |
|---|---|---|---|
| **bus.gov.il / route.bus.gov.il** (MOT) | [?] | MOT | Official web trip planner, line and stop search [27]. [P] |
| **egg** (Egged) | Listing says "Always ad-free" [34] [P] | [?] | Multi-operator planner plus approved payment. |
| **Bus Nearby / אוטובוס קרוב** | **Has ads**. Ad removal is a ₪7.90 / 3-month subscription [38] [P] | GPS real-time [38]. Engine [?] | Developer is HopOn Mobility LTD [38]. Provides a GTFS-RT export used by Transitous for "busofash" [25]. |
| **Transitous + KDE Itinerary** | No | MOTIS + MOT GTFS, schedule only [25] | KDE Itinerary got Israel back through Transitous on 2025-07-10 after Navitia dropped Israel [24]. [P] |
| **Hasadna open-bus-map-search** | No | Stride API (SIRI history) | Analytics and accountability site, not a trip planner [13]. [P] |
| **bus-alerts** | No | MOT GTFS + MOT GTFS-RT alerts | Public domain. Shows that an individual got a MOT key [20]. [P] |
| **OsmAnd** | n/a | OSM PTv2 routes, not GTFS. No real-time or timetables mentioned [39]. [P] | Weak for Israeli buses. |
| **Transportr** | No | GPLv3 [40]. Israel coverage [?] | |

**What this proves** [I]: GTFS plus SIRI-SM plus an open router is enough to build a Bus Nearby class app. Every app with payment either is an approved operator or appears to sit on one.

---

## 6. Suggested minimal architecture

- **One VPS with a static IPv4.** 16 GB RAM is a safe start. Example: Hetzner CPX42 (8 vCPU, 16 GB) €59.49/month, or CPX32 (4 vCPU, 8 GB) €30.49/month, HEL1, excluding VAT, IPv4 included [41]. [P for prices] Register this IP with MOT.
- **Nightly job:** download `israel-public-transportation.zip`, `TripIdToDate.zip`, and an Israel OSM extract. Rebuild the router graph.
- **Router:** OTP2 or MOTIS.
- **SIRI poller and converter:** poll `AllActiveTripsFilter` with `calls` every 30 s. Convert to GTFS-RT TripUpdates and VehiclePositions. Feed the router. Cache for the app.
- **Alerts:** MOT GTFS-RT Service Alerts, when MOT gives access.
- **Thin API** in front of the router and the cache. The phone never calls MOT.
- **Mobile app:** map, nearby stops, live arrivals, trip planner, and a "Pay" button that opens an approved app.
- **Attribution screen:** MOT, OpenStreetMap ("© OpenStreetMap contributors", ODbL) [42], data.gov.il if used [8], Transitous if used [26].
- **Running cost** [I]: about €30 to €60 per month for the server. Store developer fees and map tiles are extra and not researched here.

---

## 7. Open questions and unverified items

1. **Can a private person register for SIRI-SM?** The form asks for a corporation name and number [5]. Ask `ptsupport@mot.gov.il`. The `bus-alerts` author has a key, but the legal entity is unknown [20].
2. **Does MOT accept a static IP outside Israel** (for example, an EU cloud server)? [?]
3. **SIRI SLA and limits** beyond "one snapshot request per 15 s" [6]. [?]
4. **Is SIRI free?** No fee is mentioned [4][5], but no page says "free". [?]
5. **GTFS redistribution rights.** The GTFS page has a disclaimer, not a license [1]. Transitous re-hosts it [25]. Ask MOT if you plan to redistribute raw data.
6. **GTFS format transition.** No date for when `Gtfs_10_days.zip` replaces the main file. Effect on `TripIdToDate` mapping for SIRI [1][2]. [?]
7. **Payment operator entry today.** No procedure after 21/19 found. How Pango, Cello, and egg joined is not documented [?]. Cello and egg on HopOn is [I].
8. **Partner programs.** Whether HopOn or Moovit-Pango offer white-label or referral terms to small developers. [?]
9. **Deep links** into the validation screen of any approved app. [?]
10. **Israel RAM need** for OTP2 or MOTIS. No published figure. Estimate 8 to 16 GB [I].
11. **Stride terms.** No rate limits, SLA, or data license published [11][14]. [?]
12. **Light rail real-time.** Jerusalem light rail is excluded from SIRI [4]. Tel Aviv light rail status not checked. [?]
13. **Bus Nearby's routing engine.** Not documented. [?]

**Secondary-only claims (leads, not confirmed):**

- The 2020 app list with ANY-WAY (Isracard) and "HaTachana" (ynet, Israel Hayom, Calcalist).
- HopOn works B2B with operators in Europe (Mako article).
- The Rav-Pass App Store text "official public transportation payment app licensed by the Ministry of transportation" (seen in a search snippet only).
- Pango supplies the accounts and clearing technology behind Moovit's payment (intelligenttransport.com).
- Credit-card payment timeline (2024 expansion, 2026 plan) from Walla, JDN, Maariv. The current status in 4.4 is from bus.gov.il [29].
- Moovit sells transit APIs (trip planning, real-time arrivals) in Israel (search snippet of moovit.com).

---

## 8. Sources

MOT and government (primary):

1. MOT, "מידע סטטי - GTFS" (updated 04.11.2026): https://www.gov.il/he/pages/gtfs_general_transit_feed_specifications
2. MOT, "GTFS - Developer Information V4" (update date 09/09/2026): https://www.gov.il/BlobFolder/generalpage/gtfs_general_transit_feed_specifications/he/Gtfs_Documentation_v4.pdf
3. MOT GTFS file directory (listing read 2026-12-06): https://gtfs.mot.gov.il/gtfsfiles/
4. MOT, "מידע בזמן אמת – ממשק למפתחים" (updated 13.05.2025): https://www.gov.il/he/pages/real_time_information_siri
5. MOT, SIRI SM registration form: https://www.gov.il/BlobFolder/generalpage/real_time_information_siri/he/real_time_information_receipt_form.pdf
6. MOT, ICD for SIRI-SM v2.8 (sub-version 32, 12/5/2025): https://www.gov.il/BlobFolder/generalpage/real_time_information_siri/he/ICD_SM_28_32.pdf
7. MOT, "הודעות מיוחדות למפתחים" (updated 18.02.2024): https://www.gov.il/he/pages/special_notices_to_developers
8. data.gov.il terms of use and license (updated 30/08/2025): https://data.gov.il/he/terms-of-use
9. data.gov.il CKAN search "תחבורה ציבורית": https://data.gov.il/api/3/action/package_search?q=%D7%AA%D7%97%D7%91%D7%95%D7%A8%D7%94%20%D7%A6%D7%99%D7%91%D7%95%D7%A8%D7%99%D7%AA&rows=30

Hasadna and open-source projects (primary for their own facts):

10. hasadna/open-bus-pipelines README and STRIDE.md: https://github.com/hasadna/open-bus-pipelines and https://github.com/hasadna/open-bus-pipelines/blob/main/STRIDE.md
11. hasadna/open-bus-stride-api: https://github.com/hasadna/open-bus-stride-api
12. hasadna/open-bus-siri-requester (SIRI.md, config.py): https://github.com/hasadna/open-bus-siri-requester
13. hasadna/open-bus-map-search: https://github.com/hasadna/open-bus-map-search
14. Stride OpenAPI description: https://open-bus-stride-api.hasadna.org.il/openapi.json (docs: https://open-bus-stride-api.hasadna.org.il/docs)
15. Stride snapshots query: https://open-bus-stride-api.hasadna.org.il/siri_snapshots/list?limit=3&order_by=id%20desc
16. Stride vehicle locations query: https://open-bus-stride-api.hasadna.org.il/siri_vehicle_locations/list?limit=2&order_by=id%20desc
17. OTP System Requirements: https://docs.opentripplanner.org/en/latest/System-Requirements/
18. OTP Router Configuration (updaters): https://docs.opentripplanner.org/en/latest/RouterConfiguration/
19. OTP LICENSE: https://github.com/opentripplanner/OpenTripPlanner (https://raw.githubusercontent.com/opentripplanner/OpenTripPlanner/dev-2.x/LICENSE)
20. dvorakroth/bus-alerts: https://github.com/dvorakroth/bus-alerts
21. MOTIS README: https://github.com/motis-project/motis
22. Navitia README: https://github.com/hove-io/navitia
23. Conveyal R5 README: https://github.com/conveyal/r5
24. KDE bug 487242 "Navigating in Israel is missing": https://bugs.kde.org/show_bug.cgi?id=487242
25. Transitous Israel feed config: https://github.com/public-transport/transitous/blob/main/feeds/il.json
26. Transitous API usage policy: https://transitous.org/api/

Payment (primary):

27. bus.gov.il, "אמצעי תשלום": https://bus.gov.il/how-to-pay
28. bus.gov.il, "תשלום ביישומונים מהנייד": https://bus.gov.il/mobile-payment
29. bus.gov.il, "תשלום בכרטיס אשראי": https://bus.gov.il/pay-credit
30. mr.gov.il tender listing 636384, procedure 21/19 (closed): https://mr.gov.il/ilgstorefront/he/p/636384
31. Procedure 21/19 document (July 2019, 75 pages): https://mr.gov.il/ilgstorefront/he/p/attachment/005056BF4DAB1EDB8096365FBDF92123/%D7%9E%D7%A1%D7%9E%D7%9B%D7%99%20%D7%94%D7%9C%D7%99%D7%9A
32. Moovit, payment app terms of use (updated 5/11/25): https://moovit.com/legal/mot-terms-he/
33. Rav-Pass terms of use (HopOn Mobility Israel Ltd), hosted on cello-app.com: https://cello-app.com/wp-content/uploads/2022/12/%D7%AA%D7%A0%D7%90%D7%99-%D7%A9%D7%99%D7%9E%D7%95%D7%A9-%E2%80%93-%D7%A8%D7%91-%D7%A4%D7%A1-Rav-Pass.pdf
34. egg, App Store listing: https://apps.apple.com/il/app/egg-israels-public-transit/id6751158990
35. Procedure 21/19 clarification Q&A no. 1: https://mr.gov.il/ilgstorefront/he/p/attachment/005056BF4DAB1EDB8096365FBDFE6123/%D7%9E%D7%A1%D7%9E%D7%9B%D7%99%20%D7%94%D7%9C%D7%99%D7%9A
36. MOT RFI, smartphone ticketing (July 2015): https://mr.gov.il/ilgstorefront/he/p/attachment/005056BF4DAB1EDB8094F4A91A774123/%D7%9E%D7%A1%D7%9E%D7%9B%D7%99%20%D7%94%D7%9C%D7%99%D7%9A
37. MOT, "כרטוס חכם" (ticketing procedures binder, Jan 2023): https://www.gov.il/he/pages/smart_ticketing

Apps, maps, hosting:

38. Bus Nearby, App Store listing: https://apps.apple.com/il/app/id580298535
39. OsmAnd public transport navigation: https://osmand.net/docs/user/navigation/routing/public-transport-navigation/
40. Transportr README: https://github.com/grote/Transportr
41. Hetzner Cloud regular performance prices: https://www.hetzner.com/cloud/regular-performance/
42. OpenStreetMap copyright and license: https://www.openstreetmap.org/copyright

Secondary (leads only, not relied on):

- ynet: https://www.ynet.co.il/news/article/rkCJyJHhP
- Israel Hayom: https://www.israelhayom.co.il/article/829969?amp=1
- Calcalist: https://www.calcalist.co.il/money/articles/0,7340,L-3767582,00.html
- Intelligent Transport (Moovit and Pango): https://www.intelligenttransport.com/?p=113049
- Mako (HopOn B2B): https://www.mako.co.il/nexter-news/Article-6734b98fe620a81026.htm
- Walla (credit-card expansion, 2024): https://cars.walla.co.il/item/3648586
- Moovit transit APIs page (search snippet only): https://moovit.com/he/maas-solutions-he/transit-apis/
- HopOn Rav-Pass App Store listing (search snippet only): https://apps.apple.com/app/id807807458
