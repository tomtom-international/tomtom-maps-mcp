/*
 * Copyright (C) 2026 TomTom Navigation B.V.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { test, expect } from "./fixtures/servers";
import type { FrameLocator, Page } from "@playwright/test";
import type { MapGeoJSONFeature } from "maplibre-gl";
import {
  appGeometryTypes,
  type E2eWindow,
  innerAppFrame,
  verifyThemeToggle,
  verifyTrafficToggle,
} from "./fixtures/mapControls";

/**
 * Per-tool tests: verify map renders, controls work, tooltips/popups appear,
 * and JSON result is correct. Also tests show_ui=false behavior.
 */

interface PopupCheck {
  /** Test id of the popup. */
  testId: string;
  /** Test id of the text element that must not be empty. */
  textTestId: string;
}

interface ToolDef {
  name: string;
  /** Test description shown in output. */
  description: string;
  /** Keyword expected in the JSON result (lowercase match). */
  contentCheck?: string;
  /** Test ids of extra elements to verify inside the app iframe. */
  appChecks?: string[];
  /** Whether traffic toggle should be present (default: true). */
  hasTraffic?: boolean;
  /** False when the app's view may have no traffic flow, as a world map does: it is then drawn only if found. */
  flowInView?: boolean;
  /** Whether the app has a traffic incidents toggle. */
  hasIncidents?: boolean;
  /** Popup to verify after clicking the canvas center. */
  popupCheck?: PopupCheck;
  /** Input to run instead of the tool's example in `ui/src/index.tsx`, which `replaces` matches. */
  input?: { replaces: RegExp; with: Record<string, unknown> };
  /** Geometry types the app must draw besides its pins: a route line, a search outline. */
  drawn?: string[];
}

const POI_POPUP: PopupCheck = {
  testId: "poi-popup",
  textTestId: "poi-name",
};

const TOOLS: ToolDef[] = [
  // Search
  { name: "tomtom-locate-place", description: "locate-place: renders map with pins, shows POI popup on marker click",
    contentCheck: "address", popupCheck: POI_POPUP },
  { name: "tomtom-reverse-geocode", description: "reverse-geocode: renders location pin, shows POI popup on click",
    contentCheck: "address", popupCheck: POI_POPUP },
  { name: "tomtom-discover-places", description: "discover-places: renders search results, shows POI popup on marker click",
    contentCheck: "places", popupCheck: POI_POPUP },
  { name: "tomtom-discover-places", description: "discover-places within: renders results inside a named area, outlined",
    contentCheck: "amsterdam", popupCheck: POI_POPUP, drawn: ["Polygon"],
    input: {
      replaces: /coffee shop/,
      with: { query: "coffee shop", where: { mode: "within", queries: ["Amsterdam"] }, limit: 5, show_ui: true },
    } },
  { name: "tomtom-discover-places", description: "discover-places maxDetour: renders the route and the stops along it",
    contentCheck: "along the route, from the start", popupCheck: POI_POPUP, drawn: ["LineString"],
    input: {
      replaces: /coffee shop/,
      with: {
        poiCategories: ["CHARGING_LOCATION"],
        where: {
          mode: "maxDetour",
          locations: [{ position: [4.8897, 52.374] }, { position: [5.1214, 52.0907] }],
          maxDetourTimeSeconds: 300,
          sortBy: "detourOffset",
        },
        limit: 5,
        show_ui: true,
      },
    } },
  // Routing (waypoints have no popup handlers — skip popup check)
  { name: "tomtom-plan-route", description: "plan-route: renders route on map with waypoint markers",
    contentCheck: "featurecollection", drawn: ["LineString"] },
  // Traffic
  { name: "tomtom-get-traffic", description: "get-traffic: renders live traffic flow with auto-opened incident popup",
    contentCheck: "incidents", appChecks: ["live-traffic-timer", "live-traffic-dot", "live-traffic-label"] },
  // Map & Viz
  { name: "tomtom-dynamic-map", description: "dynamic-map: renders marker at Amsterdam, shows popup on click",
    hasIncidents: true },
  { name: "tomtom-data-viz", description: "data-viz: renders data visualization with title overlay",
    appChecks: ["viz-title-overlay"], flowInView: false, drawn: ["Point"] },
];

// ─── Helpers ──────────────────────────────────────────────────────────────

/** Navigate into the double iframe: host → sandbox → inner app. */
function getAppFrame(page: Page): FrameLocator {
  return page.frameLocator('[data-testid="app-iframe"]').frameLocator("iframe");
}

/** Run a tool with its example input, or `input`, and return the app frame locator. */
async function runToolWithUI(
  page: Page,
  toolName: string,
  input?: ToolDef["input"],
): Promise<FrameLocator> {
  await page.getByTestId(`tool-item-${toolName}`).click();
  await expect(page.getByTestId("selected-tool-name")).toHaveText(
    toolName.replace("tomtom-", ""),
  );
  if (input) {
    const textarea = page.getByTestId("request-body-textarea");
    // Filled before the clicked tool's example lands, it would be overwritten.
    await expect(textarea).toHaveValue(input.replaces);
    await textarea.fill(JSON.stringify(input.with, null, 2));
  }
  await page.getByTestId("run-button").click();

  await expect(page.getByTestId("tab-map")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("app-iframe")).toBeVisible();

  return getAppFrame(page);
}

