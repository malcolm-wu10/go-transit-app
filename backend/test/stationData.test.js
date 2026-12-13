import test from "node:test";
import assert from "node:assert/strict";
import { upcomingDepartures } from "../services/departures.js";
import { createCache, glanceKeyForTripId, normalizeStopDetails, normalizeTrainTrip } from "../services/metrolinxApi.js";

test("normalizeStopDetails flattens address, facilities and parking", () => {
  const out = normalizeStopDetails({
    Stop: {
      Code: "RO",
      StopName: "Rouge Hill GO",
      StreetNumber: "6251",
      StreetName: "Lawrence Avenue East",
      City: "Scarborough",
      IsTrain: true,
      IsBus: false,
      TicketSales: "Mon-Fri 05:50-20:40",
      Facilities: [{ Code: "EV", Description: "Elevators " }],
      Parkings: [
        { Name: "Main Lot ", ParkSpots: 319 },
        { Name: "North Lot ", ParkSpots: 534 },
      ],
    },
  });
  assert.equal(out.address, "6251 Lawrence Avenue East Scarborough");
  assert.deepEqual(out.facilities, [{ code: "EV", description: "Elevators" }]);
  assert.equal(out.totalParkingSpots, 853);
  assert.equal(out.parkings[0].name, "Main Lot");
  assert.equal(normalizeStopDetails({}), null);
});

test("normalizeTrainTrip and glanceKeyForTripId line up", () => {
  const t = normalizeTrainTrip({ TripNumber: "9340", LineCode: "LE", Cars: "12", IsInMotion: true, DelaySeconds: 9, AtStationCode: null });
  assert.equal(t.cars, 12);
  assert.equal(t.delaySeconds, 9);
  assert.equal(t.atStationCode, null);
  assert.equal(glanceKeyForTripId("20261212-LE-9340"), "LE-9340");
  assert.equal(glanceKeyForTripId("garbage"), null);
});

test("upcomingDepartures sorts, drops past trips and trips that end at the stop", () => {
  const now = 1000;
  const trips = [
    { tripId: "a", routeId: "R-LW", stopTimeUpdates: [{ stopId: "X", departureTime: 1500 }, { stopId: "Z", arrivalTime: 2000 }] },
    { tripId: "b", routeId: "R-LW", stopTimeUpdates: [{ stopId: "X", departureTime: 1200, departureDelay: 120 }, { stopId: "Y", arrivalTime: 1900 }] },
    { tripId: "c", routeId: "R-LW", stopTimeUpdates: [{ stopId: "X", departureTime: 500 }, { stopId: "Z", arrivalTime: 900 }] }, // already left
    { tripId: "d", routeId: "R-LW", stopTimeUpdates: [{ stopId: "W", departureTime: 1100 }, { stopId: "X", arrivalTime: 1300 }] }, // terminates here
    { tripId: "e", routeId: "R-LW", stopTimeUpdates: [{ stopId: "Q", departureTime: 1100 }] }, // doesn't serve X
  ];
  const out = upcomingDepartures(trips, "X", now);
  assert.deepEqual(out.map((d) => d.tripId), ["b", "a"]);
  assert.equal(out[0].delaySeconds, 120);
  assert.equal(out[0].lastStopId, "Y");
  assert.equal(upcomingDepartures(trips, "X", now, 1).length, 1);
});

test("cache reuses values until the TTL passes", async () => {
  let t = 0;
  let loads = 0;
  const cache = createCache(1000, () => t);
  const load = async () => ++loads;
  assert.equal(await cache.get("k", load), 1);
  assert.equal(await cache.get("k", load), 1);
  t = 1500;
  assert.equal(await cache.get("k", load), 2);
});
