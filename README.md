# GO Transit Live Tracker + Trip Planner

A live map of GO Transit trains, buses and UP Express in the Greater Toronto Area, plus a trip planner that
can chain up to three transfers. A Node backend polls the Metrolinx GTFS-RT feeds, and a React + MapLibre frontend
draws everything.

> **Status: on hold.** The app works end to end. I paused it to work on other projects, so the list under
> [Known limits](#known-limits) is the place to pick it back up.

## Features

**Live map**
- Live vehicle positions over WebSocket, from the Metrolinx GTFS-RT feeds (GO and UP Express). The backend serves mock
  vehicles if no API key is set, so it still runs without one.
- Each vehicle is a circle-with-pointer marker that points the way it is heading: trains are round and coloured by line,
  buses are smaller grey rounded squares. A vehicle that has not moved yet shows without a pointer.
  (Metrolinx reports a heading of 0 for everything, so direction is worked out from movement between updates.)
- Click a vehicle for its route, delay, status and next stops. Click a station for departures.
- Colour by line or by delay, filter by line, hide trains or buses, and a delayed-only mode.
- Service alerts panel, and a live "updated Ns ago" indicator.
- Basemaps: light, dark, and satellite (Esri World Imagery with Carto labels). Your choice is remembered.

**Trip planner**
- Searchable origin and destination (stations and bus terminals), or click any point on the map.
- Depart-at or arrive-by, with rail-only, bus-only or any mode.
- A multi-transfer router (up to 3 transfers) over the static GTFS data. Walking is shown as a distance and costs no time.
  Waiting at transfers is counted, with a 2-minute minimum.
- Custom map points snap to the nearest stops with service (rail within 5 km, bus within 2 km).
- Optionally use a self-hosted OpenTripPlanner instead (`PLANNER=otp`, see below).

## Run it locally

You need Node 18 or newer.

```bash
# terminal 1: backend (http://localhost:4000)
cd backend && npm install && npm run dev

# terminal 2: frontend (http://localhost:5173)
cd frontend && npm install && npm run dev
```

Tests: `npm test` inside `backend` or `frontend`.

### Live data (Metrolinx API key)

1. Register for a key on the [GO API registration page](https://api.openmetrolinx.com/OpenDataAPI/).
2. Copy `backend/.env.example` to `backend/.env` and set `GO_API_KEY`. The feed URLs are already filled in.
3. Restart the backend.

`backend/.env` is gitignored. Never commit a real key.

### Static schedule data

The trip planner and station search use the GTFS snapshots in `data/gtfs/go` and `data/gtfs/up`. Rebuild the generated
map data after replacing them:

```bash
node scripts/parse-gtfs.js
```

### Optional: OpenTripPlanner

Set `PLANNER=otp` and `OTP_URL` in `backend/.env` to send trip requests to a self-hosted OpenTripPlanner 2.5 instead
of the built-in router. OTP needs the GTFS zips, an Ontario OSM extract and 4 GB+ of memory. The `otp/` folder holds a
prebuilt graph for it.

## Known limits

- **The static GO schedule has expired** (it ends 2026-11-27). The router falls back to the nearest same-weekday service
  and shows a notice. Download a fresh GTFS zip and re-run `scripts/parse-gtfs.js`.
- **Buses are all one colour.** Bus routes have no brand colours in the data yet.
- **Walking has no time**, by design, and there are no walking directions.
- **Free map services.** Carto and Esri are fine for development, but check their usage terms or switch to a keyed provider
  before a public launch.
- **No authentication or rate limiting** on the backend. Add both before deploying it publicly, since it holds your API key.
- `otp/graph.obj` (about 29 MB) is tracked in git and would be better handled outside the repo.
- Map popups can sit behind the sidebar in a narrow window.

## Ideas for later

- A departures board per station.
- Per-route bus colours.
- Walking time and directions in the planner.
- Record vehicle positions so you can scrub back in time.

## Project layout

| Path | What it is |
| --- | --- |
| `backend/` | Express + WebSocket server, GTFS-RT polling, router (`services/transitRouter.js`), `/api/plan` |
| `frontend/` | React + Vite + MapLibre app |
| `data/gtfs/` | Static GTFS for GO and UP Express |
| `scripts/` | `parse-gtfs.js` builds the frontend map data |
| `otp/` | Optional OpenTripPlanner graph and config |
