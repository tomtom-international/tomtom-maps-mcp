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

/**
 * Visual snapshots of every MCP app, on a blank base map.
 *
 * - Each tool call answers with a result recorded in `fixtures/app-results/`, so live data
 *   never moves a pixel. `RECORD_APP_RESULTS=1` records them again from the live API.
 * - The map loads TomTom's style, sprites and fonts, but every map tile comes back empty: the
 *   snapshot shows what the app draws, and no TomTom map data is committed.
 * - The baselines are Linux's, which CI renders. Elsewhere the spec skips, unless
 *   `APP_SNAPSHOTS=1` asks for a local run against baselines of that platform.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page, Route } from "@playwright/test";
import {
  clickPin,
  innerAppFrame,
  runToolWithUI,
  switchTheme,
  type ToolInput,
} from "./fixtures/apps";
import { expect, test } from "./fixtures/servers";

const RESULTS_DIR = fileURLToPath(new URL("fixtures/app-results", import.meta.url));
const RECORDING = process.env.RECORD_APP_RESULTS === "1";

test.skip(
  process.platform !== "linux" && process.env.APP_SNAPSHOTS !== "1" && !RECORDING,
  "The app snapshot baselines are Linux's: set APP_SNAPSHOTS=1 to compare against this platform's"
);

// The traffic app's "Updated … ago" reads the clock, and dates its zone. Under reduced motion
// MapLibre jumps rather than flies to a camera, so labels and popups place from one final view
test.use({ timezoneId: "Europe/Amsterdam", locale: "en-GB", reducedMotion: "reduce" });
const FIXED_NOW = new Date("2026-11-30T09:00:00Z");

interface Popup {
  /** The sources whose layers draw the pins to click. */
  pinSources: RegExp;
  layerTypes?: string[];
  /** The popup the click opens. */
  selector: string;
  /** What the popup shows once its content has all arrived, where some loads after it opens. */
  complete?: string;
}

interface Scenario {
  /** The snapshots' and the recorded result's file name. */
  name: string;
  tool: string;
  input?: ToolInput;
  /** Snapshot it on the dark style too. */
  dark?: boolean;
  /** Snapshot it with a pin's popup open. */
  popup?: Popup;
}

const POI_POPUP: Popup = { pinSources: /^places-\d+/, selector: ".poi-popup-container" };

const feature = (coordinates: unknown, properties: Record<string, unknown>, type = "Point") => ({
  type: "Feature",
  properties,
  geometry: { type, coordinates },
});

const square = (west: number, south: number, size: number) => [
  [
    [west, south],
    [west + size, south],
    [west + size, south + size],
    [west, south + size],
    [west, south],
  ],
];

// 48 points on a spiral around Dam Square: clusters at the overview zoom, a heatmap with a core
const SPIRAL = Array.from({ length: 48 }, (_, index) =>
  feature(
    [4.8952 + Math.cos(index * 0.9) * index * 0.0011, 52.373 + Math.sin(index * 0.9) * index * 0.0007],
    { name: `Point ${index + 1}`, weight: (index % 7) + 1, address: `Damrak ${index + 1}` }
  )
);

