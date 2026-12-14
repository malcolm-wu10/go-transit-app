import test from "node:test";
import assert from "node:assert/strict";
import { DARK_MAP_LUMINANCE, hexToRgb, luminance, readableOnDark } from "../src/lib/colors.js";

const contrast = (hex) => (luminance(hexToRgb(hex)) + 0.05) / (DARK_MAP_LUMINANCE + 0.05);

test("dark GO line colours are lightened until visible on the dark map", () => {
  for (const dark of ["#003767", "#794500", "#98002e"]) {
    assert.ok(contrast(dark) < 3.5, `${dark} should start too dark`);
    assert.ok(contrast(readableOnDark(dark)) >= 3.5, `${dark} should become readable`);
  }
});

test("already-bright colours are left alone", () => {
  assert.equal(readableOnDark("#f57f25"), "#f57f25");
  assert.equal(readableOnDark("#00853e"), "#00853e");
});

test("lightening keeps the hue direction and ignores bad input", () => {
  const [r, g, b] = hexToRgb(readableOnDark("#003767"));
  assert.ok(b > r && b > g, "navy should stay blue-ish");
  assert.equal(readableOnDark(undefined), undefined);
  assert.equal(readableOnDark("not-a-colour"), "not-a-colour");
});

import { glyphColor } from "../src/lib/colors.js";

test("glyph colour contrasts with the marker fill", () => {
  assert.equal(glyphColor("#98002e"), "#ffffff", "dark red line gets a white mark");
  assert.equal(glyphColor("#ffd34e"), "#111827", "light yellow gets a dark mark");
  assert.equal(glyphColor("#ff2d55"), "#ffffff");
  assert.equal(glyphColor(undefined), "#ffffff");
});
