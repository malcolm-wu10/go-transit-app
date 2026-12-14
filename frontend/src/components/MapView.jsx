import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import stopsData from "../data/generated/stops.json";
import { delayColor, delayLabel, delayMinutes, isRailRoute, lineCodeOf, vehicleStatus } from "../lib/vehicles.js";
import { lineColor, linesGeoJson } from "../lib/lineInfo.js";
import { createStationPopup } from "../lib/stationPopup.js";

const MAP_STYLES = {
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
};

// Satellite basemap: Esri World Imagery (no API key; attribution is required) under the label layers of Carto's dark
// vector style, so place and road names stay readable. The style is fetched once and cached.
let satelliteStylePromise = null;
function loadSatelliteStyle() {
  satelliteStylePromise ??= fetch(MAP_STYLES.dark)
    .then((r) => {
      if (!r.ok) throw new Error(`style ${r.status}`);
      return r.json();
    })
    .then((base) => ({
      ...base,
      sources: {
        ...base.sources,
        imagery: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          maxzoom: 19,
          attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
        },
      },
      layers: [{ id: "imagery", type: "raster", source: "imagery" }, ...base.layers.filter((l) => l.type === "symbol")],
    }))
    .catch((err) => {
      satelliteStylePromise = null; // allow a retry on the next toggle
      throw err;
    });
  return satelliteStylePromise;
}

// The style to hand to setStyle: a URL for the normal maps, a promise of an object for satellite.
function resolveStyle(theme, basemap) {
  return basemap === "satellite" ? loadSatelliteStyle() : Promise.resolve(MAP_STYLES[theme] ?? MAP_STYLES.light);
}

const GTA_CENTER = [-79.42, 43.7];

import { glyphColor } from "../lib/colors.js";
import { nextHeading } from "../lib/heading.js";
import { registerVehicleIcons, vehicleIconName } from "../lib/vehicleIcons.js";

const SOURCE_IDS = ["go-lines", "stations", "vehicles", "trip-route"];
const LAYER_IDS = [
  "go-lines-casing",
  "go-lines-layer",
  "go-lines-labels",
  "stations-rail-layer",
  "stations-bus-layer",
  "trip-route-layer",
  "vehicles-outline",
  "vehicles-layer",
  "vehicles-glyph",
];

const stationsGeoJson = {
  type: "FeatureCollection",
  features: stopsData.map((s) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [s.lon, s.lat] },
    properties: {
      id: s.id,
      name: s.name,
      isRail: s.routes.some((r) => r.type === 2),
      routesJson: JSON.stringify(s.routes),
    },
  })),
};

const SELECTED_COLOR = "#ff2d55";
const MOVE_DURATION_MS = 1500;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function vehicleColor(v, colorMode, delay, dark) {
  return colorMode === "delay" ? delayColor(delay) : lineColor(v.routeId, dark);
}

function buildVehicleFeatures(vehicles, selectedVehicleId, colorMode, positionOf, dark) {
  return vehicles.map((v) => {
    const delay = delayMinutes(v);
    const selected = v.id === selectedVehicleId;
    const color = selected ? SELECTED_COLOR : vehicleColor(v, colorMode, delay, dark);
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: positionOf ? positionOf(v) : [v.longitude, v.latitude] },
      properties: {
        id: v.id,
        vehicleLabel: v.vehicleLabel,
        shortLabel: isRailRoute(v.routeId) ? lineCodeOf(v.routeId) : String(v.vehicleLabel ?? "").split(" ")[0],
        routeId: v.routeId,
        status: vehicleStatus(v),
        selected,
        icon: vehicleIconName(isRailRoute(v.routeId), v.heading ?? null),
        heading: v.heading ?? 0,
        glyph: glyphColor(color),
        color,
        delayMin: delay,
      },
    };
  });
}

function emptyCollection() {
  return { type: "FeatureCollection", features: [] };
}

function vehicleCollection(vehiclesData, positionOf) {
  return {
    type: "FeatureCollection",
    features: buildVehicleFeatures(
      vehiclesData.vehicles,
      vehiclesData.selectedVehicleId,
      vehiclesData.colorMode,
      positionOf,
      vehiclesData.dark
    ),
  };
}

