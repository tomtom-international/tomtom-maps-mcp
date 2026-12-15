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

import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client, type ClientOptions } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ENDPOINT_HEALTH, ENDPOINT_MCP, ENDPOINT_OAUTH_PROTECTED_RESOURCE } from "./constants";
import { mintSessionId, sessionKey } from "./clientSession";
import { createHttpServer, type HttpServerResult, needsApiKey } from "./indexHttp";
import { metricsRegistry } from "./metrics/metrics";
import { RequestContextHolder } from "./requestContextHolder";
import { REQUEST_METHODS } from "./requestMetrics";
import { cannedApiResponse } from "./services/shared/cannedApiResponses";
import { type RecordedRequest, recordFetch } from "./services/shared/recordFetch";
import { AI_CLIENTS, CLIENTS_AT_NAME_LIMIT, CLIENTS_WITHOUT_VALID_NAME } from "./testClients";
import {
  API_TOOLS,
  CACHED_AFTER_FIRST_CALL,
  TOOL_CALLS_REACHING_TOMTOM,
} from "./tools/toolBaselines";
import { logger } from "./utils/logger";
import { VERSION } from "./version";

/** An app template the size of a real one: the built apps are not there under test. */
const APP_HTML = `<!DOCTYPE html><html><body>${"<div>map</div>".repeat(50_000)}</body></html>`;

vi.mock("./tools/shared/app-html-cache", () => ({ readAppHtml: async () => APP_HTML }));

/** Small delay to ensure SSE responses complete before shutdown */
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const TEST_API_KEY = "test-api-key";

interface ToolsListResponse {
  jsonrpc: string;
  id: number;
  result?: {
    tools: Array<{
      name: string;
      _meta?: { visibility?: string[]; ui?: { visibility?: string[] } };
    }>;
  };
}

interface HealthResponse {
  status: string;
  version: string;
}

function parseSSEResponse<T>(text: string): T {
  const dataLine = text.split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) {
    throw new Error(`No data line in SSE response: ${text}`);
  }
  return JSON.parse(dataLine.slice(6));
}

