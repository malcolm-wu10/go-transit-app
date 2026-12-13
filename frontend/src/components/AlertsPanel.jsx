import { useState } from "react";
import { lineCodeOf } from "../lib/vehicles.js";

const SEVERITY_LABEL = { high: "Disruption", medium: "Changed service", info: "Notice" };

function routeBadges(routeIds) {
  return [...new Set(routeIds.map(lineCodeOf))].slice(0, 6);
}

/** Top-right bell with a count; opens a list of current GO / UP service alerts. */
export default function AlertsPanel({ alerts }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [onlyDisruptions, setOnlyDisruptions] = useState(false);

  const disruptions = alerts.filter((a) => a.severity === "high").length;
  const visible = onlyDisruptions ? alerts.filter((a) => a.severity !== "info") : alerts;

  return (
    <div className="alerts-wrap">
      <button
        type="button"
        className="theme-toggle alerts-toggle"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Service alerts (${alerts.length})`}
      >
        ⚠ Alerts
        {alerts.length > 0 && <span className={`alerts-count ${disruptions ? "hot" : ""}`}>{alerts.length}</span>}
      </button>

      {open && (
        <div className="alerts-panel" role="region" aria-label="Service alerts">
          <div className="alerts-head">
            <strong>Service alerts</strong>
            <label>
              <input type="checkbox" checked={onlyDisruptions} onChange={() => setOnlyDisruptions((v) => !v)} /> Hide notices
            </label>
          </div>
          {visible.length === 0 && <p className="alerts-empty">No alerts right now.</p>}
          <ul>
            {visible.map((a) => (
              <li key={a.id} className={`alert-item sev-${a.severity}`}>
                <button type="button" onClick={() => setExpanded(expanded === a.id ? null : a.id)} aria-expanded={expanded === a.id}>
                  <span className="alert-sev">{SEVERITY_LABEL[a.severity]}</span>
                  <span className="alert-headline">{a.headline}</span>
                  <span className="alert-lines">
                    {routeBadges(a.routeIds).map((code) => (
                      <i key={code}>{code}</i>
                    ))}
                  </span>
                </button>
                {expanded === a.id && a.description && <p className="alert-desc">{a.description}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
