import fetch from "node-fetch";
import GtfsRealtimeBindings from "gtfs-realtime-bindings";

const { transit_realtime: transitRealtime } = GtfsRealtimeBindings;

/**
 * Fetches a GTFS-RT protobuf feed and decodes it into plain JS objects.
 * GTFS-RT is delivered as binary protobuf, not JSON — that's the main gotcha
 * people hit the first time they touch a feed like this.
 */
async function fetchFeed(url, apiKey) {
  // Metrolinx expects the key as a ?key= query parameter (a Bearer header gets 401).
  const requestUrl = new URL(url);
  if (apiKey) requestUrl.searchParams.set("key", apiKey);
  const res = await fetch(requestUrl);

  if (!res.ok) {
    throw new Error(`GTFS-RT fetch failed (${res.status}) for ${url}`);
  }

  const buffer = await res.arrayBuffer();
  const feed = transitRealtime.FeedMessage.decode(new Uint8Array(buffer));
  return feed.entity ?? [];
}

/**
 * Normalizes a VehiclePositions feed entity into the shape the frontend wants.
 */
function normalizeVehicle(entity) {
  const v = entity.vehicle;
  if (!v || !v.position) return null;

  return {
    id: entity.id,
    vehicleLabel: v.vehicle?.label ?? v.vehicle?.id ?? entity.id,
    tripId: v.trip?.tripId ?? null,
    routeId: v.trip?.routeId ?? null,
    latitude: v.position.latitude,
    longitude: v.position.longitude,
    bearing: v.position.bearing ?? null,
    speed: v.position.speed ?? null,
    currentStatus: v.currentStatus ?? null,
    stopId: v.stopId ?? null,
    timestamp: v.timestamp ? Number(v.timestamp) : null,
    occupancyStatus: v.occupancyStatus ?? null,
  };
}

/**
 * Normalizes a TripUpdates feed entity — useful for the hover popup
 * (next stop, delay, scheduled vs predicted time).
 */
function normalizeTripUpdate(entity) {
  const t = entity.tripUpdate;
  if (!t) return null;

  return {
    tripId: t.trip?.tripId ?? null,
    routeId: t.trip?.routeId ?? null,
    vehicleLabel: t.vehicle?.label ?? t.vehicle?.id ?? null,
    stopTimeUpdates: (t.stopTimeUpdate ?? []).map((s) => ({
      stopId: s.stopId,
      arrivalDelay: s.arrival?.delay ?? null,
      arrivalTime: s.arrival?.time ? Number(s.arrival.time) : null,
      departureDelay: s.departure?.delay ?? null,
      departureTime: s.departure?.time ? Number(s.departure.time) : null,
      scheduleRelationship: s.scheduleRelationship ?? null,
    })),
  };
}

/**
 * Polls every configured feed (e.g. GO and UP Express) and returns merged { vehicles, tripUpdates }.
 * If one feed fails the others still come through; it only throws when all fail.
 */
export async function pollOnce({ feeds, apiKey }) {
  const results = await Promise.allSettled(feeds.map((f) => pollFeed({ ...f, apiKey })));
  const ok = results.filter((r) => r.status === "fulfilled");
  if (ok.length === 0) throw results[0].reason;
  results
    .filter((r) => r.status === "rejected")
    .forEach((r) => console.error("[gtfs-rt] one feed failed:", r.reason.message));
  return {
    vehicles: ok.flatMap((r) => r.value.vehicles),
    tripUpdates: ok.flatMap((r) => r.value.tripUpdates),
  };
}

async function pollFeed({ vehicleUrl, tripUpdatesUrl, apiKey }) {
  const [vehicleEntities, tripEntities] = await Promise.all([
    fetchFeed(vehicleUrl, apiKey),
    tripUpdatesUrl ? fetchFeed(tripUpdatesUrl, apiKey) : Promise.resolve([]),
  ]);

  const vehicles = vehicleEntities.map(normalizeVehicle).filter(Boolean);
  const tripUpdates = tripEntities.map(normalizeTripUpdate).filter(Boolean);

  // Merge trip update info (delay, next stop) onto each vehicle by tripId,
  // so the frontend gets one flat object per vehicle for the hover popup.
  const tripUpdateByTripId = new Map(tripUpdates.map((t) => [t.tripId, t]));
  const merged = vehicles.map((v) => ({
    ...v,
    tripUpdate: v.tripId ? tripUpdateByTripId.get(v.tripId) ?? null : null,
  }));

  return { vehicles: merged, tripUpdates };
}

/**
 * Starts an interval that polls Metrolinx and calls onUpdate(vehicles) each time.
 * Returns a stop() function.
 */
export function startPolling({ feeds, apiKey, intervalMs, onUpdate, onTripUpdates, onError }) {
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    try {
      const { vehicles, tripUpdates } = await pollOnce({ feeds, apiKey });
      onTripUpdates?.(tripUpdates);
      onUpdate(vehicles);
    } catch (err) {
      onError?.(err);
    } finally {
      if (!stopped) setTimeout(tick, intervalMs);
    }
  };

  tick();

  return () => {
    stopped = true;
  };
}

// --- Service alerts ---------------------------------------------------------

const EFFECT_SEVERITY = {
  NO_SERVICE: "high",
  SIGNIFICANT_DELAYS: "high",
  REDUCED_SERVICE: "high",
  DETOUR: "medium",
  MODIFIED_SERVICE: "medium",
  ADDITIONAL_SERVICE: "info",
};

function pickText(translated) {
  const list = translated?.translation ?? [];
  return (list.find((t) => t.language === "en") ?? list[0])?.text ?? "";
}

export function normalizeAlert(entity) {
  const a = entity.alert;
  if (!a) return null;

  const effect = transitRealtime.Alert.Effect[a.effect] ?? "UNKNOWN_EFFECT";
  const entities = a.informedEntity ?? [];
  const period = a.activePeriod?.[0];

  return {
    id: entity.id,
    headline: pickText(a.headerText),
    description: pickText(a.descriptionText),
    effect,
    cause: transitRealtime.Alert.Cause[a.cause] ?? "UNKNOWN_CAUSE",
    severity: EFFECT_SEVERITY[effect] ?? "info",
    routeIds: [...new Set(entities.map((e) => e.routeId).filter(Boolean))],
    stopIds: [...new Set(entities.map((e) => e.stopId).filter(Boolean))],
    start: period?.start ? Number(period.start) : null,
    end: period?.end ? Number(period.end) : null,
  };
}

/** Fetches every alert feed and returns one merged, normalized list (high severity first). */
export async function pollAlerts({ urls, apiKey }) {
  const results = await Promise.allSettled(urls.map((u) => fetchFeed(u, apiKey)));
  const ok = results.filter((r) => r.status === "fulfilled");
  if (ok.length === 0) throw results[0].reason;
  const order = { high: 0, medium: 1, info: 2 };
  return ok
    .flatMap((r) => r.value.map(normalizeAlert))
    .filter((a) => a && a.headline)
    .sort((x, y) => order[x.severity] - order[y.severity]);
}
