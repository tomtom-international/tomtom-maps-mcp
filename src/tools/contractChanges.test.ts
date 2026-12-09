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

import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client, type ClientOptions } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createServer } from "../createServer";
import { isRecord } from "../utils/record";
import { CONTRACT_CHANGES, contractChangeFor } from "./contractChanges";
import { RETIRED_TOOLS } from "./retiredTools";

// tools/list lists every registered tool here, the hidden ones included.
vi.mock("./hiddenTools", () => ({ leaveHiddenToolsUnlisted: () => {} }));

vi.mock("../services/search/searchService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/search/searchService")>()),
  fetchPOICategories: async () => ({ poiCategories: [{ id: 9379, name: "Bar" }] }),
}));

const APPS_CLIENT: ClientOptions = {
  capabilities: { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } },
};

async function connect(name: string, options: ClientOptions = APPS_CLIENT): Promise<Client> {
  const server = await createServer();
  const client = new Client({ name, version: "1.0.0" }, options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

const errorPayload = (result: unknown) =>
  JSON.parse(((result as CallToolResult).content[0] as { text: string }).text);

/** The JSON Schema node at `path`, walking `properties` one segment at a time. */
function schemaAt(schema: unknown, path: string): unknown {
  let current = schema;
  for (const segment of path.split(".")) {
    if (!isRecord(current) || !isRecord(current.properties)) return undefined;
    current = current.properties[segment];
  }
  return current;
}

describe("contractChangeFor", () => {
  it("matches a removed input and a string where the input is now a list", () => {
    const reshaped = new Map([
      [
        "tomtom-example",
        {
          lastRelease: "1.0.0",
          triggers: [
            { path: "fields", when: "present" as const },
            { path: "categoryFilter", when: "string" as const },
          ],
          message: "tomtom-example no longer takes fields, and categoryFilter is a list.",
        },
      ],
    ]);
    const match = contractChangeFor(
      "tomtom-example",
      { fields: "{incidents{}}", categoryFilter: "7,8", timeValidityFilter: ["present"] },
      reshaped
    );

    expect(match?.inputs).toEqual(["fields", "categoryFilter"]);
    expect(match?.lastRelease).toBe("1.0.0");
    expect(
      contractChangeFor("tomtom-example", { categoryFilter: ["accident"] }, reshaped)
    ).toBeUndefined();
  });

  it("leaves a call on the current contract to run", () => {
    expect(
      contractChangeFor("tomtom-dynamic-map", { center: { lat: 52.37, lon: 4.9 } })
    ).toBeUndefined();
    expect(contractChangeFor("tomtom-reverse-geocode", { position: [4.9, 52.37] })).toBeUndefined();
  });

  it("matches the search inputs 1.6.12 removed from reverse geocode", () => {
    expect(
      contractChangeFor("tomtom-reverse-geocode", {
        position: [4.9, 52.37],
        limit: 5,
        countries: ["NL"],
        extendedPostalCodesFor: "PAD",
        mapcodes: ["Local"],
        timeZone: "iana",
      })?.inputs
    ).toEqual(["limit", "countries", "extendedPostalCodesFor", "mapcodes", "timeZone"]);
  });

  it("names the tools that replace a deprecated tool, and only for a deprecated tool", () => {
    const text = (match: ReturnType<typeof contractChangeFor>) => {
      expect(match).toBeDefined();
      return (match?.result.content[0] as { text: string } | undefined)?.text;
    };

    expect(text(contractChangeFor("tomtom-geocode", { query: "Dam", ofs: 10 }))).toContain(
      "Deprecated: use tomtom-locate-place instead."
    );
    expect(
      text(contractChangeFor("tomtom-reverse-geocode", { position: [4.9, 52.37], limit: 5 }))
    ).not.toContain("Deprecated:");
  });

  it("matches a nested input the schema no longer accepts", () => {
    expect(
      contractChangeFor("tomtom-dynamic-map", {
        center: { lat: 52.37, lon: 4.9, label: "Home" },
      })?.inputs
    ).toEqual(["center.label"]);
  });
});

describe("CONTRACT_CHANGES", () => {
  let schemas: Map<string, unknown>;

  beforeAll(async () => {
    const client = await connect("claude-ai");
    const { tools } = await client.listTools();
    await client.close();
    schemas = new Map(tools.map((tool) => [tool.name, tool.inputSchema]));
  });

  it.each([...CONTRACT_CHANGES])(
    "records %s for a tool the server registers and has not retired",
    (name) => {
      expect(schemas.has(name), "A contract change is for a tool that kept its name").toBe(true);
      expect(
        RETIRED_TOOLS.has(name),
        "Delete this CONTRACT_CHANGES entry. The retired-tool error answers the name"
      ).toBe(false);
    }
  );

  it.each([...CONTRACT_CHANGES])(
    "names %s and each changed input in its message",
    (name, { message, triggers }) => {
      expect(message).toContain(name);
      for (const { path } of triggers) expect(message).toContain(path);
    }
  );

  it.each([...CONTRACT_CHANGES])(
    "records the release that last had %s's previous contract as a version",
    (_, { lastRelease, triggers }) => {
      expect(lastRelease).toMatch(/^\d+\.\d+\.\d+$/);
      expect(triggers.length).toBeGreaterThan(0);
    }
  );

  it.each([...CONTRACT_CHANGES])(
    "points %s only at inputs the current schema agrees with",
    (name, { triggers }) => {
      const schema = schemas.get(name);
      const present = triggers
        .filter((trigger) => trigger.when === "present")
        .map((trigger) => trigger.path);
      const stayed = triggers
        .filter((trigger) => trigger.when === "string")
        .map((trigger) => trigger.path);
      expect(
        present.filter((path) => schemaAt(schema, path) !== undefined),
        "A removed input is still on the schema, so a current call would be rejected"
      ).toEqual([]);
      expect(
        stayed.filter((path) => schemaAt(schema, path) === undefined),
        "A reshaped input is missing from the schema"
      ).toEqual([]);
    }
  );
});

describe("a call on a previous contract", () => {
  it("is answered with the change, and does not run the tool", async () => {
    const client = await connect("claude-ai");
    const result = await client.callTool({
      name: "tomtom-reverse-geocode",
      arguments: { position: [4.9, 52.37], limit: 5 },
    });
    await client.close();

    expect(result.isError).toBe(true);
    const change = CONTRACT_CHANGES.get("tomtom-reverse-geocode");
    expect(errorPayload(result)).toEqual({
      error: change?.message,
      details: { tool: "tomtom-reverse-geocode", lastRelease: "1.6.11", inputs: ["limit"] },
    });
  });

  it("leaves the tool to the SDK when this client is not offered it", async () => {
    const client = await connect("claude-code", { capabilities: {} });
    const result = await client.callTool({
      name: "tomtom-dynamic-map",
      arguments: { routeInfoDetail: "basic" },
    });
    await client.close();

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("Tool tomtom-dynamic-map not found");
  });
});
