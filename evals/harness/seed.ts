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
 * Prior-turn staging, ported from the agent toolkit's
 * `testing/agent-tool-calling/src/seed.ts`.
 *
 * Instead of narrating loaded state in crafted assistant prose, these helpers
 * replay a completed turn the way it actually appears in the model's history: an
 * assistant tool-CALL message, the matching tool-RESULT message, then a short
 * summary. The agent under test then sees realistic mid-session state — a
 * result lives in a tool message, not in narrated text.
 */

import type { ModelMessage } from "ai";
import { getSharedSession } from "./session";
import { IS_STDIO, TARGET } from "./target";

/** One staged tool invocation: the call the assistant made plus what it observed. */
export interface SeededToolCall {
  tool: string;
  input: Record<string, unknown>;
  output: unknown;
}

/** Convenience constructor for a {@link SeededToolCall}. */
export const toolCall = (
  tool: string,
  input: Record<string, unknown>,
  output: unknown
): SeededToolCall => ({ tool, input, output });

/**
 * Replays a completed prior turn as message history: the user request, the
 * assistant's tool-call message, the matching tool-result message, and a short
 * natural-language summary.
 */
export const priorTurn = (
  request: string,
  calls: SeededToolCall[],
  summary: string
): ModelMessage[] => [
  { role: "user", content: request },
  {
    role: "assistant",
    content: calls.map((call, index) => ({
      type: "tool-call" as const,
      toolCallId: `seed-${index}`,
      toolName: call.tool,
      input: call.input,
    })),
  },
  {
    role: "tool",
    content: calls.map((call, index) => ({
      type: "tool-result" as const,
      toolCallId: `seed-${index}`,
      toolName: call.tool,
      output: { type: "json" as const, value: call.output as never },
    })),
  },
  { role: "assistant", content: summary },
];

/**
 * A prior turn whose tool result is REAL.
 *
 * Canned seed output is fine while the tools are mocked — nothing checks it. Over
 * the real transport, a fixture that disagrees with what the server would have
 * returned sends the agent off to re-run the seeded call, and a one-hop follow-up
 * reads as a hop-count regression the server did not cause.
 *
 * So in a transport mode the seeded call is executed for real and its true
 * output is replayed. Mocked runs keep the canned value: there is no server to
 * ask, and nothing to be inconsistent with.
 *
 * On the `legacy` surface the seed is `legacy`, the same call in the tools that
 * surface has, so its history names no tool its server lacks. A tool the target
 * does not advertise still falls back to the canned output, rather than throwing.
 */
export const liveSeed = (
  request: string,
  current: SeededToolCall,
  summary: string,
  legacy?: Omit<SeededToolCall, "output">
): (() => Promise<ModelMessage[]>) => {
  const call =
    legacy && TARGET.surface === "legacy"
      ? { ...legacy, output: { ...(current.output as object), tool: legacy.tool } }
      : current;
  return async () => {
    if (!IS_STDIO) {
      return priorTurn(request, [call], summary);
    }

    const session = await getSharedSession();
    if (!session.toolNames.includes(call.tool)) {
      return priorTurn(request, [call], summary);
    }

    const calls: Parameters<typeof session.buildTools>[0] = [];
    const tools = session.buildTools(calls);
    try {
      const output = await tools[call.tool].execute?.(call.input, {
        toolCallId: `seed-live-${call.tool}`,
        messages: [],
      });
      // A server error comes back as a result, not an exception: staging it
      // would send the agent off to retry, which the canned output avoids.
      if (calls[0]?.isError) return priorTurn(request, [call], summary);
      return priorTurn(request, [{ ...call, output }], summary);
    } catch {
      // A seed that cannot run must not fail the scenario it is only staging.
      // The canned value still describes the same situation, just less exactly.
      return priorTurn(request, [call], summary);
    }
  };
};
