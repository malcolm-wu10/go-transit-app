// Pure formatting helpers for station popups and the vehicle panel (unit tested).
import { delayLabel, lineCodeOf } from "./vehicles.js";

export function formatClock(epochSeconds) {
  return new Date(epochSeconds * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** One departures-board row from a backend departure and a stop-name lookup. */
export function departureRow(d, nameOf) {
  const delayMin = d.delaySeconds == null ? null : Math.round(d.delaySeconds / 60);
  return {
    key: `${d.tripId}-${d.time}`,
    time: formatClock(d.time),
    line: lineCodeOf(d.routeId),
    to: d.lastStopId ? nameOf(d.lastStopId) : "",
    delayText: delayMin == null ? "" : delayLabel(delayMin),
    late: delayMin != null && delayMin >= 5,
  };
}

/** "853 spots: Main Lot 319 · North Lot 534", or null when the station has no parking. */
export function parkingSummary(parkings = [], total = 0) {
  if (!parkings.length || !total) return null;
  const lots = parkings.map((p) => `${p.name} ${p.spots}`).join(" · ");
  return `${total} spots${parkings.length > 1 ? `: ${lots}` : ""}`;
}

/**
 * Where a train is, in words. `nameOf` should return null for codes that aren't passenger stations
 * (junctions etc.), which are skipped rather than shown as raw codes.
 */
export function trainLocation(info, nameOf) {
  if (!info) return null;
  const at = info.atStationCode && nameOf(info.atStationCode);
  const prev = info.prevStopCode && nameOf(info.prevStopCode);
  const next = info.nextStopCode && nameOf(info.nextStopCode);
  if (at) return `At ${at}`;
  if (prev && next) return `Between ${prev} and ${next}`;
  if (next) return `Heading to ${next}`;
  if (prev) return `Just left ${prev}`;
  return null;
}
