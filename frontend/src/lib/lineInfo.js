import linesJson from "../data/generated/lines.json";
import { readableOnDark } from "./colors.js";
import { lineCodeOf } from "./vehicles.js";

// --- line data ---------------------------------------------------------------

// The map's dark theme reads `colorDark` (falling back to `color`); fill it in where the data has none.
for (const f of linesJson.features) {
  const p = f.properties ?? {};
  if (p.color && !p.colorDark) p.colorDark = readableOnDark(p.color);
}
export const linesGeoJson = linesJson;

const info = new Map();
for (const f of linesJson.features) {
  const p = f.properties ?? {};
  if (p.type !== 2) continue;
  const code = lineCodeOf(p.shortName ?? p.routeId);
  if (!info.has(code)) {
    info.set(code, {
      code,
      name: code === "UP" ? "UP Express" : p.longName || p.name || code,
      color: p.color || "#666666",
      colorDark: p.colorDark || p.color || "#999999",
    });
  }
}

export const RAIL_LINES = [...info.values()];

export const BUS_COLOR = "#6b7280";
const BUS_COLOR_DARK = "#9aa3b2";

export function lineColor(routeId, dark = false) {
  const line = info.get(lineCodeOf(routeId));
  if (!line) return dark ? BUS_COLOR_DARK : BUS_COLOR;
  return dark ? line.colorDark : line.color;
}
