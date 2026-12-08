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
import { judgesItself } from "./reports";

describe("judgesItself", () => {
  it("compares model ids only, whichever provider serves each", () => {
    expect(judgesItself("gpt-4.1", "gpt-4.1")).toBe(true);
    expect(judgesItself("gpt-5.1", "gpt-4.1")).toBe(false);
  });

  it("is false when no judge model is known", () => {
    expect(judgesItself(undefined, undefined)).toBe(false);
    expect(judgesItself("", "")).toBe(false);
  });
});
