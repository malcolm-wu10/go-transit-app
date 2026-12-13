import stopsData from "../data/generated/stops.json";
import { delayLabel, delayMinutes, isRailRoute, lineCodeOf } from "../lib/vehicles.js";
import { RAIL_LINES } from "../lib/lineInfo.js";
import { knownStopName } from "../lib/stationPopup.js";
import { trainLocation } from "../lib/stationInfo.js";

const stopNames = new Map(stopsData.map((s) => [String(s.id), s.name]));

// GTFS-RT current_status: 0 incoming at stop, 1 stopped at stop, 2 in transit. (Metrolinx reports speed as 0, so don't trust it.)
function statusText(v) {
  if (v.speed > 0) return `${Math.round(v.speed)} km/h`;
  if (v.currentStatus === 1) return "At station";
  if (v.currentStatus === 0) return "Arriving at station";
  return "In motion";
}

function clock(epochSeconds) {
  return new Date(epochSeconds * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Details for the clicked vehicle: line, delay, next stops, and a Follow toggle. */
export default function VehiclePanel({ vehicle, following, onToggleFollow, onClose }) {
  if (!vehicle) return null;

  const code = lineCodeOf(vehicle.routeId);
  const rail = isRailRoute(vehicle.routeId);
  const line = RAIL_LINES.find((l) => l.code === code);
  const delay = delayMinutes(vehicle);
  const info = vehicle.trainInfo ?? null;
  const location = trainLocation(info, knownStopName);
  const nowSeconds = Date.now() / 1000;
  const nextStops = (vehicle.tripUpdate?.stopTimeUpdates ?? [])
    .map((u) => ({ id: u.stopId, time: u.arrivalTime ?? u.departureTime, delay: u.arrivalDelay ?? u.departureDelay }))
    .filter((u) => u.time && u.time >= nowSeconds - 60)
    .slice(0, 4);

  return (
    <aside className="vehicle-panel" aria-label="Selected vehicle">
      <button type="button" className="vehicle-panel-close" onClick={onClose} aria-label="Close vehicle details">
        ×
      </button>
      <div className="vehicle-panel-title">
        <span className="vehicle-badge" style={{ background: line?.color ?? "#6b7280" }}>
          {rail ? code : "BUS"}
        </span>
        <strong>{vehicle.vehicleLabel}</strong>
      </div>
      <div className="vehicle-panel-meta">
        {delay != null ? <span className={delay >= 5 ? "late" : ""}>{delayLabel(delay)}</span> : <span>Delay unknown</span>}
        <span>{statusText(vehicle)}</span>
      </div>

      {info && (
        <dl className="train-facts">
          <div><dt>Trip</dt><dd>#{info.tripNumber}</dd></div>
          {info.cars && <div><dt>Cars</dt><dd>{info.cars}</dd></div>}
          {info.startTime && <div><dt>Schedule</dt><dd>{info.startTime} – {info.endTime}</dd></div>}
          {knownStopName(info.firstStopCode) && knownStopName(info.lastStopCode) && (
            <div className="wide"><dt>Route</dt><dd>{knownStopName(info.firstStopCode)} → {knownStopName(info.lastStopCode)}</dd></div>
          )}
          {location && <div className="wide"><dt>Now</dt><dd>{location}</dd></div>}
        </dl>
      )}

      {nextStops.length > 0 && (
        <ol className="next-stops" aria-label="Next stops">
          {nextStops.map((s) => (
            <li key={`${s.id}-${s.time}`}>
              <span>{stopNames.get(String(s.id)) ?? s.id}</span>
              <time>{clock(s.time)}</time>
            </li>
          ))}
        </ol>
      )}

      <button type="button" className={`follow-btn ${following ? "active" : ""}`} onClick={onToggleFollow}>
        {following ? "Following · tap to stop" : "Follow this vehicle"}
      </button>
    </aside>
  );
}
