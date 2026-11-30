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
 * Every MCP app on TomTom's live base map: what the app hands the maps-sdk reaches TomTom,
 * and TomTom accepts it. How the SDK draws the map is the SDK's own to test.
 *
 * - Every TomTom request carries the key and the user agent the server gave the app.
 * - The theme toggle asks for the light style, then the dark one.
 * - The traffic toggle turns the flow tiles on, and incidents come in the app's language.
 * - TomTom answers every request, and none fails on the way. A request the app's CSP blocks is
 *   never sent, so it shows as the tiles above missing.
 *
 * Tool calls replay the snapshots' recorded results; the map, its tiles included, is live.
 * A screenshot of each theme goes to the HTML report, which the quality checks upload as
 * `e2e-report`, for a person to look at, never compared.
 */

import type { Page, TestInfo } from "@playwright/test";
import { runToolWithUI, settled, switchTheme } from "./fixtures/apps";
import { replayToolCall, resultOf, scenarioNamed } from "./fixtures/appScenarios";
import { expect, test } from "./fixtures/servers";

/** The language the apps configure the maps-sdk with, in `src/apps/shared/sdk-config.ts`. */
const APP_LANGUAGE = "en-GB";

interface BaseMapCase {
  /** The recorded scenario the app draws. */
  scenario: string;
  /** The app shows traffic incidents from the start. Flow waits for the traffic toggle in every app. */
  incidentsShown?: boolean;
  /** The app has an incidents toggle beside the traffic one. */
  incidentsToggle?: boolean;
}

const CASES: BaseMapCase[] = [
  { scenario: "locate-place" },
  { scenario: "get-traffic", incidentsShown: true },
  { scenario: "dynamic-map", incidentsToggle: true },
  { scenario: "data-viz-markers" },
];

interface TomTomRequest {
  pathname: string;
  params: URLSearchParams;
  userAgent: string | undefined;
}

/** Everything the app's map asks TomTom for, and every request TomTom refused or that failed on the way. */
function watchTomTom(page: Page) {
  const requests: TomTomRequest[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const isTomTom = (url: URL) => /(^|\.)api\.tomtom\.com$/.test(url.hostname);

  page.context().on("request", (request) => {
    const url = new URL(request.url());
    if (!isTomTom(url)) return;
    requests.push({
      pathname: url.pathname,
      params: url.searchParams,
      userAgent: request.headers()["tomtom-user-agent"],
    });
  });
  page.context().on("response", (response) => {
    const url = new URL(response.url());
    if (isTomTom(url) && response.status() >= 400) refused.push(`${response.status()} ${url.pathname}`);
  });
  page.context().on("requestfailed", (request) => {
    const url = new URL(request.url());
    // A style switch cancels the tiles of the style it leaves
    const error = request.failure()?.errorText ?? "";
    if (isTomTom(url) && !error.includes("ERR_ABORTED")) failed.push(`${error} ${url.pathname}`);
  });

  return { requests, refused, failed };
}

/** The user agent `tomtom-get-app-config` hands the app, which the app passes to the maps-sdk. */
function watchAppUserAgent(page: Page): Promise<string> {
  return new Promise((resolve) => {
    page.on("response", async (response) => {
      const request = response.request().postDataJSON();
      if (request?.method !== "tools/call" || request.params?.name !== "tomtom-get-app-config") return;
      const result = resultOf(await response.text(), request.id) as { content: { text: string }[] };
      resolve(JSON.parse(result.content[0].text).userAgent);
    });
  });
}

async function attachMap(page: Page, testInfo: TestInfo, theme: string) {
  await settled(page);
  await testInfo.attach(`map-${theme}`, {
    body: await page.getByTestId("app-iframe").screenshot(),
    contentType: "image/png",
  });
}

/** The tile paths the base map and the two traffic layers load from. */
const TILE_PATHS = {
  baseMap: "/map-display/tile/",
  flow: "/traffic/tile/flow/",
  incidents: "/traffic/tile/incidents/",
};

const tiles = (requests: TomTomRequest[], kind: keyof typeof TILE_PATHS) =>
  requests.filter(({ pathname }) => pathname.includes(TILE_PATHS[kind]));

const styles = (requests: TomTomRequest[]) =>
  requests.filter(({ pathname }) => pathname.endsWith("/style.json")).map(({ params }) => params.get("map"));

test.describe("App base maps", () => {
  for (const { scenario: name, incidentsShown, incidentsToggle } of CASES) {
    test(name, async ({ connectedPage: page }, testInfo) => {
      const { requests, refused, failed } = watchTomTom(page);
      const userAgent = watchAppUserAgent(page);
      const scenario = scenarioNamed(name);
      const { drawn } = await replayToolCall(page, scenario);

      const app = await runToolWithUI(page, scenario.tool, scenario.input);
      await drawn;
      await attachMap(page, testInfo, "light");

      expect(tiles(requests, "baseMap"), "base map tiles").not.toHaveLength(0);
      expect(styles(requests), "the style the app opens on").toEqual(["basic_street-light"]);
      expect(tiles(requests, "flow"), "traffic flow tiles before the toggle").toHaveLength(0);
      if (incidentsShown) {
        expect(tiles(requests, "incidents"), "traffic incident tiles").not.toHaveLength(0);
      }

      await switchTheme(app, page);
      await attachMap(page, testInfo, "dark");
      expect(styles(requests).at(-1), "the style the theme toggle switches to").toBe("basic_street-dark");

      await app.locator(".map-control-btn.traffic-btn").click();
      await expect.poll(() => tiles(requests, "flow").length, { message: "traffic flow tiles" }).toBeGreaterThan(0);
      if (incidentsToggle) {
        await app.locator(".map-control-btn.incidents-btn").click();
        await expect
          .poll(() => tiles(requests, "incidents").length, { message: "traffic incident tiles" })
          .toBeGreaterThan(0);
      }
      await settled(page);

      const languages = new Set(tiles(requests, "incidents").map(({ params }) => params.get("language")));
      if (languages.size) expect([...languages], "incident tiles' language").toEqual([APP_LANGUAGE]);

      const key = process.env.TOMTOM_API_KEY;
      const withoutKey = requests.filter(({ params }) => params.get("key") !== key).map(({ pathname }) => pathname);
      expect(withoutKey, "requests without the key the server gave the app").toEqual([]);

      const agent = await userAgent;
      expect(agent).toMatch(/^TomTomMCPAPP/);
      const otherAgent = requests.filter((request) => request.userAgent !== agent).map(({ pathname }) => pathname);
      expect(otherAgent, `requests without the app's user agent, ${agent}`).toEqual([]);

      expect(refused, "requests TomTom refused").toEqual([]);
      expect(failed, "requests that failed on the way to TomTom").toEqual([]);
    });
  }
});
