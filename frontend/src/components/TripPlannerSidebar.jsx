import { useRef, useState } from "react";
import StationSearch from "./StationSearch.jsx";
import linesGeoJson from "../data/generated/lines.json";

const RAIL_ROUTE_NAMES = {
  LW: "Lakeshore West",
  LE: "Lakeshore East",
  MI: "Milton",
  KI: "Kitchener",
  BR: "Barrie",
  RH: "Richmond Hill",
  ST: "Stouffville",
  UP: "Union Pearson Express",
};

function coordinateDistance(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

function clippedRouteShape(route, from, to) {
  const routeName = RAIL_ROUTE_NAMES[route];
  const fromCoordinate = [Number(from?.lon), Number(from?.lat)];
  const toCoordinate = [Number(to?.lon), Number(to?.lat)];
  if (![...fromCoordinate, ...toCoordinate].every(Number.isFinite)) return [];

  const candidates = linesGeoJson.features.filter((feature) => {
    const properties = feature.properties || {};
    return (
      properties.shortName === route ||
      properties.routeId?.endsWith(`-${route}`) ||
      properties.name === routeName
    );
  });

  let best = null;
  for (const feature of candidates) {
    const coordinates = feature.geometry?.coordinates || [];
    if (coordinates.length < 2) continue;
    const fromIndex = coordinates.reduce(
      (bestIndex, coordinate, index) =>
        coordinateDistance(coordinate, fromCoordinate) < coordinateDistance(coordinates[bestIndex], fromCoordinate)
          ? index
          : bestIndex,
      0
    );
    const toIndex = coordinates.reduce(
      (bestIndex, coordinate, index) =>
        coordinateDistance(coordinate, toCoordinate) < coordinateDistance(coordinates[bestIndex], toCoordinate)
          ? index
          : bestIndex,
      0
    );
    const forward = fromIndex <= toIndex
      ? coordinates.slice(fromIndex, toIndex + 1)
      : coordinates.slice(toIndex, fromIndex + 1).reverse();
    const score = coordinateDistance(coordinates[fromIndex], fromCoordinate) + coordinateDistance(coordinates[toIndex], toCoordinate);
    if (!best || score < best.score) best = { coordinates: forward, score };
  }

  if (!best || best.coordinates.length < 2) return [];
  return [fromCoordinate, ...best.coordinates, toCoordinate];
}

function decodePolyline(encoded) {
  if (!encoded) return [];

  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lon = 0;
  const coordinates = [];

  while (index < len) {
    let b;
    let shift = 0;
    let result = 0;

    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;

    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);

    const deltaLon = result & 1 ? ~(result >> 1) : result >> 1;
    lon += deltaLon;

    coordinates.push([lon / 1e5, lat / 1e5]);
  }

  return coordinates;
}

