// Pure helpers for vehicle filtering/colouring. No React or map imports so they can be unit tested.

export const DELAYED_MINUTES = 5;

// GO rail + UP Express. "GT" is the Kitchener line's code in the static timetable; the app calls it "KI".
const RAIL_CODES = new Set(["LW", "LE", "ST", "KI", "GT", "BR", "MI", "RH", "UP"]);

/** "11260127-LW" -> "LW", "UP" -> "UP", "09261126-GT" -> "KI". */
export function lineCodeOf(routeId) {
  const code = String(routeId ?? "").split("-").pop().toUpperCase();
  return code === "GT" ? "KI" : code;
}

export function isRailRoute(routeId) {
  return RAIL_CODES.has(lineCodeOf(routeId));
}

/** Delay in whole minutes from the first stop update that has one, or null if unknown. */
export function delayMinutes(vehicle) {
  for (const update of vehicle?.tripUpdate?.stopTimeUpdates ?? []) {
    const seconds = update.arrivalDelay ?? update.departureDelay;
    if (seconds != null) return Math.round(seconds / 60);
  }
  return null;
}

export function delayLabel(minutes) {
  if (minutes == null) return "";
  if (minutes > 0) return `${minutes} min late`;
  if (minutes < 0) return `${Math.abs(minutes)} min early`;
  return "On time";
}

/** Green = on time, amber = a few minutes late, red = delayed, grey = unknown. */
export function delayColor(minutes) {
  if (minutes == null) return "#8a8f98";
  if (minutes >= DELAYED_MINUTES) return "#e5322d";
  if (minutes >= 2) return "#f5a300";
  return "#2e9e4f";
}

/** GTFS-RT current_status: 1 = stopped at a stop, 0 = arriving, otherwise in motion. */
export function vehicleStatus(vehicle) {
  if (vehicle?.currentStatus === 1) return "At station";
  if (vehicle?.currentStatus === 0) return "Arriving at station";
  return "In motion";
}

export const DEFAULT_FILTERS = {
  showVehicles: true,
  trains: true,
  buses: true,
  delayedOnly: false,
  hiddenLines: [],
};

export function filterVehicles(vehicles, filters = DEFAULT_FILTERS) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  if (!f.showVehicles) return [];

  return vehicles.filter((v) => {
    const rail = isRailRoute(v.routeId);
    if (rail && !f.trains) return false;
    if (!rail && !f.buses) return false;
    if (rail && f.hiddenLines.includes(lineCodeOf(v.routeId))) return false;
    if (f.delayedOnly) {
      const delay = delayMinutes(v);
      if (delay == null || delay < DELAYED_MINUTES) return false;
    }
    return true;
  });
}

/** Seconds since `updatedAt` (epoch ms), or null when nothing has arrived yet. */
export function ageSeconds(updatedAt, now = Date.now()) {
  return updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
}

export const STALE_AFTER_SECONDS = 90;

export function freshnessLabel(age) {
  if (age == null) return "waiting for data";
  if (age < 5) return "updated just now";
  if (age < 60) return `updated ${age}s ago`;
  return `updated ${Math.floor(age / 60)} min ago`;
}
