import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import { WebSocketServer } from "ws";
import fetch from "node-fetch";
import { startPolling, pollAlerts } from "./services/gtfsRealtime.js";
import { mockVehicles } from "./services/mockData.js";
import { upcomingDepartures } from "./services/departures.js";
import { createCache, fetchStopDetails, fetchTrainGlance, glanceKeyForTripId } from "./services/metrolinxApi.js";
import { loadGtfs, gtfsSeconds } from "./services/gtfsLoader.js";
import { createRouter } from "./services/transitRouter.js";

const PORT = process.env.PORT || 4000;
const API_KEY = (process.env.GO_API_KEY || "").trim();
const HAS_API_KEY = Boolean(API_KEY) && API_KEY !== "your_key_here";
const HAS_GTFS_CONFIG = Boolean(
  process.env.GTFS_RT_VEHICLE_POSITIONS_URL && process.env.GTFS_RT_TRIP_UPDATES_URL
);
const LIVE_FEED_ENABLED = HAS_API_KEY && HAS_GTFS_CONFIG;

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer, path: "/ws/vehicles" });

let latestVehicles = [];
let latestVehiclesAt = null; // epoch ms of the last successful update
let latestAlerts = [];
let latestTripUpdates = [];
let latestGlance = new Map(); // "LW-1041" -> train details (cars, schedule, position)
const stopDetailsCache = createCache(6 * 60 * 60 * 1000); // station info rarely changes

function broadcast(message) {
  const payload = JSON.stringify(message);
  wss.clients.forEach((client) => {
    if (client.readyState === client.OPEN) client.send(payload);
  });
}

function vehiclesMessage() {
  return { type: "vehicles", data: latestVehicles, updatedAt: latestVehiclesAt };
}

// Attach Metrolinx train details (cars, schedule, previous/next station) to matching vehicles.
function withTrainInfo(vehicles) {
  if (latestGlance.size === 0) return vehicles;
  return vehicles.map((v) => {
    const info = latestGlance.get(glanceKeyForTripId(v.tripId));
    return info ? { ...v, trainInfo: info } : v;
  });
}

function broadcastVehicles(vehicles) {
  latestVehicles = withTrainInfo(vehicles);
  latestVehiclesAt = Date.now();
  broadcast(vehiclesMessage());
}

function broadcastAlerts(alerts) {
  latestAlerts = alerts;
  broadcast({ type: "alerts", data: alerts });
}

// --- Live vehicle feed -----------------------------------------------------

if (LIVE_FEED_ENABLED) {
  const feeds = [
    {
      vehicleUrl: process.env.GTFS_RT_VEHICLE_POSITIONS_URL,
      tripUpdatesUrl: process.env.GTFS_RT_TRIP_UPDATES_URL,
    },
  ];
  // UP Express has its own feed; optional so older .env files keep working.
  if (process.env.GTFS_RT_UP_VEHICLE_POSITIONS_URL) {
    feeds.push({
      vehicleUrl: process.env.GTFS_RT_UP_VEHICLE_POSITIONS_URL,
      tripUpdatesUrl: process.env.GTFS_RT_UP_TRIP_UPDATES_URL,
    });
  }

  startPolling({
    feeds,
    apiKey: API_KEY,
    intervalMs: Number(process.env.POLL_INTERVAL_MS || 30000),
    onUpdate: broadcastVehicles,
    onTripUpdates: (updates) => {
      latestTripUpdates = updates;
    },
    onError: (err) => console.error("[gtfs-rt] poll failed:", err.message),
  });
  console.log("[gtfs-rt] polling live Metrolinx feed");

  const refreshGlance = async () => {
    try {
      latestGlance = await fetchTrainGlance(API_KEY);
    } catch (err) {
      console.error("[metrolinx] train details poll failed:", err.message);
    }
  };
  refreshGlance();
  setInterval(refreshGlance, 30_000);

  const alertUrls = [process.env.GTFS_RT_ALERTS_URL, process.env.GTFS_RT_UP_ALERTS_URL].filter(Boolean);
  if (alertUrls.length > 0) {
    const refreshAlerts = async () => {
      try {
        broadcastAlerts(await pollAlerts({ urls: alertUrls, apiKey: API_KEY }));
      } catch (err) {
        console.error("[gtfs-rt] alerts poll failed:", err.message);
      }
    };
    refreshAlerts();
    setInterval(refreshAlerts, 60_000);
  }
} else {
  const reason = !HAS_API_KEY
    ? "GO_API_KEY is not configured with a real value."
    : "GTFS-RT URLs are not configured.";

  console.warn(
    `[gtfs-rt] Live feed disabled — serving mock vehicle data so the frontend can still render. ${reason} Register at https://api.gotransit.com and fill in backend/.env with the real GO_API_KEY and GTFS-RT URLs to go live.`
  );
  setInterval(() => broadcastVehicles(mockVehicles()), 5000);
  broadcastVehicles(mockVehicles());
}

