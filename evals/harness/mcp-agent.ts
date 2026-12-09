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
 * The agent under test: a tool-loop agent over the MCP tool surface.
 *
 * The agent toolkit tests `createMapAgent`, which IS an agent. The MCP server is
 * not — it is a tool provider — so the eval has to supply the loop. This builds
 * one from the registry, which means the model sees exactly the descriptions,
 * schemas, and tool names a real MCP client would.
 *
 * Tools come from `TOOL_REGISTRY` in-process by default:
 *   • the surface is identical (same names, descriptions, Zod schemas — the
 *     registry is what `register.ts` feeds to `registerAppTool`);
 *   • `execute` can be swapped for a canned mock, so tool-SELECTION tests never
 *     spend API quota;
 *   • no subprocess to babysit per scenario.
 * `mode: "stdio"` takes them from a spawned server instead (`stdio-session.ts`).
 */

import {
  asSchema,
  generateText,
  type LanguageModel,
  type ModelMessage,
  stepCountIs,
  type ToolSet,
  tool,
} from "ai";
import { z } from "zod";
import { SERVER_INSTRUCTIONS } from "../../src/createServer";
import type { ToolEntry, ToolResponse } from "../../src/tools/shared/tool-entry";
import { DEFAULT_TOOLS } from "../../src/tools/tool-registry";
import type { AgentUnderTestOutput, TokenUsage, ToolCall } from "../vendor/types";
import { SPECIFIC_MOCKS } from "./mocks";
import { EVAL_TEMPERATURE } from "./model";
import type { StdioSession } from "./stdio-session";

/** Max assistant steps per turn — enough for a categories→search→analyse chain. */
export const DEFAULT_MAX_STEPS = 8;

/**
 * System prompt for the agent under test.
 *
 * Deliberately minimal: it says how to behave, never which tool to use. Tool
 * choice must come from the registry's own descriptions, so a selection failure
 * points at a description, not at a prompt that spoon-fed the answer.
 *
 * The "never fabricate" rule is load-bearing for the capability benchmark: it is
 * what lets a fabrication count mean something. Without it, a model inventing an
 * answer could be excused as unprompted behaviour.
 */
export const EVAL_SYSTEM_PROMPT = [
  "You are a geospatial assistant with access to TomTom map tools.",
  "Act, don't narrate: when a tool can answer the question, call it rather than describing what you would do.",
  "Call the tools you need, including several in sequence when one tool's output feeds the next.",
  "Never fabricate data. If the tool results do not contain what the user asked for, say so plainly and state what is missing.",
  "If a tool result says it was truncated or capped, treat the missing rows as unknown — do not extrapolate from the rows you can see.",
].join(" ");

/**
 * Whether the server's initialize `instructions` follow the system prompt, as clients such as
 * Claude pass them. `EVAL_SERVER_INSTRUCTIONS=0` leaves them out.
 */
export const WITH_SERVER_INSTRUCTIONS = process.env.EVAL_SERVER_INSTRUCTIONS !== "0";

/**
 * How the agent's tools are wired.
 *
 * - `mocked` — in-process from the registry, canned results. Selection tests:
 *   real descriptions and schemas, zero API spend.
 * - `live`   — in-process from the registry, real handlers. Fast capability runs.
 * - `stdio`  — a real `bin/tomtom-mcp.js` subprocess driven over the MCP
 *   transport, real handlers. The faithful path; requires a `session` and a
 *   built `dist/`. See `stdio-session.ts` for what it covers that the
 *   in-process modes cannot.
 */
export type ToolMode = "mocked" | "live" | "stdio";

/**
 * One turn of the agent under test.
 *
 * `AgentUnderTestOutput` — `outcome`, `toolCalls`, `usage` — comes from the
 * toolkit's `agent-eval` core types, so a run produced here is the same shape a
 * run produced there is. `messages` is the local addition: scenarios stage prior
 * turns and need the history back.
 */
export interface AgentRun extends AgentUnderTestOutput {
  toolCalls: ToolCall[];
  usage: TokenUsage;
  messages: ModelMessage[];
}

/**
 * MCP tool responses are `{ content: [{ type: "text", text }] }`. Parse the text
 * back to JSON when it is JSON so judges and assertions see structure rather
 * than a string blob.
 */
export const parseToolText = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/**
 * Runs a tool call, recording it in `calls` as failed when it throws: the AI SDK still hands the
 * model the error, so the judge, the failed-call count and `outageIn` must see the call too.
 */
