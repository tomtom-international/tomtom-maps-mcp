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

import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { expect, test } from "@playwright/test";
import {
  APP_URIS,
  HIDDEN_TOOLS,
  LISTED_FOR_APPS,
  LISTED_FOR_TEXT_ONLY,
  listed,
} from "../src/appListings";
import { APPS_CLIENT } from "../src/clientApps";
import { APP_CSP } from "../src/tools/shared/app-csp";
import { connect, target } from "./fixtures/protocolClient";

test.describe(`${target}: the MCP protocol over HTTP`, () => {
  test("lists every tool with its app, and every app resource, to an apps client", async () => {
    const client = await connect("?apps=true", APPS_CLIENT);
    const { tools } = await client.listTools();
    const { resources } = await client.listResources();
    await client.close();

    expect(listed(tools)).toEqual(LISTED_FOR_APPS);
    expect(resources.map((resource) => resource.uri).sort()).toEqual([...APP_URIS].sort());
  });

  test("lists only the usable tools, with no app parts, to a client that asks for no apps", async () => {
    const client = await connect("?apps=false");
    const { tools } = await client.listTools();
    const { resources } = await client.listResources();
    await client.close();

    expect(listed(tools)).toEqual(LISTED_FOR_TEXT_ONLY);
    expect(resources).toEqual([]);
  });

  test("runs a hidden tool that a call names, though tools/list leaves it out", async () => {
    const client = await connect("?apps=true", APPS_CLIENT);
    const { tools } = await client.listTools();
    const text = (result: unknown) =>
      ((result as CallToolResult).content[0] as { text: string }).text;
    for (const name of HIDDEN_TOOLS) {
      expect(tools.map((tool) => tool.name), name).not.toContain(name);
      // Arguments its schema rejects: the tool's own validation answers, and no TomTom API is called.
      const result = await client.callTool({ name, arguments: { response_detail: 42 } });
      expect(result.isError, name).toBe(true);
      expect(text(result), name).toContain("response_detail");
      expect(text(result), name).not.toMatch(/not found/i);
    }
    // An input 1.6.12 removed gets the error that says what changed.
    const previous = await client.callTool({
      name: "tomtom-geocode",
      arguments: { query: "Amsterdam", ofs: 10 },
    });
    expect(text(previous)).toContain("tomtom-geocode no longer takes ofs");
    await client.close();
  });

  test("serves every app as an MCP app with its CSP and a built bundle", async () => {
    const client = await connect("?apps=true", APPS_CLIENT);
    for (const uri of APP_URIS) {
      const { contents } = await client.readResource({ uri });
      expect(contents, uri).toHaveLength(1);
      const { text, ...served } = contents[0] as (typeof contents)[0] & { text?: string };
      expect(served, uri).toEqual({ uri, mimeType: RESOURCE_MIME_TYPE, _meta: { ui: { csp: APP_CSP } } });
      expect(text, uri).toMatch(/^<!doctype html>/i);
    }
    await client.close();
  });
});
