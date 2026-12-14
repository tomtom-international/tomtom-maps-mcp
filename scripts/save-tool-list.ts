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

/**
 * Saves the tools/list a released version gives a client that renders MCP apps, for
 * TOOL_LIST_OVERRIDE and the old-tool-list e2e test. Starts the published package over stdio.
 *
 *   npx tsx scripts/save-tool-list.ts 1.6.16
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { APPS_CLIENT } from "../src/inMemoryClient";

const TOOL_LISTS = new URL("../e2e/fixtures/toolLists/", import.meta.url);

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: npx tsx scripts/save-tool-list.ts <version>, such as 1.6.16");
  process.exit(1);
}

const inherited = Object.entries(process.env).filter(
  (entry): entry is [string, string] => entry[1] !== undefined
);
// Listing calls no TomTom API, so the server takes any key. npx needs the rest: PATH, the proxy.
const transport = new StdioClientTransport({
  command: "npx",
  args: ["-y", `@tomtom-org/tomtom-mcp@${version}`],
  env: {
    ...Object.fromEntries(inherited),
    TOMTOM_API_KEY: "tool-list-recorder",
    LOG_LEVEL: "error",
  },
});
const client = new Client({ name: "claude-ai", version: "1.0.0" }, APPS_CLIENT);
await client.connect(transport);
const { tools } = await client.listTools();
await client.close();

mkdirSync(TOOL_LISTS, { recursive: true });
const file = new URL(`${version}.json`, TOOL_LISTS);
writeFileSync(file, `${JSON.stringify({ tools }, null, 2)}\n`);
console.log(`Saved ${tools.length} tools to ${file.pathname}`);