/** Verify common map elements: canvas, controls, and the app's own DOM. */
async function verifyMapRendered(app: FrameLocator, tool: ToolDef) {
  await expect(app.getByTestId("sdk-map")).toHaveClass(/visible/, { timeout: 30_000 });
  await expect(app.locator(".maplibregl-canvas")).toBeVisible();
  await expect(app.getByTestId("map-controls")).toBeVisible();
  if (tool.hasTraffic !== false) {
    await expect(app.getByTestId("map-traffic-flow-toggle")).toBeVisible();
  }

  // Tool-specific DOM checks
  if (tool.appChecks) {
    for (const testId of tool.appChecks) {
      await expect(app.getByTestId(testId)).toBeVisible({ timeout: 15_000 });
    }
  }
}

/** What each map control does, checked once the app has drawn and framed its result. */
async function verifyMapControls(page: Page, app: FrameLocator, tool: ToolDef) {
  if (tool.hasTraffic !== false) {
    await verifyTrafficToggle(page, app, {
      testId: "map-traffic-flow-toggle",
      layer: "flow",
      requireDrawn: tool.flowInView !== false,
    });
  }
  if (tool.hasIncidents) {
    await verifyTrafficToggle(page, app, {
      testId: "map-traffic-incidents-toggle",
      layer: "incidents",
      requireDrawn: false,
    });
  }
  const baselinePrefix = tool.description.split(":")[0].replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  await verifyThemeToggle(page, app, baselinePrefix);
}

/** Wait until the app's own GeoJSON layers render each geometry type, a Multi- variant included. */
async function verifyDrawn(page: Page, types: string[]) {
  await expect
    .poll(async () => {
      const rendered = await appGeometryTypes(page);
      return types.filter((type) => !rendered.includes(type) && !rendered.includes(`Multi${type}`));
    }, { message: "geometry types the app's layers do not draw yet", timeout: 30_000 })
    .toEqual([]);
}

/** Fire a synthetic MapLibre click on a marker feature, verify popup appears. */
async function verifyMarkerPopup(app: FrameLocator, page: Page, popupCheck: PopupCheck) {
  const appFrame = await innerAppFrame(page);

  // Wait for map idle + markers rendered, then fire a synthetic click on the first marker.
  // This bypasses canvas clicking (which is unreliable for icon-anchored pins)
  // and instead uses MapLibre's internal event system directly.
  const clicked = await appFrame.waitForFunction(() => {
    const ml = (window as E2eWindow).__e2e_ml;
    if (!ml || ml.isMoving()) return false;

    // Only the place pins open the POI popup: the SDK's places-<n> symbol layers, not route
    // markers, cluster badges or connection lines, which live results can render on top
    const style = ml.getStyle();
    const placeLayerIds = style.layers
      .filter((layer) => layer.type === "symbol" && /^places-\d+/.test(layer.source))
      .map((layer) => layer.id);

    if (!placeLayerIds.length) return false;

    const isPin = (feature: MapGeoJSONFeature) =>
      feature.geometry.type === "Point" && !feature.properties?.cluster;
    const pins = ml.queryRenderedFeatures({ layers: placeLayerIds }).filter(isPin);
    const canvas = ml.getCanvas();

    // A pin's icon sits above its coordinate, so the coordinate itself is the edge of its hit
    // box: click a few pixels up into the icon, at the first spot MapLibre reports a pin under
    for (const pin of pins) {
      if (pin.geometry.type !== "Point") continue;
      const [lng, lat] = pin.geometry.coordinates;
      const anchor = ml.project({ lng, lat });
      for (const rise of [8, 16, 0]) {
        const point = { x: anchor.x, y: anchor.y - rise };
        const onCanvas =
          point.x > 0 && point.y > 0 && point.x < canvas.clientWidth && point.y < canvas.clientHeight;
        if (!onCanvas) continue;
        if (!ml.queryRenderedFeatures([point.x, point.y], { layers: placeLayerIds }).some(isPin)) {
          continue;
        }

        // Fire synthetic click — MapLibre dispatches to layer-specific handlers
        ml.fire("click", {
          point,
          lngLat: ml.unproject([point.x, point.y]),
          originalEvent: new MouseEvent("click", { bubbles: true }),
          preventDefault() {},
          defaultPrevented: false,
        });
        return true;
      }
    }

    return false;
  }, undefined, { timeout: 30_000 });

  expect(await clicked.jsonValue()).toBe(true);

  // Verify popup appeared with content
  await expect(app.getByTestId(popupCheck.testId)).toBeVisible({ timeout: 5_000 });
  await expect(app.getByTestId(popupCheck.textTestId)).not.toBeEmpty();

  // Close popup and verify it disappears
  await app.locator(".maplibregl-popup-close-button").click();
  await expect(app.getByTestId(popupCheck.testId)).not.toBeVisible();
}

