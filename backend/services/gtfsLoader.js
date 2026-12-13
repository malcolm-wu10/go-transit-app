import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Streams a GTFS text file and calls `onRow(cols, col)` for every data row, where `col` maps header names
 * to column positions. Avoids building one object per row (stop_times has ~2 million rows) and yields to the
 * event loop between chunks so the server stays responsive while loading.
 */
async function eachRow(filePath, onRow) {
  if (!fs.existsSync(filePath)) return;
  const decoder = new TextDecoder("utf-8");
  let carry = "";
  let col = null;

  const handleLine = (line) => {
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (!line) return;
    const cols = line.includes('"') ? splitQuoted(line) : line.split(",");
    if (!col) {
      col = Object.fromEntries(cols.map((name, i) => [name.replace(/^﻿/, "").trim(), i]));
      return;
    }
    onRow(cols, col);
  };

  for await (const chunk of fs.createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 })) {
    const text = carry + decoder.decode(chunk, { stream: true });
    let start = 0;
    let newline = text.indexOf("\n", start);
    while (newline !== -1) {
      handleLine(text.slice(start, newline));
      start = newline + 1;
      newline = text.indexOf("\n", start);
    }
    carry = text.slice(start);
  }
  if (carry) handleLine(carry);
}

function splitQuoted(line) {
  const out = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cell);
      cell = "";
    } else cell += ch;
  }
  out.push(cell);
  return out;
}

/** "25:10:00" -> seconds since the service day began (GTFS times may pass 24:00). Blank -> null. */
export function gtfsSeconds(value) {
  if (!value) return null;
  const parts = value.split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  const s = Number(parts[2] || 0);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 3600 + m * 60 + s : null;
}

const isoDate = (yyyymmdd) => `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;

/**
 * Loads one or more GTFS feeds from data/gtfs/<feed>/ into the compact dataset the router uses.
 * Stop, route and service ids are prefixed with the feed name because feeds reuse ids
 * (GO's "UN" and UP Express's "UN" are different stops).
 */
export async function loadGtfs({ feeds = ["go", "up"], dir = path.join(ROOT, "data", "gtfs") } = {}) {
  const stops = [];
  const routes = [];
  const services = new Map(); // service id -> Set of "YYYY-MM-DD"
  const trips = [];
  const feedInfo = [];

  for (const feed of feeds) {
    const base = path.join(dir, feed);
    if (!fs.existsSync(base)) continue;
    const p = (file) => path.join(base, file);

    const info = { name: feed, start: null, end: null };
    await eachRow(p("feed_info.txt"), (c, col) => {
      info.start = c[col.feed_start_date] ? isoDate(c[col.feed_start_date]) : null;
      info.end = c[col.feed_end_date] ? isoDate(c[col.feed_end_date]) : null;
    });
    feedInfo.push(info);

    const stopBase = stops.length; // this feed's stops start here in the merged array
    const stopIndex = new Map();
    await eachRow(p("stops.txt"), (c, col) => {
      const lat = Number(c[col.stop_lat]);
      const lon = Number(c[col.stop_lon]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !c[col.stop_lat]) return;
      stopIndex.set(c[col.stop_id], stops.length - stopBase);
      stops.push({ id: `${feed}:${c[col.stop_id]}`, code: c[col.stop_id], feed, name: c[col.stop_name], lat, lon });
    });

    const routeById = new Map();
    await eachRow(p("routes.txt"), (c, col) => {
      const route = {
        id: `${feed}:${c[col.route_id]}`,
        feed,
        shortName: c[col.route_short_name] || c[col.route_long_name] || c[col.route_id],
        longName: c[col.route_long_name] || c[col.route_short_name] || c[col.route_id],
        type: Number(c[col.route_type]),
      };
      routeById.set(c[col.route_id], route);
      routes.push(route);
    });

    // Service days. GO publishes only calendar_dates (one "added" row per service per date); also honour
    // calendar.txt (weekly pattern) if a feed provides it, with calendar_dates acting as exceptions.
    await eachRow(p("calendar.txt"), (c, col) => {
      const key = `${feed}:${c[col.service_id]}`;
      const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((d) => c[col[d]] === "1");
      const [start, end] = [c[col.start_date], c[col.end_date]];
      if (!start || !end) return;
      const set = services.get(key) ?? new Set();
      for (let d = new Date(Date.UTC(+start.slice(0, 4), +start.slice(4, 6) - 1, +start.slice(6, 8))); ; d.setUTCDate(d.getUTCDate() + 1)) {
        const iso = d.toISOString().slice(0, 10);
        if (iso > isoDate(end)) break;
        if (days[d.getUTCDay()]) set.add(iso);
      }
      services.set(key, set);
    });
    await eachRow(p("calendar_dates.txt"), (c, col) => {
      const key = `${feed}:${c[col.service_id]}`;
      const set = services.get(key) ?? new Set();
      if (c[col.exception_type] === "1") set.add(isoDate(c[col.date]));
      else if (c[col.exception_type] === "2") set.delete(isoDate(c[col.date]));
      services.set(key, set);
    });

    const tripMeta = new Map();
    await eachRow(p("trips.txt"), (c, col) => {
      const route = routeById.get(c[col.route_id]);
      if (!route) return;
      tripMeta.set(c[col.trip_id], {
        id: `${feed}:${c[col.trip_id]}`,
        routeId: route.id,
        serviceId: `${feed}:${c[col.service_id]}`,
        headsign: c[col.trip_headsign] ?? "",
        seq: [],
        stops: [],
        arr: [],
        dep: [],
      });
    });

    await eachRow(p("stop_times.txt"), (c, col) => {
      const trip = tripMeta.get(c[col.trip_id]);
      const stop = stopIndex.get(c[col.stop_id]);
      if (!trip || stop === undefined) return;
      let arr = gtfsSeconds(c[col.arrival_time]);
      let dep = gtfsSeconds(c[col.departure_time]);
      if (arr == null && dep == null) return;
      if (arr == null) arr = dep;
      if (dep == null) dep = arr;
      // pickup_type/drop_off_type 1 = not allowed: mark with -1 so the router never boards/alights there.
      if (col.pickup_type !== undefined && c[col.pickup_type] === "1") dep = -1;
      if (col.drop_off_type !== undefined && c[col.drop_off_type] === "1") arr = -1;
      trip.seq.push(Number(c[col.stop_sequence]));
      trip.stops.push(stop + stopBase);
      trip.arr.push(arr);
      trip.dep.push(dep);
    });

    for (const trip of tripMeta.values()) {
      if (trip.stops.length < 2) continue;
      const order = trip.seq.map((_, i) => i).sort((a, b) => trip.seq[a] - trip.seq[b]);
      trips.push({
        id: trip.id,
        routeId: trip.routeId,
        serviceId: trip.serviceId,
        headsign: trip.headsign,
        stops: Int32Array.from(order, (i) => trip.stops[i]),
        arr: Int32Array.from(order, (i) => trip.arr[i]),
        dep: Int32Array.from(order, (i) => trip.dep[i]),
      });
    }
  }

  return { stops, routes, services, trips, feeds: feedInfo };
}