function labelFont(map) {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    const font = layer.layout?.["text-font"];
    if (Array.isArray(font) && font.length) return font;
  }
  return ["Open Sans Regular", "Noto Sans Regular"];
}

function ensureLineLabelLayer(map, currentTheme) {
  if (!map || typeof map.getLayer !== "function" || typeof map.getSource !== "function" || !map.getStyle()) return;
  const labelId = "go-lines-labels";
  if (map.getLayer?.(labelId)) return;
  if (!map.getSource?.("go-lines")) return;

  const halo = currentTheme === "dark" ? "#0b0b0d" : "#ffffff";
  const lineColor =
    currentTheme === "dark"
      ? ["coalesce", ["get", "colorDark"], ["get", "color"]]
      : ["get", "color"];

  try {
    map.addLayer({
      id: labelId,
      type: "symbol",
      source: "go-lines",
      filter: ["==", ["get", "type"], 2],
      layout: {
        "symbol-placement": "line-center",
        "text-field": ["coalesce", ["get", "shortName"], ["get", "name"], ["get", "routeId"]],
        "text-size": 10,
        "text-font": labelFont(map),
        "text-max-angle": 30,
        "text-rotation-alignment": "map",
        "text-keep-upright": true,
        "text-letter-spacing": 0.2,
        "text-allow-overlap": false,
        "text-ignore-placement": false,
        "symbol-spacing": 180,
        "text-optional": true,
      },
      paint: {
        "text-color": lineColor,
        "text-halo-color": halo,
        "text-halo-width": 2,
      },
    });
  } catch (err) {
    console.warn("Could not add GO line labels", err);
  }
}

function applyMapLayerVisibility(map, mapLayers) {
  if (
    !map ||
    typeof map.getLayer !== "function" ||
    typeof map.setLayoutProperty !== "function" ||
    typeof map.getStyle !== "function" ||
    !map.isStyleLoaded?.() ||
    !map.getStyle()
  ) return;

  const visibility = {
    trainLines: mapLayers?.trainLines ?? true,
    goStations: mapLayers?.goStations ?? true,
    busStops: mapLayers?.busStops ?? true,
    tripRoute: mapLayers?.tripRoute ?? true,
    vehicleLabels: mapLayers?.vehicleLabels ?? false,
    stationNames: mapLayers?.stationNames ?? false,
  };

  for (const layerId of ["go-lines-casing", "go-lines-layer", "go-lines-labels"]) {
    if (map.getLayer?.(layerId)) {
      map.setLayoutProperty(layerId, "visibility", visibility.trainLines ? "visible" : "none");
    }
  }

  for (const [layerId, isEnabled] of [
    ["stations-rail-layer", visibility.goStations],
    ["stations-bus-layer", visibility.busStops],
    ["trip-route-layer", visibility.tripRoute],
    ["trip-route-approx-layer", visibility.tripRoute],
    ["trip-stop-layer", visibility.tripRoute],
    ["vehicles-labels", visibility.vehicleLabels],
    ["stations-labels-rail", visibility.stationNames && visibility.goStations],
    ["stations-labels-bus", visibility.stationNames && visibility.busStops],
  ]) {
    if (map.getLayer?.(layerId)) {
      map.setLayoutProperty(layerId, "visibility", isEnabled ? "visible" : "none");
    }
  }
}