function polylineToGeoJson(legs, options = {}) {
  const { selected = true } = options;
  const features = [];
  const rideLegCount = (legs || []).filter((l) => l.mode !== "WALK").length;
  let ridesSeen = 0;

  (legs || []).forEach((leg, legIndex) => {
    const isWalk = leg.mode === "WALK";
    const scheduledShape = !leg.legGeometry?.points && (leg.mode === "RAIL" || leg.mode === "BUS")
      ? clippedRouteShape(leg.route, leg.from, leg.to)
      : [];
    const legCoordinates = leg.legGeometry?.points
      ? decodePolyline(leg.legGeometry.points)
      : scheduledShape.length > 1
        ? scheduledShape
        : (leg.mode === "BUS" || isWalk) && leg.from?.lon != null && leg.to?.lon != null
          ? [[leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]]
          : [];

    if (legCoordinates.length > 1) {
      features.push({
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: legCoordinates,
        },
        properties: {
          mode: leg.mode,
          route: leg.route ?? "",
          color:
            leg.mode === "RAIL"
              ? ({ LW: "#98002e", LE: "#ff0d00", MI: "#f57f25", KI: "#00853e", BR: "#003767", RH: "#0099c7", ST: "#794500", UP: "#0075D2" }[leg.route] || "#1f8a3b")
              : leg.mode === "BUS" ? "#7a4fa3" : isWalk ? "#4b5563" : "#0a6efc",
          selected,
          approximate: leg.mode === "BUS" && !leg.legGeometry?.points && scheduledShape.length < 2,
        },
      });
    }

    const rideNumber = isWalk ? 0 : ++ridesSeen;
    const transferFrom = rideNumber > 1;
    const startStop = leg.from || {};
    const endStop = leg.to || {};

    if (!isWalk && startStop.lon != null && startStop.lat != null) {
      features.push({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [startStop.lon, startStop.lat],
        },
        properties: {
          mode: leg.mode,
          label: startStop.name || `${leg.mode} stop`,
          time: startStop.departure || startStop.arrival || null,
          transfer: transferFrom,
          selected,
          location: `${Number(startStop.lat).toFixed(4)}, ${Number(startStop.lon).toFixed(4)}`,
        },
      });
    }

    if (!isWalk && endStop.lon != null && endStop.lat != null) {
      features.push({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [endStop.lon, endStop.lat],
        },
        properties: {
          mode: leg.mode,
          label: endStop.name || `${leg.mode} stop`,
          time: endStop.arrival || endStop.departure || null,
          transfer: rideNumber < rideLegCount,
          selected,
          location: `${Number(endStop.lat).toFixed(4)}, ${Number(endStop.lon).toFixed(4)}`,
        },
      });
    }

  });

  return { type: "FeatureCollection", features };
}

