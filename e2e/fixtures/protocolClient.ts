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

import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client, type ClientOptions } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fileURLToPath } from "node:url";

const MCP_URLS: Record<string, string> = {
  local: "http://localhost:3000/mcp",
  prod: "https://mcp.tomtom.com/maps",
  dev: "https://mcp-dev.api-system.tomtom.com/maps",
};

/** The local server started with TOOL_LIST_OVERRIDE, and the saved tool list it lists. */
export const OVERRIDE_PORT = 3001;
export const OVERRIDE_TOOL_LIST = fileURLToPath(new URL("toolLists/1.6.16.json", import.meta.url));

const TARGET_VARIABLE = "PROTOCOL_TARGET";
export const target = process.env[TARGET_VARIABLE] ?? "local";
// No probed method needs a TomTom API to answer, so the build under test takes any key.
const apiKey = target === "local" ? "protocol-probe-key" : process.env.TOMTOM_API_KEY;

export const APPS_CLIENT: ClientOptions = {
  capabilities: { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } },
};

/** Connects to the target's MCP endpoint, or to mcpUrl when given. */
export async function connect(
  query: string,
  options: ClientOptions = {},
  mcpUrl = MCP_URLS[target]
): Promise<Client> {
  if (!mcpUrl) throw new Error(`${TARGET_VARIABLE} is "${target}"; use one of local, prod, dev`);
  if (!apiKey) throw new Error(`TOMTOM_API_KEY is not set, and ${target} needs a valid key`);
  const client = new Client({ name: "tomtom-protocol-probe", version: "1.0.0" }, options);
  const transport = new StreamableHTTPClientTransport(new URL(`${mcpUrl}${query}`), {
    requestInit: { headers: { "tomtom-api-key": apiKey } },
  });
  await client.connect(transport);
  return client;
}
