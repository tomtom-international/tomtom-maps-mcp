/*
 * Copyright (C) 2025 TomTom Navigation B.V.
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
 *
 * Registry invariants, asserted once across every tool.
 */

import { describe, expect, it } from "vitest";
import { object, safeParse, toJSONSchema } from "zod";
import { tomtomLocatePlaceSchema } from "../schemas/search/discoverPlacesSchema";
import { discoverPlacesHandler } from "./services/discover-places";
import { type ToolEntry, toolEntry } from "./shared/tool-entry";
import {
  DEFAULT_TOOLS,
  deprecationNotice,
  getDefaultToolPrompts,
  HIDDEN_TOOL_NAMES,
  TOOL_ENTRIES,
  TOOL_NAMES,
} from "./tool-registry";

const entryNamed = (name: string): ToolEntry | undefined =>
  TOOL_ENTRIES.find((entry) => entry.name === name);

describe("toolEntry", () => {
  it("refuses, at type-check, a row whose handler does not take its schema's input", () => {
    const row = toolEntry({
      name: "tomtom-mismatched",
      title: "Mismatched",
      description: "A locate schema paired with the discover handler.",
      inputSchema: tomtomLocatePlaceSchema,
      // @ts-expect-error discover-places takes no response_detail "geometry", which locate-place offers
      handler: discoverPlacesHandler,
    });
    expect(row.inputSchema).toBe(tomtomLocatePlaceSchema);
  });
});

describe("TOOL_ENTRIES", () => {
  it("registers every tool under a unique name", () => {
    expect(new Set(TOOL_NAMES).size).toBe(TOOL_NAMES.length);
  });

  it("names every tool with the tomtom- prefix", () => {
    for (const name of TOOL_NAMES) {
      expect(name).toMatch(/^tomtom-[a-z0-9-]+$/);
    }
  });

  it("gives every tool a title, a non-trivial description, and a handler", () => {
    for (const entry of TOOL_ENTRIES) {
      expect(entry.title, entry.name).toBeTruthy();
      // A one-word description is the single most common cause of a model
      // picking the wrong tool.
      expect(entry.description.length, entry.name).toBeGreaterThan(20);
      expect(typeof entry.handler, entry.name).toBe("function");
    }
  });

  it("derives each app resource URI from the tool's app directory", () => {
    for (const entry of TOOL_ENTRIES) {
      if (!entry.app) continue;
      expect(entry.app.resourceUri, entry.name).toMatch(
        new RegExp(`^ui://[a-z0-9-]+/${entry.app.appName}/app\\.html$`)
      );
    }
  });

  it("serves one app directory per resource URI", () => {
    const dirsByUri = new Map<string, Set<string>>();
    for (const { app } of TOOL_ENTRIES) {
      if (!app) continue;
      const dirs = dirsByUri.get(app.resourceUri) ?? new Set();
      dirsByUri.set(app.resourceUri, dirs.add(`${app.category}/${app.appName}`));
    }
    for (const [uri, dirs] of dirsByUri) expect([...dirs], uri).toHaveLength(1);
  });

  it("hides exactly the app-internal plumbing from the model", () => {
    const hidden = TOOL_ENTRIES.filter((entry) => entry.visibility === "app").map(
      (entry) => entry.name
    );
    expect(hidden).toEqual([
      "tomtom-get-api-key",
      "tomtom-get-app-config",
      "tomtom-get-app-data",
      "tomtom-report-app-status",
    ]);
    expect(DEFAULT_TOOLS).toHaveLength(
      TOOL_ENTRIES.length - hidden.length - HIDDEN_TOOL_NAMES.size
    );
    expect(DEFAULT_TOOLS.map((entry) => entry.name)).not.toContain("tomtom-get-app-data");
  });
});

describe("getDefaultToolPrompts", () => {
  it("returns one entry per model-visible tool", () => {
    const prompts = getDefaultToolPrompts();
    expect(Object.keys(prompts).sort()).toEqual(DEFAULT_TOOLS.map((entry) => entry.name).sort());
  });

  it("gives every model-visible tool at least one example prompt", () => {
    // The first prompt of each tool is its canonical selection case.
    const prompts = getDefaultToolPrompts();
    for (const [name, list] of Object.entries(prompts)) {
      expect(list.length, `${name} has no examplePrompts`).toBeGreaterThan(0);
    }
  });
});

