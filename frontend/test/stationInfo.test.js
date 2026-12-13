import test from "node:test";
import assert from "node:assert/strict";
import { departureRow, parkingSummary, trainLocation } from "../src/lib/stationInfo.js";

const names = { UN: "Union Station GO", OS: "Oshawa GO" };
const nameOf = (id) => names[id] ?? id; // departures fall back to the raw code
const knownOnly = (id) => names[id] ?? null; // train location skips junction codes

test("departureRow shows line, destination and lateness", () => {
  const row = departureRow({ tripId: "t1", routeId: "11260127-LE", time: 1_000_000, delaySeconds: 420, lastStopId: "OS" }, nameOf);
  assert.equal(row.line, "LE");
  assert.equal(row.to, "Oshawa GO");
  assert.equal(row.delayText, "7 min late");
  assert.equal(row.late, true);

  const onTime = departureRow({ tripId: "t2", routeId: "UP", time: 1, delaySeconds: 0, lastStopId: null }, nameOf);
  assert.equal(onTime.delayText, "On time");
  assert.equal(onTime.late, false);
  assert.equal(departureRow({ tripId: "t3", routeId: "UP", time: 1, delaySeconds: null }, nameOf).delayText, "");
});

test("parkingSummary", () => {
  assert.equal(parkingSummary([], 0), null);
  assert.equal(parkingSummary([{ name: "Main Lot", spots: 100 }], 100), "100 spots");
  assert.equal(
    parkingSummary([{ name: "Main Lot", spots: 319 }, { name: "North Lot", spots: 534 }], 853),
    "853 spots: Main Lot 319 · North Lot 534"
  );
});

test("trainLocation prefers the current station and skips unknown codes", () => {
  assert.equal(trainLocation({ atStationCode: "UN" }, knownOnly), "At Union Station GO");
  assert.equal(trainLocation({ prevStopCode: "UN", nextStopCode: "OS" }, knownOnly), "Between Union Station GO and Oshawa GO");
  assert.equal(trainLocation({ prevStopCode: "BAYL", nextStopCode: "OS" }, knownOnly), "Heading to Oshawa GO");
  assert.equal(trainLocation({ prevStopCode: "UN", nextStopCode: "DURJ" }, knownOnly), "Just left Union Station GO");
  assert.equal(trainLocation({ prevStopCode: "BAYL", nextStopCode: "DURJ" }, knownOnly), null);
  assert.equal(trainLocation(null, knownOnly), null);
  assert.equal(trainLocation({}, knownOnly), null);
});
