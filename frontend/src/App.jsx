import { useEffect, useMemo, useState } from "react";
import MapView from "./components/MapView.jsx";
import TripPlannerSidebar from "./components/TripPlannerSidebar.jsx";
import VehicleFilters from "./components/VehicleFilters.jsx";
import VehiclePanel from "./components/VehiclePanel.jsx";
import AlertsPanel from "./components/AlertsPanel.jsx";
import { useVehicles } from "./hooks/useVehicles.js";
import { usePersistentState } from "./hooks/usePersistentState.js";
import {
  DEFAULT_FILTERS,
  STALE_AFTER_SECONDS,
  ageSeconds,
  filterVehicles,
  freshnessLabel,
} from "./lib/vehicles.js";

const DEFAULT_LAYERS = {
  goStations: true,
  busStops: true,
  trainLines: true,
  tripRoute: true,
  vehicleLabels: false,
  stationNames: false,
};

export default function App() {
  const { vehicles, alerts, updatedAt, connected, live } = useVehicles();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [followVehicle, setFollowVehicle] = useState(false);
  const [pickMode, setPickMode] = useState(null); // "origin" | "destination" | null
  const [origin, setOrigin] = useState(null);
  const [destination, setDestination] = useState(null);
  const [tripGeoJson, setTripGeoJson] = useState(null);

  // Preferences that should survive a refresh.
  const [mapLayers, setMapLayers] = usePersistentState("go.layers", DEFAULT_LAYERS);
  const [filters, setFilters] = usePersistentState("go.filters", DEFAULT_FILTERS);
  const [colorMode, setColorMode] = usePersistentState("go.colorMode", "line"); // "line" | "delay"
  const [theme, setTheme] = usePersistentState("go.theme", "light"); // "light" | "dark"
  const [basemap, setBasemap] = usePersistentState("go.basemap", "standard"); // "standard" | "satellite"
  const satellite = basemap === "satellite";

  // Re-render every few seconds so "updated 12s ago" keeps counting.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  const visibleVehicles = useMemo(() => filterVehicles(vehicles, filters), [vehicles, filters]);
  const selectedVehicle = vehicles.find((v) => v.id === selectedVehicleId) ?? null;

  function handlePickPoint(mode, point) {
    if (mode === "origin") setOrigin(point);
    if (mode === "destination") setDestination(point);
    setPickMode(null);
  }

  // "From here" / "To here" buttons in station popups.
  function handleStationAction(kind, point) {
    if (kind === "origin") setOrigin(point);
    else setDestination(point);
    setSidebarOpen(true);
  }

  function selectVehicle(id) {
    setSelectedVehicleId(id);
    setFollowVehicle(false);
  }

  const age = ageSeconds(updatedAt, now);
  const stale = connected && live && age != null && age > STALE_AFTER_SECONDS;
  let statusText;
  let statusClass = "";
  if (!connected) {
    statusText = "○ Connecting…";
    statusClass = "warn";
  } else if (!live) {
    statusText = "● Mock data";
    statusClass = "warn";
  } else if (stale) {
    statusText = `● Data may be stale · ${freshnessLabel(age)}`;
    statusClass = "stale";
  } else {
    statusText = `● Live · ${freshnessLabel(age)}`;
  }

  return (
    <div className={`app-root theme-${theme}`} style={{ position: "relative", width: "100vw", height: "100vh" }}>
      <MapView
        vehicles={visibleVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        tripGeoJson={tripGeoJson}
        pickMode={pickMode}
        onPickPoint={handlePickPoint}
        theme={satellite ? "dark" : theme}
        basemap={basemap}
        onBasemapError={() => setBasemap("standard")}
        mapLayers={mapLayers}
        colorMode={colorMode}
        followVehicleId={followVehicle ? selectedVehicleId : null}
        onStationAction={handleStationAction}
      />

      <div className={`status-badge ${statusClass}`} role="status">
        {statusText}
        {pickMode && <span className="pick-hint"> — click the map to set {pickMode}</span>}
      </div>

      <AlertsPanel alerts={alerts} />

      <button
        className="theme-toggle"
        onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
        aria-label="Toggle light/dark map"
      >
        {theme === "light" ? "🌙 Dark" : "☀️ Light"}
      </button>

      <button
        className="theme-toggle basemap-toggle"
        onClick={() => setBasemap((b) => (b === "satellite" ? "standard" : "satellite"))}
        aria-label="Toggle satellite imagery"
        aria-pressed={satellite}
      >
        {satellite ? "🗺 Map" : "🛰 Satellite"}
      </button>

      <VehiclePanel
        vehicle={selectedVehicle}
        following={followVehicle}
        onToggleFollow={() => setFollowVehicle((f) => !f)}
        onClose={() => selectVehicle(null)}
      />

      <TripPlannerSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen((o) => !o)}
        origin={origin}
        destination={destination}
        onSetOrigin={setOrigin}
        onSetDestination={setDestination}
        onStartPicking={(mode) => setPickMode(mode)}
        onPlanReady={setTripGeoJson}
        mapLayers={mapLayers}
        onToggleMapLayer={(key) =>
          setMapLayers((current) => ({
            ...current,
            [key]: !current[key],
          }))
        }
        liveControls={
          <VehicleFilters
            filters={filters}
            onChange={setFilters}
            colorMode={colorMode}
            onColorModeChange={setColorMode}
            shown={visibleVehicles.length}
            total={vehicles.length}
          />
        }
      />
    </div>
  );
}