export default function TripPlannerSidebar({
  open,
  onClose,
  origin,
  destination,
  onSetOrigin,
  onSetDestination,
  onStartPicking,
  onPlanReady,
  mapLayers,
  onToggleMapLayer,
  liveControls,
}) {
  const [timeMode, setTimeMode] = useState("depart"); // "depart" | "arrive"
  const [transportPreference, setTransportPreference] = useState("any"); // "any" | "rail" | "bus"
  const [dateTime, setDateTime] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notices, setNotices] = useState([]);
  const [itineraries, setItineraries] = useState([]);
  const [selectedItineraryIndex, setSelectedItineraryIndex] = useState(null);
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const dateInputRef = useRef(null);
  const timeInputRef = useRef(null);

  const canPlan = origin && destination;

  function swapLocations() {
    if (!origin && !destination) return;
    const previousOrigin = origin;
    onSetOrigin(destination || null);
    onSetDestination(previousOrigin || null);
  }

  function formatDateTime(value) {
    if (!value) return "Choose date and time";
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? "Choose date and time"
      : parsed.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  function leaveNow() {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    // datetime-local style value in the user's local time: YYYY-MM-DDTHH:MM
    setDateTime(new Date(now.getTime() - offset).toISOString().slice(0, 16));
    setTimeMode("depart");
    setDateMenuOpen(false);
  }

  function localDateString() {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
  }

  function openPicker(ref) {
    if (typeof ref.current?.showPicker === "function") ref.current.showPicker();
    else ref.current?.click();
  }

  // Walking legs are kept: they show how far you walk to and from stops (their time is not counted).
  function getVisibleLegs(itinerary) {
    return itinerary?.legs || [];
  }

  function transitIcon(mode) {
    if (mode === "RAIL") return "🚆";
    if (mode === "BUS") return "🚌";
    if (mode === "WALK") return "🚶";
    return "•";
  }

  function formatLegTime(value) {
    if (!value) return "";
    const match = value.match(/T(\d{2}):(\d{2})/);
    if (!match) return "";
    const hour = Number(match[1]);
    return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? "PM" : "AM"}`;
  }

  function updateTripSelection(nextIndex) {
    const nextSelection = selectedItineraryIndex === nextIndex ? null : nextIndex;
    setSelectedItineraryIndex(nextSelection);

    if (nextSelection == null) {
      onPlanReady?.(null);
      return;
    }

    const selectedPlan = itineraries[nextSelection];
    if (selectedPlan) {
      onPlanReady?.(polylineToGeoJson(getVisibleLegs(selectedPlan), { selected: true }));
    }
  }

  async function handlePlan() {
    setLoading(true);
    setError(null);
    setNotices([]);
    setItineraries([]);
    setSelectedItineraryIndex(null);

    const [date, time] = dateTime ? dateTime.split("T") : [undefined, undefined];
    const modePreference =
      transportPreference === "rail"
        ? "RAIL,WALK"
        : transportPreference === "bus"
          ? "BUS,WALK"
          : "TRANSIT,WALK";

    const params = new URLSearchParams({
      fromLat: origin.lat,
      fromLon: origin.lon,
      toLat: destination.lat,
      toLon: destination.lon,
      fromName: origin.name || "",
      toName: destination.name || "",
      mode: modePreference,
      arriveBy: timeMode === "arrive" ? "true" : "false",
      ...(date ? { date } : {}),
      ...(time ? { time } : {}),
    });

    try {
      const res = await fetch(`/api/plan?${params.toString()}`);
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Trip planning isn't available yet.");
        return;
      }

      const plans = data.plan?.itineraries ?? [];
      setNotices(data.warnings ?? []);
      setItineraries(plans);

      if (plans[0]) {
        setSelectedItineraryIndex(0);
        onPlanReady?.(polylineToGeoJson(getVisibleLegs(plans[0]), { selected: true }));
      } else {
        onPlanReady?.(null);
        setError(data.message || "No trips were found for these locations.");
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {/* Pull-out tab, always visible so the panel can be reopened */}
      <button
        className={`sidebar-tab ${open ? "sidebar-open" : ""}`}
        onClick={onClose}
        aria-label={open ? "Collapse trip planner" : "Open trip planner"}
      >
        {open ? "‹" : "Plan a trip ›"}
      </button>

      <aside className={`trip-sidebar ${open ? "open" : "closed"}`}>
        <h2>Trip Planner</h2>

        <div className="location-fields">
          <div className="field">
            <label>Origin</label>
            <StationSearch
              placeholder="Search a station or bus terminal…"
              value={origin}
              onSelect={onSetOrigin}
              onPickOnMap={() => onStartPicking("origin")}
            />
          </div>

          <button
            type="button"
            className="swap-locations"
            onClick={swapLocations}
            disabled={!origin && !destination}
            aria-label="Swap origin and destination"
            title="Swap origin and destination"
          >
            ⇅
          </button>

          <div className="field">
            <label>Destination</label>
            <StationSearch
              placeholder="Search a station or bus terminal…"
              value={destination}
              onSelect={onSetDestination}
              onPickOnMap={() => onStartPicking("destination")}
            />
          </div>
        </div>

        <div className="field">
          <label>Choose date and time</label>
          <div className="time-toggle">
            <button className={timeMode === "depart" ? "active" : ""} onClick={() => setTimeMode("depart")}>
              Depart at
            </button>
            <button className={timeMode === "arrive" ? "active" : ""} onClick={() => setTimeMode("arrive")}>
              Arrive by
            </button>
          </div>
          <button type="button" className="leave-now" onClick={leaveNow}>
            Leave now
          </button>
          <button
            type="button"
            className={`date-time-trigger ${dateTime ? "has-value" : ""}`}
            onClick={() => setDateMenuOpen((open) => !open)}
            aria-expanded={dateMenuOpen}
          >
            <span className="date-time-icon" aria-hidden="true">▣</span>
            {formatDateTime(dateTime)}
          </button>
          <div className={`date-time-menu ${dateMenuOpen ? "open" : ""}`}>
            <div className="date-time-option">
              <span>Date</span>
              <button type="button" onClick={() => openPicker(dateInputRef)}>
                {dateTime.split("T")[0] || "Choose date"}
              </button>
              <input
                ref={dateInputRef}
                type="date"
                value={dateTime.split("T")[0] || ""}
                onChange={(e) => setDateTime(`${e.target.value}T${dateTime.split("T")[1] || "08:00"}`)}
              />
            </div>
            <div className="date-time-option">
              <span>Time</span>
              <button type="button" onClick={() => openPicker(timeInputRef)}>
                {dateTime.split("T")[1] || "Choose time"}
              </button>
              <input
                ref={timeInputRef}
                type="time"
                value={dateTime.split("T")[1] || ""}
                onChange={(e) => setDateTime(`${dateTime.split("T")[0] || localDateString()}T${e.target.value}`)}
              />
            </div>
            <button type="button" className="date-time-done" onClick={() => setDateMenuOpen(false)}>
              Done
            </button>
          </div>
        </div>

        <div className="field">
          <label>Preferred transit</label>
          <div className="transport-toggle">
            <button className={transportPreference === "any" ? "active" : ""} onClick={() => setTransportPreference("any")}>
              Any
            </button>
            <button className={transportPreference === "rail" ? "active" : ""} onClick={() => setTransportPreference("rail")}>
              Rail
            </button>
            <button className={transportPreference === "bus" ? "active" : ""} onClick={() => setTransportPreference("bus")}>
              Bus
            </button>
          </div>
        </div>

        <button className="plan-btn" disabled={!canPlan || loading} onClick={handlePlan}>
          {loading ? <><span className="planning-spinner" aria-hidden="true" /> Planning…</> : "Find fastest trip"}
        </button>

        {liveControls}

        <div className="map-layer-menu">
          <div className="map-layer-title">Map layers</div>
          <label className="layer-toggle">
            <input
              type="checkbox"
              checked={mapLayers?.goStations ?? true}
              onChange={() => onToggleMapLayer?.("goStations")}
            />
            <span>GO stations</span>
          </label>
          <label className="layer-toggle">
            <input
              type="checkbox"
              checked={mapLayers?.busStops ?? true}
              onChange={() => onToggleMapLayer?.("busStops")}
            />
            <span>Bus stops</span>
          </label>
          <label className="layer-toggle">
            <input
              type="checkbox"
              checked={mapLayers?.trainLines ?? true}
              onChange={() => onToggleMapLayer?.("trainLines")}
            />
            <span>Train lines</span>
          </label>
          <label className="layer-toggle">
            <input
              type="checkbox"
              checked={mapLayers?.tripRoute ?? true}
              onChange={() => onToggleMapLayer?.("tripRoute")}
            />
            <span>Selected trip</span>
          </label>
          <label className="layer-toggle">
            <input
              type="checkbox"
              checked={mapLayers?.stationNames ?? false}
              onChange={() => onToggleMapLayer?.("stationNames")}
            />
            <span>Station names (zoom in)</span>
          </label>
          <label className="layer-toggle">
            <input
              type="checkbox"
              checked={mapLayers?.vehicleLabels ?? false}
              onChange={() => onToggleMapLayer?.("vehicleLabels")}
            />
            <span>Vehicle labels (zoom in)</span>
          </label>
        </div>

        {notices.map((notice) => (
          <p key={notice} className="plan-notice">{notice}</p>
        ))}
        {error && <p className="error">{error}</p>}

        {itineraries.length > 0 && (
          <ul className="itineraries">
            {itineraries.map((it, i) => {
              const isSelected = selectedItineraryIndex === i;
              const visibleLegs = getVisibleLegs(it);
              const rideLegs = visibleLegs.filter((leg) => leg.mode !== "WALK");
              const routeSummary = rideLegs
                .map((leg) => leg.route || leg.mode)
                .join(" → ") || it.legs.map((leg) => leg.mode).join(" → ");

              return (
                <li key={i} className={isSelected ? "itinerary-item selected" : "itinerary-item"}>
                  <button
                    type="button"
                    className={isSelected ? "itinerary-button selected" : "itinerary-button"}
                    onClick={() => updateTripSelection(i)}
                  >
                    <span className="itinerary-mainline">
                      <strong>{Math.round(it.duration / 60)} min</strong>
                      <span>
                        {" · "}
                        {rideLegs.map((leg) => `${transitIcon(leg.mode)} ${leg.mode === "RAIL" ? leg.route || "Train" : leg.route || "Bus"}`).join(" → ") || "Transit"}
                      </span>
                    </span>
                    <span className="itinerary-meta">
                      {it.transfers} transfer{it.transfers === 1 ? "" : "s"}
                      {it.waitMinutes > 0 ? ` · ${it.waitMinutes} min waiting` : ""}
                    </span>
                  </button>

                  {isSelected && (
                    <div className="itinerary-details">
                      <div className="selected-trip-summary">
                        <div className="selected-trip-title">
                          {origin?.name || it.legs?.[0]?.from?.name || "Origin"} <span>→</span> {destination?.name || it.legs?.[it.legs.length - 1]?.to?.name || "Destination"}
                        </div>
                        <div className="selected-trip-stats">
                          <strong>{formatLegTime(it.startTime)} – {formatLegTime(it.endTime)}</strong>
                          <span>{Math.round(it.duration / 60)} min on board + waiting · {it.transfers} transfer{it.transfers === 1 ? "" : "s"}</span>
                        </div>
                      </div>
                      <div className="itinerary-route">
                        <span className="details-label">Route</span>
                        <span>{routeSummary}</span>
                      </div>

                      {visibleLegs.map((leg, legIndex) => {
                        const isWalk = leg.mode === "WALK";
                        const modeLabel = isWalk ? "Walk" : leg.mode === "RAIL" ? "Train" : "Bus";
                        const fromName = leg.from?.name || "Start";
                        const toName = leg.to?.name || "Destination";
                        const priorRides = visibleLegs.slice(0, legIndex).filter((l) => l.mode !== "WALK").length;
                        const isTransfer = !isWalk && priorRides > 0;
                        const meters = leg.distanceMeters;
                        const distanceText = meters ? (meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters / 10) * 10} m`) : "";
                        const instruction = isWalk
                          ? `Walk ${distanceText} from ${fromName} to ${toName}`
                          : leg.mode === "RAIL"
                            ? `Board GO ${leg.route || "train"}${leg.headsign ? ` to ${leg.headsign}` : ""} at ${fromName}. Get off at ${toName}.`
                            : `Board ${leg.route || "GO bus"}${leg.headsign ? ` to ${leg.headsign}` : ""} at ${fromName}. Get off at ${toName}.`;

                        return (
                          <div key={`${i}-${legIndex}`}>
                            {isTransfer && (
                              <div className="transfer-connector">
                                <span className="transfer-connector-line" />
                                <span>Transfer at {fromName} · wait {leg.waitMinutes ?? 0} min</span>
                              </div>
                            )}
                            <div className={`timeline-step ${isWalk ? "walk-step" : ""}`}>
                              <div className={`timeline-marker ${isTransfer ? "transfer" : ""}`}>{isWalk ? "🚶" : legIndex + 1}</div>
                              <div className="itinerary-step">
                                <div className="step-mode">
                                  {transitIcon(leg.mode)} {modeLabel} {leg.route && <span className="route-badge">{leg.route}</span>}
                                </div>
                                <div className="step-copy">
                                  <div>
                                    {isWalk ? instruction : `${formatLegTime(leg.from?.departure)} – ${formatLegTime(leg.to?.arrival)} · ${instruction}`}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </aside>
    </>
  );
}
