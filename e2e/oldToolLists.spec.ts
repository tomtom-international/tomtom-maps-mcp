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
import {
  APPS_CLIENT,
  connect,
  OVERRIDE_PORT,
  OVERRIDE_TOOL_LIST,
  target,
} from "./fixtures/protocolClient";

// A client that saved an earlier release's tools/list calls those tools on today's server. Each
// call must run a tool, as it did in that release: never the SDK's "not found" or input-validation
// refusal, the retired-tool answer or the contract-change answer. Save another release with
// scripts/save-tool-list.ts.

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

function savedTools(path: string): Tool[] {
  return ListToolsResultSchema.parse(JSON.parse(readFileSync(path, "utf8"))).tools;
}

async function expectCallable(mcpUrl: string | undefined, tool: Tool): Promise<void> {
  const args = sampleArguments(tool.inputSchema);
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
  // The retired-tool and contract-change answers name the last release that ran the call.
  const { error, details } = JSON.parse(text);
  expect(details?.lastRelease, `The call didn't run the tool: ${error}`).toBeUndefined();
  // Otherwise the tool ran and failed, such as on the local server's fake key.
}

const localOverrideUrl = `http://localhost:${OVERRIDE_PORT}/mcp`;

test.describe(`${target}: a client holding the tool list it saved from ${basename(OVERRIDE_TOOL_LIST, ".json")}`, () => {
  test.skip(target !== "local", "Only a local server takes TOOL_LIST_OVERRIDE");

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

// Remote targets take no override, so the test sends the saved tools' calls itself.
for (const file of readdirSync(TOOL_LISTS).filter((name) => name.endsWith(".json"))) {
  const path = join(TOOL_LISTS, file);
  if (target === "local" && path === OVERRIDE_TOOL_LIST) continue;

  test.describe(`${target}: a client holding the ${basename(file, ".json")} tool list`, () => {
    for (const tool of savedTools(path)) {
      test(`can still call ${tool.name}`, async () => {
        await expectCallable(undefined, tool);
      });
    }
  });
}
