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
 * The scenarios the app specs run: a tool, its input, and the result recorded for it under
 * `app-results/`, which every run answers the tool call with. `RECORD_APP_RESULTS=1` records
 * the results again from the live API.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page, Route } from "@playwright/test";
import type { ToolInput } from "./apps";

const RESULTS_DIR = fileURLToPath(new URL("app-results", import.meta.url));
export const RECORDING = process.env.RECORD_APP_RESULTS === "1";

export interface Popup {
  /** The sources whose layers draw the pins to click. */
  pinSources: RegExp;
  layerTypes?: string[];
  /** The popup the click opens. */
  selector: string;
  /** What the popup shows once its content has all arrived, where some loads after it opens. */
  complete?: string;
}

export interface Scenario {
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

export const SCENARIOS: Scenario[] = [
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
export function resultOf(body: string, id: unknown): unknown {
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
export async function replayToolCall(page: Page, scenario: Scenario): Promise<{ drawn: Promise<void> }> {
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

/** The scenario of that name. */
export function scenarioNamed(name: string): Scenario {
  const found = SCENARIOS.find((scenario) => scenario.name === name);
  if (!found) throw new Error(`No scenario named ${name}`);
  return found;
}
