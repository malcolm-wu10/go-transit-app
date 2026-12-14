import test from "node:test";
import assert from "node:assert/strict";
import { bearingBetween, nextHeading, metersBetween } from "../src/lib/heading.js";
import { vehicleIconName } from "../src/lib/vehicleIcons.js";

const near = (a, b, eps = 1) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const origin = [-79.4, 43.7];

test("bearing points along the compass", () => {
  near(bearingBetween(origin, [-79.4, 43.71]), 0);
  near(bearingBetween(origin, [-79.39, 43.7]), 90);
  near(bearingBetween(origin, [-79.4, 43.69]), 180);
  near(bearingBetween(origin, [-79.41, 43.7]), 270);
});

test("heading updates when the vehicle moves and is kept when it is stopped", () => {
  const moved = nextHeading(null, origin, [-79.39, 43.7]);
  near(moved, 90);
  assert.equal(nextHeading(moved, origin, [-79.40001, 43.7]), moved, "a few metres of GPS jitter keeps the old heading");
  assert.equal(nextHeading(null, origin, origin), null, "never moved: unknown");
  assert.equal(nextHeading(null, undefined, origin), null, "first sighting: unknown");
});

test("metersBetween is roughly right", () => {
  near(metersBetween(origin, [-79.4, 43.701]), 111, 2);
});

test("icon name depends on mode and whether the heading is known", () => {
  assert.equal(vehicleIconName(true, 40), "veh-train-arrow");
  assert.equal(vehicleIconName(false, 0), "veh-bus-arrow");
  assert.equal(vehicleIconName(true, null), "veh-train-dot");
  assert.equal(vehicleIconName(false, null), "veh-bus-dot");
});
