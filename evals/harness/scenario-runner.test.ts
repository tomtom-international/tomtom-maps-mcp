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

import { MockLanguageModelV2 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScenarioRecord } from "./scenario-log";
import type { EvalSurface } from "./target";

const recorded = vi.hoisted(() => ({ records: [] as ScenarioRecord[] }));
const surface = vi.hoisted(() => ({ value: "consolidated" as EvalSurface }));

vi.mock("./scenario-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scenario-log")>()),
  recordScenario: (record: ScenarioRecord) => recorded.records.push(record),
}));

vi.mock("./target", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./target")>();
  return {
    ...actual,
    TARGET: {
      ...actual.TARGET,
      get surface() {
        return surface.value;
      },
    },
  };
});

const { createToolScenarioRunner } = await import("./scenario");

const usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };

/** A model that calls `toolName` with `input` once, then answers; or answers at once. */
const modelCalling = (toolName?: string, input: unknown = {}) => {
  const answer = {
    content: [{ type: "text" as const, text: "Done." }],
    finishReason: "stop" as const,
    usage,
    warnings: [],
  };
  const steps = toolName
    ? [
        {
          content: [
            {
              type: "tool-call" as const,
              toolCallId: "call-1",
              toolName,
              input: JSON.stringify(input),
            },
          ],
          finishReason: "tool-calls" as const,
          usage,
          warnings: [],
        },
        answer,
      ]
    : [answer];
  let step = 0;
  return new MockLanguageModelV2({ doGenerate: async () => steps[step++] });
};

const DAM_SQUARE = { query: "Dam Square", queryAs: "place" };
const POINT = { position: [4.8932, 52.3731] };

beforeEach(() => {
  recorded.records = [];
  surface.value = "consolidated";
});

describe("createToolScenarioRunner", () => {
  it("passes when the expected tool is called, and records the run", async () => {
    const run = createToolScenarioRunner([
      { id: "model", model: modelCalling("tomtom-locate-place", DAM_SQUARE) },
    ]);
    const outcome = await run({
      prompt: "Where is Dam Square?",
      expectedTool: "tomtom-locate-place",
    });

    expect(outcome.success).toBe(true);
    expect(recorded.records).toMatchObject([
      {
        prompt: "Where is Dam Square?",
        expectedTool: "tomtom-locate-place",
        modelId: "model",
        toolsCalled: ["tomtom-locate-place"],
        hops: 1,
        passed: true,
        tokens: 30,
      },
    ]);
  });

  it("fails on a forbidden tool or an argument check, naming the model", async () => {
    const forbidden = await createToolScenarioRunner([
      { id: "first", model: modelCalling("tomtom-locate-place", DAM_SQUARE) },
    ])({
      prompt: "Where is Dam Square?",
      expectedTool: "tomtom-locate-place",
      forbiddenTools: ["tomtom-locate-place"],
    });
    expect(forbidden.success).toBe(false);
    expect(forbidden.failureReason).toContain("[first]");

    const argument = await createToolScenarioRunner([
      { id: "second", model: modelCalling("tomtom-locate-place", DAM_SQUARE) },
    ])({
      prompt: "Where is Dam Square?",
      expectedTool: "tomtom-locate-place",
      expectedArgs: { "tomtom-locate-place": () => "wrong place" },
    });
    expect(argument.success).toBe(false);
    expect(argument.failureReason).toContain("[second]");
    expect(recorded.records.map((record) => record.passed)).toEqual([false, false]);
  });

  it("passes an answer from context with no tool call only under acceptNoToolCall", async () => {
    const options = { prompt: "And its address?", expectedTool: "tomtom-locate-place" };
    const answered = createToolScenarioRunner([{ id: "model", model: modelCalling() }]);
    expect((await answered(options)).success).toBe(false);

    const accepting = createToolScenarioRunner([{ id: "model", model: modelCalling() }]);
    expect(
      (
        await accepting({
          ...options,
          acceptNoToolCall: "the staged turn already holds the address",
        })
      ).success
    ).toBe(true);
  });

  it("drops argument checks on the legacy surface, scoring the tool alone", async () => {
    surface.value = "legacy";
    const run = createToolScenarioRunner([
      { id: "model", model: modelCalling("tomtom-reverse-geocode", POINT) },
    ]);
    const outcome = await run({
      prompt: "What is at 52.3731, 4.8932?",
      expectedTool: "tomtom-reverse-geocode",
      expectedArgs: { "tomtom-reverse-geocode": () => "never satisfied" },
    });

    expect(outcome.success).toBe(true);
    expect(recorded.records[0]?.accepted).toEqual(["tomtom-reverse-geocode"]);
  });

  it("skips, as passed and flagged, a tool the legacy surface had no counterpart for", async () => {
    surface.value = "legacy";
    const model = modelCalling("tomtom-locate-place", DAM_SQUARE);
    const outcome = await createToolScenarioRunner([{ id: "model", model }])({
      prompt: "Where is Dam Square?",
      expectedTool: "tomtom-not-on-the-legacy-surface",
    });

    expect(outcome).toMatchObject({
      success: true,
      skipped: expect.stringContaining("not evaluated"),
    });
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(recorded.records[0]).toMatchObject({
      unrepresentable: ["tomtom-not-on-the-legacy-surface"],
      passed: true,
    });
  });
});
