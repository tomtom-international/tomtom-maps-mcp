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
 * Real-transport tool source: spawns `bin/tomtom-mcp.js` and drives it through
 * the MCP SDK client, exactly as a real client would.
 *
 * Why this exists. The in-process source in `mcp-agent.ts` reads tools straight
 * off `TOOL_REGISTRY`, which is faithful for descriptions and schemas but skips
 * the whole MCP boundary: JSON-Schema conversion of the Zod shapes, argument
 * coercion on the way in, and the `{ content: [{ type: "text", text }] }`
 * envelope on the way out: `tests/test-stdio-tools.js` drives the transport with no
 * model, and the in-process evals drive the model with no transport.
 *
 * It is opt-in (`EVAL_TRANSPORT=stdio`) because it needs a BUILT `dist/`, and a
 * stale build silently evaluates yesterday's tool surface — see the freshness
 * check below.
 */

import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type ClientOptions, Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { jsonSchema, type ToolSet, tool } from "ai";
import { isRecord } from "../../src/utils/record";
import type { ToolCall } from "../vendor/types";
import { parseToolText, recordingFailure } from "./mcp-agent";
import { type EvalTarget, TARGET } from "./target";

/** `EVAL_STRINGIFY_ARGS=1` sends the model's arguments as Claude's clients sometimes do. */
const STRINGIFY_ARGS = process.env.EVAL_STRINGIFY_ARGS === "1";

/**
 * Arguments as Claude sometimes sends them: each object argument, and each object
 * in an array argument, JSON-encoded (anthropics/claude-code#86933).
 */
const asClaudeSendsThem = (args: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(args).map(([name, value]) => [
      name,
      Array.isArray(value)
        ? value.map((item) => (isRecord(item) ? JSON.stringify(item) : item))
        : isRecord(value)
          ? JSON.stringify(value)
          : value,
    ])
  );

/** Whether the server marks a tool as the MCP app's alone, by its `_meta.ui.visibility` hint. */
const isAppOnly = (listedTool: Tool): boolean => {
  const ui = listedTool._meta?.ui;
  return isRecord(ui) && Array.isArray(ui.visibility) && ui.visibility.includes("app");
};

/** The `.ts` files under `root`'s `src/` modified after `since` (ms), relative to `root`. */
export function sourcesNewerThan(root: string, since: number): string[] {
  const sources = join(root, "src");
  return readdirSync(sources, { recursive: true, encoding: "utf-8" })
    .filter((file) => file.endsWith(".ts") && statSync(join(sources, file)).mtimeMs > since)
    .map((file) => join("src", file));
}

/**
 * Fails loudly when the target's `dist/` is missing or older than its `src/`.
 *
 * A stale bundle is the dangerous case: everything runs, and you get a clean
 * report describing a tool surface that no longer exists.
 *
 * It matters more for a baseline than for this tree, not less: a baseline
 * checkout is built once and then forgotten, so an unbuilt one would otherwise
 * fail as an opaque handshake error and an out-of-date one would silently score
 * the wrong surface. The message therefore names the checkout it is complaining
 * about, since the fix is `pnpm build` in a directory you may not be standing in.
 */
export function assertFreshBuild(target: EvalTarget): void {
  const bundle = join(target.root, "dist", "index.esm.js");
  const where = target.isBaseline ? ` in ${target.root}` : "";

  if (!existsSync(bundle)) {
    throw new Error(
      `EVAL_TRANSPORT=stdio needs a built server, but ${bundle} is missing. ` +
        `Run \`pnpm build\`${where} first.`
    );
  }

  const stale = sourcesNewerThan(target.root, statSync(bundle).mtimeMs);
  if (stale.length) {
    throw new Error(
      `dist/ is older than ${stale.length} source file(s) (e.g. ${stale[0]})${where}. ` +
        `The transport evals would score a stale tool surface — run \`pnpm build\`${where} first.`
    );
  }
}

