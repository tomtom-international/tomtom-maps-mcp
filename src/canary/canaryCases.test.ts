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

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CANARY_CLIENT_NAME } from "../clientSession";
import { connectInMemory } from "../inMemoryClient";
import { cannedApiResponse } from "../services/shared/cannedApiResponses";
import { recordFetch } from "../services/shared/recordFetch";
import { CANARY_CASES, type CanaryCase } from "./canaryCases";

const nameOf = (canaryCase: CanaryCase): string => canaryCase.name ?? canaryCase.tool;

const caseFor = (name: string): CanaryCase => {
  const found = CANARY_CASES.find((canaryCase) => nameOf(canaryCase) === name);
  if (!found) throw new Error(`No canary case is named ${name}`);
  return found;
};

const place = (coordinates: [number, number], countryCode = "NL") => ({
  type: "Feature",
  geometry: { type: "Point", coordinates },
  properties: { address: { countryCode } },
});

const route = (lengthInMeters: number) => ({
  type: "FeatureCollection",
  features: [{ type: "Feature", properties: { summary: { lengthInMeters } } }],
});

describe("CANARY_CASES", () => {
  it("runs one case per upstream it watches", () => {
    expect(CANARY_CASES.map(nameOf)).toEqual([
      "tomtom-locate-place",
      "tomtom-locate-place position",
      "tomtom-discover-places",
      "tomtom-poi-categories",
      "tomtom-plan-route",
      "tomtom-get-traffic",
    ]);
  });

  describe("against the registered tools", () => {
    afterEach(() => vi.unstubAllGlobals());

    it.each(CANARY_CASES.map((canaryCase) => [canaryCase.tool, canaryCase] as const))(
      "calls %s with arguments its schema accepts",
      async (_tool, { tool, arguments: args }) => {
        recordFetch(cannedApiResponse);
        const client = await connectInMemory(CANARY_CLIENT_NAME);
        const result = (await client.callTool({ name: tool, arguments: args })) as CallToolResult;
        await client.close();

        expect(result.isError ? result.content : []).toEqual([]);
      }
    );
  });

  it.each<[string, unknown, string[]]>([
    [
      "tomtom-locate-place",
      { type: "FeatureCollection", features: [place([4.9003, 52.3789])] },
      [],
    ],
    [
      "tomtom-locate-place",
      { type: "FeatureCollection", features: [place([4.92, 52.3789])] },
      ["first result is 1337 m from Amsterdam Centraal, over 1000 m"],
    ],
    ["tomtom-locate-place", { type: "FeatureCollection", features: [] }, ["no results"]],
    [
      "tomtom-locate-place position",
      { type: "FeatureCollection", features: [place([4.9003, 52.3789])] },
      [],
    ],
    [
      "tomtom-locate-place position",
      { type: "FeatureCollection", features: [place([4.9003, 52.3789], "BE")] },
      ["country is BE, not NL"],
    ],
    [
      "tomtom-locate-place position",
      { type: "FeatureCollection", features: [{ type: "Feature", properties: {} }] },
      ["country is missing, not NL"],
    ],
    ["tomtom-discover-places", { type: "FeatureCollection", features: [place([4.9, 52.37])] }, []],
    ["tomtom-discover-places", { type: "FeatureCollection", features: [] }, ["no results"]],
    ["tomtom-poi-categories", { poiCategories: [{ code: "PARKING_GARAGE" }] }, []],
    ["tomtom-poi-categories", { poiCategories: [] }, ["no categories"]],
    ["tomtom-plan-route", route(45_000), []],
    ["tomtom-plan-route", route(12_000), ["route is 12 km, outside 30-60 km"]],
    ["tomtom-plan-route", { features: [] }, ["route is missing km, outside 30-60 km"]],
    ["tomtom-get-traffic", { incidents: [] }, []],
    ["tomtom-get-traffic", {}, ["no incidents list"]],
  ])("checks the %s result", (tool, data, failures) => {
    expect(caseFor(tool).check(data)).toEqual(failures);
  });
});
