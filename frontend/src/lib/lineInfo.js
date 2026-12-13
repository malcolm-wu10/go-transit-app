import linesGeoJson from "../data/generated/lines.json";
import { lineCodeOf } from "./vehicles.js";

// Official colours/names for each rail line, taken from the GTFS-derived lines.json.
const info = new Map();
for (const f of linesGeoJson.features) {
  const p = f.properties ?? {};
  if (p.type !== 2) continue;
  const code = lineCodeOf(p.shortName ?? p.routeId);
  if (!info.has(code)) {
    info.set(code, {
      code,
      name: code === "UP" ? "UP Express" : p.longName || p.name || code,
      color: p.color || "#666666",
    });
  }
}

export const RAIL_LINES = [...info.values()];

export const BUS_COLOR = "#6b7280";

export function lineColor(routeId) {
  return info.get(lineCodeOf(routeId))?.color ?? BUS_COLOR;
}
