/**
 * Builds a departures list for one stop from GTFS-RT trip updates (already polled, so no extra API calls).
 * Each trip update lists the remaining stops of a trip with predicted times and delays.
 */
export function upcomingDepartures(tripUpdates, stopId, nowSeconds = Date.now() / 1000, limit = 8) {
  const rows = [];

  for (const trip of tripUpdates) {
    const stops = trip.stopTimeUpdates ?? [];
    const index = stops.findIndex((s) => String(s.stopId) === String(stopId));
    if (index === -1) continue;

    const stop = stops[index];
    const time = stop.departureTime ?? stop.arrivalTime;
    if (!time || time < nowSeconds - 60) continue;

    const last = stops[stops.length - 1];
    // Skip trips that terminate here: nobody boards a train at its last stop.
    if (index === stops.length - 1 && stops.length > 1) continue;

    rows.push({
      tripId: trip.tripId,
      routeId: trip.routeId,
      time,
      delaySeconds: stop.departureDelay ?? stop.arrivalDelay ?? null,
      lastStopId: last?.stopId ?? null,
    });
  }

  return rows.sort((a, b) => a.time - b.time).slice(0, limit);
}
