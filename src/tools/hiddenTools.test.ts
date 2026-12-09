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

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APPS_CLIENT, connectInMemory } from "../inMemoryClient";
import { CONTRACT_CHANGES } from "./contractChanges";
import { HIDDEN_TOOL_NAMES } from "./tool-registry";

const text = (result: unknown) =>
  ((result as CallToolResult).content[0] as { text: string }).text;

describe.each([
  ["an apps client", APPS_CLIENT],
  ["a text-only client", {}],
])("hidden tools, for %s", (_client, options) => {
  let client: Client;
  beforeAll(async () => {
    client = await connectInMemory("claude-ai", options);
  });
  afterAll(async () => {
    await client.close();
  });

  it("leaves every hidden tool out of tools/list", async () => {
    const { tools } = await client.listTools();

    expect(HIDDEN_TOOL_NAMES.size).toBeGreaterThan(0);
    expect(tools.filter((tool) => HIDDEN_TOOL_NAMES.has(tool.name))).toEqual([]);
  });

  it.each([...HIDDEN_TOOL_NAMES])("still runs %s when a call names it", async (name) => {
    // Arguments its schema refuses: the tool's own validation answers, so the call reached it.
    const result = await client.callTool({ name, arguments: { response_detail: 42 } });

    expect(result.isError).toBe(true);
    expect(text(result)).toContain("response_detail");
    expect(text(result)).not.toMatch(/not found/i);
  });

  it.each([...CONTRACT_CHANGES.keys()].filter((name) => HIDDEN_TOOL_NAMES.has(name)))(
    "answers a call to %s with its previous contract",
    async (name) => {
      const change = CONTRACT_CHANGES.get(name);
      const [trigger] = change?.triggers ?? [];
      const result = await client.callTool({ name, arguments: { [trigger.path]: 1 } });

      expect(text(result)).toContain(change?.message);
    }
  );
});
