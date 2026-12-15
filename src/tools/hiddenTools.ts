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
import { ListToolsRequestSchema, ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { mcpRequestHandler } from "./mcpSdkPrivateFields";
import { HIDDEN_TOOL_NAMES } from "./tool-registry";

/**
 * Leaves the hidden tools out of tools/list. They stay registered, so a call that names one
 * still runs it. Call it after `answerRetiredTools`, which must still see them listed to
 * answer a hidden tool's previous contract.
 */
export function leaveHiddenToolsUnlisted(server: McpServer): void {
  const listTools = mcpRequestHandler(server, ListToolsRequestSchema.shape.method.value);
  server.server.setRequestHandler(ListToolsRequestSchema, async (request, extra) => {
    const result = ListToolsResultSchema.parse(await listTools(request, extra));
    return { ...result, tools: result.tools.filter((tool) => !HIDDEN_TOOL_NAMES.has(tool.name)) };
  });
}
