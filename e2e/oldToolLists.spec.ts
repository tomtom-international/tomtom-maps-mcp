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

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CallToolResultSchema,
  ListToolsResultSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { expect, test } from "@playwright/test";
import { APPS_CLIENT } from "../src/clientApps";
import { connect, OVERRIDE_PORT, OVERRIDE_TOOL_LIST, target } from "./fixtures/protocolClient";

// A client that saved an earlier release's tools/list calls those tools on today's server. Each
// call must run the tool, as it did in that release, through to its TomTom call: never the SDK's
// "not found" or input-validation refusal, the retired-tool or contract-change answer, or the
// tool's own refusal. Save another release with scripts/save-tool-list.ts.
test.skip(
  target !== "local",
  "Every call reaches the TomTom API, so it runs on the local server's fake key only"
);

const TOOL_LISTS = fileURLToPath(new URL("fixtures/toolLists/", import.meta.url));

type JsonSchema = {
  type?: string | string[];
  enum?: readonly unknown[];
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  items?: JsonSchema;
  minItems?: number;
  minimum?: number;
  exclusiveMinimum?: number;
  format?: string;
};

/** The smallest arguments an object schema accepts: its required properties only. */
function sampleArguments(schema: JsonSchema): Record<string, unknown> {
  return Object.fromEntries(
    (schema.required ?? []).map((name) => [name, sampleValue(schema.properties?.[name] ?? {})])
  );
}

/** The smallest value the schema accepts: the first enum value, or the first type's. */
function sampleValue(schema: JsonSchema): unknown {
  if (schema.enum) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case "object":
      return sampleArguments(schema);
    case "array":
      return Array.from({ length: Math.max(schema.minItems ?? 1, 1) }, () =>
        sampleValue(schema.items ?? {})
      );
    case "number":
    case "integer":
      return schema.minimum ?? (schema.exclusiveMinimum ?? 0) + 1;
    case "boolean":
      return false;
    case "string":
      return schema.format === "date-time" ? new Date().toISOString() : "Amsterdam";
    default:
      return {};
  }
}

// The inputs a call with only the required ones lacks for the tool to run. The data stays
// inline, so no call fetches a URL.
const GEOJSON = JSON.stringify({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {},
      geometry: { type: "Point", coordinates: [4.9041, 52.3676] },
    },
  ],
});
const RUNNABLE_INPUTS: Record<string, Record<string, unknown>> = {
  "tomtom-nearby": { poiCategories: ["RESTAURANT"] },
  "tomtom-area-search": { center: [4.89707, 52.377956], radius: 1000 },
  "tomtom-dynamic-map": { markers: [{ lat: 52.3676, lon: 4.9041 }] },
  "tomtom-data-viz": { geojson: GEOJSON },
  "tomtom-get-app-data": {
    tool: "tomtom-data-viz",
    arguments: { layers: [{ type: "markers" }], geojson: GEOJSON },
  },
};

// The answers of a tool that ran and called TomTom with the fake key: rejected with network, or
// unreachable without it, as in a sandbox.
const FAKE_KEY_FAILURE =
  /^(TomTom rejected the API key|The TomTom service is unavailable right now)/;

function savedTools(path: string): Tool[] {
  return ListToolsResultSchema.parse(JSON.parse(readFileSync(path, "utf8"))).tools;
}

async function expectCallable(mcpUrl: string | undefined, tool: Tool): Promise<void> {
  const args = { ...sampleArguments(tool.inputSchema), ...RUNNABLE_INPUTS[tool.name] };
  const client = await connect("?apps=true", APPS_CLIENT, mcpUrl);
  const result = CallToolResultSchema.parse(
    await client.callTool({ name: tool.name, arguments: args })
  );
  await client.close();
  if (!result.isError) return;

  const [content] = result.content;
  const text = content?.type === "text" ? content.text : "";
  expect(text, "The SDK refused the call: the tool is gone, or its inputs changed").not.toMatch(
    /^MCP error/
  );
  const { error } = JSON.parse(text);
  expect(error, "The call didn't reach the tool's TomTom call").toMatch(FAKE_KEY_FAILURE);
}

const localOverrideUrl = `http://localhost:${OVERRIDE_PORT}/mcp`;

test.describe(`${target}: a client holding the tool list it saved from ${basename(OVERRIDE_TOOL_LIST, ".json")}`, () => {
  test("is listed those tools by a server with TOOL_LIST_OVERRIDE", async () => {
    const client = await connect("?apps=true", APPS_CLIENT, localOverrideUrl);
    const { tools } = await client.listTools();
    await client.close();

    expect(tools.map((tool) => tool.name)).toEqual(
      savedTools(OVERRIDE_TOOL_LIST).map((tool) => tool.name)
    );
  });

  for (const tool of savedTools(OVERRIDE_TOOL_LIST)) {
    test(`can still call ${tool.name}`, async () => {
      await expectCallable(localOverrideUrl, tool);
    });
  }
});

// The server lists only one saved list, so the test sends the other lists' calls itself.
for (const file of readdirSync(TOOL_LISTS).filter((name) => name.endsWith(".json"))) {
  const path = join(TOOL_LISTS, file);
  if (path === OVERRIDE_TOOL_LIST) continue;

  test.describe(`${target}: a client holding the ${basename(file, ".json")} tool list`, () => {
    for (const tool of savedTools(path)) {
      test(`can still call ${tool.name}`, async () => {
        await expectCallable(undefined, tool);
      });
    }
  });
}
