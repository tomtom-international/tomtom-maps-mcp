/*
 * Copyright (C) 2025 TomTom Navigation B.V.
 * Licensed under the Apache License, Version 2.0
 *
 * BYOD Data Visualization App
 * Renders user-provided GeoJSON data on a TomTom basemap with support for:
 *   - markers (circle layer)
 *   - heatmap (heatmap layer)
 *   - clusters (clustered GeoJSON source)
 *   - line (line layer)
 *   - fill (fill + outline layer)
 *   - choropleth (data-driven fill + legend)
 */

import { App } from "@modelcontextprotocol/ext-apps";
import { CustomGeoJSONModule, TomTomMap } from "@tomtom-org/maps-sdk/map";
import { reverseGeocode } from "@tomtom-org/maps-sdk/services";
import type { Feature } from "geojson";
import type { GeoJSONSource } from "maplibre-gl";
import { Popup } from "maplibre-gl";
import { trackAppData } from "../../shared/appData";
import { createMapControls } from "../../shared/map-controls";
import { escapeHtml, injectPoiPopupStyles } from "../../shared/poi-popup";
import { ensureTomTomConfigured } from "../../shared/sdk-config";
import { hideMapUI, shouldShowUI, showErrorUI, showMapUI } from "../../shared/ui-visibility";
import {
  computePropertyRange,
  DEFAULT_COLOR_SCALE,
  givenProperties,
  type LayerConfig,
  type VizData,
  type VizSource,
  vizSources,
} from "./vizSources";
import "./styles.css";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let map: TomTomMap | null = null;
let mapInitPromise: Promise<void> | null = null;
let activePopup: Popup | null = null;
// The SDK removes no module, so each visualization's module outlives it, cleared
let shownModule: CustomGeoJSONModule | null = null;
// Each render waits for the one before, so it clears that one's module rather than none
let rendering: Promise<void> = Promise.resolve();

const app = new App({ name: "TomTom Data Viz", version: "1.0.0" });
const appData = trackAppData(app, { refetch: true, tool: "tomtom-data-viz" });

// Keyed by "lng,lat" rounded to 5 decimals
const reverseGeocodeCache = new Map<string, string>();

function coordKey(lng: number, lat: number): string {
  return `${lng.toFixed(5)},${lat.toFixed(5)}`;
}

async function enrichPopupWithAddress(lngLat: [number, number], popup: Popup): Promise<void> {
  const key = coordKey(lngLat[0], lngLat[1]);

  const cached = reverseGeocodeCache.get(key);
  if (cached) {
    appendAddressToPopup(popup, cached);
    return;
  }

  try {
    const result = await reverseGeocode({ position: lngLat });
    // Where no address is near, the SDK returns the feature without properties, though its type has them
    const address = result.properties?.address?.freeformAddress;
    if (address) {
      reverseGeocodeCache.set(key, address);
      appendAddressToPopup(popup, address);
    }
  } catch {
    // Silently fail — enrichment is best-effort
  }
}

function appendAddressToPopup(popup: Popup, address: string): void {
  const el = popup.getElement();
  if (!el) return;
  const placeholder = el.querySelector(".viz-address-placeholder");
  if (placeholder) {
    placeholder.innerHTML = `
      <div class="viz-popup-row viz-address-row">
        <span class="viz-popup-key">address</span>
        <span class="viz-popup-value">${escapeHtml(address)}</span>
      </div>`;
  }
}

async function initializeMap(): Promise<void> {
  // Deduplicate: if already initializing, wait for the same promise
  if (mapInitPromise) return mapInitPromise;
  mapInitPromise = doInitializeMap();
  return mapInitPromise;
}

async function doInitializeMap(): Promise<void> {
  await ensureTomTomConfigured(app);
  injectPoiPopupStyles();

  map = new TomTomMap({
    mapLibre: { container: "sdk-map", center: [0, 20], zoom: 2 },
  });

  await createMapControls(map, {
    position: "top-right",
    showTrafficToggle: true,
    showThemeToggle: true,
  });
}