export interface StdioSession {
  /** The tool names the server actually advertises to a non-app client. */
  readonly toolNames: readonly string[];
  /** Which checkout answered — carried into the report so a run is attributable. */
  readonly target: EvalTarget;
  /** The `instructions` the server sent on initialize, if any. */
  readonly instructions: string | undefined;
  /** AI SDK tools backed by real `callTool` round-trips. */
  buildTools(calls: ToolCall[]): ToolSet;
  /** The requests the server has sent to TomTom since it started, counted by `count-upstream.mjs`. */
  upstreamRequests(): number;
  close(): Promise<void>;
}

/**
 * Opens one MCP session against a freshly spawned server.
 *
 * The session is opened ONCE per suite rather than per task: spawning a Node
 * process and re-reading every app resource for each task would dominate the
 * wall clock and tell us nothing extra.
 *
 * `target` selects the checkout. It defaults to this working tree; pass a
 * baseline (via `EVAL_SERVER_ROOT`) to drive an older tool surface through the
 * identical client. Everything downstream — the agent loop, the corpus, the
 * judge — is unchanged, which is what makes the two reports comparable.
 *
 * `clientOptions` are the capabilities the client advertises: `APPS_CLIENT` gets the
 * tool surface an MCP Apps host such as ChatGPT or Claude gets.
 */
export async function openStdioSession(
  target: EvalTarget = TARGET,
  clientOptions: ClientOptions = {}
): Promise<StdioSession> {
  assertFreshBuild(target);

  const upstreamLog = join(mkdtempSync(join(tmpdir(), "tomtom-mcp-evals-")), "upstream.log");
  writeFileSync(upstreamLog, "");

  const client = new McpClient({ name: "tomtom-mcp-evals", version: "1.0.0" }, clientOptions);
  const transport = new StdioClientTransport({
    command: "node",
    args: [
      "--import",
      pathToFileURL(join(import.meta.dirname, "count-upstream.mjs")).href,
      join(target.root, "bin", "tomtom-mcp.js"),
    ],
    // Deliberately NOT `cwd: target.root`: the server loads its TOMTOM_API_KEY
    // from the `.env` of its working directory, and a baseline worktree has no
    // `.env` (it is untracked). Keeping this process's cwd means both servers
    // authenticate from the same file, so a credential difference can never be
    // mistaken for a capability difference.
    env: { ...process.env, EVAL_UPSTREAM_LOG: upstreamLog } as Record<string, string>,
  });
  await client.connect(transport);

  const { tools: listed } = await client.listTools();

  // App-internal tools are plumbing for the MCP app; a model must never see
  // them. Filtering here mirrors what a real client does with the visibility
  // hint — and `transport.test.ts` asserts the surface matches DEFAULT_TOOLS.
  const agentTools = listed.filter((listedTool) => !isAppOnly(listedTool));

  return {
    toolNames: agentTools.map((listedTool) => listedTool.name),
    target,
    instructions: client.getInstructions(),

    buildTools(calls: ToolCall[]): ToolSet {
      return Object.fromEntries(
        agentTools.map((listedTool) => [
          listedTool.name,
          tool({
            description: listedTool.description ?? "",
            // The server's own JSON Schema, not a re-derivation from the Zod
            // shape — that difference is precisely what this mode tests.
            inputSchema: jsonSchema(listedTool.inputSchema as never),
            execute: async (input: unknown, { abortSignal }) => {
              const args = input as Record<string, unknown>;
              const result = await recordingFailure(calls, { name: listedTool.name, input }, () =>
                client.callTool(
                  {
                    name: listedTool.name,
                    arguments: STRINGIFY_ARGS ? asClaudeSendsThem(args) : args,
                  },
                  undefined,
                  { signal: abortSignal }
                )
              );
              const output = parseToolText(
                (Array.isArray(result.content) ? result.content : [])
                  .map((part: unknown) =>
                    isRecord(part) && part.type === "text" && typeof part.text === "string"
                      ? part.text
                      : undefined
                  )
                  .filter((text) => text !== undefined)
                  .join("\n")
              );
              calls.push({
                name: listedTool.name,
                input,
                output,
                isError: Boolean(result.isError),
              });
              return output;
            },
          }),
        ])
      ) as ToolSet;
    },

    upstreamRequests: () => readFileSync(upstreamLog, "utf8").split("\n").length - 1,

    async close() {
      await client.close();
    },
  };
}