async function postMcpListTools({
  port,
  extraHeaders = {},
}: {
  port: number;
  extraHeaders?: Record<string, string>;
}) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json,text/event-stream",
    Connection: "close",
    "tomtom-api-key": TEST_API_KEY,
    ...extraHeaders,
  };

  return await fetch(`http://localhost:${port}/${ENDPOINT_MCP}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
}

async function postMcp(
  port: number,
  method: string,
  params: Record<string, unknown>,
  acceptEncoding: string
) {
  return await fetch(`http://localhost:${port}/${ENDPOINT_MCP}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json,text/event-stream",
      "Accept-Encoding": acceptEncoding,
      Connection: "close",
      "tomtom-api-key": TEST_API_KEY,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

async function listTools(port: number): Promise<ToolsListResponse> {
  const response = await postMcpListTools({ port });
  return parseSSEResponse(await response.text());
}

async function getHealth(port: number): Promise<HealthResponse> {
  const response = await fetch(`http://localhost:${port}/${ENDPOINT_HEALTH}`);
  return response.json();
}

/** Sorted tool names, excluding app-internal tools (those with visibility: ["app"]) */
function publicToolNames(result: ToolsListResponse): string[] {
  expect(result.result?.tools).toBeDefined();
  return result
    .result!.tools.filter(
      (tool) =>
        !tool._meta?.visibility?.includes("app") && !tool._meta?.ui?.visibility?.includes("app")
    )
    .map((tool) => tool.name)
    .sort();
}

/** Connects the SDK's own client, which keeps the Mcp-Session-Id as every Streamable HTTP client must. */
async function connectClient(port: number, name: string, options: ClientOptions = {}, query = "") {
  const client = new Client({ name, version: "1.0.0" }, options);
  const transport = new StreamableHTTPClientTransport(
    new URL(`http://localhost:${port}/${ENDPOINT_MCP}${query}`),
    { requestInit: { headers: { "tomtom-api-key": TEST_API_KEY } } }
  );
  await client.connect(transport);
  const { tools } = await client.listTools();
  const sessionId = transport.sessionId;
  await client.close();
  return { tools, sessionId };
}

const MAP_TOOLS = ["tomtom-data-viz", "tomtom-dynamic-map"];
const toolNames = (tools: Tool[]) => tools.map((tool) => tool.name);
const withShowUi = (tools: Tool[]) =>
  toolNames(tools.filter((tool) => tool.inputSchema.properties?.show_ui));

// As ChatGPT sends it on tool calls that carry no Mcp-Session-Id, seen in prod gateway logs
const CHATGPT_USER_AGENT = "openai-mcp/1.0.0";

const sessionPrefix = (apps: string, client: string) =>
  new RegExp(`^${apps}\\.${Buffer.from(client).toString("base64url")}\\.`);

function requestCompletedLines(): Record<string, unknown>[] {
  const lines: Record<string, unknown>[] = [];
  vi.spyOn(logger, "info").mockImplementation((fields, message?: string) => {
    if (message === "Request completed")
      lines.push({ ...RequestContextHolder.current(), ...(fields as object) });
  });
  return lines;
}

describe("HTTP Server Integration", () => {
  let serverResult: HttpServerResult;
  const TEST_PORT = 3998;

  beforeAll(async () => {
    serverResult = await createHttpServer({ port: TEST_PORT });
  });

  afterAll(async () => {
    // Small delay to ensure SSE responses complete before shutdown
    await delay(50);
    await serverResult.shutdown();
  });

  // Small delay between tests to prevent SSE stream overlap issues
  beforeEach(async () => {
    await delay(100);
  });

  it("health endpoint reports status and version", async () => {
    const health = await getHealth(TEST_PORT);

    expect(health.status).toBe("ok");
    expect(health.version).toBeTruthy();
  });

  it("keeps the metrics off the public port", async () => {
    const response = await fetch(`http://localhost:${TEST_PORT}/metrics`);

    expect(response.status).toBe(404);
  });

  it("serves a non-empty tool list", async () => {
    expect(publicToolNames(await listTools(TEST_PORT)).length).toBeGreaterThan(0);
  });

  it("gives a client that advertises MCP Apps every tool and a session naming it", async () => {
    const { tools, sessionId } = await connectClient(TEST_PORT, "claude-ai", {
      capabilities: { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } },
    });

    expect(sessionId).toMatch(sessionPrefix("apps", "claude-ai"));
    expect(toolNames(tools)).toEqual(expect.arrayContaining(MAP_TOOLS));
    expect(withShowUi(tools)).toContain("tomtom-plan-route");
  });

  it("gives an unknown client without the extension every tool and a session naming it", async () => {
    const { tools, sessionId } = await connectClient(TEST_PORT, "mcp");

    expect(sessionId).toMatch(sessionPrefix("unknown", "mcp"));
    expect(toolNames(tools)).toEqual(expect.arrayContaining(MAP_TOOLS));
  });

  it("keeps a known text-only client's tool list text-only through its session", async () => {
    const { tools, sessionId } = await connectClient(TEST_PORT, "claude-code");

    expect(sessionId).toMatch(sessionPrefix("text-only", "claude-code"));
    expect(toolNames(tools)).toContain("tomtom-plan-route");
    expect(toolNames(tools).filter((name) => MAP_TOOLS.includes(name))).toEqual([]);
    expect(withShowUi(tools)).toEqual([]);
  });

  it("hides the app parts from any client that asks with ?apps=false, and its session keeps that choice", async () => {
    const { tools, sessionId } = await connectClient(TEST_PORT, "mcp", {}, "?apps=false");

    expect(sessionId).toMatch(sessionPrefix("text-only", "mcp"));
    expect(toolNames(tools)).toContain("tomtom-plan-route");
    expect(toolNames(tools).filter((name) => MAP_TOOLS.includes(name))).toEqual([]);
    expect(withShowUi(tools)).toEqual([]);
  });

  it("gives a known text-only client every tool when it asks with ?apps=true", async () => {
    const { tools, sessionId } = await connectClient(TEST_PORT, "claude-code", {}, "?apps=true");

    expect(sessionId).toMatch(sessionPrefix("apps", "claude-code"));
    expect(toolNames(tools)).toEqual(expect.arrayContaining(MAP_TOOLS));
    expect(withShowUi(tools)).toContain("tomtom-plan-route");
  });

  it("answers DELETE on the MCP endpoint with 405, as it keeps no session to end", async () => {
    const response = await fetch(`http://localhost:${TEST_PORT}/${ENDPOINT_MCP}`, {
      method: "DELETE",
    });
    expect(response.status).toBe(405);
  });

  it("returns a fresh tracking id on every response, for triage", async () => {
    const first = await postMcpListTools({ port: TEST_PORT });
    const second = await postMcpListTools({ port: TEST_PORT });

    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    expect(first.headers.get("tracking-id")).toMatch(uuid);
    expect(second.headers.get("tracking-id")).not.toBe(first.headers.get("tracking-id"));
  });

  it("adopts the gateway's Tracking-Id, so its rows and our log lines share one id", async () => {
    const response = await postMcpListTools({
      port: TEST_PORT,
      extraHeaders: { "Tracking-Id": "c65832be-3d4f-9840-b09f-8987713eb109" },
    });

    expect(response.headers.get("tracking-id")).toBe("c65832be-3d4f-9840-b09f-8987713eb109");
  });

  it("returns TomTom-Upstream-Metadata response header with base64-encoded auth type for api key", async () => {
    const response = await postMcpListTools({
      port: TEST_PORT,
      extraHeaders: { "User-Agent": CHATGPT_USER_AGENT },
    });
    const header = response.headers.get("tomtom-upstream-metadata");
    expect(header).toBeDefined();
    const decoded = JSON.parse(Buffer.from(header!, "base64").toString());
    expect(decoded).toEqual({ auth_method: "tomtom-api-key", client: CHATGPT_USER_AGENT });
  });

  it("names the client in TomTom-Upstream-Metadata on the initialize response itself", async () => {
    const response = await postMcp(
      TEST_PORT,
      "initialize",
      {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "openai-mcp (Codex)", version: "1.0.0" },
      },
      "identity"
    );
    await response.text();

    const header = response.headers.get("tomtom-upstream-metadata");
    const decoded = JSON.parse(Buffer.from(header!, "base64").toString());
    expect(decoded).toEqual({ auth_method: "tomtom-api-key", client: "openai-mcp (Codex)" });
    expect(response.headers.get("mcp-session-id")).toMatch(
      sessionPrefix("unknown", "openai-mcp (Codex)")
    );
  });

  it("names the client in TomTom-Upstream-Metadata on a request that carries its session", async () => {
    const { sessionId } = await connectClient(TEST_PORT, "claude-code");

    const response = await postMcpListTools({
      port: TEST_PORT,
      extraHeaders: { "mcp-session-id": sessionId! },
    });
    const header = response.headers.get("tomtom-upstream-metadata");
    const decoded = JSON.parse(Buffer.from(header!, "base64").toString());
    expect(decoded).toEqual({ auth_method: "tomtom-api-key", client: "claude-code" });
  });

  it("logs each MCP request once it is answered, with who sent it and how", async () => {
    const lines = requestCompletedLines();

    await connectClient(TEST_PORT, "claude-code");

    await vi.waitFor(() =>
      expect(lines).toContainEqual(
        expect.objectContaining({
          path: `/${ENDPOINT_MCP}`,
          method: "initialize",
          status: 200,
          durationMs: expect.any(Number),
          client: "claude-code",
          clientVersion: "1.0.0",
          apps: "text-only",
          appsChosen: false,
          auth: "tomtom-api-key",
        })
      )
    );
    expect(logger.info).not.toHaveBeenCalledWith(expect.anything(), "Client initialized");
    vi.mocked(logger.info).mockRestore();
  });

  it("names the client its session carries on every later request", async () => {
    const { sessionId } = await connectClient(TEST_PORT, "claude-code", {}, "?apps=false");
    const lines = requestCompletedLines();

    const response = await postMcpListTools({
      port: TEST_PORT,
      extraHeaders: { "mcp-session-id": sessionId! },
    });
    await response.text();

    await vi.waitFor(() =>
      expect(lines).toContainEqual(
        expect.objectContaining({
          method: "tools/list",
          client: "claude-code",
          apps: "text-only",
          appsChosen: false,
        })
      )
    );
    vi.mocked(logger.info).mockRestore();
  });

  it("counts every request it serves under a method from the closed set, a health probe never", async () => {
    const counted = metricsRegistry.getSingleMetric("mcp_requests_total");
    counted?.reset();

    await connectClient(TEST_PORT, "claude-code");
    await (
      await fetch(`http://localhost:${TEST_PORT}/${ENDPOINT_OAUTH_PROTECTED_RESOURCE}`)
    ).text();
    await getHealth(TEST_PORT);

    await vi.waitFor(async () => {
      const methods = ((await counted?.get())?.values ?? []).map(({ labels }) => labels.method);
      expect(methods).toEqual(
        expect.arrayContaining([
          "initialize",
          "notifications/initialized",
          "tools/list",
          "protected_resource",
        ])
      );
      expect(methods.every((method) => REQUEST_METHODS.includes(String(method)))).toBe(true);
      expect(methods).not.toContain("other");
    });
  });

  it("logs a request for the OAuth metadata, but not a health probe", async () => {
    const info = vi.spyOn(logger, "info");

    await (
      await fetch(`http://localhost:${TEST_PORT}/${ENDPOINT_OAUTH_PROTECTED_RESOURCE}`)
    ).text();
    await getHealth(TEST_PORT);

    await vi.waitFor(() =>
      expect(info).toHaveBeenCalledWith(
        {
          path: `/${ENDPOINT_OAUTH_PROTECTED_RESOURCE}`,
          status: 200,
          durationMs: expect.any(Number),
        },
        "Request completed"
      )
    );
    expect(info).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: `/${ENDPOINT_HEALTH}` }),
      "Request completed"
    );
    info.mockRestore();
  });

  it("warns that the tomtom-maps-backend header is ignored", async () => {
    const warn = vi.spyOn(logger, "warn");

    const response = await postMcpListTools({
      port: TEST_PORT,
      extraHeaders: { "tomtom-maps-backend": "tomtom-maps" },
    });
    await response.text();

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ "tomtom-maps-backend": "tomtom-maps" }),
      "The tomtom-maps-backend header is no longer read; all tools use the TomTom Orbis Maps APIs"
    );
    warn.mockRestore();
  });

  describe("compression", () => {
    const APP_URI = "ui://tomtom-map/places-and-routes/app.html";

    it("gzips app templates for a client that accepts gzip", async () => {
      const response = await postMcp(TEST_PORT, "resources/read", { uri: APP_URI }, "gzip");

      expect(response.headers.get("content-encoding")).toBe("gzip");
      expect(response.headers.get("content-type")).toContain("application/json");
      const body = (await response.json()) as { result: { contents: Array<{ text: string }> } };
      expect(body.result.contents[0].text).toBe(APP_HTML);
    });

    it("sends app templates uncompressed to a client that does not accept gzip", async () => {
      const response = await postMcp(TEST_PORT, "resources/read", { uri: APP_URI }, "identity");
      await response.text();

      expect(response.headers.get("content-encoding")).toBeNull();
    });

    it("never compresses other methods, whose results can hold secrets", async () => {
      const response = await postMcp(TEST_PORT, "tools/list", {}, "gzip");
      await response.text();

      expect(response.headers.get("content-encoding")).toBeNull();
    });
  });
});

