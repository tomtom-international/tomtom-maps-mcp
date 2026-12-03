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
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { IncorrectError } from "../types/types";
import { contractChangeFor } from "./contractChanges";
import { mcpRequestHandler } from "./mcpSdkPrivateFields";
import { errorResult } from "./shared/response-trimmer";
import { recordOutcome } from "./shared/tool-call-outcome";
import type { ToolResponse } from "./shared/tool-entry";

/** A tool the server no longer lists, and what a call to it is told instead (ADR 0010). */
export interface RetiredTool {
  /** The last release that listed the tool. */
  lastRelease: string;
  /** The listed tools that do its job now; empty when none does. */
  replacedBy: readonly string[];
  /** What the caller reads: the tools to call instead and how its inputs map, or why none does. */
  message: string;
}

/** Every tool name a release listed that the server no longer registers. */
export const RETIRED_TOOLS: ReadonlyMap<string, RetiredTool> = new Map([
  [
    "tomtom-static-map",
    {
      lastRelease: "1.6.10",
      replacedBy: ["tomtom-dynamic-map"],
      message:
        "tomtom-static-map was removed: the TomTom Orbis Maps APIs have no static-map endpoint. " +
        "Use tomtom-dynamic-map, which draws an interactive map in clients that render MCP apps: center, bbox, zoom, " +
        "width and height carry over; style, layer, format, view and language have no counterpart.",
    },
  ],
  [
    "tomtom-waypoint-routing",
    {
      lastRelease: "1.6.10",
      replacedBy: ["tomtom-plan-route"],
      message:
        "tomtom-waypoint-routing was removed. Use tomtom-plan-route: waypoints becomes locations, in the same order, " +
        "each { lat, lon } becoming { position: [longitude, latitude] }, or a place name as { query }. routeType, travelMode, " +
        "traffic, avoid, departAt, arriveAt and maxAlternatives carry over; the other options don't.",
    },
  ],
  [
    "tomtom-ev-routing",
    {
      lastRelease: "1.6.11",
      replacedBy: ["tomtom-plan-route", "tomtom-discover-places"],
      message:
        "tomtom-ev-routing was removed: charging stops are no longer planned. Use tomtom-plan-route for the route, " +
        "with origin, waypoints and destination as its locations, in that order, each as { position }; the battery and " +
        'charging inputs have no counterpart. Then call tomtom-discover-places with poiCategories ["ev charging"] and ' +
        'where { mode: "maxDetour", locations, maxDetourTimeSeconds, sortBy: "detourOffset" } for ' +
        "chargers along it, in the order the drive reaches them.",
    },
  ],
  [
    "tomtom-reachable-range",
    {
      lastRelease: "1.6.11",
      replacedBy: [],
      message:
        "tomtom-reachable-range was removed: the Reachable Range API refuses default TomTom API keys. " +
        "No tool computes a reachable area; tomtom-plan-route gives the travel time to a known destination.",
    },
  ],
  [
    "tomtom-get-viz-data",
    {
      lastRelease: "1.6.12",
      replacedBy: ["tomtom-get-app-data"],
      message:
        "tomtom-get-viz-data was removed. The data-viz app gets data missing from the result from " +
        "tomtom-get-app-data, with the tomtom-data-viz arguments; reload the app.",
    },
  ],
  [
    "tomtom-reverse-geocode",
    {
      lastRelease: "1.7.0",
      replacedBy: ["tomtom-locate-place"],
      message:
        "tomtom-reverse-geocode was replaced by tomtom-locate-place, which names the address at a position given " +
        "instead of a query: position stays as [longitude, latitude], radius becomes radiusMeters, and entityType, " +
        "language and view stay. heading has no counterpart.",
    },
  ],
]);

/**
 * The error result for a call to a retired tool. A replacement missing from `listed`, the tools
 * this client is offered, is dropped from `replacedBy` and named as not offered.
 */
export function retiredToolError(
  name: string,
  retired: RetiredTool,
  listed: ReadonlySet<string>
): ToolResponse {
  const replacedBy = retired.replacedBy.filter((tool) => listed.has(tool));
  const notOffered = retired.replacedBy.filter((tool) => !listed.has(tool));
  const message = notOffered.length
    ? `${retired.message} This client isn't offered ${notOffered.join(" or ")}.`
    : retired.message;
  return errorResult(
    new IncorrectError(message, { tool: name, lastRelease: retired.lastRelease, replacedBy })
  );
}

/**
 * Answers a call to a retired tool, or a call that uses a previous contract of a tool that kept
 * its name, and passes every other call to the MCP SDK's tools/call handler. Call it after
 * registering the tools: the SDK installs its handler with the first one.
 */
export function answerRetiredTools(server: McpServer): void {
  const callTool = mcpRequestHandler(server, CallToolRequestSchema.shape.method.value);
  const listTools = mcpRequestHandler(server, ListToolsRequestSchema.shape.method.value);
  server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name } = request.params;
    const retired = RETIRED_TOOLS.get(name);
    // Retiring the tool deletes its contract entry. A name still in both is answered as retired.
    const contract = retired ? undefined : contractChangeFor(name, request.params.arguments);
    if (!retired && !contract) return callTool(request, extra);

    const { tools } = ListToolsResultSchema.parse(
      await listTools({ method: ListToolsRequestSchema.shape.method.value }, extra)
    );
    const listed = new Set(tools.map((tool) => tool.name));
    if (retired) {
      recordOutcome({ outcome: "retired" });
      return retiredToolError(name, retired, listed);
    }
    // This client is not offered the tool: the SDK reports that, rather than the contract change.
    if (!contract || !listed.has(name)) return callTool(request, extra);
    recordOutcome({ outcome: "previous_contract", inputs: contract.inputs });
    return contract.result;
  });
}
