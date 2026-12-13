import test from "node:test";
import assert from "node:assert/strict";
import { createRouter } from "../services/transitRouter.js";

const hm = (text) => {
  const [h, m] = text.split(":").map(Number);
  return h * 3600 + m * 60;
};

// A --8km-- B --8km-- C --8km-- D, plus a bus stop C2 about 200 m from rail station C.
const stops = [
  { id: "go:A", name: "A Station", lat: 43.7, lon: -79.5, feed: "go" },
  { id: "go:B", name: "B Station", lat: 43.7, lon: -79.4, feed: "go" },
  { id: "go:C", name: "C Station", lat: 43.7, lon: -79.3, feed: "go" },
  { id: "go:C2", name: "C Bus Loop", lat: 43.7018, lon: -79.3, feed: "go" },
  { id: "go:D", name: "D Terminal", lat: 43.7, lon: -79.2, feed: "go" },
];
const [A, B, C, C2, D] = [0, 1, 2, 3, 4];

const routes = [
  { id: "go:R1", shortName: "LW", longName: "Rail Line", type: 2 },
  { id: "go:R2", shortName: "10", longName: "Bus Ten", type: 3 },
];

const trip = (id, routeId, serviceId, calls) => ({
  id,
  routeId,
  serviceId,
  headsign: "",
  stops: calls.map(([s]) => s),
  arr: calls.map(([, a]) => hm(a)),
  dep: calls.map(([, a, d]) => hm(d ?? a)),
});

const SAT = "2026-11-20"; // the day most tests run on
const trips = [
  trip("rail-0800", "go:R1", "go:S1", [[A, "08:00"], [B, "08:10"], [C, "08:20"]]),
  trip("rail-0815", "go:R1", "go:S1", [[A, "08:15"], [B, "08:25"], [C, "08:35"]]),
  trip("rail-0830", "go:R1", "go:S1", [[A, "08:30"], [B, "08:40"], [C, "08:50"]]),
  // bus leaves C2 only 1 minute after the 08:00 train gets to C: too tight, must be skipped
  trip("bus-0821", "go:R2", "go:S1", [[C2, "08:21"], [D, "08:35"]]),
  trip("bus-0840", "go:R2", "go:S1", [[C2, "08:40"], [D, "08:55"]]),
  // only runs the next day
  trip("rail-next-day", "go:R1", "go:S2", [[A, "07:00"], [B, "07:10"]]),
  // previous service day's last train runs past midnight (24:10 = 00:10 on SAT)
  trip("rail-late", "go:R1", "go:S0", [[A, "24:10"], [B, "24:20"]]),
];

const services = new Map([
  ["go:S0", new Set(["2026-11-19"])],
  ["go:S1", new Set([SAT])],
  ["go:S2", new Set(["2026-11-21"])],
]);

const router = createRouter({ stops, routes, services, trips, feeds: [{ name: "go", start: "2026-09-10", end: "2026-11-27" }] });
const at = (point, name) => ({ lat: point[0], lon: point[1], name });
const NEAR_A = [43.7036, -79.5]; // ~400 m north of A
const NEAR_C = [43.7, -79.2985]; // ~120 m east of C
const NEAR_D = [43.7, -79.2]; // right at D
const FAR = [43.9, -79.9];

test("custom locations snap to the nearest stops and include walking legs", () => {
  const out = router.plan({ from: at(NEAR_A), to: at(NEAR_C), date: SAT, seconds: hm("07:55"), rail: true, bus: false });
  const trip1 = out.itineraries[0];
  assert.deepEqual(trip1.legs.map((l) => l.mode), ["WALK", "RAIL", "WALK"]);
  assert.equal(trip1.legs[0].to.name, "A Station");
  assert.ok(trip1.legs[0].distanceMeters > 300 && trip1.legs[0].distanceMeters < 500);
  assert.equal(trip1.legs[2].from.name, "C Station");
  assert.equal(trip1.startTime, `${SAT}T08:00:00`);
  assert.equal(trip1.endTime, `${SAT}T08:20:00`);
  assert.equal(trip1.transfers, 0);
});

test("offers several later departures, soonest first", () => {
  const out = router.plan({ from: at(NEAR_A), to: at(NEAR_C), date: SAT, seconds: hm("07:55"), rail: true, bus: false });
  assert.deepEqual(out.itineraries.map((i) => i.startTime.slice(11, 16)), ["08:00", "08:15", "08:30"]);
});

