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
 * The phase series under measurement.
 *
 * The consolidation landed as one commit, which makes "did it work" an
 * unanswerable question: the tool collapse, server-side code execution and
 * server-held datasets all arrived together, so any number moved by all three at
 * once. These four checkouts take them apart, each adding exactly one thing to
 * the one before it:
 *
 *   phase 0 → phase 1   fewer, wider tools               (no new capability)
 *   phase 1 → phase 2   code execution over one result   (no state)
 *   phase 2 → phase 3   datasets: handles, and code across them
 *
 * Every phase is scored by the SAME corpus, judge and model, run from THIS tree
 * and pointed at each checkout in turn (`EVAL_SERVER_ROOT`). Nothing about the
 * measurement changes between phases — only which server answers.
 */

import type { EvalSurface } from "./harness/target";

export interface Phase {
  /** Artefact label: `report.<id>.json`, `runs.<id>.jsonl`. */
  id: string;
  /** Checkout, relative to the repo root. */
  root: string;
  /** Tool vocabulary — drives how scenario expectations are scored. */
  surface: EvalSurface;
}

export const PHASES: readonly Phase[] = [
  /** Before the consolidation: 13 tools, one per API endpoint, at `a9701549`. */
  { id: "phase0", root: "../tomtom-mcp-phase0", surface: "legacy" },
  /** Fewer, wider tools that take a place name, and no new capability. */
  { id: "phase1", root: "../tomtom-mcp-phase1", surface: "consolidated" },
  /** `analyse`: code over one call's own untrimmed result, with nothing held between calls. */
  { id: "phase2", root: "../tomtom-mcp-phase2", surface: "consolidated" },
  /** `dataset_id` handles, and code across several held results. */
  { id: "phase3", root: "../tomtom-mcp-phase3", surface: "consolidated" },
];
