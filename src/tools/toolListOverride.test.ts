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

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema, type ListToolsResult } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it, vi } from "vitest";
import { createServer } from "../createServer";
import { APPS_CLIENT } from "../inMemoryClient";
import { FaultError, IncorrectError } from "../types/types";
import { RETIRED_TOOLS } from "./retiredTools";
import { listToolsFromOverride, toolListOverride } from "./toolListOverride";

vi.mock("../services/search/searchService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/search/searchService")>()),
  fetchPOICategories: async () => ({ poiCategories: [{ id: 9379, name: "Bar" }] }),
}));

const LOCAL = "http://localhost:3000";

const OLD_LIST: ListToolsResult = {
  tools: [
    {
      name: "tomtom-fuzzy-search",
      description: "Search for places.",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
  ],
};

const directory = mkdtempSync(join(tmpdir(), "tool-list-override-"));
let files = 0;

function saved(contents: string): string {
  const path = join(directory, `${files++}.json`);
  writeFileSync(path, contents);
  return path;
}

async function connectWithOverride(path: string): Promise<Client> {
  const server = await createServer();
  listToolsFromOverride(server, { toolListOverride: path, baseUrl: LOCAL });
  const client = new Client({ name: "claude-ai", version: "1.0.0" }, APPS_CLIENT);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

describe("a server with TOOL_LIST_OVERRIDE", () => {
  const path = saved(JSON.stringify(OLD_LIST));

  it("lists the file's tools, not the registered ones", async () => {
    const client = await connectWithOverride(path);
    const { tools } = await client.listTools();
    await client.close();

    expect(tools).toEqual(OLD_LIST.tools);
  });

  it("answers a listed retired tool, naming replacements the file doesn't list", async () => {
    const client = await connectWithOverride(path);
    const result = await client.callTool({
      name: "tomtom-fuzzy-search",
      arguments: { query: "coffee" },
    });
    await client.close();

    const [content] = CallToolResultSchema.parse(result).content;
    expect(result.isError).toBe(true);
    expect(content?.type === "text" && JSON.parse(content.text)).toEqual({
      error: RETIRED_TOOLS.get("tomtom-fuzzy-search")?.message,
      details: {
        tool: "tomtom-fuzzy-search",
        lastRelease: "1.6.16",
        replacedBy: ["tomtom-discover-places", "tomtom-locate-place"],
      },
    });
  });

  it("still runs a registered tool the file doesn't list", async () => {
    const client = await connectWithOverride(path);
    const result = await client.callTool({ name: "tomtom-poi-categories", arguments: {} });
    await client.close();

    expect(result.isError).toBeFalsy();
  });
});

describe("toolListOverride", () => {
  it("is undefined when TOOL_LIST_OVERRIDE is unset", () => {
    expect(toolListOverride({ toolListOverride: undefined, baseUrl: LOCAL })).toBeUndefined();
  });

  it("reads the file's tools/list result", () => {
    const path = saved(JSON.stringify(OLD_LIST));
    expect(toolListOverride({ toolListOverride: path, baseUrl: LOCAL })).toEqual(OLD_LIST);
  });

  it("refuses a server that advertises a public URL", () => {
    const path = saved(JSON.stringify(OLD_LIST));
    expect(() =>
      toolListOverride({ toolListOverride: path, baseUrl: "https://mcp.tomtom.com" })
    ).toThrow(FaultError);
  });

  it("refuses a file that isn't JSON", () => {
    const path = saved("not json");
    expect(() => toolListOverride({ toolListOverride: path, baseUrl: LOCAL })).toThrow(
      IncorrectError
    );
  });

  it("refuses JSON that isn't a tools/list result", () => {
    const path = saved(JSON.stringify([{ name: "tomtom-fuzzy-search" }]));
    expect(() => toolListOverride({ toolListOverride: path, baseUrl: LOCAL })).toThrow(
      /holds no tools\/list result/
    );
  });

  it("refuses a missing file", () => {
    expect(() =>
      toolListOverride({ toolListOverride: join(directory, "missing.json"), baseUrl: LOCAL })
    ).toThrow(IncorrectError);
  });
});