const SCENARIOS: Scenario[] = [
  { name: "locate-place", tool: "tomtom-locate-place", popup: POI_POPUP },
  { name: "reverse-geocode", tool: "tomtom-reverse-geocode" },
  { name: "discover-places", tool: "tomtom-discover-places", popup: POI_POPUP },
  {
    name: "discover-places-within",
    tool: "tomtom-discover-places",
    input: {
      replaces: /coffee shop/,
      with: { query: "coffee shop", where: { mode: "within", queries: ["Amsterdam"] }, limit: 5, show_ui: true },
    },
  },
  {
    name: "discover-places-max-detour",
    tool: "tomtom-discover-places",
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
    },
  },
  { name: "plan-route", tool: "tomtom-plan-route", dark: true },
  // Live traffic tiles hold everything the traffic app draws, so on a blank map it shows its frame
  { name: "get-traffic", tool: "tomtom-get-traffic", dark: true },
  {
    name: "dynamic-map",
    tool: "tomtom-dynamic-map",
    dark: true,
    popup: { pinSources: /^custom-geojson-.*-markers$/, selector: ".dm-popup" },
    input: {
      replaces: /Amsterdam/,
      with: {
        markers: [
          { lat: 52.378, lon: 4.8897, label: "Amsterdam", priority: "critical" },
          { lat: 52.36, lon: 4.885, label: "Rijksmuseum", category: "museum" },
          { lat: 52.367, lon: 4.904, label: "Café de Jaren", category: "cafe" },
        ],
        routes: [
          {
            points: [
              { lat: 52.378, lon: 4.8897 },
              { lat: 52.372, lon: 4.893 },
              { lat: 52.367, lon: 4.904 },
            ],
            name: "Walk",
          },
        ],
        polygons: [
          // Off the museum: the server leaves out a marker at an area's centre, for its label
          { type: "circle", center: { lat: 52.357, lon: 4.879 }, radius: 600, label: "Museum Quarter" },
        ],
        bbox: [4.875, 52.355, 4.915, 52.383],
        showLabels: true,
        show_ui: true,
      },
    },
  },
  {
    name: "data-viz-markers",
    tool: "tomtom-data-viz",
    dark: true,
    popup: {
      pinSources: /^custom-geojson-/,
      layerTypes: ["circle"],
      selector: ".viz-popup",
      complete: ".viz-address-row",
    },
  },
  {
    name: "data-viz-choropleth",
    tool: "tomtom-data-viz",
    input: {
      replaces: /Fastned/,
      with: {
        geojson: JSON.stringify({
          type: "FeatureCollection",
          features: [
            feature(square(4.86, 52.35, 0.02), { district: "Zuid", density: 120 }, "Polygon"),
            feature(square(4.88, 52.35, 0.02), { district: "Centrum", density: 340 }, "Polygon"),
            feature(square(4.9, 52.35, 0.02), { district: "Oost", density: 210 }, "Polygon"),
            feature(square(4.88, 52.37, 0.02), { district: "Noord", density: 80 }, "Polygon"),
          ],
        }),
        layers: [{ type: "choropleth", color_property: "density", label_property: "district" }],
        title: "Density by district",
        show_ui: true,
      },
    },
  },
  {
    name: "data-viz-clusters-heatmap",
    tool: "tomtom-data-viz",
    input: {
      replaces: /Fastned/,
      with: {
        geojson: JSON.stringify({ type: "FeatureCollection", features: SPIRAL }),
        layers: [{ type: "heatmap", heatmap_weight: "weight" }, { type: "clusters" }],
        title: "Points around Dam Square",
        show_ui: true,
      },
    },
  },
];

/** The JSON-RPC result in a Streamable HTTP response, which may be an SSE stream. */
function resultOf(body: string, id: unknown): unknown {
  const messages = body.trimStart().startsWith("{")
    ? [JSON.parse(body)]
    : body
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => JSON.parse(line.slice("data:".length)));
  const answer = messages.find((message) => message.id === id);
  if (!answer?.result) throw new Error(`No result for request ${id}: ${body.slice(0, 300)}`);
  return answer.result;
}

/**
 * Answers the scenario's tool call with its recorded result, or records it. `drawn` resolves
 * once the app reports it drew, and rejects when it reports it failed.
 */
async function replayToolCall(page: Page, scenario: Scenario): Promise<{ drawn: Promise<void> }> {
  const file = path.join(RESULTS_DIR, `${scenario.name}.json`);
  let reported: (status: string) => void = () => {};
  const drawn = new Promise<void>((resolve, reject) => {
    reported = (status) => (status === "drawn" ? resolve() : reject(new Error(`The app ${status}`)));
  });

  await page.route("http://localhost:3000/mcp", async (route: Route) => {
    const request = route.request().postDataJSON();
    if (request?.method !== "tools/call") return route.continue();

    const { name, arguments: toolArguments } = request.params;
    if (name === "tomtom-report-app-status") reported(toolArguments.status);
    if (name !== scenario.tool) return route.continue();

    if (RECORDING) {
      const response = await route.fetch();
      const result = resultOf(await response.text(), request.id);
      fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
      return route.fulfill({ response });
    }
    const result = JSON.parse(fs.readFileSync(file, "utf8"));
    return route.fulfill({ json: { jsonrpc: "2.0", id: request.id, result } });
  });

  return { drawn };
}