test("rail to bus transfer waits for a connection that leaves late enough", () => {
  const out = router.plan({ from: at([43.7, -79.5]), to: at(NEAR_D), date: SAT, seconds: hm("07:55") });
  const best = out.itineraries[0];
  const rides = best.legs.filter((l) => l.mode !== "WALK");
  assert.deepEqual(rides.map((l) => l.mode), ["RAIL", "BUS"]);
  assert.equal(best.transfers, 1);
  assert.equal(rides[1].tripId, "bus-0840", "08:21 bus is only 1 min after the train and must be skipped");
  assert.equal(rides[1].waitMinutes, 20);
  assert.equal(best.waitMinutes, 20);
  assert.equal(best.endTime, `${SAT}T08:55:00`);
  // the walk between the rail station and the bus loop is a leg, but costs no time
  assert.ok(best.legs.some((l) => l.mode === "WALK" && l.from.name === "C Station" && l.to.name === "C Bus Loop"));
});

test("a rail-only trip does not use buses and reports an unreachable destination", () => {
  const out = router.plan({ from: at([43.7, -79.5]), to: at(NEAR_D), date: SAT, seconds: hm("07:55"), rail: true, bus: false });
  assert.equal(out.itineraries.length, 0);
  assert.match(out.message, /train station/);
  assert.match(out.message, /destination/);
});

test("trips only run on their own service dates", () => {
  const today = router.plan({ from: at([43.7, -79.5]), to: at([43.7, -79.4]), date: SAT, seconds: hm("06:50"), rail: true, bus: false });
  assert.ok(!today.itineraries.some((i) => i.legs.some((l) => l.tripId === "rail-next-day")));
  assert.equal(today.itineraries[0].startTime, `${SAT}T08:00:00`);

  const nextDay = router.plan({ from: at([43.7, -79.5]), to: at([43.7, -79.4]), date: "2026-11-21", seconds: hm("06:50"), rail: true, bus: false });
  assert.equal(nextDay.itineraries[0].legs.find((l) => l.mode === "RAIL").tripId, "rail-next-day");
});

test("a train from the previous service day that runs past midnight is found", () => {
  const out = router.plan({ from: at([43.7, -79.5]), to: at([43.7, -79.4]), date: SAT, seconds: hm("00:00"), rail: true, bus: false });
  assert.equal(out.itineraries[0].legs.find((l) => l.mode === "RAIL").tripId, "rail-late");
  assert.equal(out.itineraries[0].startTime, `${SAT}T00:10:00`);
});

test("arrive-by returns the latest trips that still get there in time", () => {
  const out = router.plan({ from: at([43.7, -79.5]), to: at([43.7, -79.3]), date: SAT, seconds: hm("08:45"), arriveBy: true, rail: true, bus: false });
  assert.ok(out.itineraries.length >= 2);
  assert.equal(out.itineraries[0].startTime, `${SAT}T08:15:00`, "latest departure that arrives by 08:45");
  assert.ok(out.itineraries.every((i) => i.endTime <= `${SAT}T08:45:00`));
  assert.ok(!out.itineraries.some((i) => i.legs.some((l) => l.tripId === "rail-0830")), "08:30 train arrives 08:50, too late");
});

test("tells the user when the timetable does not cover the date", () => {
  const out = router.plan({ from: at([43.7, -79.5]), to: at([43.7, -79.4]), date: "2026-12-13", seconds: hm("09:00") });
  assert.equal(out.itineraries.length, 0);
  assert.match(out.warnings[0], /no service on 2026-12-13/);
  assert.match(out.warnings[0], /2026-09-10 to 2026-11-27/);
});

test("says so when there is no stop near the start", () => {
  const out = router.plan({ from: at(FAR), to: at(NEAR_C), date: SAT, seconds: hm("08:00") });
  assert.equal(out.itineraries.length, 0);
  assert.match(out.message, /of the start/);
});

test("a date past the end of the schedule reuses the same weekday from the last covered week and says so", () => {
  // 2026-11-27 is a Friday, as is 2026-11-20 (the only service day with trips)
  const out = router.plan({ from: at([43.7, -79.5]), to: at([43.7, -79.4]), date: "2026-11-27", seconds: hm("07:55"), rail: true, bus: false });
  assert.equal(out.itineraries[0].startTime, `2026-11-27T08:00:00`);
  assert.match(out.warnings[0], /typical Friday timetable from 2026-11-20/);
});
