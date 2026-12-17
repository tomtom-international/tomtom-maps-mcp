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

import { fileURLToPath } from "node:url";
import { expect, test, type Frame, type FrameLocator, type Page } from "@playwright/test";
import type { TrafficFlowModule, TrafficIncidentsModule } from "@tomtom-org/maps-sdk/map";
import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Checks that the map controls of `src/apps/shared/map-controls.ts` work.
 *
 * The theme is compared with baseline screenshots, loosely enough for the live map to drift between
 * runs, and tightly enough to fail a map in the other theme. The traffic buttons are clicked on and off,
 * and the SDK says whether their layers show, while MapLibre says whether they draw in view.
 */

/** What `createMapControls` exposes to the tests. */
export type E2eWindow = Window & {
  __e2e_ml?: MapLibreMap;
  __e2e_traffic?: { flow?: TrafficFlowModule; incidents?: TrafficIncidentsModule };
};

/** The traffic buttons, by the SDK module each one switches. */
type TrafficLayer = "flow" | "incidents";

/** The SDK's MapLibre source for each traffic module's layers. */
const LAYER_SOURCE: Record<TrafficLayer, string> = {
  flow: "vectorTilesFlow",
  incidents: "vectorTilesIncidents",
};

/**
 * Share of pixels a screenshot may differ from its baseline: live tiles, labels, traffic flow and incidents
 * move it by up to about 0.16. The other theme differs in at least 0.88, so this still fails it.
 */
const BASELINE_MAX_DIFF_PIXEL_RATIO = 0.3;

const MAP_TIMEOUT = 30_000;

const LIVE_ELEMENTS_CSS = fileURLToPath(new URL("liveElements.css", import.meta.url));

/** The inner app frame, which the sandbox creates with doc.write, so its URL is about:blank. */
export async function innerAppFrame(page: Page): Promise<Frame> {
  for (let i = 0; i < 60; i++) {
    const appFrame = page.frames().find(
      (f) => f !== page.mainFrame() && (f.url() === "about:blank" || f.url() === "about:srcdoc"),
    );
    if (appFrame) return appFrame;
    await page.waitForTimeout(500);
  }
  throw new Error("Could not find the inner app frame");
}

/** Waits for the map to load its style and tiles and stop moving. */
async function mapIdle(page: Page): Promise<void> {
  const appFrame = await innerAppFrame(page);
  await appFrame.waitForFunction(() => {
    const map = (window as E2eWindow).__e2e_ml;
    return !!map && map.loaded() && map.areTilesLoaded() && !map.isMoving();
  }, undefined, { timeout: MAP_TIMEOUT });
}

/** The map matches its baseline screenshot, controls included, with only the elements live data rewrites hidden. */
async function expectMapMatches(page: Page, app: FrameLocator, baseline: string): Promise<void> {
  await mapIdle(page);
  await expect(app.locator(".maplibregl-canvas"), `the map matches ${baseline}`).toHaveScreenshot(baseline, {
    maxDiffPixelRatio: BASELINE_MAX_DIFF_PIXEL_RATIO,
    stylePath: LIVE_ELEMENTS_CSS,
    timeout: MAP_TIMEOUT,
  });
}

/** Clicks a map control, then moves the pointer off the map so its hover style leaves the screenshots. */
async function clickControl(page: Page, app: FrameLocator, selector: string): Promise<void> {
  await app.locator(selector).click();
  await page.mouse.move(0, 0);
}

/** The geometry types the app's own GeoJSON layers draw on screen, sorted; none while the map is missing or moving. */
export async function appGeometryTypes(page: Page): Promise<string[]> {
  const appFrame = await innerAppFrame(page);
  return appFrame.evaluate(() => {
    const map = (window as E2eWindow).__e2e_ml;
    if (!map || map.isMoving()) return [];
    const style = map.getStyle();
    const layers = style.layers
      .filter((layer) => "source" in layer && style.sources[layer.source]?.type === "geojson")
      .map((layer) => layer.id);
    const types = map.queryRenderedFeatures({ layers }).map((feature) => feature.geometry.type);
    return [...new Set(types)].sort();
  });
}

/**
 * The light/dark button: the map matches the light baseline, then the dark one with the moon icon and
 * the app's own layers still drawn, then the light one again.
 */
