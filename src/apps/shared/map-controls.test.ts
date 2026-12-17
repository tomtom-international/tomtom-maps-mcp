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

import type { LightDark, StyleChangeHandler, TomTomMap } from "@tomtom-org/maps-sdk/map";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tomtom-org/maps-sdk/map", () => ({
  TomTomMapError: class TomTomMapError extends Error {
    code: string;
    constructor(message: string, options: { code: string }) {
      super(message);
      this.code = options.code;
    }
  },
  TrafficFlowModule: {},
}));

import { TomTomMapError } from "@tomtom-org/maps-sdk/map";
import { createMapControls } from "./map-controls";

/** Just enough of an element for the controls: what they set, and the click handler they register. */
function fakeElement() {
  const element = {
    className: "",
    title: "",
    innerHTML: "",
    dataset: {} as Record<string, string>,
    children: [] as unknown[],
    onClick: undefined as (() => Promise<void>) | undefined,
    setAttribute: vi.fn(),
    appendChild: (child: unknown) => element.children.push(child),
    addEventListener: (_type: string, handler: () => Promise<void>) => {
      element.onClick = handler;
    },
  };
  return element;
}

type FakeElement = ReturnType<typeof fakeElement>;

/** A map whose theme changes as soon as `setStyle` is called, as the SDK's does, even when the style then fails to load. */
function fakeMap(setStyle: () => Promise<void>, afterSwitch: LightDark) {
  let theme: LightDark = "light";
  const handlers: StyleChangeHandler[] = [];
  const map = {
    mapLibreMap: { getContainer: () => fakeElement() },
    get styleLightDarkTheme() {
      return theme;
    },
    setStyle: vi.fn(async () => {
      theme = afterSwitch;
      await setStyle();
    }),
    addStyleChangeHandler: (handler: StyleChangeHandler) => handlers.push(handler),
  };
  return { map: map as unknown as TomTomMap, setStyle: map.setStyle, handlers };
}

describe("the theme button", () => {
  let created: FakeElement[];

  beforeEach(() => {
    created = [];
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", {
      head: fakeElement(),
      createElement: () => {
        const element = fakeElement();
        created.push(element);
        return element;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const controls = (map: TomTomMap, onThemeChange?: () => void) =>
    createMapControls(map, { showTrafficToggle: false, showIncidentsToggle: false, onThemeChange });

  it("starts on the map's theme and shows the other one after a switch that loads", async () => {
    const { map, setStyle } = fakeMap(async () => {}, "dark");
    await controls(map);
    const button = firstButton();
    expect(button.dataset).toMatchObject({ testid: "map-theme-toggle", theme: "light" });

    await button.onClick?.();

    expect(setStyle).toHaveBeenCalledWith("streetDark");
    expect(button.dataset.theme).toBe("dark");
  });

  it("keeps the theme and logs the SDK's error code when the style fails to load", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new TomTomMapError("style failed", { code: "STYLE_LOAD_FAILED" });
    const { map } = fakeMap(() => Promise.reject(failure), "dark");
    await controls(map);
    const button = firstButton();
    const iconBefore = button.innerHTML;

    await button.onClick?.();

    expect(button.dataset.theme).toBe("light");
    expect(button.innerHTML).toBe(iconBefore);
    expect(consoleError).toHaveBeenCalledWith(
      "The map could not switch to the dark theme (STYLE_LOAD_FAILED):",
      failure
    );
  });

  it("hands onThemeChange to the SDK's style handler, which runs after the SDK's modules", async () => {
    const onThemeChange = vi.fn();
    const { map, handlers } = fakeMap(async () => {}, "dark");
    await controls(map, onThemeChange);

    expect(handlers).toHaveLength(1);
    expect(handlers[0].priority).toBeGreaterThan(0);
    await handlers[0].onStyleChanged?.({ resetState: false });
    expect(onThemeChange).toHaveBeenCalledOnce();
  });

  function firstButton(): FakeElement {
    const button = created.find((element) => element.className.includes("theme-btn"));
    if (!button) throw new Error("The theme button was not created");
    return button;
  }
});