describe("deprecated tools", () => {
  const deprecated = TOOL_ENTRIES.filter((entry) => entry.deprecated);

  it("keeps the tools a release replaced, until their replacements are offered everywhere", () => {
    expect(deprecated.map((entry) => entry.name).sort()).toEqual([
      "tomtom-area-search",
      "tomtom-ev-search",
      "tomtom-fuzzy-search",
      "tomtom-geocode",
      "tomtom-nearby",
      "tomtom-poi-search",
      "tomtom-reverse-geocode",
      "tomtom-routing",
      "tomtom-search-along-route",
      "tomtom-traffic",
    ]);
  });

  it.each(deprecated.map((entry) => [entry.name, entry] as const))(
    "%s starts its description by naming its replacements",
    (_name, entry) => {
      expect(
        entry.description.startsWith(`${deprecationNotice(entry.deprecated?.replacedBy ?? [])} `)
      ).toBe(true);
    }
  );

  it.each(deprecated.map((entry) => [entry.name, entry] as const))(
    "%s is replaced by listed tools that are not deprecated themselves",
    (_name, entry) => {
      for (const name of entry.deprecated?.replacedBy ?? []) {
        const replacement = entryNamed(name);
        expect(replacement, name).toBeDefined();
        expect(replacement?.deprecated, name).toBeUndefined();
        expect(DEFAULT_TOOLS, name).toContain(replacement);
      }
    }
  );

  it("hides every deprecated tool, and only those, from tools/list", () => {
    expect([...HIDDEN_TOOL_NAMES].sort()).toEqual(deprecated.map((entry) => entry.name).sort());
  });

  it("reads 'Deprecated: use <tool> instead.', as the MCP tool lifecycle words it", () => {
    expect(deprecationNotice(["tomtom-plan-route"])).toBe(
      "Deprecated: use tomtom-plan-route instead."
    );
    expect(deprecationNotice(["tomtom-discover-places", "tomtom-locate-place"])).toBe(
      "Deprecated: use tomtom-discover-places or tomtom-locate-place instead."
    );
  });
});

describe("tool descriptions", () => {
  // A dangling name is worse than a vague description: it is a confident
  // instruction to do something impossible.
  it("never points at a tool that does not exist, in its description or its parameters", () => {
    // A listed tool may name only listed tools: the model never sees a hidden one.
    const listed = new Set<string>(TOOL_NAMES.filter((name) => !HIDDEN_TOOL_NAMES.has(name)));
    for (const entry of TOOL_ENTRIES) {
      const known = entry.deprecated?.hidden ? new Set<string>(TOOL_NAMES) : listed;
      const params = JSON.stringify(
        toJSONSchema(object(entry.inputSchema), { unrepresentable: "any", io: "input" })
      );
      const mentioned = `${entry.description} ${params}`.match(/tomtom-[a-z0-9-]+/g) ?? [];
      for (const name of mentioned) {
        expect(known, `${entry.name} mentions "${name}"`).toContain(name);
      }
    }
  });

  // The whole point of accepting natural-language categories is that no lookup
  // hop is needed. A description that calls the lookup mandatory undoes it.
  it("does not present the category lookup as a prerequisite", () => {
    const categories = TOOL_ENTRIES.find((entry) => entry.name === "tomtom-poi-categories");
    expect(categories).toBeDefined();
    expect(categories?.description).not.toMatch(/REQUIRED before/i);
    expect(categories?.description).toMatch(/NOT a prerequisite|Optional/i);
  });

  const MAP_TOOLS = ["tomtom-dynamic-map", "tomtom-data-viz"];
  const mapTools = DEFAULT_TOOLS.filter((entry) => MAP_TOOLS.includes(entry.name));
  const dataTools = DEFAULT_TOOLS.filter((entry) => !MAP_TOOLS.includes(entry.name));
  const byName = (entries: readonly ToolEntry[]) =>
    entries.map((entry) => [entry.name, entry] as const);

  // Phrases that promise a rendered map to hosts which may not render one, or
  // turn-by-turn steps from a tool without a `directions` input to return them.
  const BANNED = [
    /interactive map/i,
    /interactive traffic visualization/i,
    /rendered as .* on the map/i,
    /find and display/i,
  ];
  const DIRECTIONS = /turn-by-turn directions/i;

  it.each(byName(dataTools))(
    "%s does not promise a map or directions it cannot return",
    (_, entry) => {
      for (const phrase of BANNED) {
        expect(entry.description).not.toMatch(phrase);
      }
      if (!("directions" in entry.inputSchema)) expect(entry.description).not.toMatch(DIRECTIONS);
    }
  );

  it.each(byName(mapTools))("%s ties its map to MCP Apps support", (_, entry) => {
    // These tools exist to draw a map, so they may say so, provided they name
    // the client support that drawing needs.
    expect(entry.description).toMatch(/requires a client that supports MCP apps/i);
  });

  it.each(byName(dataTools))(
    "%s says what it omits unless response_detail is 'geometry', exactly when it offers it",
    (_, entry) => {
      const note = /omitted unless response_detail is 'geometry'\.$/;
      const responseDetail = entry.inputSchema.response_detail;
      if (responseDetail && safeParse(responseDetail, "geometry").success)
        expect(entry.description).toMatch(note);
      else expect(entry.description).not.toMatch(note);
    }
  );

  it("no data tool sends the agent to the dynamic map", () => {
    for (const entry of dataTools) {
      expect(entry.description, entry.name).not.toMatch(/dynamic-map/);
    }
  });

  it("the dynamic map says it returns no route or area geometry, and where to get it", () => {
    const description = entryNamed("tomtom-dynamic-map")?.description;
    expect(description).toMatch(/never route lines or area outlines/);
    expect(description).toMatch(/response_detail offers 'geometry'/);
  });
});