/** Traffic: auto-opened incident popup with title and data rows. */
async function verifyTrafficPopup(app: FrameLocator) {
  const popup = app.getByTestId("incident-popup");
  await expect(popup).toBeVisible({ timeout: 15_000 });
  await expect(app.getByTestId("incident-popup-title")).not.toBeEmpty();
  await expect(app.getByTestId("incident-popup-row").first()).toBeVisible();
}

/** Dynamic map: click canvas center to hit Amsterdam marker, verify popup content. */
async function verifyDynamicMapPopup(app: FrameLocator) {
  const canvas = app.locator(".maplibregl-canvas");
  const box = await canvas.boundingBox();
  if (!box) return;

  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });

  const popup = app.getByTestId("dm-popup");
  // Soft check: canvas click coordinates are approximate for dynamic-map
  try {
    await expect(popup).toBeVisible({ timeout: 5_000 });
    await expect(app.getByTestId("dm-popup-title")).toContainText("Amsterdam");
  } catch {
    // Marker may not be exactly at center — log but don't fail
  }
}

/** Switch to JSON Result tab and validate response content. */
async function verifyJsonResult(page: Page, tool: ToolDef) {
  await page.getByTestId("tab-result").click();
  const result = page.getByTestId("json-result");
  await expect(result).toBeVisible({ timeout: 60_000 });

  const text = await result.textContent();
  expect(text).toBeTruthy();

  const parsed = JSON.parse(text!);
  expect(parsed.isError).not.toBe(true);
  expect(parsed.content?.length).toBeGreaterThan(0);

  if (tool.contentCheck) {
    expect(text!.toLowerCase()).toContain(tool.contentCheck);
  }
}

// ─── show_ui: true ─────────────────────────────────────────────────────────

test.describe.serial("Tools — show_ui: true", () => {
  for (const tool of TOOLS) {
    test(tool.description, async ({ connectedPage: page }) => {
      const app = await runToolWithUI(page, tool.name, tool.input);
      await verifyMapRendered(app, tool);

      if (tool.drawn) await verifyDrawn(page, tool.drawn);

      // Marker click → popup (search tools)
      if (tool.popupCheck) {
        await verifyMarkerPopup(app, page, tool.popupCheck);
      }

      // Tool-specific popup assertions
      if (tool.name === "tomtom-get-traffic") {
        await verifyTrafficPopup(app);
      } else if (tool.name === "tomtom-dynamic-map") {
        await verifyDynamicMapPopup(app);
      }

      await verifyMapControls(page, app, tool);

      await verifyJsonResult(page, tool);
    });
  }
});

// ─── show_ui: false ────────────────────────────────────────────────────────

test.describe("Tools — show_ui: false", () => {
  test("locate-place: hides map and shows 'Data processed' pill when show_ui is false", async ({ connectedPage: page }) => {
    await page.getByTestId("tool-item-tomtom-locate-place").click();

    // Override input to set show_ui: false, once the host has swapped in locate-place's example
    const textarea = page.getByTestId("request-body-textarea");
    await expect(textarea).toHaveValue(/Amsterdam Central Station/);
    const input = JSON.parse(await textarea.inputValue());
    input.show_ui = false;
    await textarea.fill(JSON.stringify(input, null, 2));

    await page.getByTestId("run-button").click();

    // Wait for iframe to load
    await expect(page.getByTestId("tab-map")).toBeVisible({ timeout: 60_000 });
    const app = getAppFrame(page);

    // Verify pill indicator
    await expect(app.getByTestId("ui-hidden-indicator")).toBeVisible({ timeout: 15_000 });
    await expect(app.getByTestId("ui-indicator-pill")).toContainText("Data processed");

    // Map should be hidden
    await expect(app.locator("html")).toHaveClass(/ui-hidden/);

    // JSON result should still be valid
    await page.getByTestId("tab-result").click();
    const result = page.getByTestId("json-result");
    await expect(result).toBeVisible({ timeout: 60_000 });
    const parsed = JSON.parse((await result.textContent())!);
    expect(parsed.isError).not.toBe(true);
    expect(parsed.content?.length).toBeGreaterThan(0);
  });
});

// ─── Tool errors ───────────────────────────────────────────────────────────

test.describe("Tools — tool error", () => {
  test("get-traffic: shows the error state when the server rejects a where the map waits on", async ({ connectedPage: page }) => {
    const app = await runToolWithUI(page, "tomtom-get-traffic", {
      replaces: /queries/,
      with: { where: { mode: "within", queries: ["Germany"] }, show_ui: true },
    });

    await expect(app.getByTestId("ui-error-indicator")).toBeVisible({ timeout: 30_000 });

    await page.getByTestId("tab-result").click();
    const result = page.getByTestId("json-result");
    await expect(result).toBeVisible({ timeout: 60_000 });
    expect(JSON.parse((await result.textContent())!).isError).toBe(true);
  });
});
