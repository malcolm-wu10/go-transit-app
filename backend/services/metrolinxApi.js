import fetch from "node-fetch";

const BASE = "https://api.openmetrolinx.com/OpenDataAPI/api/V1/";

async function getJson(path, apiKey) {
  const url = new URL(BASE + path);
  url.searchParams.set("key", apiKey); // Metrolinx wants the key as a query parameter
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Metrolinx ${path.split("/")[0]} request failed (${res.status})`);
  return res.json();
}

// --- Station details --------------------------------------------------------

export function normalizeStopDetails(raw) {
  const s = raw?.Stop;
  if (!s) return null;

  const parkings = (s.Parkings ?? []).map((p) => ({
    name: String(p.Name ?? p.Type ?? "Parking").trim(),
    spots: Number(p.ParkSpots) || 0,
  }));

  return {
    code: s.Code,
    name: s.StopName,
    address: [s.StreetNumber, s.StreetName, s.City].filter(Boolean).join(" ").replace(/\s+/g, " ").trim(),
    intersection: s.Intersection || null,
    isTrain: Boolean(s.IsTrain),
    isBus: Boolean(s.IsBus),
    ticketSales: s.TicketSales || null,
    drivingDirections: s.DrivingDirections ? s.DrivingDirections.trim() : null,
    facilities: (s.Facilities ?? []).map((f) => ({ code: f.Code, description: String(f.Description).trim() })),
    parkings,
    totalParkingSpots: parkings.reduce((sum, p) => sum + p.spots, 0),
  };
}

export async function fetchStopDetails(code, apiKey) {
  return normalizeStopDetails(await getJson(`Stop/Details/${encodeURIComponent(code)}`, apiKey));
}

// --- Train details (cars, schedule, where the train is) ---------------------

export function normalizeTrainTrip(t) {
  return {
    tripNumber: String(t.TripNumber),
    lineCode: String(t.LineCode ?? "").trim(),
    cars: t.Cars ? Number(t.Cars) : null,
    startTime: t.StartTime ?? null,
    endTime: t.EndTime ?? null,
    firstStopCode: t.FirstStopCode ?? null,
    lastStopCode: t.LastStopCode ?? null,
    prevStopCode: t.PrevStopCode ?? null,
    nextStopCode: t.NextStopCode ?? null,
    atStationCode: t.AtStationCode ?? null,
    isInMotion: Boolean(t.IsInMotion),
    delaySeconds: typeof t.DelaySeconds === "number" ? t.DelaySeconds : null,
  };
}

/** Returns a Map keyed "LW-1041" (line-trip number) so it can be joined to GTFS-RT trip ids. */
export async function fetchTrainGlance(apiKey) {
  const raw = await getJson("ServiceataGlance/Trains/All", apiKey);
  const trips = raw?.Trips?.Trip ?? [];
  const map = new Map();
  for (const t of trips) {
    const info = normalizeTrainTrip(t);
    map.set(`${info.lineCode}-${info.tripNumber}`, info);
  }
  return map;
}

/** GTFS-RT trip ids look like "20261212-LW-1041"; the last two parts are line and trip number. */
export function glanceKeyForTripId(tripId) {
  const parts = String(tripId ?? "").split("-");
  return parts.length >= 3 ? `${parts[parts.length - 2]}-${parts[parts.length - 1]}` : null;
}

// --- Small TTL cache so we never hammer Metrolinx on every click ------------

export function createCache(ttlMs, now = () => Date.now()) {
  const store = new Map();
  return {
    async get(key, loader) {
      const hit = store.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      const value = await loader();
      store.set(key, { at: now(), value });
      return value;
    },
  };
}