export async function verifyThemeToggle(page: Page, app: FrameLocator, baselinePrefix: string): Promise<void> {
  const selector = ".map-control-btn.theme-btn";
  const button = app.locator(selector);
  await expect(button.locator("svg circle"), "the theme starts light, with the sun icon").toHaveCount(1);
  await expectMapMatches(page, app, `${baselinePrefix}-light.png`);
  const lightTypes = await appGeometryTypes(page);

  await clickControl(page, app, selector);
  await expect(button.locator("svg path"), "the dark theme shows the moon icon").toHaveCount(1);
  await expectMapMatches(page, app, `${baselinePrefix}-dark.png`);
  await expect
    .poll(() => appGeometryTypes(page), { message: "the app's own layers draw on the dark map too" })
    .toEqual(lightTypes);

  await clickControl(page, app, selector);
  await expect(button.locator("svg circle"), "the light theme shows the sun icon again").toHaveCount(1);
  await expectMapMatches(page, app, `${baselinePrefix}-light.png`);
}

/** Whether the SDK shows a traffic layer, how many features its layers draw in view, and the zoom they start at. */
async function trafficState(page: Page, layer: TrafficLayer) {
  const appFrame = await innerAppFrame(page);
  return appFrame.evaluate(
    ({ layer, source }) => {
      const { __e2e_ml: map, __e2e_traffic: traffic } = window as E2eWindow;
      const incidents = traffic?.incidents;
      const shown =
        layer === "flow"
          ? !!traffic?.flow?.isVisible()
          : !!incidents && incidents.isVisible() && incidents.isIconsVisible();
      const layerIds = map!.getStyle().layers
        .filter((styleLayer) => "source" in styleLayer && styleLayer.source === source)
        .map((styleLayer) => styleLayer.id);
      const drawn = layerIds.length ? map!.queryRenderedFeatures({ layers: layerIds }).length : 0;
      const minZoom = Math.min(...map!.getStyle().layers
        .filter((styleLayer) => layerIds.includes(styleLayer.id))
        .map((styleLayer) => styleLayer.minzoom ?? 0));
      return { shown, drawn, zoom: map!.getZoom(), minZoom };
    },
    { layer, source: LAYER_SOURCE[layer] },
  );
}

/** Clicks a traffic button and waits for it, the SDK and the map to agree the layer is `on` or off. */
async function switchTraffic(
  page: Page,
  app: FrameLocator,
  { selector, layer, requireDrawn }: TrafficToggle,
  on: boolean,
): Promise<void> {
  await clickControl(page, app, selector);
  const button = app.locator(selector);
  if (on) await expect(button, `${selector} turns on`).toHaveClass(/\bactive\b/);
  else await expect(button, `${selector} turns off`).not.toHaveClass(/\bactive\b/);
  await expect
    .poll(async () => (await trafficState(page, layer)).shown, { message: `the SDK shows ${layer}: ${on}` })
    .toBe(on);
  await mapIdle(page);
  const drawn = expect.poll(async () => (await trafficState(page, layer)).drawn, {
    message: `features ${layer} draws in view`,
    timeout: MAP_TIMEOUT,
  });
  if (!on) await drawn.toBe(0);
  else if (requireDrawn) await drawn.toBeGreaterThan(0);
}

/**
 * Zooms in to where a layer starts, when the app's view is farther out: below it, a button that works
 * draws nothing.
 */
async function zoomToLayer(page: Page, layer: TrafficLayer): Promise<void> {
  const { zoom, minZoom } = await trafficState(page, layer);
  if (!Number.isFinite(minZoom) || zoom >= minZoom) return;
  test.info().annotations.push({
    type: "zoomed-in",
    description: `${layer} starts at zoom ${minZoom}, so the map moved in from ${zoom.toFixed(1)}`,
  });
  const appFrame = await innerAppFrame(page);
  await appFrame.evaluate((zoom) => (window as E2eWindow).__e2e_ml!.jumpTo({ zoom }), minZoom + 1);
}

interface TrafficToggle {
  selector: string;
  layer: TrafficLayer;
  /** False where the layer may have nothing in view, as live incidents may not: it is then not required to draw. */
  requireDrawn: boolean;
}

/** A traffic button starts off, then each click turns its layer on and off, in the SDK and on the map. */
export async function verifyTrafficToggle(page: Page, app: FrameLocator, toggle: TrafficToggle): Promise<void> {
  await expect(app.locator(toggle.selector), `${toggle.selector} starts off`).not.toHaveClass(/\bactive\b/);
  expect((await trafficState(page, toggle.layer)).shown, `the SDK starts with ${toggle.layer} hidden`).toBe(false);
  // The app may still be framing its result; a zoom read mid-flight would be undone.
  await mapIdle(page);
  await zoomToLayer(page, toggle.layer);

  for (const on of [true, false, true, false]) await switchTraffic(page, app, toggle, on);

  if (!toggle.requireDrawn) {
    await switchTraffic(page, app, toggle, true);
    if ((await trafficState(page, toggle.layer)).drawn === 0) {
      test.info().annotations.push({
        type: "nothing-in-view",
        description: `${toggle.layer} had nothing in view, so only the SDK's state was checked`,
      });
    }
    await switchTraffic(page, app, toggle, false);
  }
}
