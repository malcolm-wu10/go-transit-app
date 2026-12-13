// Colour helpers (pure, unit tested).

export function hexToRgb(hex) {
  const h = String(hex).replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function rgbToHex(rgb) {
  return `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
}

// WCAG relative luminance.
export function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const DARK_MAP_LUMINANCE = 0.012; // roughly the dark basemap / dark panel background
export const MIN_CONTRAST_ON_DARK = 3.5; // WCAG asks 3:1 for graphics; a little extra for thin lines

/** Lightens a colour toward white until it stands out against the dark basemap. */
export function readableOnDark(hex) {
  if (!hex || !/^#?[0-9a-f]{3,6}$/i.test(hex)) return hex;
  let rgb = hexToRgb(hex);
  for (let i = 0; i < 12; i++) {
    const contrast = (luminance(rgb) + 0.05) / (DARK_MAP_LUMINANCE + 0.05);
    if (contrast >= MIN_CONTRAST_ON_DARK) break;
    rgb = rgb.map((c) => c + (255 - c) * 0.12);
  }
  return rgbToHex(rgb);
}

/** Colour for a small mark drawn on top of `hex`: near-black on light fills, white on dark fills. */
export function glyphColor(hex) {
  if (!hex || !/^#?[0-9a-f]{3,6}$/i.test(hex)) return "#ffffff";
  return luminance(hexToRgb(hex)) > 0.35 ? "#111827" : "#ffffff";
}
