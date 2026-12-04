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
 * Unit tests for the scenario assertions. No model, no credentials — the
 * assertions are pure functions over an `AgentRun`, so a hand-built run exercises
 * them completely. These decide whether a scenario passes, and an assertion that
 * silently always passes is worse than no assertion.
 */

import { describe, expect, it } from "vitest";
import type { ToolCall } from "../vendor/types";
import type { AgentRun } from "./mcp-agent";
import {
  expectAnyToolCalled,
  expectationOnTarget,
  expectEveryToolCallWith,
  expectNoneOfToolsCalled,
  expectToolCallCount,
  expectToolCalledInOrder,
  expectToolCalledWith,
  expectToolCallsTogether,
  isPoint,
} from "./scenario";

const run = (...calls: ToolCall[]): AgentRun => ({
  outcome: "done",
  toolCalls: calls,
  messages: [],
  usage: { inputTokens: 0, outputTokens: 0 },
});

const call = (name: string, input: unknown = {}): ToolCall => ({
  name,
  input,
  output: {},
});

describe("expectToolCalledWith", () => {
  it("passes when the arguments match", () => {
    const recorded = run(call("tomtom-discover-places", { query: "pizza", limit: 10 }));
    expect(
      expectToolCalledWith(
        recorded,
        "tomtom-discover-places",
        (input: { limit: number }) => input.limit === 10
      )
    ).toBeUndefined();
  });

  it("fails when the tool was never called", () => {
    const problem = expectToolCalledWith(
      run(call("tomtom-locate-place")),
      "tomtom-get-traffic",
      () => true
    );
    expect(problem).toContain("never called");
  });

  it("passes when ANY call matches, not only the first", () => {
    // An agent may search several times; one correct call is correct routing.
    const recorded = run(
      call("tomtom-discover-places", { query: "restaurants" }),
      call("tomtom-discover-places", { poiCategories: ["ITALIAN_RESTAURANT"] })
    );
    expect(
      expectToolCalledWith(
        recorded,
        "tomtom-discover-places",
        (input: { poiCategories?: string[] }) => !!input.poiCategories?.length
      )
    ).toBeUndefined();
  });

  it("reports the actual arguments of every non-matching call", () => {
    const recorded = run(
      call("tomtom-discover-places", { query: "restaurants" }),
      call("tomtom-discover-places", { query: "cafes" })
    );
    const problem = expectToolCalledWith(
      recorded,
      "tomtom-discover-places",
      (input: { poiCategories?: string[] }) => !!input.poiCategories?.length
    );
    expect(problem).toContain("called 2 time(s)");
    // Without the real arguments in the message, a failure is undebuggable.
    expect(problem).toContain('"restaurants"');
    expect(problem).toContain('"cafes"');
  });

  it("surfaces a string verdict as the stated reason", () => {
    const problem = expectToolCalledWith(
      run(call("tomtom-discover-places", { query: "Amsterdam" })),
      "tomtom-discover-places",
      () => "region was passed as the search subject"
    );
    expect(problem).toContain("region was passed as the search subject");
  });

  it("falls back to a generic reason for a bare false", () => {
    const problem = expectToolCalledWith(
      run(call("tomtom-locate-place", { query: "x" })),
      "tomtom-locate-place",
      () => false
    );
    expect(problem).toContain("arguments did not match");
  });

  it("truncates a huge argument instead of burying the diagnostic", () => {
    const fat = { geojson: "x".repeat(5000) };
    const problem = expectToolCalledWith(
      run(call("tomtom-data-viz", fat)),
      "tomtom-data-viz",
      () => false
    );
    expect(problem).toContain("…");
    expect(problem!.length).toBeLessThan(600);
  });

  // The phase-4 failure mode this assertion exists for: the right tool, called
  // with the search SUBJECT in the region slot.
  it("distinguishes subject-in-where from region-in-where", () => {
    const isWellFormed = (input: { poiCategories?: string[]; where?: { queries?: string[] } }) => {
      if (!input.poiCategories?.length) return "search subject missing from poiCategories";
      if (input.where?.queries?.[0] !== "Amsterdam") return "region missing from where.queries";
      return true;
    };

    const wrong = run(call("tomtom-discover-places", { where: { queries: ["restaurants"] } }));
    const right = run(
      call("tomtom-discover-places", {
        poiCategories: ["ITALIAN_RESTAURANT"],
        where: { queries: ["Amsterdam"] },
      })
    );

    expect(expectToolCalledWith(wrong, "tomtom-discover-places", isWellFormed)).toContain(
      "search subject missing"
    );
    expect(expectToolCalledWith(right, "tomtom-discover-places", isWellFormed)).toBeUndefined();
  });
});

describe("expectEveryToolCallWith", () => {
  it("passes only when every call matches", () => {
    const ok = run(
      call("tomtom-discover-places", { limit: 10 }),
      call("tomtom-discover-places", { limit: 20 })
    );
    const bad = run(
      call("tomtom-discover-places", { limit: 10 }),
      call("tomtom-discover-places", { limit: 500 })
    );
    const capped = (input: { limit: number }) => input.limit <= 100;

    expect(expectEveryToolCallWith(ok, "tomtom-discover-places", capped)).toBeUndefined();
    expect(expectEveryToolCallWith(bad, "tomtom-discover-places", capped)).toContain("call [1]");
  });

  it("fails when the tool was never called", () => {
    expect(expectEveryToolCallWith(run(), "tomtom-discover-places", () => true)).toContain(
      "never called"
    );
  });
});

