const toRad = Math.PI / 180;

/** Distance in metres between two [lon, lat] points (equirectangular; fine for short hops). */
export function metersBetween(a, b) {
  const dy = (b[1] - a[1]) * 111320;
  const dx = (b[0] - a[0]) * 111320 * Math.cos(((a[1] + b[1]) / 2) * toRad);
  return Math.hypot(dx, dy);
}

/** Compass bearing in degrees (0 = north, clockwise) from [lon, lat] a to b. */
export function bearingBetween(a, b) {
  const dy = b[1] - a[1];
  const dx = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * toRad);
  return (Math.atan2(dx, dy) / toRad + 360) % 360;
}

/**
 * The feed reports bearing as 0 for every vehicle, so heading is worked out from movement.
 * Returns the new heading if the vehicle moved at least `minMeters`, otherwise the previous one
 * (a stopped vehicle keeps pointing the way it was going), or null if it has never moved.
 */
export function nextHeading(previousHeading, from, to, minMeters = 15) {
  if (!from || !to) return previousHeading ?? null;
  if (metersBetween(from, to) < minMeters) return previousHeading ?? null;
  return bearingBetween(from, to);
}