app.get("/api/vehicles", (_req, res) => {
  res.json({ vehicles: latestVehicles, live: LIVE_FEED_ENABLED, updatedAt: latestVehiclesAt });
});

const STOP_CODE = /^[A-Za-z0-9]{1,12}$/;

app.get("/api/stops/:code", async (req, res) => {
  const { code } = req.params;
  if (!STOP_CODE.test(code)) return res.status(400).json({ error: "Invalid stop code" });
  if (!LIVE_FEED_ENABLED) return res.status(503).json({ error: "Station details need the live Metrolinx connection." });

  try {
    const details = await stopDetailsCache.get(code.toUpperCase(), () => fetchStopDetails(code, API_KEY));
    if (!details) return res.status(404).json({ error: "Station not found" });
    res.json(details);
  } catch (err) {
    console.error("[metrolinx] stop details failed:", err.message);
    res.status(502).json({ error: "Could not load station details right now." });
  }
});

app.get("/api/stops/:code/departures", (req, res) => {
  const { code } = req.params;
  if (!STOP_CODE.test(code)) return res.status(400).json({ error: "Invalid stop code" });
  res.json({ departures: upcomingDepartures(latestTripUpdates, code), updatedAt: latestVehiclesAt });
});

app.get("/api/alerts", (_req, res) => {
  res.json({ alerts: latestAlerts });
});

// --- Trip planning ------------------------------------------------------
// Planned from the static GTFS timetables in data/gtfs (see services/transitRouter.js): custom locations snap
// to the nearest stops, trips can chain trains and buses, walking is free and waiting is counted.
// Set PLANNER=otp (plus OTP_URL) to use a self-hosted OpenTripPlanner instead.

let router = null;
let routerError = null;
loadGtfs()
  .then((data) => {
    router = createRouter(data);
    console.log(`Trip planner ready: ${router.stats.stops} stops, ${router.stats.patterns} patterns, ${router.stats.trips} trips`);
  })
  .catch((err) => {
    routerError = err;
    console.error("Trip planner failed to load GTFS data:", err.message);
  });

const localDate = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const localTime = () => new Date().toTimeString().slice(0, 5);

app.get("/api/plan", async (req, res) => {
  const { fromLat, fromLon, toLat, toLon, mode, date, time, arriveBy, fromName, toName } = req.query;
  const point = (lat, lon, name) => ({ lat: Number(lat), lon: Number(lon), name });
  const from = point(fromLat, fromLon, fromName);
  const to = point(toLat, toLon, toName);

  if (![from.lat, from.lon, to.lat, to.lon].every(Number.isFinite) || fromLat === "" || toLat === "") {
    return res.status(400).json({ error: "fromLat, fromLon, toLat, toLon are required numbers" });
  }

  if (process.env.PLANNER === "otp" && process.env.OTP_URL) {
    const otpParams = new URLSearchParams({
      fromPlace: `${fromLat},${fromLon}`,
      toPlace: `${toLat},${toLon}`,
      mode: mode || "TRANSIT,RAIL,BUS,WALK",
      date: date || localDate(),
      time: time || localTime(),
      arriveBy: arriveBy === "true" ? "true" : "false",
      numItineraries: "5",
    });
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const otpRes = await fetch(`${process.env.OTP_URL}/plan?${otpParams}`, { signal: controller.signal }).finally(() => clearTimeout(timeout));
      const data = await otpRes.json();
      if (otpRes.ok && data?.plan?.itineraries) return res.json(data);
    } catch {
      // fall through to the static planner
    }
  }

  if (!router) {
    return res.status(503).json({ error: routerError ? "Trip planner data failed to load." : "Trip planner is still loading, try again in a few seconds." });
  }

  const wanted = String(mode || "TRANSIT").toUpperCase();
  const onlyRail = wanted.includes("RAIL") && !wanted.includes("BUS") && !wanted.includes("TRANSIT");
  const onlyBus = wanted.includes("BUS") && !wanted.includes("RAIL") && !wanted.includes("TRANSIT");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? date : localDate();
  const seconds = gtfsSeconds(/^\d{1,2}:\d{2}/.test(time || "") ? time : localTime());

  const result = router.plan({ from, to, date: day, seconds, arriveBy: arriveBy === "true", rail: !onlyBus, bus: !onlyRail });
  res.json({
    plan: { from, to, itineraries: result.itineraries },
    source: "static-gtfs",
    warnings: result.warnings,
    message: result.message ?? null,
  });
});

wss.on("connection", (socket) => {
  socket.send(JSON.stringify(vehiclesMessage()));
  socket.send(JSON.stringify({ type: "alerts", data: latestAlerts }));
});

httpServer.listen(PORT, () => {
  console.log(`GO Transit backend listening on http://localhost:${PORT}`);
});
