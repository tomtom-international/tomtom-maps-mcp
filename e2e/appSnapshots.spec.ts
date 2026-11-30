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

import type { Page } from "@playwright/test";
import { clickPin, innerAppFrame, runToolWithUI, settled, switchTheme } from "./fixtures/apps";
import { RECORDING, replayToolCall, SCENARIOS, type Scenario } from "./fixtures/appScenarios";
import { expect, test } from "./fixtures/servers";

test.skip(
  process.platform !== "linux" && process.env.APP_SNAPSHOTS !== "1" && !RECORDING,
  "The app snapshot baselines are Linux's: set APP_SNAPSHOTS=1 to compare against this platform's"
);

// The traffic app's "Updated … ago" reads the clock, and dates its zone. Under reduced motion
// MapLibre jumps rather than flies to a camera, so labels and popups place from one final view
test.use({ timezoneId: "Europe/Amsterdam", locale: "en-GB", reducedMotion: "reduce" });
const FIXED_NOW = new Date("2026-11-30T09:00:00Z");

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