describe("expectToolCallsTogether", () => {
  const cities = (inputs: readonly { where: { queries: string[] } }[]) => {
    const named = inputs.flatMap((input) => input.where.queries);
    return ["Utrecht", "Leiden"].every((city) => named.includes(city)) || "a city is missing";
  };

  it("passes when one call or several cover it", () => {
    const together = run(
      call("tomtom-discover-places", { where: { queries: ["Utrecht", "Leiden"] } })
    );
    const split = run(
      call("tomtom-discover-places", { where: { queries: ["Utrecht"] } }),
      call("tomtom-discover-places", { where: { queries: ["Leiden"] } })
    );

    expect(expectToolCallsTogether(together, "tomtom-discover-places", cities)).toBeUndefined();
    expect(expectToolCallsTogether(split, "tomtom-discover-places", cities)).toBeUndefined();
  });

  it("fails with every call's arguments when the calls fall short", () => {
    const problem = expectToolCallsTogether(
      run(call("tomtom-discover-places", { where: { queries: ["Utrecht"] } })),
      "tomtom-discover-places",
      cities
    );
    expect(problem).toContain("a city is missing");
    expect(problem).toContain('[0] {"where":{"queries":["Utrecht"]}}');
  });

  it("fails when the tool was never called", () => {
    expect(expectToolCallsTogether(run(), "tomtom-discover-places", () => true)).toContain(
      "never called"
    );
  });
});

// `expectToolCalledInOrder` has index arithmetic worth pinning.
describe("tool-call assertions", () => {
  const recorded = run(call("a"), call("b"), call("a"));

  it("expectAnyToolCalled is an OR", () => {
    expect(expectAnyToolCalled(recorded, "z", "b")).toBeUndefined();
    expect(expectAnyToolCalled(recorded, "z")).toContain("Expected one of");
  });

  it("expectNoneOfToolsCalled names the offender", () => {
    expect(expectNoneOfToolsCalled(recorded, "z")).toBeUndefined();
    expect(expectNoneOfToolsCalled(recorded, "z", "b")).toContain("Tool b was called");
  });

  it("expectToolCalledInOrder requires strictly increasing positions", () => {
    expect(expectToolCalledInOrder(recorded, "a", "b")).toBeUndefined();
    expect(expectToolCalledInOrder(recorded, "a", "b", "a")).toBeUndefined();
    expect(expectToolCalledInOrder(recorded, "b", "b")).toContain("not called after position");
  });

  it("expectToolCallCount is exact", () => {
    expect(expectToolCallCount(recorded, "a", 2)).toBeUndefined();
    expect(expectToolCallCount(recorded, "a", 1)).toContain("called 2");
  });
});

describe("expectationOnTarget", () => {
  const hasPosition = (input: { position?: unknown }) => input.position !== undefined;
  const hasQuery = (input: { query?: unknown }) => input.query !== undefined;
  const reverseGeocoding = {
    expectedTool: "tomtom-locate-place",
    expectedArgs: { "tomtom-locate-place": hasPosition, "tomtom-get-traffic": hasQuery },
    expectedArgsTogether: { "tomtom-locate-place": () => true },
    supersedes: { tool: "tomtom-reverse-geocode", expectedArgs: hasQuery },
  };

  it("keeps the scenario as written where the superseded tool is gone", () => {
    const { supersedes: _, ...written } = reverseGeocoding;
    expect(expectationOnTarget(reverseGeocoding, ["tomtom-locate-place"])).toEqual(written);
  });

  it("expects the superseded tool, with its own check, where the target still lists it", () => {
    expect(
      expectationOnTarget(reverseGeocoding, ["tomtom-locate-place", "tomtom-reverse-geocode"])
    ).toEqual({
      expectedTool: "tomtom-reverse-geocode",
      expectedArgs: { "tomtom-get-traffic": hasQuery, "tomtom-reverse-geocode": hasQuery },
      expectedArgsTogether: {},
    });
  });

  it("checks no arguments of the superseded tool when it names none", () => {
    const { expectedArgs } = expectationOnTarget(
      { ...reverseGeocoding, supersedes: { tool: "tomtom-reverse-geocode" } },
      ["tomtom-reverse-geocode"]
    );
    expect(expectedArgs).toEqual({ "tomtom-get-traffic": hasQuery });
  });
});

describe("isPoint", () => {
  it("accepts [longitude, latitude] within 0.001 degrees", () => {
    expect(isPoint([4.8994, 52.3791], 4.8994, 52.3791)).toBe(true);
    expect(isPoint([4.8999, 52.3786], 4.8994, 52.3791)).toBe(true);
  });

  it("names a swapped latitude and longitude", () => {
    expect(isPoint([52.3791, 4.8994], 4.8994, 52.3791)).toBe(
      "got [latitude, longitude] [52.3791,4.8994], not [longitude, latitude]"
    );
  });

  it("rejects a point further off, and anything that is not a pair", () => {
    expect(isPoint([4.9014, 52.3791], 4.8994, 52.3791)).toBe(
      "expected [4.8994, 52.3791], got [4.9014,52.3791]"
    );
    expect(isPoint([4.8994, 52.3791, 0], 4.8994, 52.3791)).toBe(
      "expected [4.8994, 52.3791], got [4.8994,52.3791,0]"
    );
    expect(isPoint(undefined, 4.8994, 52.3791)).toBe("expected [4.8994, 52.3791], got none");
  });
});