async function clearLayers(): Promise<void> {
  document.getElementById("viz-title-overlay")?.remove();
  document.getElementById("viz-legend")?.remove();

  if (activePopup) {
    activePopup.remove();
    activePopup = null;
  }

  const module = shownModule;
  shownModule = null;
  await module?.clear();
}

function buildPopupHtml(
  props: Record<string, unknown>,
  popupFields?: string[],
  labelProperty?: string
): string {
  const title = labelProperty && props[labelProperty] ? String(props[labelProperty]) : null;

  const fields = popupFields || Object.keys(props);

  let html = `<div class="viz-popup">`;

  if (title) {
    html += `<div class="viz-popup-title">${escapeHtml(title)}</div>`;
  }

  for (const key of fields) {
    if (key === labelProperty && title) continue; // Skip title field from rows
    const val = props[key];
    if (val === null || val === undefined) continue;

    const displayVal = typeof val === "object" ? JSON.stringify(val) : String(val);
    html += `<div class="viz-popup-row">`;
    html += `<span class="viz-popup-key">${escapeHtml(key)}</span>`;
    html += `<span class="viz-popup-value">${escapeHtml(displayVal)}</span>`;
    html += `</div>`;
  }

  html += `</div>`;
  return html;
}

function showPopup(
  lngLat: [number, number],
  props: Record<string, unknown>,
  config: LayerConfig,
  geometryType?: string
): void {
  if (!map) return;

  if (activePopup) {
    activePopup.remove();
    activePopup = null;
  }

  const hasAddress =
    props.address ||
    props.freeformAddress ||
    props.street ||
    props.streetAddress ||
    props.full_address;

  // Add placeholder for reverse geocode enrichment on Point features
  const needsEnrichment =
    !hasAddress && (geometryType === "Point" || geometryType === "MultiPoint");

  let html = buildPopupHtml(props, config.popup_fields, config.label_property);

  if (needsEnrichment) {
    // Insert placeholder before closing </div> of .viz-popup
    const key = coordKey(lngLat[0], lngLat[1]);
    const cached = reverseGeocodeCache.get(key);
    if (cached) {
      html = html.replace(
        /<\/div>$/,
        `<div class="viz-popup-row viz-address-row">` +
          `<span class="viz-popup-key">address</span>` +
          `<span class="viz-popup-value">${escapeHtml(cached)}</span>` +
          `</div></div>`
      );
    } else {
      html = html.replace(
        /<\/div>$/,
        `<div class="viz-address-placeholder">` +
          `<div class="viz-popup-row viz-address-loading">` +
          `<span class="viz-popup-key">address</span>` +
          `<span class="viz-popup-value">loading...</span>` +
          `</div></div></div>`
      );
    }
  }

  activePopup = new Popup({
    closeButton: true,
    maxWidth: "360px",
    className: "poi-popup-container viz-popup-container",
    offset: [0, -10],
  })
    .setLngLat(lngLat)
    .setHTML(html)
    .addTo(map.mapLibreMap);

  activePopup.on("close", () => {
    activePopup = null;
  });

  if (needsEnrichment && !reverseGeocodeCache.has(coordKey(lngLat[0], lngLat[1]))) {
    enrichPopupWithAddress(lngLat, activePopup);
  }
}

/** Zooms in on a cluster far enough to break it apart. */
function expandCluster(sourceID: string, cluster: Feature): void {
  if (!map || cluster.geometry.type !== "Point") return;
  const { mapLibreMap } = map;
  const [lng, lat] = cluster.geometry.coordinates;
  mapLibreMap
    .getSource<GeoJSONSource>(sourceID)
    ?.getClusterExpansionZoom(cluster.properties?.cluster_id)
    .then((zoom) => mapLibreMap.easeTo({ center: [lng, lat], zoom }))
    .catch(() => {
      /* ignore */
    });
}

/** A click on a layer's feature opens its popup; on a cluster, zooms in. A heatmap takes none. */
function handleClicks(module: CustomGeoJSONModule, { name, config, data }: VizSource): void {
  if (config.type === "heatmap") return;
  const { sourceID } = module.sourceAndLayerIDs[name];
  module.events[name].on("click", (feature, lngLat) => {
    if (feature.properties?.cluster) {
      expandCluster(sourceID, feature);
      return;
    }
    const properties = givenProperties(data, feature) ?? {};
    showPopup([lngLat.lng, lngLat.lat], properties, config, feature.geometry.type);
  });
}

