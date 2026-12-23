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

import { expect, type FrameLocator, type Page } from "@playwright/test";

export const WEBGL_LAUNCH_OPTIONS = { args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] };

export async function openHost(page: Page, profile: string): Promise<void> {
  await page.goto(`/?host=${profile}`);
  await expect(page.getByTestId("server-badge")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("tool-count")).toContainText("tools", { timeout: 30_000 });
}

export async function runTool(
  page: Page,
  tool: string,
  input?: Record<string, unknown>
): Promise<FrameLocator> {
  await page.getByTestId(`tool-item-${tool}`).click();
  await expect(page.getByTestId("selected-tool-name")).toHaveText(tool.replace("tomtom-", ""));
  if (input) await page.getByTestId("request-body-textarea").fill(JSON.stringify(input));
  await page.getByTestId("run-button").click();
  await expect(page.getByTestId("tab-map")).toBeVisible({ timeout: 60_000 });
  return page.frameLocator('[data-testid="app-iframe"]').frameLocator("iframe");
}

export async function expectMapDrawn(app: FrameLocator): Promise<void> {
  await expect(app.locator("#sdk-map")).toHaveClass(/visible/, { timeout: 30_000 });
  await expect(app.locator(".maplibregl-canvas")).toBeVisible();
}
