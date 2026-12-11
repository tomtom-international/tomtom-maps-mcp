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

import { describe, expect, it } from "vitest";
import { matchesTask, maxTokensOf, selectTasks } from "./task-filter";

const TASKS = [{ id: "lookup-geocode" }, { id: "derive-cafes" }, { id: "derive-fuel" }];

describe("matchesTask", () => {
  it("matches an id exactly, or a prefix ending in *", () => {
    expect(matchesTask("lookup-geocode", "lookup-geocode")).toBe(true);
    expect(matchesTask("lookup", "lookup-geocode")).toBe(false);
    expect(matchesTask("derive-*", "derive-cafes")).toBe(true);
    expect(matchesTask("derive-*", "lookup-geocode")).toBe(false);
  });
});

describe("selectTasks", () => {
  it("takes every task without patterns", () => {
    expect(selectTasks(TASKS, [], "standard")).toBe(TASKS);
  });

  it("takes the tasks the patterns match, in corpus order", () => {
    expect(selectTasks(TASKS, ["derive-fuel", "lookup-*"], "standard")).toEqual([
      { id: "lookup-geocode" },
      { id: "derive-fuel" },
    ]);
  });

  it("fails on a pattern that matches nothing, naming it and the corpus", () => {
    expect(() => selectTasks(TASKS, ["derive-*", "lookup-geocod"], "demanding")).toThrow(
      "EVAL_TASK_IDS matches no demanding task: lookup-geocod"
    );
  });
});

describe("maxTokensOf", () => {
  it("is undefined when unset or empty, and the number otherwise", () => {
    expect(maxTokensOf(undefined)).toBeUndefined();
    expect(maxTokensOf("")).toBeUndefined();
    expect(maxTokensOf("2000000")).toBe(2_000_000);
  });

  it.each(["0", "-5", "1.5", "lots"])("rejects %j", (value) => {
    expect(() => maxTokensOf(value)).toThrow(/not a positive whole number/);
  });
});