/** The address the data-viz popup looks up for a point without one. */
const REVERSE_GEOCODED = {
  results: [
    {
      type: "address",
      title: "Stationsplein 1, 1012 AB Amsterdam",
      position: { type: "Point", coordinates: [4.8997, 52.3791] },
      address: { countryCodeIso2: "NL", municipality: "Amsterdam", street: "Stationsplein", houseNumber: "1" },
    },
  ],
};

/**
 * TomTom's style, sprites and fonts load; every map tile, base map and traffic, comes back
 * empty, and a reverse geocode answers one fixed address.
 */
async function blankBaseMap(page: Page): Promise<string[]> {
  const unexpected: string[] = [];
  await page.context().route(/^https:\/\/([\w-]+\.)*api\.tomtom\.com\//, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.includes("/assets/")) return route.continue();
    if (pathname.includes("/tile/")) {
      return route.fulfill({ status: 200, contentType: "application/x-protobuf", body: Buffer.alloc(0) });
    }
    if (pathname.endsWith("/reverseGeocode")) return route.fulfill({ json: REVERSE_GEOCODED });
    unexpected.push(pathname);
    return route.abort();
  });
  return unexpected;
}

/**
 * Wait until the map has loaded what it asked for and its camera stopped, then for the
 * `idle` after one more frame: labels finish placing and fading only then.
 */
async function settled(page: Page) {
  const appFrame = await innerAppFrame(page);
  await appFrame.waitForFunction(() => {
    const mapLibre = (window as any).__e2e_ml;
    return mapLibre?.loaded() && !mapLibre.isMoving();
  }, undefined, { timeout: 30_000 });
  await appFrame.evaluate(() => {
    const mapLibre = (window as any).__e2e_ml;
    return new Promise((resolve) => {
      mapLibre.once("idle", resolve);
      mapLibre.triggerRepaint();
    });
  });
}

/** Wait until the popup has kept its position and size for two frames in a row. */
async function popupPlaced(page: Page, selector: string) {
  const appFrame = await innerAppFrame(page);
  await appFrame.evaluate(async (popupSelector) => {
    const box = () => {
      const popup = document.querySelector(popupSelector)?.closest(".maplibregl-popup");
      return JSON.stringify([popup?.getBoundingClientRect(), popup?.getAttribute("style")]);
    };
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    let previous = box();
    for (let still = 0; still < 2; ) {
      await frame();
      const current = box();
      still = current === previous ? still + 1 : 0;
      previous = current;
    }
  }, selector);
}

async function expectSnapshot(page: Page, scenario: Scenario, variant: string) {
  await settled(page);
  await expect(page.getByTestId("app-iframe")).toHaveScreenshot(`${scenario.name}-${variant}.png`, {
    animations: "disabled",
  });
}

test.describe("App snapshots", () => {
  for (const scenario of SCENARIOS) {
    test(scenario.name, async ({ connectedPage: page }) => {
      await page.clock.setFixedTime(FIXED_NOW);
      const unexpected = await blankBaseMap(page);
      const { drawn } = await replayToolCall(page, scenario);

      const app = await runToolWithUI(page, scenario.tool, scenario.input);
      await drawn;
      if (RECORDING) return;

      await expectSnapshot(page, scenario, "light");

      if (scenario.popup) {
        const { pinSources, layerTypes, selector, complete } = scenario.popup;
        await clickPin(page, pinSources, layerTypes);
        await expect(app.locator(complete ?? selector)).toBeVisible();
        // A popup takes its side of the point from its height when the map last moved
        const appFrame = await innerAppFrame(page);
        await appFrame.evaluate(() => (window as any).__e2e_ml.fire("move"));
        await popupPlaced(page, selector);
        await expectSnapshot(page, scenario, "popup");
        await app.locator(".maplibregl-popup-close-button").click();
      }

      if (scenario.dark) {
        await switchTheme(app, page);
        await expectSnapshot(page, scenario, "dark");
      }

      expect(unexpected, "TomTom requests the snapshot neither loads nor stubs").toEqual([]);
    });
  }
});