describe("a request's log lines, with the server's session secret set", () => {
  const PORT = 3992;
  let serverResult: HttpServerResult;

  beforeAll(async () => {
    vi.stubEnv("SESSION_HASH_SECRET", "server-secret");
    serverResult = await createHttpServer({ port: PORT });
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await serverResult.shutdown();
    vi.unstubAllEnvs();
  });

  async function loggedContexts(extraHeaders: Record<string, string>): Promise<unknown[]> {
    const contexts: unknown[] = [];
    const info = vi.spyOn(logger, "info").mockImplementation((_fields, message?: string) => {
      if (message === "Request completed") contexts.push(RequestContextHolder.current());
    });
    await (await postMcpListTools({ port: PORT, extraHeaders })).text();
    await vi.waitFor(() =>
      expect(info).toHaveBeenCalledWith(expect.anything(), "Request completed")
    );
    return contexts;
  }

  it("carry the tracking id, the keyed Mcp-Session-Id and the client it names", async () => {
    const sessionId = mintSessionId({ apps: "apps", clientName: "claude-ai" });

    expect(
      await loggedContexts({
        "Tracking-Id": "0b7e3f52-6a1d-4c9e-9f3a-2d5b8c7e1a40",
        "Mcp-Session-Id": sessionId,
        "User-Agent": "Claude-User",
      })
    ).toContainEqual({
      trackingId: "0b7e3f52-6a1d-4c9e-9f3a-2d5b8c7e1a40",
      session: sessionKey(sessionId, "server-secret"),
      client: "claude-ai",
      user_agent: "Claude-User",
    });
  });

  it("carry the keyed x-openai-session of a ChatGPT call, which sends no Mcp-Session-Id", async () => {
    const contexts = await loggedContexts({
      "User-Agent": CHATGPT_USER_AGENT,
      "x-openai-session": "conversation-123",
    });

    expect(contexts).toContainEqual(
      expect.objectContaining({ session: sessionKey("conversation-123", "server-secret") })
    );
  });
});

