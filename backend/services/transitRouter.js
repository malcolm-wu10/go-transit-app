// Multi-transfer public transport router over GTFS data (RAPTOR: earliest arrival, round per vehicle boarding).
//
// Rules this planner follows:
//  - Walking is free (no walking time), but waiting is not: every connection is a real timetable wait,
//    and a connection must leave at least MIN_TRANSFER_SECONDS after the previous vehicle arrives.
//  - Custom start/end points are snapped to the nearest stops that actually have service that day.
//  - Trips only run on the service dates the feed says they run (including trips that pass midnight).

export const MIN_TRANSFER_SECONDS = 120;
export const FOOTPATH_KM = 0.35; // stops this close (e.g. GO Union / UP Union) are walkable connections
const MAX_ROUNDS = 4; // up to 3 transfers
export const RAIL_RADIUS_KM = 5; // furthest we will "snap" a custom location to a train station
export const BUS_RADIUS_KM = 2; // ...and to a bus stop
const DAY = 86400;
const INF = 2 ** 30;
const WINDOW_START = -6 * 3600; // trips considered relative to midnight of the query date
const WINDOW_END = 30 * 3600;

const RAIL = 2;
const BUS = 3;

export function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

const pad = (n) => String(n).padStart(2, "0");

/** "YYYY-MM-DD" + n days, computed in UTC so the server's time zone can't shift it. */
export function addDays(dateString, days) {
  const [y, m, d] = dateString.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Local-time ISO string for `seconds` after midnight of `dateString` (may roll into the next/previous day). */
export function isoAt(dateString, seconds) {
  const dayShift = Math.floor(seconds / DAY);
  const within = seconds - dayShift * DAY;
  return `${addDays(dateString, dayShift)}T${pad(Math.floor(within / 3600))}:${pad(Math.floor((within % 3600) / 60))}:${pad(within % 60)}`;
}

/**
 * data = { stops: [{id,name,lat,lon,feed}], routes: [{id,shortName,longName,type}],
 *          services: Map(serviceId -> Set("YYYY-MM-DD")),
 *          trips: [{id, routeId, serviceId, headsign, stops: ArrayLike<int>, arr, dep}],   // times in seconds, -1 = not allowed
 *          feeds?: [{name,start,end}] }
 */
const feedLabel = (name) => (name === "go" ? "GO" : name === "up" ? "UP Express" : name);

export function createRouter(data) {
  const { stops, routes, services, trips } = data;
  const routeById = new Map(routes.map((r) => [r.id, r]));

  // --- patterns: trips with the same route and stop sequence share one timetable ---------------------
  const patterns = [];
  const patternByKey = new Map();
  for (const trip of trips) {
    const route = routeById.get(trip.routeId);
    if (!route) continue;
    const key = `${trip.routeId}|${Array.prototype.join.call(trip.stops, ",")}`;
    let pattern = patternByKey.get(key);
    if (!pattern) {
      pattern = { index: patterns.length, route, stops: Int32Array.from(trip.stops), trips: [] };
      patternByKey.set(key, pattern);
      patterns.push(pattern);
    }
    const arr = Int32Array.from(trip.arr);
    const dep = Int32Array.from(trip.dep);
    pattern.trips.push({
      first: dep[0] >= 0 ? dep[0] : arr[0],
      last: arr[arr.length - 1] >= 0 ? arr[arr.length - 1] : dep[dep.length - 1],
      id: trip.id,
      serviceId: trip.serviceId,
      headsign: trip.headsign,
      arr,
      dep,
    });
  }

  // For each stop: the patterns that call there, and at which position.
  const stopPatterns = Array.from({ length: stops.length }, () => []);
  const stopTypes = new Uint8Array(stops.length); // bit 1 = rail, bit 2 = bus
  for (const pattern of patterns) {
    pattern.stops.forEach((stop, pos) => {
      stopPatterns[stop].push(pattern.index, pos);
      stopTypes[stop] |= pattern.route.type === RAIL ? 1 : 2;
    });
  }

  // service date -> set of service ids, and per feed: which dates have any service
  const servicesOnDate = new Map();
  const feedDates = new Map();
  for (const [serviceId, dates] of services) {
    const feed = serviceId.split(":")[0];
    for (const date of dates) {
      if (!servicesOnDate.has(date)) servicesOnDate.set(date, new Set());
      servicesOnDate.get(date).add(serviceId);
      if (!feedDates.has(feed)) feedDates.set(feed, new Set());
      feedDates.get(feed).add(date);
    }
  }

  // Stops within walking range of each other.
  const footpaths = Array.from({ length: stops.length }, () => []);
  {
    const cell = 0.005;
    const grid = new Map();
    const keyOf = (lat, lon) => `${Math.floor(lat / cell)}:${Math.floor(lon / cell)}`;
    stops.forEach((s, i) => {
      const k = keyOf(s.lat, s.lon);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    });
    stops.forEach((s, i) => {
      const cy = Math.floor(s.lat / cell);
      const cx = Math.floor(s.lon / cell);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          for (const j of grid.get(`${cy + dy}:${cx + dx}`) ?? []) {
            if (j !== i && distanceKm(s, stops[j]) <= FOOTPATH_KM) footpaths[i].push(j);
          }
        }
      }
    });
  }

  // --- per-date timetables --------------------------------------------------------------------------
  const dayCache = new Map();
  function dayTable(date) {
    if (dayCache.has(date)) return dayCache.get(date);

    const active = [
      [-1, servicesOnDate.get(addDays(date, -1))],
      [0, servicesOnDate.get(date)],
      [1, servicesOnDate.get(addDays(date, 1))],
    ];
    const entries = patterns.map((pattern) => {
      const list = [];
      for (const trip of pattern.trips) {
        const { first, last } = trip;
        for (const [shift, ids] of active) {
          if (!ids?.has(trip.serviceId)) continue;
          const offset = shift * DAY;
          if (first + offset > WINDOW_END || last + offset < WINDOW_START) continue;
          list.push({ trip, offset, sortKey: first + offset });
        }
      }
      return list.sort((a, b) => a.sortKey - b.sortKey);
    });

    const served = new Uint8Array(stops.length);
    patterns.forEach((pattern, i) => {
      if (entries[i].length) for (const stop of pattern.stops) served[stop] = 1;
    });

    const table = { entries, served };
    dayCache.set(date, table);
    if (dayCache.size > 6) dayCache.delete(dayCache.keys().next().value);
    return table;
  }

  /** First entry whose departure at `pos` is >= threshold, or -1. */
  function firstDeparture(list, pos, threshold) {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const dep = list[mid].trip.dep[pos];
      // Trips with no pickup here (-1) can't be binary-searched reliably; treat them as "too early".
      if (dep < 0 || dep + list[mid].offset < threshold) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < list.length; i += 1) {
      const dep = list[i].trip.dep[pos];
      if (dep >= 0 && dep + list[i].offset >= threshold) return i;
    }
    return -1;
  }

  // --- RAPTOR ---------------------------------------------------------------------------------------
  function raptor(table, allowedTypes, access, startTime) {
    const n = stops.length;
    const tau = [new Int32Array(n).fill(INF)];
    const accessOnly = [new Uint8Array(n)];
    const parent = [{ kind: new Uint8Array(n), a: new Int32Array(n), b: new Int32Array(n), c: new Int32Array(n), d: new Int32Array(n) }];
    const best = new Int32Array(n).fill(INF);
    let marked = new Set();

    for (const stop of access) {
      tau[0][stop] = startTime;
      best[stop] = startTime;
      accessOnly[0][stop] = 1;
      marked.add(stop);
    }

    for (let k = 1; k <= MAX_ROUNDS; k += 1) {
      tau.push(Int32Array.from(tau[k - 1]));
      accessOnly.push(Uint8Array.from(accessOnly[k - 1]));
      const par = { kind: new Uint8Array(n).fill(3), a: new Int32Array(n), b: new Int32Array(n), c: new Int32Array(n), d: new Int32Array(n) }; // 3 = inherited
      parent.push(par);

      const queue = new Map();
      for (const stop of marked) {
        const list = stopPatterns[stop];
        for (let i = 0; i < list.length; i += 2) {
          const pi = list[i];
          if (!table.entries[pi].length || !allowedTypes.has(patterns[pi].route.type)) continue;
          const current = queue.get(pi);
          if (current === undefined || list[i + 1] < current) queue.set(pi, list[i + 1]);
        }
      }

      const improved = new Set();
      for (const [pi, startPos] of queue) {
        const pattern = patterns[pi];
        const list = table.entries[pi];
        let entry = null;
        let entryIndex = -1;
        let boardPos = -1;

        for (let pos = startPos; pos < pattern.stops.length; pos += 1) {
          const stop = pattern.stops[pos];

          if (entry) {
            const arrival = entry.trip.arr[pos];
            if (arrival >= 0 && arrival + entry.offset < best[stop]) {
              const time = arrival + entry.offset;
              tau[k][stop] = time;
              best[stop] = time;
              accessOnly[k][stop] = 0;
              par.kind[stop] = 1;
              par.a[stop] = pi;
              par.b[stop] = entryIndex;
              par.c[stop] = boardPos;
              par.d[stop] = pos;
              improved.add(stop);
            }
          }

          const ready = tau[k - 1][stop];
          if (ready < INF) {
            const threshold = ready + (accessOnly[k - 1][stop] ? 0 : MIN_TRANSFER_SECONDS);
            const candidate = firstDeparture(list, pos, threshold);
            if (candidate !== -1 && (entryIndex === -1 || candidate < entryIndex)) {
              entryIndex = candidate;
              entry = list[candidate];
              boardPos = pos;
            }
          }
        }
      }

      // Walk (for free) between nearby stops from anything a vehicle just reached.
      const reached = new Set(improved);
      for (const stop of improved) {
        for (const other of footpaths[stop]) {
          if (tau[k][stop] < best[other]) {
            tau[k][other] = tau[k][stop];
            best[other] = tau[k][stop];
            accessOnly[k][other] = 0;
            par.kind[other] = 2;
            par.a[other] = stop;
            reached.add(other);
          }
        }
      }

      marked = reached;
      if (marked.size === 0) break;
    }

    return { tau, parent };
  }

  /** Follow parent pointers back from (round k, stop) into ride/walk segments, in travel order. */
  function reconstruct(result, k, stop) {
    const segments = [];
    let round = k;
    let current = stop;
    for (let guard = 0; guard < 64; guard += 1) {
      const par = result.parent[round];
      const kind = round === 0 ? 0 : par.kind[current];
      if (kind === 3) {
        round -= 1; // label came from an earlier round
      } else if (kind === 2) {
        segments.unshift({ type: "walk", from: par.a[current], to: current });
        current = par.a[current];
      } else if (kind === 1) {
        segments.unshift({ type: "ride", pattern: par.a[current], entry: par.b[current], boardPos: par.c[current], alightPos: par.d[current] });
        current = patterns[par.a[current]].stops[par.c[current]];
        round -= 1;
      } else {
        return { segments, accessStop: current };
      }
    }
    return null;
  }

  // --- helpers for access / egress ------------------------------------------------------------------
  function candidateStops(point, wantRail, wantBus, served) {
    const rows = [];
    for (let i = 0; i < stops.length; i += 1) {
      if (!served[i]) continue;
      const isRail = stopTypes[i] & 1;
      const isBus = stopTypes[i] & 2;
      if (!((wantRail && isRail) || (wantBus && isBus))) continue;
      rows.push({ stop: i, km: distanceKm(point, stops[i]), rail: Boolean(isRail && wantRail), bus: Boolean(isBus && wantBus) });
    }
    rows.sort((a, b) => a.km - b.km);

    // Walking is free, so a far station could "win" on arrival time alone. To keep trips sensible we only use the
    // nearest stop of each kind plus any others about as close (within 1.5x the nearest distance, at least 1 km).
    const chosen = new Map();
    const take = (filter, limit, maxKm) => {
      let count = 0;
      let nearest = null;
      for (const row of rows) {
        if (count >= limit || row.km > maxKm) break;
        if (!filter(row)) continue;
        if (nearest === null) nearest = row.km;
        else if (row.km > Math.max(1, nearest * 1.5)) break;
        chosen.set(row.stop, row.km);
        count += 1;
      }
    };
    if (wantRail) take((r) => r.rail, 3, RAIL_RADIUS_KM);
    if (wantBus) take((r) => r.bus, 4, BUS_RADIUS_KM);
    return chosen; // Map stop -> km from point
  }

  function describeStop(stopIndex, timeSeconds, date, kind) {
    const s = stops[stopIndex];
    const out = { name: s.name, lat: s.lat, lon: s.lon, stopId: s.id };
    if (timeSeconds != null) out[kind] = isoAt(date, timeSeconds);
    return out;
  }

  function buildItinerary(result, k, egressStop, table, date, from, to, accessKm, egressKm) {
    const rebuilt = reconstruct(result, k, egressStop);
    if (!rebuilt) return null;
    const { segments, accessStop } = rebuilt;
    const rides = segments.filter((s) => s.type === "ride");
    if (!rides.length) return null;

    const legs = [];
    let walkMeters = 0;
    const addWalk = (fromPlace, toPlace, km) => {
      const meters = Math.round(km * 1000);
      if (meters < 30) return;
      walkMeters += meters;
      legs.push({ mode: "WALK", duration: 0, distanceMeters: meters, from: fromPlace, to: toPlace });
    };

    const place = (point, name) => ({ name: name || "Selected location", lat: point.lat, lon: point.lon });
    addWalk(place(from, from.name), { name: stops[accessStop].name, lat: stops[accessStop].lat, lon: stops[accessStop].lon, stopId: stops[accessStop].id }, accessKm.get(accessStop) ?? distanceKm(from, stops[accessStop]));

    let previousArrival = null;
    let totalWait = 0;
    for (const segment of segments) {
      if (segment.type === "walk") {
        const a = stops[segment.from];
        const b = stops[segment.to];
        addWalk({ name: a.name, lat: a.lat, lon: a.lon, stopId: a.id }, { name: b.name, lat: b.lat, lon: b.lon, stopId: b.id }, distanceKm(a, b));
        continue;
      }
      const pattern = patterns[segment.pattern];
      const entry = table.entries[segment.pattern][segment.entry];
      const dep = entry.trip.dep[segment.boardPos] + entry.offset;
      const arr = entry.trip.arr[segment.alightPos] + entry.offset;
      const wait = previousArrival == null ? 0 : Math.max(0, dep - previousArrival);
      totalWait += wait;
      previousArrival = arr;

      const callStops = [];
      for (let pos = segment.boardPos; pos <= segment.alightPos; pos += 1) {
        const s = stops[pattern.stops[pos]];
        const t = pos === segment.boardPos ? entry.trip.dep[pos] : entry.trip.arr[pos];
        callStops.push({ name: s.name, lat: s.lat, lon: s.lon, time: t >= 0 ? isoAt(date, t + entry.offset) : null });
      }

      legs.push({
        mode: pattern.route.type === RAIL ? "RAIL" : "BUS",
        route: pattern.route.shortName,
        routeLongName: pattern.route.longName,
        headsign: entry.trip.headsign || null,
        tripId: entry.trip.id,
        duration: arr - dep,
        waitMinutes: Math.round(wait / 60),
        from: describeStop(pattern.stops[segment.boardPos], dep, date, "departure"),
        to: describeStop(pattern.stops[segment.alightPos], arr, date, "arrival"),
        stops: callStops,
      });
    }

    addWalk(
      { name: stops[egressStop].name, lat: stops[egressStop].lat, lon: stops[egressStop].lon, stopId: stops[egressStop].id },
      place(to, to.name),
      egressKm.get(egressStop) ?? distanceKm(stops[egressStop], to)
    );

    const firstRide = legs.find((l) => l.mode !== "WALK");
    const lastRide = [...legs].reverse().find((l) => l.mode !== "WALK");
    const start = Date.parse(`${firstRide.from.departure}Z`);
    const end = Date.parse(`${lastRide.to.arrival}Z`);

    return {
      duration: Math.round((end - start) / 1000),
      startTime: firstRide.from.departure,
      endTime: lastRide.to.arrival,
      walkDistance: walkMeters,
      waitMinutes: Math.round(totalWait / 60),
      transfers: rides.length - 1,
      source: "static-gtfs",
      legs,
    };
  }

  /** Best journey leaving at/after startTime: smallest round count within 10 minutes of the earliest arrival. */
  function searchOnce(table, allowedTypes, accessMap, egressMap, startTime, date, from, to) {
    const result = raptor(table, allowedTypes, accessMap.keys(), startTime);
    const options = [];
    for (let k = 1; k < result.parent.length; k += 1) {
      let pick = null;
      for (const [stop, km] of egressMap) {
        if (result.parent[k].kind[stop] === 3 || result.parent[k].kind[stop] === 0) continue;
        const time = result.tau[k][stop];
        if (time >= INF) continue;
        if (!pick || time < pick.time || (time === pick.time && km < pick.km)) pick = { stop, time, km };
      }
      if (pick) options.push({ k, ...pick });
    }
    if (!options.length) return null;

    const earliest = Math.min(...options.map((o) => o.time));
    const chosen = options.filter((o) => o.time <= earliest + 600).sort((a, b) => a.k - b.k)[0];
    return buildItinerary(result, chosen.k, chosen.stop, table, date, from, to, accessMap, egressMap);
  }

  // --- public API -----------------------------------------------------------------------------------
  /**
   * query = { from:{lat,lon,name?}, to:{lat,lon,name?}, date:"YYYY-MM-DD", seconds:<since midnight>,
   *           arriveBy:boolean, rail:boolean, bus:boolean, limit?:number }
   * Returns { itineraries, warnings, message? }.
   */
  function plan(query) {
    const { from, to, date, seconds, arriveBy = false, rail = true, bus = true, limit = 5 } = query;
    const warnings = [];

    // If the schedule data doesn't cover the requested date (static GTFS feeds expire), reuse the nearest
    // covered day with the same weekday so the user still gets a realistic trip, and say so.
    const feedsList = data.feeds ?? [];
    const covered = (d) => feedsList.every((feed) => feedDates.get(feed.name)?.has(d));
    let serviceDate = date;
    if (feedsList.length && !covered(date)) {
      const gaps = feedsList.filter((feed) => !feedDates.get(feed.name)?.has(date));
      const range = gaps.map((feed) => `${feedLabel(feed.name)} data covers ${feed.start} to ${feed.end}`).join("; ");
      let substitute = null;
      for (let weeks = 1; weeks <= 60 && !substitute; weeks += 1) {
        const earlier = addDays(date, -7 * weeks);
        const later = addDays(date, 7 * weeks);
        if (covered(earlier)) substitute = earlier;
        else if (covered(later)) substitute = later;
      }
      if (substitute) {
        serviceDate = substitute;
        const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "long", timeZone: "UTC" });
        warnings.push(`The schedule data doesn't include ${date} (${range}). Showing the typical ${weekday} timetable from ${substitute}; real times may differ.`);
      } else {
        warnings.push(`The schedule data has no service on ${date} (${range}).`);
      }
    }

    const table = dayTable(serviceDate);
    const allowedTypes = new Set([...(rail ? [RAIL] : []), ...(bus ? [BUS] : [])]);
    const accessMap = candidateStops(from, rail, bus, table.served);
    const egressMap = candidateStops(to, rail, bus, table.served);

    if (accessMap.size === 0 || egressMap.size === 0) {
      const where = accessMap.size === 0 ? "start" : "destination";
      const what = rail && !bus ? "train station" : bus && !rail ? "bus stop" : "GO stop";
      const radius = rail && !bus ? RAIL_RADIUS_KM : bus && !rail ? BUS_RADIUS_KM : RAIL_RADIUS_KM;
      const message = table.served.every((v) => !v)
        ? `No transit service is scheduled for ${date}.`
        : `No ${what} with service was found within ${radius} km of the ${where}.`;
      return { itineraries: [], warnings, message };
    }

    const found = [];
    const seen = new Set();
    const horizon = arriveBy ? Math.max(WINDOW_START, seconds - 4 * 3600) : seconds;
    const stopAt = arriveBy ? seconds : Math.min(WINDOW_END, seconds + 8 * 3600);
    let cursor = horizon;

    for (let i = 0; i < 80 && cursor <= stopAt; i += 1) {
      const itinerary = searchOnce(table, allowedTypes, accessMap, egressMap, cursor, date, from, to);
      if (!itinerary) break;
      const firstRide = itinerary.legs.find((l) => l.mode !== "WALK");
      const key = itinerary.legs.filter((l) => l.mode !== "WALK").map((l) => `${l.tripId}@${l.from.stopId}`).join(">");
      const departureSeconds = (Date.parse(`${firstRide.from.departure}Z`) - Date.parse(`${date}T00:00:00Z`)) / 1000;
      if (!seen.has(key)) {
        seen.add(key);
        found.push({ itinerary, departureSeconds });
      }
      cursor = Math.max(cursor + 1, departureSeconds + 60);
      if (!arriveBy && found.length >= limit) break;
    }

    let itineraries;
    if (arriveBy) {
      const arriveLimit = Date.parse(`${date}T00:00:00Z`) / 1000 + seconds;
      itineraries = found
        .filter(({ itinerary }) => Date.parse(`${itinerary.endTime}Z`) / 1000 <= arriveLimit)
        .sort((a, b) => b.departureSeconds - a.departureSeconds)
        .slice(0, limit)
        .map((f) => f.itinerary);
    } else {
      itineraries = found.map((f) => f.itinerary);
    }

    const message = itineraries.length
      ? undefined
      : arriveBy
        ? "No trip arrives by that time in the schedule data."
        : "No trip was found in the next 8 hours.";
    return { itineraries, warnings, message };
  }

  return { plan, stats: { stops: stops.length, patterns: patterns.length, trips: trips.length } };
}
