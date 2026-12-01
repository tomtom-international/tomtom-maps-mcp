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
 * Driving an MCP app in the spec host: running a tool, reaching the app's frame,
 * switching its theme and clicking its pins.
 */

import type { Frame, FrameLocator, Page } from "@playwright/test";
import { expect } from "./servers";

/** An input to run instead of the tool's example in `ui/src/index.tsx`, which `replaces` matches. */
export interface ToolInput {
  replaces: RegExp;
  with: Record<string, unknown>;
}

/** Navigate into the double iframe: host → sandbox → inner app. */
export function getAppFrame(page: Page): FrameLocator {
  return page.frameLocator('[data-testid="app-iframe"]').frameLocator("iframe");
}

/** Run a tool with its example input, or `input`, and return the app frame locator. */
export async function runToolWithUI(
  page: Page,
  toolName: string,
  input?: ToolInput,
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

/** Toggle the map's theme, and wait until the map has the other style and the camera settled. */
export async function switchTheme(app: FrameLocator, page: Page) {
  const appFrame = await innerAppFrame(page);
  const spriteBefore = await appFrame.evaluate(() => (window as any).__e2e_ml.getStyle().sprite);
  await app.locator(".map-control-btn.theme-btn").click();
  await appFrame.waitForFunction((before) => {
    const ml = (window as any).__e2e_ml;
    return !ml.isMoving() && JSON.stringify(ml.getStyle().sprite) !== JSON.stringify(before);
  }, spriteBefore, { timeout: 30_000 });
}

/**
 * Fire a synthetic MapLibre click on the first pin drawn by a layer of `pinSources`, of one of
 * `layerTypes`. This bypasses canvas clicking, which is unreliable for icon-anchored pins.
 */
export async function clickPin(page: Page, pinSources: RegExp, layerTypes = ["symbol"]) {
  const appFrame = await innerAppFrame(page);
  const clicked = await appFrame.waitForFunction(({ sources, types }) => {
    const ml = (window as any).__e2e_ml;
    if (!ml || ml.isMoving()) return false;

    const style = ml.getStyle();
    const pinLayerIds = style.layers
      .filter((l: any) => types.includes(l.type) && sources.test(l.source ?? ""))
      .map((l: any) => l.id);

    if (!pinLayerIds.length) return false;

    const isPin = (f: any) => f.geometry?.type === "Point" && !f.properties?.cluster;
    const pins = ml.queryRenderedFeatures(undefined, { layers: pinLayerIds }).filter(isPin);
    const canvas = ml.getCanvas();

    // A pin's icon sits above its coordinate, so the coordinate itself is the edge of its hit
    // box: click a few pixels up into the icon, at the first spot MapLibre reports a pin under
    for (const pin of pins) {
      const anchor = ml.project(pin.geometry.coordinates);
      for (const rise of [8, 16, 0]) {
        const point = { x: anchor.x, y: anchor.y - rise };
        const onCanvas =
          point.x > 0 && point.y > 0 && point.x < canvas.clientWidth && point.y < canvas.clientHeight;
        if (!onCanvas) continue;
        if (!ml.queryRenderedFeatures([point.x, point.y], { layers: pinLayerIds }).some(isPin)) {
          continue;
        }

        // MapLibre dispatches a synthetic click to the layer handlers as it does a real one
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
  }, { sources: pinSources, types: layerTypes }, { timeout: 30_000 });

  expect(await clicked.jsonValue()).toBe(true);
}

/**
 * Wait until the map has loaded what it asked for and its camera stopped, then for the
 * `idle` after one more frame: labels finish placing and fading only then.
 */
export async function settled(page: Page) {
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