describe("every TomTom call over HTTP names the client in its user agent", () => {
  const PORT = 3997;
  let server: HttpServerResult;

  beforeAll(async () => {
    server = await createHttpServer({ port: PORT });
  });

  afterAll(async () => {
    await server.shutdown();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function callToolOverHttp(clientName: string, tool: string, args: Record<string, unknown>) {
    // Without MCP Apps a known text-only client like claude-code gets no map tools
    const client = new Client(
      { name: clientName, version: "1.0.0" },
      { capabilities: { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } } }
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://localhost:${PORT}/${ENDPOINT_MCP}`), {
        requestInit: { headers: { "tomtom-api-key": TEST_API_KEY } },
      })
    );
    const result = await client.callTool({ name: tool, arguments: args });
    await client.close();
    return result;
  }

  async function callToolWithSessionId(
    sessionId: string | undefined,
    tool: string,
    args: Record<string, unknown>
  ) {
    const response = await fetch(`http://localhost:${PORT}/${ENDPOINT_MCP}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json,text/event-stream",
        "User-Agent": CHATGPT_USER_AGENT,
        "tomtom-api-key": TEST_API_KEY,
        ...(sessionId !== undefined && { "mcp-session-id": sessionId }),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: tool, arguments: args },
      }),
    });
    await response.text();
  }

  function expectUserAgents(requests: RecordedRequest[], tool: string, userAgentToken: string) {
    if (!CACHED_AFTER_FIRST_CALL.has(tool)) expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.headers.get("tomtom-user-agent")).toBe(
        `TomTomMCPSDKHttp/${VERSION} ${userAgentToken}`
      );
    }
  }

  describe.each([...AI_CLIENTS, ...CLIENTS_WITHOUT_VALID_NAME, ...CLIENTS_AT_NAME_LIMIT])(
    "client $name",
    ({ name, userAgentToken }) => {
      it.each(TOOL_CALLS_REACHING_TOMTOM)("%s", async (tool, args) => {
        const requests = recordFetch(cannedApiResponse);
        await callToolOverHttp(name, tool, args);
        expectUserAgents(requests, tool, userAgentToken);
      });
    }
  );

  it("tells a client whose tomtom-api-key TomTom rejects to check that header", async () => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) =>
      new URL(input instanceof Request ? input.url : input.toString()).hostname === "localhost"
        ? realFetch(input, init)
        : Promise.resolve(new Response("{}", { status: 401 }))
    );

    const result = await callToolOverHttp("claude-code", "tomtom-locate-place", {
      query: "Amsterdam",
    });

    const [content] = result.content as { text: string }[];
    expect(result.isError).toBe(true);
    expect(content.text).toContain("check the request's tomtom-api-key header");
  });

  it.each([...AI_CLIENTS, ...CLIENTS_WITHOUT_VALID_NAME, ...CLIENTS_AT_NAME_LIMIT])(
    "names client $name in the MCP App user agent of tomtom-get-app-config",
    async ({ name, userAgentToken }) => {
      const result = await callToolOverHttp(name, "tomtom-get-app-config", {});

      const [content] = result.content as { text: string }[];
      expect(JSON.parse(content.text)).toEqual({
        userAgent: `TomTomMCPAPPHttp/${VERSION} ${userAgentToken}`,
      });
    }
  );

  describe("a request without a session id", () => {
    it.each(TOOL_CALLS_REACHING_TOMTOM)(
      "%s names the client by its User-Agent",
      async (tool, args) => {
        const requests = recordFetch(cannedApiResponse);
        await callToolWithSessionId(undefined, tool, args);
        expectUserAgents(requests, tool, encodeURIComponent(CHATGPT_USER_AGENT));
      }
    );
  });

  describe("a request with a session id this server never minted", () => {
    it.each(TOOL_CALLS_REACHING_TOMTOM)("%s names no client", async (tool, args) => {
      const requests = recordFetch(cannedApiResponse);
      await callToolWithSessionId("not-a-session", tool, args);
      expectUserAgents(requests, tool, "unknown");
    });
  });

  it("keeps the clients of sessions calling at once apart", async () => {
    const requests = recordFetch(cannedApiResponse);

    await Promise.all(
      AI_CLIENTS.map(({ name }) =>
        callToolOverHttp(name, "tomtom-plan-route", API_TOOLS["tomtom-plan-route"])
      )
    );

    const userAgentTokens = requests.map(
      (request) => request.headers.get("tomtom-user-agent")?.split(" ")[1]
    );
    expect(userAgentTokens.sort()).toEqual(
      AI_CLIENTS.map(({ userAgentToken }) => userAgentToken).sort()
    );
  });
});

describe("every hop of an HTTP session names the same client", () => {
  const PORT = 3996;
  let server: HttpServerResult;

  beforeAll(async () => {
    server = await createHttpServer({ port: PORT });
  });

  afterAll(async () => {
    await server.shutdown();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function postMcpInSession(
    sessionId: string | undefined,
    method: string,
    params: Record<string, unknown>
  ) {
    const response = await fetch(`http://localhost:${PORT}/${ENDPOINT_MCP}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json,text/event-stream",
        "User-Agent": CHATGPT_USER_AGENT,
        "tomtom-api-key": TEST_API_KEY,
        ...(sessionId !== undefined && { "mcp-session-id": sessionId }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return { response, body: await response.text() };
  }

  const clientInUpstreamMetadata = (response: Response): string =>
    JSON.parse(
      Buffer.from(response.headers.get("tomtom-upstream-metadata") ?? "", "base64").toString()
    ).client;

  const clientInUserAgent = (userAgent: string | null | undefined): string =>
    decodeURIComponent(userAgent?.split(" ")[1] ?? "");

  it.each([...AI_CLIENTS, ...CLIENTS_WITHOUT_VALID_NAME, ...CLIENTS_AT_NAME_LIMIT])(
    "client $name",
    async ({ name, userAgentToken }) => {
      const requests = recordFetch(cannedApiResponse);

      const initialize = await postMcpInSession(undefined, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } },
        clientInfo: { name, version: "1.0.0" },
      });
      const sessionId = initialize.response.headers.get("mcp-session-id") ?? undefined;
      const routing = await postMcpInSession(sessionId, "tools/call", {
        name: "tomtom-plan-route",
        arguments: API_TOOLS["tomtom-plan-route"],
      });
      const appConfig = await postMcpInSession(sessionId, "tools/call", {
        name: "tomtom-get-app-config",
        arguments: {},
      });
      const { result } = parseSSEResponse<{ result: { content: { text: string }[] } }>(
        appConfig.body
      );

      const clientPerHop = {
        initialize: clientInUpstreamMetadata(initialize.response),
        toolCall: clientInUpstreamMetadata(routing.response),
        serverToTomTom: clientInUserAgent(requests[0]?.headers.get("tomtom-user-agent")),
        appToTomTom: clientInUserAgent(JSON.parse(result.content[0].text).userAgent),
      };
      const cleanedName = decodeURIComponent(userAgentToken);
      expect(clientPerHop).toEqual({
        initialize: cleanedName,
        toolCall: cleanedName,
        serverToTomTom: cleanedName,
        appToTomTom: cleanedName,
      });
    }
  );

  it("names a client that never sends its session id by its User-Agent on every hop", async () => {
    const requests = recordFetch(cannedApiResponse);

    const routing = await postMcpInSession(undefined, "tools/call", {
      name: "tomtom-plan-route",
      arguments: API_TOOLS["tomtom-plan-route"],
    });
    const appConfig = await postMcpInSession(undefined, "tools/call", {
      name: "tomtom-get-app-config",
      arguments: {},
    });
    const { result } = parseSSEResponse<{ result: { content: { text: string }[] } }>(
      appConfig.body
    );

    expect({
      toolCall: clientInUpstreamMetadata(routing.response),
      serverToTomTom: clientInUserAgent(requests[0]?.headers.get("tomtom-user-agent")),
      appToTomTom: clientInUserAgent(JSON.parse(result.content[0].text).userAgent),
    }).toEqual({
      toolCall: CHATGPT_USER_AGENT,
      serverToTomTom: CHATGPT_USER_AGENT,
      appToTomTom: CHATGPT_USER_AGENT,
    });
  });
});