function addSourcesAndLayers(map, currentTheme, vehiclesData, tripGeoJson, mapLayers) {
  if (!map || typeof map.getStyle !== "function" || !map.getStyle() || typeof map.isStyleLoaded !== "function" || !map.isStyleLoaded()) return;

  const halo = currentTheme === "dark" ? "#0b0b0d" : "#ffffff";
  const casing = currentTheme === "dark" ? "#f4f4f5" : "#111111";
  const lineColor =
    currentTheme === "dark"
      ? ["coalesce", ["get", "colorDark"], ["get", "color"]]
      : ["get", "color"];

  try {
    if (!map.getSource("go-lines")) {
      map.addSource("go-lines", { type: "geojson", data: linesGeoJson });
    }
    if (!map.getLayer("go-lines-casing")) {
      map.addLayer({
        id: "go-lines-casing",
        type: "line",
        source: "go-lines",
        filter: ["==", ["get", "type"], 2],
        paint: {
          "line-color": casing,
          "line-width": 6,
          "line-opacity": currentTheme === "dark" ? 0.9 : 0.35,
        },
      });
    }
    if (!map.getLayer("go-lines-layer")) {
      map.addLayer({
        id: "go-lines-layer",
        type: "line",
        source: "go-lines",
        filter: ["==", ["get", "type"], 2],
        paint: {
          "line-color": lineColor,
          "line-width": 3.5,
          "line-opacity": 1,
        },
      });
    }

    if (!map.getSource("stations")) {
      map.addSource("stations", { type: "geojson", data: stationsGeoJson });
    }
    if (!map.getLayer("stations-rail-layer")) {
      map.addLayer({
        id: "stations-rail-layer",
        type: "circle",
        source: "stations",
        filter: ["==", ["get", "isRail"], true],
        paint: {
          "circle-radius": 5,
          "circle-color": currentTheme === "dark" ? "#e8e8e8" : "#1a1a1a",
          "circle-stroke-width": 1.5,
          "circle-stroke-color": halo,
        },
      });
    }
    if (!map.getLayer("stations-bus-layer")) {
      map.addLayer({
        id: "stations-bus-layer",
        type: "circle",
        source: "stations",
        filter: ["==", ["get", "isRail"], false],
        paint: {
          "circle-radius": 3.5,
          "circle-color": currentTheme === "dark" ? "#d3d7e0" : "#555555",
          "circle-stroke-width": 1.2,
          "circle-stroke-color": halo,
        },
      });
    }

    if (!map.getSource("vehicles")) {
      map.addSource("vehicles", { type: "geojson", data: vehicleCollection(vehiclesData) });
    } else {
      map.getSource("vehicles").setData(vehicleCollection(vehiclesData));
    }
    registerVehicleIcons(map);
    // The shapes are plain alpha masks, not true SDFs, so icon-halo draws nothing visible.
    // The outline is a slightly larger white copy of the shape drawn underneath instead.
    if (!map.getLayer("vehicles-outline")) {
      map.addLayer({
        id: "vehicles-outline",
        type: "symbol",
        source: "vehicles",
        layout: {
          "icon-image": ["get", "icon"],
          "icon-rotate": ["get", "heading"],
          "icon-rotation-alignment": "map",
          "icon-size": ["case", ["get", "selected"], 1.75, 1.42],
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: { "icon-color": "#ffffff" },
      });
    }
    if (!map.getLayer("vehicles-layer")) {
      map.addLayer({
        id: "vehicles-layer",
        type: "symbol",
        source: "vehicles",
        layout: {
          "icon-image": ["get", "icon"],
          "icon-rotate": ["get", "heading"],
          "icon-rotation-alignment": "map",
          "icon-size": ["case", ["get", "selected"], 1.5, 1.2],
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: {
          "icon-color": ["get", "color"],

        },
      });
    }
    if (!map.getLayer("vehicles-glyph")) {
      map.addLayer({
        id: "vehicles-glyph",
        type: "symbol",
        source: "vehicles",
        layout: {
          "icon-image": ["concat", ["get", "icon"], "-in"],
          "icon-rotate": ["get", "heading"],
          "icon-rotation-alignment": "map",
          "icon-size": ["case", ["get", "selected"], 1.5, 1.2],
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: { "icon-color": ["get", "glyph"] },
      });
    }

    if (!map.getSource("trip-route")) {
      map.addSource("trip-route", { type: "geojson", data: tripGeoJson ?? emptyCollection() });
    } else {
      map.getSource("trip-route").setData(tripGeoJson ?? emptyCollection());
    }
    if (!map.getLayer("trip-route-layer")) {
      map.addLayer({
        id: "trip-route-layer",
        type: "line",
        source: "trip-route",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["!=", ["get", "mode"], "WALK"]],
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["case", ["get", "selected"], 7, 5],
          "line-opacity": 1,
        },
      });
    }
    if (!map.getLayer("trip-walk-layer")) {
      map.addLayer({
        id: "trip-walk-layer",
        type: "line",
        source: "trip-route",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "mode"], "WALK"]],
        paint: {
          "line-color": currentTheme === "dark" ? "#d1d5db" : "#4b5563",
          "line-width": 3,
          "line-dasharray": [1, 1.5],
        },
      });
    }
    if (!map.getLayer("trip-stop-layer")) {
      map.addLayer({
        id: "trip-stop-layer",
        type: "circle",
        source: "trip-route",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": ["case", ["get", "transfer"], 10, 7],
          "circle-color": ["case", ["get", "transfer"], "#ff9f1c", "#0a6efc"],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
          "circle-opacity": 0.95,
        },
      });
    }

    ensureLineLabelLayer(map, currentTheme);

    const textPaint = {
      "text-color": currentTheme === "dark" ? "#f1f1f1" : "#1b1b1b",
      "text-halo-color": halo,
      "text-halo-width": 1.6,
    };
    const font = labelFont(map);
    for (const [id, isRail, minzoom] of [
      ["stations-labels-rail", true, 9.5],
      ["stations-labels-bus", false, 13],
    ]) {
      if (map.getLayer(id)) continue;
      map.addLayer({
        id,
        type: "symbol",
        source: "stations",
        minzoom,
        filter: ["==", ["get", "isRail"], isRail],
        layout: {
          "text-field": ["get", "name"],
          "text-size": isRail ? 11 : 10,
          "text-font": font,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
          "text-optional": true,
          "visibility": "none",
        },
        paint: textPaint,
      });
    }
    if (!map.getLayer("vehicles-labels")) {
      map.addLayer({
        id: "vehicles-labels",
        type: "symbol",
        source: "vehicles",
        minzoom: 10,
        layout: {
          "text-field": ["get", "shortLabel"],
          "text-size": 10,
          "text-font": font,
          "text-offset": [0, -1.4],
          "text-anchor": "bottom",
          "text-optional": true,
          "visibility": "none",
        },
        paint: textPaint,
      });
    }
  } catch (err) {
    console.warn("Could not add GO map overlays", err);
  }
}

