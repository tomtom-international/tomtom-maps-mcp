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
 * Which tasks a capability run takes, and how much it may spend: `EVAL_TASK_IDS` and
 * `EVAL_MAX_TOKENS`, read and checked before the first task runs.
 */

/** Whether a task id matches an `EVAL_TASK_IDS` pattern, where a trailing `*` matches a prefix. */
export const matchesTask = (pattern: string, id: string): boolean =>
  pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern;

/**
 * The tasks the patterns match, in corpus order; every task without patterns. Throws on a
 * pattern that matches no task, which is a typo rather than a subset.
 */
export function selectTasks<Task extends { id: string }>(
  tasks: readonly Task[],
  patterns: readonly string[],
  corpus: string
): readonly Task[] {
  if (!patterns.length) return tasks;
  const unmatched = patterns.filter((pattern) => !tasks.some(({ id }) => matchesTask(pattern, id)));
  if (unmatched.length) {
    throw new Error(`EVAL_TASK_IDS matches no ${corpus} task: ${unmatched.join(", ")}`);
  }
  return tasks.filter(({ id }) => patterns.some((pattern) => matchesTask(pattern, id)));
}

/** `EVAL_MAX_TOKENS` as a positive whole number of tokens, undefined when unset or empty. */
export function maxTokensOf(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const tokens = Number(value);
  if (!(Number.isInteger(tokens) && tokens > 0)) {
    throw new Error(`EVAL_MAX_TOKENS="${value}" is not a positive whole number of tokens.`);
  }
  return tokens;
}