describe("cross-origin access", () => {
  const PORT = 3990;
  const ALLOWED_ORIGIN = "https://inspector.example.com";
  let serverResult: HttpServerResult | undefined;

  afterEach(async () => {
    await serverResult?.shutdown();
    serverResult = undefined;
  });

  async function allowedOriginFor(origin: string): Promise<string | null> {
    const response = await fetch(`http://localhost:${PORT}/${ENDPOINT_MCP}`, {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "POST", Connection: "close" },
    });
    return response.headers.get("access-control-allow-origin");
  }

  it("allows no origin when ALLOWED_ORIGINS is unset", async () => {
    serverResult = await createHttpServer({ port: PORT, allowedOrigins: undefined });
    expect(await allowedOriginFor(ALLOWED_ORIGIN)).toBeNull();
  });

  it("allows only the origins ALLOWED_ORIGINS lists", async () => {
    serverResult = await createHttpServer({
      port: PORT,
      allowedOrigins: `https://other.example.com,${ALLOWED_ORIGIN}`,
    });
    expect(await allowedOriginFor(ALLOWED_ORIGIN)).toBe(ALLOWED_ORIGIN);
    expect(await allowedOriginFor("https://attacker.example.com")).toBeNull();
  });

  it("ignores spaces around the origins ALLOWED_ORIGINS lists", async () => {
    serverResult = await createHttpServer({
      port: PORT,
      allowedOrigins: `https://other.example.com, ${ALLOWED_ORIGIN} `,
    });
    expect(await allowedOriginFor(ALLOWED_ORIGIN)).toBe(ALLOWED_ORIGIN);
  });

  it("allows any origin for ALLOWED_ORIGINS=* and warns that it does", async () => {
    const warn = vi.spyOn(logger, "warn");
    serverResult = await createHttpServer({ port: PORT, allowedOrigins: "*" });

    expect(await allowedOriginFor("https://attacker.example.com")).toBe("*");
    expect(warn).toHaveBeenCalledWith(
      "ALLOWED_ORIGINS=* lets any website call this server from its visitors' browsers; list the origins that need access instead"
    );
    warn.mockRestore();
  });
});

describe("needsApiKey", () => {
  it("is false for methods that never call the TomTom API, and notifications", () => {
    for (const method of ["initialize", "tools/list", "resources/list", "resources/read", "ping"]) {
      expect(needsApiKey({ jsonrpc: "2.0", id: 1, method })).toBe(false);
    }
    expect(needsApiKey({ jsonrpc: "2.0", method: "notifications/initialized" })).toBe(false);
  });

  it("is true for a tool call and any method it does not know", () => {
    expect(needsApiKey({ jsonrpc: "2.0", id: 1, method: "tools/call" })).toBe(true);
    expect(needsApiKey({ jsonrpc: "2.0", id: 1, method: "completion/complete" })).toBe(true);
  });

  it("is true for a batch with one message that needs it, a response or an empty body", () => {
    expect(
      needsApiKey([
        { jsonrpc: "2.0", id: 1, method: "tools/list" },
        { jsonrpc: "2.0", id: 2, method: "tools/call" },
      ])
    ).toBe(true);
    expect(needsApiKey({ jsonrpc: "2.0", id: 1, result: {} })).toBe(true);
    expect(needsApiKey([])).toBe(true);
    expect(needsApiKey(undefined)).toBe(true);
  });
});
