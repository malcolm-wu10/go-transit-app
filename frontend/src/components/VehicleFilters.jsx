import { DEFAULT_FILTERS, DELAYED_MINUTES } from "../lib/vehicles.js";
import { RAIL_LINES } from "../lib/lineInfo.js";

/** Sidebar section: show/hide vehicles, filter by mode and line, delayed-only, colour mode. */
export default function VehicleFilters({ filters, onChange, colorMode, onColorModeChange, shown, total }) {
  const set = (patch) => onChange({ ...filters, ...patch });
  const toggleLine = (code) =>
    set({
      hiddenLines: filters.hiddenLines.includes(code)
        ? filters.hiddenLines.filter((c) => c !== code)
        : [...filters.hiddenLines, code],
    });

  return (
    <div className="map-layer-menu vehicle-filters">
      <div className="map-layer-title">
        Live vehicles
        <span className="filter-count">
          {shown} of {total}
        </span>
      </div>

      <label className="layer-toggle">
        <input type="checkbox" checked={filters.showVehicles} onChange={() => set({ showVehicles: !filters.showVehicles })} />
        <span>Show vehicles</span>
      </label>
      <label className="layer-toggle">
        <input type="checkbox" checked={filters.trains} disabled={!filters.showVehicles} onChange={() => set({ trains: !filters.trains })} />
        <span>Trains (incl. UP Express)</span>
      </label>
      <label className="layer-toggle">
        <input type="checkbox" checked={filters.buses} disabled={!filters.showVehicles} onChange={() => set({ buses: !filters.buses })} />
        <span>Buses</span>
      </label>
      <label className="layer-toggle">
        <input type="checkbox" checked={filters.delayedOnly} disabled={!filters.showVehicles} onChange={() => set({ delayedOnly: !filters.delayedOnly })} />
        <span>Delayed only ({DELAYED_MINUTES}+ min late)</span>
      </label>

      <div className="chip-row" role="group" aria-label="Filter trains by line">
        {RAIL_LINES.map((line) => {
          const on = !filters.hiddenLines.includes(line.code);
          return (
            <button
              key={line.code}
              type="button"
              className={`line-chip ${on ? "on" : "off"}`}
              style={{ "--chip-color": line.color, "--chip-edge-dark": line.colorDark }}
              aria-pressed={on}
              title={`${on ? "Hide" : "Show"} ${line.name}`}
              disabled={!filters.showVehicles || !filters.trains}
              onClick={() => toggleLine(line.code)}
            >
              <span className="chip-code">{line.code}</span> {line.name}
            </button>
          );
        })}
      </div>

      <div className="color-mode" role="group" aria-label="Colour vehicles by">
        <span>Colour by</span>
        <button type="button" className={colorMode === "line" ? "active" : ""} onClick={() => onColorModeChange("line")}>
          Line
        </button>
        <button type="button" className={colorMode === "delay" ? "active" : ""} onClick={() => onColorModeChange("delay")}>
          Delay
        </button>
      </div>
      {colorMode === "delay" && (
        <div className="delay-legend">
          <i style={{ background: "#2e9e4f" }} /> on time <i style={{ background: "#f5a300" }} /> 2+ min{" "}
          <i style={{ background: "#e5322d" }} /> {DELAYED_MINUTES}+ min <i style={{ background: "#8a8f98" }} /> unknown
        </div>
      )}

      {(filters.hiddenLines.length > 0 || !filters.trains || !filters.buses || filters.delayedOnly) && (
        <button type="button" className="reset-filters" onClick={() => onChange({ ...DEFAULT_FILTERS })}>
          Reset filters
        </button>
      )}
    </div>
  );
}
