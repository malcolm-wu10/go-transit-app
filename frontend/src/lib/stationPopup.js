import stopsData from "../data/generated/stops.json";
import { departureRow, parkingSummary } from "./stationInfo.js";
import { lineColor } from "./lineInfo.js";

const stopNames = new Map(stopsData.map((s) => [String(s.id), s.name]));
export const stopNameOf = (id) => stopNames.get(String(id)) ?? String(id);
/** Name for passenger stations only; null for junction/yard codes. */
export const knownStopName = (id) => stopNames.get(String(id)) ?? null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text; // textContent: feed/API text is never parsed as HTML
  return node;
}

function chip(code, color, label = code) {
  const c = el("span", "pop-chip", label);
  c.style.background = color;
  return c;
}

/**
 * Builds the station popup. It renders instantly from local data, then `fill()` adds the live
 * details and departures when the backend answers. Returns { root, fill }.
 */
export function createStationPopup({ id, name, routes, onSetOrigin, onSetDestination, coordinates }) {
  const root = el("div", "station-pop");
  root.appendChild(el("div", "pop-title", name));
  const address = el("div", "pop-sub");
  root.appendChild(address);

  const actions = el("div", "pop-actions");
  for (const [label, handler] of [
    ["From here", onSetOrigin],
    ["To here", onSetDestination],
  ]) {
    const b = el("button", "pop-btn", label);
    b.type = "button";
    b.addEventListener("click", () => handler?.({ name, lat: coordinates[1], lon: coordinates[0] }));
    actions.appendChild(b);
  }
  root.appendChild(actions);

  const rail = routes.filter((r) => r.type === 2);
  const bus = routes.filter((r) => r.type !== 2);
  for (const [label, list] of [["RAIL", rail], ["BUS", bus]]) {
    if (!list.length) continue;
    const group = el("div", "pop-group");
    group.appendChild(el("div", "pop-label", label));
    const chips = el("div", "pop-chips");
    list.slice(0, 24).forEach((r) => chips.appendChild(chip(r.shortName, r.color, r.shortName)));
    group.appendChild(chips);
    root.appendChild(group);
  }

  const departuresBox = el("div", "pop-group");
  const detailsBox = el("div", "pop-group");
  root.appendChild(departuresBox);
  root.appendChild(detailsBox);

  function fill({ details, departures }) {
    if (details) {
      address.textContent = details.address || details.intersection || "";
      detailsBox.replaceChildren();

      const parking = parkingSummary(details.parkings, details.totalParkingSpots);
      if (parking) {
        detailsBox.appendChild(el("div", "pop-label", "PARKING"));
        detailsBox.appendChild(el("div", "pop-line", parking));
      }
      if (details.ticketSales) {
        detailsBox.appendChild(el("div", "pop-label", "TICKET OFFICE"));
        detailsBox.appendChild(el("div", "pop-line", details.ticketSales));
      }
      if (details.facilities?.length) {
        const box = el("details", "pop-facilities");
        box.appendChild(el("summary", null, `Facilities (${details.facilities.length})`));
        const list = el("ul");
        details.facilities.forEach((f) => list.appendChild(el("li", null, f.description)));
        box.appendChild(list);
        detailsBox.appendChild(box);
      }
    }

    if (departures) {
      departuresBox.replaceChildren(el("div", "pop-label", "NEXT DEPARTURES"));
      if (departures.length === 0) {
        departuresBox.appendChild(el("div", "pop-line pop-muted", "None in the live feed right now."));
      }
      for (const d of departures.slice(0, 5)) {
        const row = departureRow(d, stopNameOf);
        const line = el("div", "pop-dep");
        line.appendChild(el("span", "pop-time", row.time));
        line.appendChild(chip(row.line, lineColor(d.routeId), row.line));
        line.appendChild(el("span", "pop-to", row.to ? `to ${row.to}` : ""));
        if (row.delayText) line.appendChild(el("span", row.late ? "pop-delay late" : "pop-delay", row.delayText));
        departuresBox.appendChild(line);
      }
    }
  }

  return { root, fill, id };
}
