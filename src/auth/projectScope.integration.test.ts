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

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ENDPOINT_MCP } from "../constants";
import { createHttpServer, type HttpServerResult } from "../indexHttp";
import { logger } from "../utils/logger";
import {
  ciamIssuer,
  generateTestKeyPair,
  makeJwksResponse,
  mcpBundle,
  projectSummary,
  resolveUrl,
  signTestJwt,
  TEST_AUDIENCE,
  workforceIssuer,
} from "./authTestUtils";

const TEST_PORT = 3994;
const CIAM_TENANT = "test-tenant-id";
const WORKFORCE_TENANT = "workforce-tenant-id";
const ULS_TOKEN_ENDPOINT = "https://uls-mock.test.example.com/token";
const ACCOUNT_API = "https://account-mock.test.example.com";

const { privateKey, publicJwk } = await generateTestKeyPair();

type Tenant = "workforce" | "ciam";
const ISSUERS: Record<Tenant, { issuer: string; tenantId: string }> = {
  workforce: { issuer: workforceIssuer(WORKFORCE_TENANT), tenantId: WORKFORCE_TENANT },
  ciam: { issuer: ciamIssuer(CIAM_TENANT), tenantId: CIAM_TENANT },
};

type AccountApi = "has-mcp-project" | "no-projects" | "down" | "garbled";
let accountApi: AccountApi = "has-mcp-project";
/** How ULS answers a key request that carries a project scope. */
let scopedKeyAnswer: "key" | "invalid_scope" | "invalid_grant" = "key";
let apiKeyScopes: (string | null)[] = [];
let listProjectsCalls = 0;
let accountTokenExchanges = 0;
/** The status TomTom's APIs answer a tool's call with. */
let tomtomStatus = 500;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function accountApiAnswer(path: string): Response {
  if (accountApi === "down") return json({ code: "unavailable" }, 503);
  if (accountApi === "garbled") return new Response("<html>Bad gateway</html>", { status: 200 });
  if (path.endsWith("/ListProjects")) {
    listProjectsCalls++;
    return json({ projects: accountApi === "no-projects" ? [] : [projectSummary("project-1")] });
  }
  return json({ project: { id: "project-1", bundles: [mcpBundle("bundle-1")] } });
}

function apiKeyAnswer(scope: string | null): Response {
  apiKeyScopes.push(scope);
  if (scope != null && scopedKeyAnswer !== "key") {
    return json({ error: scopedKeyAnswer, error_description: "refused" }, 400);
  }
  return json({ access_token: "freemium-or-scoped-key" });
}

function stubUpstreams() {
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = resolveUrl(input);
    if (url.includes("/discovery/v2.0/keys")) return Promise.resolve(makeJwksResponse(publicJwk));
    if (url === ULS_TOKEN_ENDPOINT) {
      const params = new URLSearchParams(String(init?.body));
      if (params.get("requested_token_type")?.endsWith(":api_key")) {
        return Promise.resolve(apiKeyAnswer(params.get("scope")));
      }
      accountTokenExchanges++;
      return Promise.resolve(json({ access_token: "account-token" }));
    }
    if (url.startsWith(ACCOUNT_API)) return Promise.resolve(accountApiAnswer(url));
    if (new URL(url).hostname === "localhost") return realFetch(input, init);
    return Promise.resolve(json({}, tomtomStatus));
  });
}

/** A token for a user no earlier test has looked up, since the server caches each user's project. */
function signUserToken(tenant: Tenant, objectId: string | undefined = randomUUID()) {
  return signTestJwt(privateKey, { ...ISSUERS[tenant], objectId });
}

async function callTool(token: string): Promise<number> {
  return (await postToolCall(token)).status;
}

