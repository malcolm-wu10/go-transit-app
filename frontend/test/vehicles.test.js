import test from "node:test";
import assert from "node:assert/strict";
import {
  ageSeconds,
  delayColor,
  delayLabel,
  delayMinutes,
  filterVehicles,
  freshnessLabel,
  isRailRoute,
  lineCodeOf,
} from "../src/lib/vehicles.js";

const v = (routeId, delaySeconds) => ({
  id: `${routeId}-${delaySeconds}`,
  routeId,
  tripUpdate: delaySeconds == null ? null : { stopTimeUpdates: [{ stopId: "X", arrivalDelay: delaySeconds }] },
});

test("lineCodeOf strips schedule prefixes and maps GT to KI", () => {
  assert.equal(lineCodeOf("11260127-LW"), "LW");
  assert.equal(lineCodeOf("09261126-GT"), "KI");
  assert.equal(lineCodeOf("UP"), "UP");
  assert.equal(lineCodeOf(null), "");
});

test("isRailRoute separates trains from buses", () => {
  assert.equal(isRailRoute("11260127-LW"), true);
  assert.equal(isRailRoute("UP"), true);
  assert.equal(isRailRoute("11260127-65"), false);
});

test("delayMinutes uses the first stop update that has a delay", () => {
  assert.equal(delayMinutes(v("11260127-LW", 600)), 10);
  assert.equal(delayMinutes(v("11260127-LW", -120)), -2);
  assert.equal(delayMinutes(v("11260127-LW", null)), null);
  assert.equal(
    delayMinutes({ tripUpdate: { stopTimeUpdates: [{ stopId: "A" }, { stopId: "B", departureDelay: 300 }] } }),
    5
  );
});

test("delay labels and colours", () => {
  assert.equal(delayLabel(0), "On time");
  assert.equal(delayLabel(7), "7 min late");
  assert.equal(delayLabel(-3), "3 min early");
  assert.equal(delayLabel(null), "");
  assert.notEqual(delayColor(0), delayColor(10));
  assert.equal(delayColor(null), "#8a8f98");
});

test("filterVehicles applies mode, line, delay and master toggles", () => {
  const list = [v("11260127-LW", 0), v("11260127-LE", 900), v("UP", 0), v("11260127-65", 600), v("11260127-21", 0)];

  assert.equal(filterVehicles(list).length, 5);
  assert.equal(filterVehicles(list, { showVehicles: false }).length, 0);
  assert.deepEqual(filterVehicles(list, { buses: false }).map((x) => x.routeId), ["11260127-LW", "11260127-LE", "UP"]);
  assert.deepEqual(filterVehicles(list, { trains: false }).map((x) => x.routeId), ["11260127-65", "11260127-21"]);
  assert.equal(filterVehicles(list, { hiddenLines: ["LW", "UP"] }).length, 3);
  assert.deepEqual(filterVehicles(list, { delayedOnly: true }).map((x) => x.routeId), ["11260127-LE", "11260127-65"]);
});

test("freshness helpers", () => {
  assert.equal(ageSeconds(null), null);
  assert.equal(ageSeconds(1000, 13000), 12);
  assert.equal(freshnessLabel(null), "waiting for data");
  assert.equal(freshnessLabel(2), "updated just now");
  assert.equal(freshnessLabel(30), "updated 30s ago");
  assert.equal(freshnessLabel(150), "updated 2 min ago");
});