export default function MapView({
  vehicles,
  selectedVehicleId,
  onSelectVehicle,
  tripGeoJson,
  pickMode,
  onPickPoint,
  theme,
  basemap = "standard",
  onBasemapError,
  mapLayers,
  colorMode = "line",
  followVehicleId = null,
  onStationAction,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const popupRef = useRef(null);
  const onBasemapErrorRef = useRef(onBasemapError);
  onBasemapErrorRef.current = onBasemapError;
  const appliedStyleKeyRef = useRef(`${theme}|${basemap === "satellite" ? "standard" : basemap}`); // satellite is applied right after creation
  const onSelectVehicleRef = useRef(onSelectVehicle);
  const onStationActionRef = useRef(onStationAction);

  const vehiclesDataRef = useRef({ vehicles: [], selectedVehicleId: null, colorMode: "line", dark: theme === "dark" });
  const displayedPositionsRef = useRef(new Map()); // vehicle id -> [lon, lat] currently drawn
  const headingsRef = useRef(new Map()); // vehicle id -> last known heading (degrees)
  const animationRef = useRef(null);
  const tripGeoJsonRef = useRef(null);
  const themeRef = useRef(theme);
  const mapLayersRef = useRef({
    goStations: true,
    busStops: true,
    trainLines: true,
    tripRoute: true,
    vehicleLabels: false,
    stationNames: false,
  });

  useEffect(() => {
    onSelectVehicleRef.current = onSelectVehicle;
  }, [onSelectVehicle]);

  useEffect(() => {
    onStationActionRef.current = onStationAction;
  }, [onStationAction]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    mapLayersRef.current = {
      goStations: Boolean(mapLayers?.goStations ?? true),
      busStops: Boolean(mapLayers?.busStops ?? true),
      trainLines: Boolean(mapLayers?.trainLines ?? true),
      tripRoute: Boolean(mapLayers?.tripRoute ?? true),
      vehicleLabels: Boolean(mapLayers?.vehicleLabels ?? false),
      stationNames: Boolean(mapLayers?.stationNames ?? false),
    };

    const map = mapRef.current;
    if (!map) return;
    applyMapLayerVisibility(map, mapLayersRef.current);
  }, [mapLayers]);

  useEffect(() => {
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLES[themeRef.current] ?? MAP_STYLES.light,
      center: GTA_CENTER,
      zoom: 9,
    });
    mapRef.current = map;
    if (import.meta.env.DEV) window.__goMap = map; // dev-only handle for console debugging

    const paintOverlays = () => {
      if (!map || !map.isStyleLoaded()) {
        requestAnimationFrame(paintOverlays);
        return;
      }

      addSourcesAndLayers(
        map,
        themeRef.current,
        vehiclesDataRef.current,
        tripGeoJsonRef.current,
        mapLayersRef.current
      );
      applyMapLayerVisibility(map, mapLayersRef.current);
      ensureLineLabelLayer(map, themeRef.current);
    };

    map.on("style.load", paintOverlays);
    paintOverlays();

    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
    popupRef.current = popup;

    map.on("mousemove", "vehicles-layer", (e) => {
      map.getCanvas().style.cursor = "pointer";
      const feature = e.features[0];
      const p = feature.properties;

      const delayText = delayLabel(p.delayMin == null || p.delayMin === "null" ? null : Number(p.delayMin));

      popup
        .setLngLat(feature.geometry.coordinates)
        .setHTML(
          `<div style="font-family:sans-serif;font-size:13px;line-height:1.4">
              <strong>${escapeHtml(p.vehicleLabel)}</strong><br/>
              Route: ${escapeHtml(lineCodeOf(p.routeId) || "—")}<br/>
              ${delayText ? `${delayText}<br/>` : ""}
              ${escapeHtml(p.status)}
            </div>`
        )
        .addTo(map);
    });

    map.on("mouseleave", "vehicles-layer", () => {
      map.getCanvas().style.cursor = map._pickMode ? "crosshair" : "";
      popup.remove();
    });

    map.on("click", "vehicles-layer", (e) => {
      const id = e.features[0].properties.id;
      onSelectVehicleRef.current?.(id);
    });

    const stationPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
    const stationHoverHandler = (e) => {
      map.getCanvas().style.cursor = "pointer";
      const feature = e.features[0];
      stationPopup
        .setLngLat(feature.geometry.coordinates)
        .setHTML(
          `<div style="font-family:sans-serif;font-size:13px;font-weight:600">${escapeHtml(feature.properties.name)}</div>`
        )
        .addTo(map);
    };
    const stationLeaveHandler = () => {
      map.getCanvas().style.cursor = map._pickMode ? "crosshair" : "";
      stationPopup.remove();
    };

    map.on("mousemove", "stations-rail-layer", stationHoverHandler);
    map.on("mousemove", "stations-bus-layer", stationHoverHandler);
    map.on("mouseleave", "stations-rail-layer", stationLeaveHandler);
    map.on("mouseleave", "stations-bus-layer", stationLeaveHandler);

    const stationInfoPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "320px" });
    const stationClickHandler = (e) => {
      const feature = e.features[0];
      const { id, name } = feature.properties;
      const routes = JSON.parse(feature.properties.routesJson || "[]");
      const coordinates = feature.geometry.coordinates.slice();

      const view = createStationPopup({
        id,
        name,
        routes,
        coordinates,
        onSetOrigin: (point) => onStationActionRef.current?.("origin", point),
        onSetDestination: (point) => onStationActionRef.current?.("destination", point),
      });
      stationInfoPopup.setLngLat(coordinates).setDOMContent(view.root).addTo(map);

      // Live details + departures come from our backend; the popup is already usable without them.
      const code = encodeURIComponent(id);
      const json = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      json(`/api/stops/${code}`).then((details) => details && view.fill({ details }));
      json(`/api/stops/${code}/departures`).then((d) => d && view.fill({ departures: d.departures }));
    };
    map.on("click", "stations-rail-layer", stationClickHandler);
    map.on("click", "stations-bus-layer", stationClickHandler);

    map.on("click", (e) => {
      const mode = map._pickMode;
      if (!mode) return;
      map._onPickPoint?.(mode, { lat: e.lngLat.lat, lon: e.lngLat.lng });
    });

    return () => {
      map.off("style.load", paintOverlays);
      cancelAnimationFrame(animationRef.current);
      map.remove();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const styleKey = `${theme}|${basemap}`;
    if (appliedStyleKeyRef.current === styleKey) return;

    appliedStyleKeyRef.current = styleKey;
    themeRef.current = theme;

    const refreshAfterThemeChange = () => {
      addSourcesAndLayers(
        map,
        themeRef.current,
        vehiclesDataRef.current,
        tripGeoJsonRef.current,
        mapLayersRef.current
      );
      applyMapLayerVisibility(map, mapLayersRef.current);
      ensureLineLabelLayer(map, themeRef.current);
    };

    let cancelled = false;
    map.once("style.load", refreshAfterThemeChange);
    resolveStyle(theme, basemap)
      .then((style) => {
        if (!cancelled && appliedStyleKeyRef.current === styleKey) map.setStyle(style, { diff: false });
      })
      .catch(() => {
        // Satellite style could not load: fall back to the normal map.
        if (!cancelled) onBasemapErrorRef.current?.();
      });
    return () => {
      cancelled = true;
    };
  }, [theme, basemap]);

  useEffect(() => {
    const map = mapRef.current;
    const source = map?.getSource("vehicles");
    const from = new Map(displayedPositionsRef.current);
    const headings = headingsRef.current;
    const withHeading = vehicles.map((v) => {
      const heading = nextHeading(headings.get(v.id), from.get(v.id), [v.longitude, v.latitude]);
      if (heading != null) headings.set(v.id, heading);
      return { ...v, heading };
    });
    if (!source) {
      // Map style is (re)loading: remember the data, with headings, for when the source comes back.
      vehiclesDataRef.current = { vehicles: withHeading, selectedVehicleId, colorMode, dark: theme === "dark" };
      return;
    }

    // Glide vehicles from where they were drawn to their new positions instead of jumping.
    cancelAnimationFrame(animationRef.current);
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const startedAt = performance.now();
    vehiclesDataRef.current = { vehicles: withHeading, selectedVehicleId, colorMode, dark: theme === "dark" };

    const frame = (now) => {
      const t = reduceMotion ? 1 : Math.min(1, (now - startedAt) / MOVE_DURATION_MS);
      const eased = 1 - (1 - t) * (1 - t);
      const next = new Map();
      source.setData(
        vehicleCollection(vehiclesDataRef.current, (v) => {
          const target = [v.longitude, v.latitude];
          const start = from.get(v.id);
          const position = start
            ? [start[0] + (target[0] - start[0]) * eased, start[1] + (target[1] - start[1]) * eased]
            : target;
          next.set(v.id, position);
          return position;
        })
      );
      displayedPositionsRef.current = next;
      if (t < 1) animationRef.current = requestAnimationFrame(frame);
    };
    animationRef.current = requestAnimationFrame(frame);
  }, [vehicles, selectedVehicleId, colorMode, theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !followVehicleId) return;
    const v = vehicles.find((x) => x.id === followVehicleId);
    if (!v) return;
    map.easeTo({ center: [v.longitude, v.latitude], zoom: Math.max(map.getZoom(), 12), duration: MOVE_DURATION_MS });
  }, [vehicles, followVehicleId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map._pickMode = pickMode;
    map._onPickPoint = onPickPoint;
    map.getCanvas().style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode, onPickPoint]);

  useEffect(() => {
    tripGeoJsonRef.current = tripGeoJson ?? null;
    const map = mapRef.current;
    if (!map || !map.getSource("trip-route")) return;
    map.getSource("trip-route").setData(tripGeoJson ?? emptyCollection());
    const coordinates = (tripGeoJson?.features ?? [])
      .filter((feature) => feature.geometry?.type === "LineString")
      .flatMap((feature) => feature.geometry.coordinates);
    if (coordinates.length > 1) {
      const bounds = coordinates.reduce(
        (result, coordinate) => result.extend(coordinate),
        new maplibregl.LngLatBounds(coordinates[0], coordinates[0])
      );
      map.fitBounds(bounds, { padding: 70, duration: 650, maxZoom: 13 });
    }
  }, [tripGeoJson]);

  return <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />;
}
