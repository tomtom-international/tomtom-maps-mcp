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
 *
 * The one eval test that needs NO credentials, and the one most worth having:
 * every registry schema must survive conversion to a JSON Schema the model can
 * be shown. A schema the AI SDK can't convert fails at the first tool call of a
 * credentialed run — after the API spend, and with an error that points at the
 * SDK rather than at the offending schema. This catches it for free.
 */

import { asSchema } from "ai";
import { describe, expect, it } from "vitest";
import { DEFAULT_TOOLS } from "../../src/tools/tool-registry";
import type { ToolCall } from "../vendor/types";
import { buildTools, recordingFailure } from "./mcp-agent";
import { SPECIFIC_MOCKS } from "./mocks";

describe("buildTools", () => {
  const tools = buildTools("mocked", []);

  it("exposes exactly the model-visible tools", () => {
    expect(Object.keys(tools).sort()).toEqual(DEFAULT_TOOLS.map((entry) => entry.name).sort());
  });

  it("converts every tool's Zod shape to a valid JSON Schema", async () => {
    for (const [name, tool] of Object.entries(tools)) {
      const jsonSchema = await asSchema(tool.inputSchema).jsonSchema;
      expect(jsonSchema, name).toBeTruthy();
      expect(jsonSchema.type, name).toBe("object");
      // A tool the model can't fill in is a tool it will never call correctly.
      expect(Object.keys(jsonSchema.properties ?? {}).length, name).toBeGreaterThan(0);
    }
  });

  it("carries each tool's real description through to the model", () => {
    for (const entry of DEFAULT_TOOLS) {
      expect(tools[entry.name].description, entry.name).toBe(entry.description);
    }
  });

  it("records every call it executes, and returns the canned mock", async () => {
    const calls: { name: string; output: unknown }[] = [];
    const mocked = buildTools("mocked", calls as never);
    const input = { query: "Dam Square", queryAs: "place" };

    const output = await mocked["tomtom-locate-place"].execute?.(input, {
      toolCallId: "t1",
      messages: [],
    });

    expect(output).toEqual(SPECIFIC_MOCKS["tomtom-locate-place"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("tomtom-locate-place");
  });

  it("has a canned result for every model-visible tool, and none for anything else", () => {
    expect(Object.keys(SPECIFIC_MOCKS).sort()).toEqual(
      DEFAULT_TOOLS.map((entry) => entry.name).sort()
    );
  });
});

describe("recordingFailure", () => {
  const call = { name: "tomtom-locate-place", input: { query: "Dam Square" } };

  it("records a call that throws as failed, then rethrows", async () => {
    const calls: ToolCall[] = [];
    const timeout = new Error("Request timed out");
    await expect(recordingFailure(calls, call, () => Promise.reject(timeout))).rejects.toBe(
      timeout
    );
    expect(calls).toEqual([{ ...call, output: { error: "Request timed out" }, isError: true }]);
  });

  it("records nothing itself for a call that resolves", async () => {
    const calls: ToolCall[] = [];
    await expect(recordingFailure(calls, call, () => Promise.resolve("ok"))).resolves.toBe("ok");
    expect(calls).toEqual([]);
  });
});