function addChoroplethLegend(
  property: string,
  min: number,
  max: number,
  minColor: string,
  maxColor: string
): void {
  const existing = document.getElementById("viz-legend");
  if (existing) existing.remove();

  const legend = document.createElement("div");
  legend.id = "viz-legend";
  legend.className = "viz-legend";
  legend.innerHTML = `
    <div class="viz-legend-title">${escapeHtml(property)}</div>
    <div class="viz-legend-bar" style="background: linear-gradient(to right, ${minColor}, ${maxColor})"></div>
    <div class="viz-legend-labels">
      <span>${formatNumber(min)}</span>
      <span>${formatNumber(max)}</span>
    </div>
  `;

  const mapContainer = document.getElementById("sdk-map");
  if (mapContainer) mapContainer.appendChild(legend);
}

function formatNumber(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function addTitleOverlay(title: string): void {
  const existing = document.getElementById("viz-title-overlay");
  if (existing) existing.remove();

  const el = document.createElement("div");
  el.id = "viz-title-overlay";
  el.className = "viz-title";
  el.textContent = title;

  const mapContainer = document.getElementById("sdk-map");
  if (mapContainer) mapContainer.appendChild(el);
}

/** Replaces the visualization shown, once the render before has finished. */
function renderVisualization(vizData: VizData): Promise<void> {
  rendering = rendering.catch(() => undefined).then(() => drawVisualization(vizData));
  return rendering;
}

/** Draws a visualization through its own module, which keeps its layers across theme switches. */
async function drawVisualization(vizData: VizData): Promise<void> {
  if (!map) return;

  await clearLayers();

  const { title, bbox } = vizData;

  if (title) addTitleOverlay(title);

  const sources = vizSources(vizData);
  if (sources.length > 0) {
    const module = await CustomGeoJSONModule.create(map, {
      sources: Object.fromEntries(sources.map(({ name, spec }) => [name, spec])),
    });
    shownModule = module;
    await Promise.all(sources.map(({ name, shown }) => module.show(shown, name)));
    for (const source of sources) handleClicks(module, source);
  }

  for (const { config, data } of sources) {
    if (config.type !== "choropleth" || !config.color_property) continue;
    const range = computePropertyRange(data, config.color_property);
    if (!range) continue;
    const [minColor, maxColor] = config.color_scale ?? DEFAULT_COLOR_SCALE;
    addChoroplethLegend(config.color_property, range.min, range.max, minColor, maxColor);
  }

  if (bbox) {
    map.mapLibreMap.fitBounds(
      [
        [bbox[0], bbox[1]],
        [bbox[2], bbox[3]],
      ],
      { padding: 50, maxZoom: 15, duration: 1500 }
    );
  }
}

// ---------------------------------------------------------------------------
// MCP App lifecycle
// ---------------------------------------------------------------------------

app.ontoolinput = async (params) => {
  const args = (params.arguments || {}) as Record<string, unknown>;
  const showUI = args.show_ui !== false;

  if (!showUI) return;

  showMapUI();
  await initializeMap();
};

app.ontoolresult = async (r) => {
  if (r.isError) {
    showErrorUI();
    return;
  }

  try {
    if (r.content[0]?.type !== "text") return;
    const agentResponse = JSON.parse(r.content[0].text) as unknown;

    if (!shouldShowUI(r)) {
      hideMapUI();
      return;
    }

    showMapUI();
    await initializeMap(); // Deduplicates & waits for full map load

    const vizData = await appData.load<VizData>(r, agentResponse);
    if (!vizData?.geojson || !vizData?.layers) {
      throw new Error("The data-viz data has no geojson or no layers");
    }

    await renderVisualization(vizData);
    appData.drawn();
  } catch (error) {
    console.error("Error rendering data visualization:", error);
    showErrorUI();
    appData.failed(error);
  }
};

app.onteardown = async () => {
  await rendering.catch(() => undefined);
  await clearLayers();
  return {};
};

app.connect();