export async function recordingFailure<T>(
  calls: ToolCall[],
  call: { name: string; input: unknown },
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    calls.push({ ...call, output: { error: message }, isError: true });
    throw error;
  }
}

const unwrap = (response: ToolResponse): unknown =>
  parseToolText(response.content.map((part) => part.text).join("\n"));

const cannedResult = (toolName: string): unknown => {
  const output = SPECIFIC_MOCKS[toolName];
  if (output === undefined) throw new Error(`No canned result for ${toolName} in mocks.ts.`);
  return output;
};

/**
 * Builds AI SDK tools from the registry rows.
 *
 * `mode: "mocked"` swaps each `execute` for a canned result — the model still
 * sees the real description and schema, so selection is tested faithfully while
 * nothing hits the network. `mode: "live"` runs the real handlers, which is what
 * the capability benchmark needs.
 */
export const buildTools = (mode: "mocked" | "live", calls: ToolCall[]) =>
  Object.fromEntries(
    DEFAULT_TOOLS.map((entry: ToolEntry) => [
      entry.name,
      tool({
        description: entry.description,
        inputSchema: z.object(entry.inputSchema),
        execute: async (input: unknown) => {
          if (mode === "mocked") {
            const output = cannedResult(entry.name);
            calls.push({ name: entry.name, input, output });
            return output;
          }
          const response = await recordingFailure(calls, { name: entry.name, input }, () =>
            (entry.handler as (input: unknown) => Promise<ToolResponse>)(input)
          );
          const output = unwrap(response);
          calls.push({ name: entry.name, input, output, isError: Boolean(response.isError) });
          return output;
        },
      }),
    ])
  );

/**
 * What the agent under test is given before the first message: the tools, which record each
 * call into `calls`, and the system prompt, with the server's instructions unless
 * `EVAL_SERVER_INSTRUCTIONS=0`.
 */
export function agentSetup(
  mode: ToolMode,
  session: StdioSession | undefined,
  calls: ToolCall[]
): { tools: ToolSet; system: string } {
  const systemWith = (instructions: string | undefined) =>
    [EVAL_SYSTEM_PROMPT, WITH_SERVER_INSTRUCTIONS && instructions].filter(Boolean).join("\n\n");
  if (mode !== "stdio") {
    return { tools: buildTools(mode, calls), system: systemWith(SERVER_INSTRUCTIONS) };
  }
  if (!session) {
    throw new Error(
      'mode "stdio" needs a session — open one with `openStdioSession()` and pass it in.'
    );
  }
  return { tools: session.buildTools(calls), system: systemWith(session.instructions) };
}

/** A tool as the model is offered it: its description, and its inputs as JSON Schema. */
export interface OfferedTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

/** Each tool in `tools` as the provider sends it to the model. */
export const describeTools = (tools: ToolSet): OfferedTool[] =>
  Object.entries(tools).map(([name, offered]) => ({
    name,
    description: offered.description ?? "",
    inputSchema: asSchema(offered.inputSchema).jsonSchema,
  }));

/**
 * Runs one turn of the agent under test and returns everything the assertions
 * and the judge need: the final text, every tool call with its result, the raw
 * message list, and token usage.
 */
export async function runAgent(options: {
  model: LanguageModel;
  messages: ModelMessage[];
  mode?: ToolMode;
  system?: string;
  maxSteps?: number;
  /** Required when `mode` is `"stdio"`; ignored otherwise. */
  session?: StdioSession;
  abortSignal?: AbortSignal;
}): Promise<AgentRun> {
  const { model, messages, mode = "mocked", session, abortSignal } = options;
  const calls: ToolCall[] = [];

  const setup = agentSetup(mode, session, calls);
  const tools = setup.tools;
  const system = options.system ?? setup.system;

  const result = await generateText({
    model,
    system,
    messages,
    tools,
    temperature: EVAL_TEMPERATURE,
    abortSignal,
    stopWhen: stepCountIs(options.maxSteps ?? DEFAULT_MAX_STEPS),
  });

  return {
    outcome: result.text,
    toolCalls: calls,
    messages: result.response.messages as ModelMessage[],
    // `usage` is the last step's alone; `totalUsage` sums every step of the tool loop.
    usage: {
      inputTokens: result.totalUsage.inputTokens ?? 0,
      outputTokens: result.totalUsage.outputTokens ?? 0,
    },
  };
}