/** The tool call's response, its body read. */
async function postToolCall(token: string): Promise<{ status: number; body: string }> {
  const response = await fetch(`http://localhost:${TEST_PORT}/${ENDPOINT_MCP}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json,text/event-stream",
      Authorization: `Bearer ${token}`,
      Connection: "close",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "tomtom-locate-place", arguments: { query: "Amsterdam" } },
    }),
  });
  return { status: response.status, body: await response.text() };
}

function logLine(spy: { mock: { calls: unknown[][] } }, message: string) {
  return spy.mock.calls.find((call) => call[1] === message)?.[0];
}

const lookupLine = (spy: { mock: { calls: unknown[][] } }) => logLine(spy, "MCP project lookup");

const SCOPE = "urn:tomtom:my:params:project:project-1 urn:tomtom:my:params:product_bundle:bundle-1";

describe("A signed-in user's project scope", () => {
  let server: HttpServerResult;

  beforeAll(async () => {
    stubUpstreams();
    process.env.CIAM_TENANT_ID = CIAM_TENANT;
    process.env.CIAM_DOMAIN = "test";
    process.env.WORKFORCE_TENANT_ID = WORKFORCE_TENANT;
    process.env.OAUTH_AUDIENCE = TEST_AUDIENCE;
    process.env.AUTHORIZATION_SERVER_URL = "https://test-auth-server.example.com";
    process.env.ULS_TOKEN_ENDPOINT = ULS_TOKEN_ENDPOINT;
    process.env.ACCOUNT_API_BASE_URL = ACCOUNT_API;
    server = await createHttpServer({ port: TEST_PORT });
  });

  afterAll(async () => {
    await server.shutdown();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    accountApi = "has-mcp-project";
    scopedKeyAnswer = "key";
    apiKeyScopes = [];
    listProjectsCalls = 0;
    accountTokenExchanges = 0;
    tomtomStatus = 500;
    vi.restoreAllMocks();
  });

  it.each<Tenant>(["workforce", "ciam"])(
    "scopes a %s user's key to their MCP project and records it",
    async (tenant) => {
      const info = vi.spyOn(logger, "info");

      await callTool(await signUserToken(tenant));

      expect(apiKeyScopes).toEqual([SCOPE]);
      expect(lookupLine(info)).toMatchObject({ project: "scoped", projectId: "project-1" });
    }
  );

  it("tells a signed-in user TomTom refused, to upgrade their plan rather than edit a key", async () => {
    tomtomStatus = 403;

    const { body } = await postToolCall(await signUserToken("ciam"));

    expect(body).toContain("TomTom refused this request for the signed-in user's account");
    expect(body).not.toMatch(/TOMTOM_API_KEY|tomtom-api-key header/);
  });

  it("looks the project up once per user, not once per call", async () => {
    const token = await signUserToken("ciam");

    await callTool(token);
    await callTool(token);

    expect(apiKeyScopes).toEqual([SCOPE, SCOPE]);
    expect(accountTokenExchanges).toBe(1);
    expect(listProjectsCalls).toBe(1);
  });

  it("gives a user without an MCP project the freemium key and records why", async () => {
    accountApi = "no-projects";
    const info = vi.spyOn(logger, "info");

    await callTool(await signUserToken("workforce"));

    expect(apiKeyScopes).toEqual([null]);
    expect(lookupLine(info)).toMatchObject({ project: "none", reason: "no-projects" });
  });

  it("gives the freemium key without a lookup when the token names no user", async () => {
    const info = vi.spyOn(logger, "info");

    await callTool(await signTestJwt(privateKey, ISSUERS.ciam));

    expect(apiKeyScopes).toEqual([null]);
    expect(accountTokenExchanges).toBe(0);
    expect(lookupLine(info)).toMatchObject({ project: "none", reason: "no-identity" });
  });

  it("falls back to the freemium key when ULS refuses the scope, and skips the scope for a while", async () => {
    scopedKeyAnswer = "invalid_scope";
    const info = vi.spyOn(logger, "info");
    const warn = vi.spyOn(logger, "warn");
    const token = await signUserToken("ciam");

    expect(await callTool(token)).toBe(200);

    expect(apiKeyScopes).toEqual([SCOPE, null]);
    expect(
      logLine(warn, "ULS refused the MCP project scope, falling back to the freemium key")
    ).toEqual({ projectId: "project-1", bundleId: "bundle-1" });

    info.mockClear();
    await callTool(token);

    expect(apiKeyScopes).toEqual([SCOPE, null, null]);
    expect(listProjectsCalls).toBe(1);
    expect(lookupLine(info)).toMatchObject({ project: "none", reason: "scope-refused" });
  });

  it("passes on any other refusal of the scoped key, without a freemium retry", async () => {
    scopedKeyAnswer = "invalid_grant";

    expect(await callTool(await signUserToken("ciam"))).toBe(403);

    expect(apiKeyScopes).toEqual([SCOPE]);
  });

  it("gives the freemium key when the lookup failed, recording the upstream that failed", async () => {
    accountApi = "down";
    const warn = vi.spyOn(logger, "warn");

    await callTool(await signUserToken("workforce"));

    expect(apiKeyScopes).toEqual([null]);
    expect(lookupLine(warn)).toMatchObject({
      project: "lookup_failed",
      outcome: "upstream_error",
      upstream: "account-api",
      errorKind: "UnavailableError",
    });
    expect(lookupLine(warn)).not.toHaveProperty("trackingId");
  });

  it("gives the freemium key when the Account API answers with a body that is not JSON", async () => {
    accountApi = "garbled";
    const warn = vi.spyOn(logger, "warn");

    await callTool(await signUserToken("workforce"));

    expect(apiKeyScopes).toEqual([null]);
    expect(lookupLine(warn)).toMatchObject({
      project: "lookup_failed",
      upstream: "account-api",
      errorKind: "FaultError",
    });
  });
});
