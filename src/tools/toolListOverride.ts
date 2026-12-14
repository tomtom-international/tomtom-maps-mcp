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

import { readFileSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ListToolsRequestSchema,
  type ListToolsResult,
  ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { type AppConfig, appConfig } from "../appConfig";
import { FaultError, IncorrectError } from "../types/types";
import { logger } from "../utils/logger";
import { mcpRequestHandler } from "./mcpSdkPrivateFields";

// A server that lists a saved tool list acts as one a client cached it from: the client sees the old
// tools, and its calls reach today's handlers, retired-tool answers and contract-change answers.

type OverrideConfig = Pick<AppConfig, "toolListOverride" | "baseUrl">;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

let loaded: { path: string; result: ListToolsResult } | undefined;

/**
 * The tools/list result TOOL_LIST_OVERRIDE names, read once; undefined when it is unset.
 * Throws when the server advertises a public URL, or the file holds no tools/list result.
 */
export function toolListOverride(config: OverrideConfig = appConfig): ListToolsResult | undefined {
  const path = config.toolListOverride;
  if (!path) return undefined;
  if (loaded?.path === path) return loaded.result;
  if (!LOCAL_HOSTS.has(new URL(config.baseUrl).hostname)) {
    throw new FaultError(
      "TOOL_LIST_OVERRIDE is set on a server with a public MCP_BASE_URL. It changes the tool list every client sees, so only a local server takes it: unset TOOL_LIST_OVERRIDE or MCP_BASE_URL.",
      { variable: "TOOL_LIST_OVERRIDE", baseUrl: config.baseUrl }
    );
  }
  const parsed = ListToolsResultSchema.safeParse(readJson(path));
  if (!parsed.success) {
    throw new IncorrectError(
      "TOOL_LIST_OVERRIDE names a file that holds no tools/list result. Save one with scripts/save-tool-list.ts.",
      { path, issues: parsed.error.issues }
    );
  }
  logger.warn(
    { path, tools: parsed.data.tools.length },
    "TOOL_LIST_OVERRIDE is set: tools/list answers from the file, not the registered tools"
  );
  loaded = { path, result: parsed.data };
  return parsed.data;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new IncorrectError(
      "TOOL_LIST_OVERRIDE names a file that can't be read as JSON.",
      { path },
      { cause: error }
    );
  }
}

/**
 * Answers tools/list from TOOL_LIST_OVERRIDE, when it is set; tools/call still runs the registered
 * tools. Install it last: answerRetiredTools reads the registered list to name replacements, and
 * leaveHiddenToolsUnlisted would leave the hidden tools out of the saved list too.
 */
export function listToolsFromOverride(server: McpServer, config: OverrideConfig = appConfig): void {
  const result = toolListOverride(config);
  if (!result) return;
  // Throws unless the SDK has set its own handler, which would otherwise replace this one later.
  mcpRequestHandler(server, ListToolsRequestSchema.shape.method.value);
  server.server.setRequestHandler(ListToolsRequestSchema, () => result);
}
