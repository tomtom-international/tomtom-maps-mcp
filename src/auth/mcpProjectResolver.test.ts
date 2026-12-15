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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { metricsRegistry } from "../metrics/metrics";
import { metricValues } from "../metrics/metricValues";
import { InterruptedError } from "../types/types";
import { logger } from "../utils/logger";
import { mcpBundle, OTHER_PRODUCT, projectSummary } from "./authTestUtils";
import { McpProjectResolver } from "./mcpProjectResolver";

const ACCOUNT_API = "https://account.test.example";
const LIST_PROJECTS = "/project.v3.ProjectService/ListProjects";
const GET_PROJECT = "/project.v3.ProjectService/GetProject";
const TOKEN = "test-account-token";
const USER = "tenant-1:user-1";
const LIST_BODY = {
  page_size: 200,
  filter: { status: "PROJECT_STATUS_ACTIVE" },
  with_permissions: true,
};
// lru-cache reads its clock from this object, which fake timers replace rather than patch.
const lruClock = performance;

const UNAVAILABLE = {
  status: 503,
  body: {
    code: "unavailable",
    message: "project permissions temporarily unavailable",
    details: [{ type: "errdetails.v1.RequestInfo", debug: { requestId: "acct-req-123" } }],
  },
};
const FORBIDDEN = {
  status: 403,
  body: { code: "permission_denied", message: "permission denied" },
};

function timeoutError(): Error {
  const error = new Error("The operation was aborted due to timeout");
  error.name = "TimeoutError";
  return error;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface MockProject {
  id: string;
  bundles?: unknown[];
  errorStatus?: number;
  timesOut?: boolean;
  /** Whether ListProjects reports `project_can_write` for the caller; true unless set. */
  writable?: boolean;
  /** Holds the GetProject answer back, to answer out of list order. */
  delayMs?: number;
}

interface StubOptions {
  /** Error responses served to the first ListProjects calls, before any page is served */
  listErrors?: Array<{ status: number; body: unknown }>;
}

/**
 * Stubs the account API. `pages` are served in order; every page except the last carries a
 * nextPageToken, and the request body of each ListProjects/GetProject call is recorded.
 */
function listProjectsResponse(pages: MockProject[][], body: Record<string, unknown>): Response {
  const pageIndex =
    body.page_token == null ? 0 : Number(String(body.page_token).replace("page-", ""));
  const page = pages[pageIndex] ?? [];
  const hasMore = pageIndex < pages.length - 1;
  return jsonResponse({
    projects: page.map(({ id, writable }) => projectSummary(id, writable)),
    ...(hasMore && { nextPageToken: `page-${pageIndex + 1}` }),
  });
}

function getProjectResponse(projects: MockProject[], body: Record<string, unknown>): Response {
  const project = projects.find((p) => p.id === body.id);
  if (project == null) return jsonResponse({ code: "not_found" }, 404);
  if (project.errorStatus != null) return jsonResponse(FORBIDDEN.body, project.errorStatus);
  return jsonResponse({ project: { id: project.id, bundles: project.bundles } });
}

function stubAccountApi(pages: MockProject[][], options: StubOptions = {}) {
  const listErrors = [...(options.listErrors ?? [])];
  const listBodies: Array<Record<string, unknown>> = [];
  const getProjectBodies: Array<Record<string, unknown>> = [];
  const detailsInFlight = { now: 0, most: 0 };
  const allProjects = pages.flat();

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      const path = String(url).replace(ACCOUNT_API, "");
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;

      if (path === LIST_PROJECTS) {
        listBodies.push(body);
        const error = listErrors.shift();
        return error != null
          ? jsonResponse(error.body, error.status)
          : listProjectsResponse(pages, body);
      }
      if (path === GET_PROJECT) {
        getProjectBodies.push(body);
        const project = allProjects.find((p) => p.id === body.id);
        detailsInFlight.now++;
        detailsInFlight.most = Math.max(detailsInFlight.most, detailsInFlight.now);
        try {
          if (project?.delayMs != null) {
            await new Promise((resolve) => setTimeout(resolve, project.delayMs));
          }
          if (project?.timesOut === true) throw timeoutError();
          return getProjectResponse(allProjects, body);
        } finally {
          detailsInFlight.now--;
        }
      }
      return jsonResponse({ code: "not_found" }, 404);
    })
  );

  return { listBodies, getProjectBodies, detailsInFlight };
}

const NO_MCP_BUNDLE = { project: "none", reason: "no-mcp-bundle" };

describe("McpProjectResolver", () => {
  let resolver: McpProjectResolver;
  const resolve = (getAccountToken = async () => TOKEN) =>
    resolver.resolveMcpProject(USER, getAccountToken);

  beforeEach(() => {
    resolver = new McpProjectResolver({ accountApiBaseUrl: ACCOUNT_API, retryDelayMs: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns the first project whose active bundle contains the MCPServer product", async () => {
    stubAccountApi([
      [
        { id: "project-1", bundles: [mcpBundle("bundle-1", { products: [OTHER_PRODUCT] })] },
        { id: "project-2", bundles: [mcpBundle("bundle-2")] },
        { id: "project-3", bundles: [mcpBundle("bundle-3")] },
      ],
    ]);

    await expect(resolve()).resolves.toEqual({
      project: "scoped",
      mcpProject: { projectId: "project-2", bundleId: "bundle-2" },
    });
  });

  it("requests projects with with_products so bundles are populated", async () => {
    const { getProjectBodies } = stubAccountApi([
      [{ id: "project-1", bundles: [mcpBundle("bundle-1")] }],
    ]);

    await resolve();

    expect(getProjectBodies).toEqual([{ id: "project-1", with_products: true }]);
  });

  it("ignores inactive bundles even when they contain the MCPServer product", async () => {
    stubAccountApi([[{ id: "project-1", bundles: [mcpBundle("bundle-1", { isActive: false })] }]]);

    await expect(resolve()).resolves.toEqual(NO_MCP_BUNDLE);
  });

  it("finds no MCP project when no bundle contains the MCPServer product", async () => {
    stubAccountApi([
      [
        { id: "project-1", bundles: [mcpBundle("bundle-1", { products: [OTHER_PRODUCT] })] },
        { id: "project-2", bundles: [] },
      ],
    ]);

    await expect(resolve()).resolves.toEqual(NO_MCP_BUNDLE);
  });

  it("finds no MCP project when the user has no projects", async () => {
    stubAccountApi([[]]);

    await expect(resolve()).resolves.toEqual({
      project: "none",
      reason: "no-projects",
    });
  });

  it("skips a project the user cannot read, since that is a definitive answer", async () => {
    stubAccountApi([
      [
        { id: "project-1", errorStatus: 403 },
        { id: "project-2", bundles: [mcpBundle("bundle-2")] },
      ],
    ]);

    await expect(resolve()).resolves.toEqual({
      project: "scoped",
      mcpProject: { projectId: "project-2", bundleId: "bundle-2" },
    });
  });

  it("asks for one page of active projects with the caller's permissions", async () => {
    const { listBodies } = stubAccountApi([
      [{ id: "project-1", bundles: [mcpBundle("bundle-1")] }],
    ]);

    await resolve();

    expect(listBodies).toEqual([LIST_BODY]);
  });

  describe("write permission", () => {
    it("never fetches a project the user cannot write to", async () => {
      const { getProjectBodies } = stubAccountApi([
        [
          { id: "project-1", writable: false, bundles: [mcpBundle("bundle-1")] },
          { id: "project-2", bundles: [mcpBundle("bundle-2")] },
        ],
      ]);

      await expect(resolve()).resolves.toEqual({
        project: "scoped",
        mcpProject: { projectId: "project-2", bundleId: "bundle-2" },
      });
      expect(getProjectBodies.map((body) => body.id)).toEqual(["project-2"]);
    });

    it("finds no writable project when the user can write to none", async () => {
      const { getProjectBodies } = stubAccountApi([
        [{ id: "project-1", writable: false, bundles: [mcpBundle("bundle-1")] }],
      ]);

      await expect(resolve()).resolves.toEqual({ project: "none", reason: "no-writable-project" });
      expect(getProjectBodies).toEqual([]);
    });
  });

  describe("parallel project details", () => {
    const sixProjects = (bundles: Record<string, unknown[]>): MockProject[] =>
      ["p1", "p2", "p3", "p4", "p5", "p6"].map((id) => ({
        id,
        bundles: bundles[id] ?? [],
        delayMs: 1,
      }));

    it("fetches four details at a time and the next four only while nothing matched", async () => {
      const { getProjectBodies, detailsInFlight } = stubAccountApi([
        sixProjects({ p6: [mcpBundle("bundle-6")] }),
      ]);

      await expect(resolve()).resolves.toEqual({
        project: "scoped",
        mcpProject: { projectId: "p6", bundleId: "bundle-6" },
      });
      expect(getProjectBodies).toHaveLength(6);
      expect(detailsInFlight.most).toBe(4);
    });

    it("leaves the next chunk unfetched once one matches", async () => {
      const { getProjectBodies } = stubAccountApi([sixProjects({ p2: [mcpBundle("bundle-2")] })]);

      await resolve();

      expect(getProjectBodies.map((body) => body.id)).toEqual(["p1", "p2", "p3", "p4"]);
    });

    it("picks the first match in list order, not the first to answer", async () => {
      stubAccountApi([
        [
          { id: "project-1", bundles: [mcpBundle("bundle-1")], delayMs: 20 },
          { id: "project-2", bundles: [mcpBundle("bundle-2")] },
        ],
      ]);

      await expect(resolve()).resolves.toEqual({
        project: "scoped",
        mcpProject: { projectId: "project-1", bundleId: "bundle-1" },
      });
    });
  });

  describe("cache", () => {
    const ONE_PROJECT = [[{ id: "project-1", bundles: [mcpBundle("bundle-1")] }]];

    function useFakeClock() {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.spyOn(lruClock, "now").mockImplementation(() => Date.now());
    }

    it("answers a repeat lookup without the account token or the account API", async () => {
      const { listBodies } = stubAccountApi(ONE_PROJECT);
      const getAccountToken = vi.fn(async () => TOKEN);

      await resolve(getAccountToken);
      const repeat = await resolve(getAccountToken);

      expect(repeat).toMatchObject({ project: "scoped" });
      expect(getAccountToken).toHaveBeenCalledTimes(1);
      expect(listBodies).toHaveLength(1);
    });

    it("keeps each user's lookup apart", async () => {
      const { listBodies } = stubAccountApi(ONE_PROJECT);

      await resolver.resolveMcpProject("tenant-1:user-1", async () => TOKEN);
      await resolver.resolveMcpProject("tenant-1:user-2", async () => TOKEN);

      expect(listBodies).toHaveLength(2);
    });

    it("shares one lookup between concurrent calls for the same user", async () => {
      const { listBodies } = stubAccountApi(ONE_PROJECT);
      const getAccountToken = vi.fn(async () => TOKEN);

      const lookups = await Promise.all([resolve(getAccountToken), resolve(getAccountToken)]);

      expect(lookups[0]).toEqual(lookups[1]);
      expect(getAccountToken).toHaveBeenCalledTimes(1);
      expect(listBodies).toHaveLength(1);
    });

    it("keeps a scoped project for 5 minutes", async () => {
      useFakeClock();
      const { listBodies } = stubAccountApi(ONE_PROJECT);

      await resolve();
      vi.advanceTimersByTime(5 * 60_000 - 1_000);
      await resolve();
      expect(listBodies).toHaveLength(1);

      vi.advanceTimersByTime(2_000);
      await resolve();
      expect(listBodies).toHaveLength(2);
    });

    it("keeps a lookup that found no MCP project for 1 minute", async () => {
      useFakeClock();
      const { listBodies } = stubAccountApi([[]]);

      await resolve();
      vi.advanceTimersByTime(59_000);
      await resolve();
      expect(listBodies).toHaveLength(1);

      vi.advanceTimersByTime(2_000);
      await resolve();
      expect(listBodies).toHaveLength(2);
    });

    it("does not keep a failed lookup", async () => {
      const { listBodies } = stubAccountApi(ONE_PROJECT, { listErrors: [FORBIDDEN] });

      await expect(resolve()).rejects.toMatchObject({ name: "ForbiddenError" });
      await expect(resolve()).resolves.toMatchObject({ project: "scoped" });
      expect(listBodies).toHaveLength(2);
    });

    it("does not keep a lookup whose account token could not be had", async () => {
      const { listBodies } = stubAccountApi(ONE_PROJECT);
      const refused = new InterruptedError(
        "ULS took too long",
        {},
        { upstream: "uls-token-exchange" }
      );

      await expect(resolve(async () => Promise.reject(refused))).rejects.toBe(refused);
      await expect(resolve()).resolves.toMatchObject({ project: "scoped" });
      expect(listBodies).toHaveLength(1);
    });

    it("answers with no project for 1 minute once ULS refused the scope", async () => {
      useFakeClock();
      const { listBodies } = stubAccountApi(ONE_PROJECT);

      await resolve();
      resolver.rememberScopeRefused(USER);
      await expect(resolve()).resolves.toEqual({ project: "none", reason: "scope-refused" });
      vi.advanceTimersByTime(59_000);
      await expect(resolve()).resolves.toMatchObject({ reason: "scope-refused" });
      expect(listBodies).toHaveLength(1);

      vi.advanceTimersByTime(2_000);
      await expect(resolve()).resolves.toMatchObject({ project: "scoped" });
      expect(listBodies).toHaveLength(2);
    });

    it("still answers the calls waiting on a lookup when the scope is refused meanwhile", async () => {
      stubAccountApi([[{ id: "project-1", bundles: [mcpBundle("bundle-1")], delayMs: 20 }]]);

      const pending = resolve();
      resolver.rememberScopeRefused(USER);

      await expect(pending).resolves.toMatchObject({ project: "scoped" });
      await expect(resolve()).resolves.toMatchObject({ reason: "scope-refused" });
    });
  });

  describe("pagination", () => {
    it("requests a bounded page and follows nextPageToken only until a match is found", async () => {
      const { listBodies } = stubAccountApi([
        [{ id: "project-1", bundles: [mcpBundle("bundle-1", { products: [OTHER_PRODUCT] })] }],
        [{ id: "project-2", bundles: [mcpBundle("bundle-2")] }],
        [{ id: "project-3", bundles: [mcpBundle("bundle-3")] }],
      ]);

      await expect(resolve()).resolves.toEqual({
        project: "scoped",
        mcpProject: { projectId: "project-2", bundleId: "bundle-2" },
      });
      expect(listBodies).toEqual([LIST_BODY, { ...LIST_BODY, page_token: "page-1" }]);
    });

    it("continues past an empty page while a nextPageToken is present", async () => {
      const { listBodies } = stubAccountApi([
        [],
        [{ id: "project-1", bundles: [mcpBundle("bundle-1")] }],
      ]);

      await expect(resolve()).resolves.toEqual({
        project: "scoped",
        mcpProject: { projectId: "project-1", bundleId: "bundle-1" },
      });
      expect(listBodies).toHaveLength(2);
    });
  });

  describe("retry", () => {
    it("retries once when the account API reports itself unavailable", async () => {
      const { listBodies } = stubAccountApi(
        [[{ id: "project-1", bundles: [mcpBundle("bundle-1")] }]],
        {
          listErrors: [UNAVAILABLE],
        }
      );

      await expect(resolve()).resolves.toEqual({
        project: "scoped",
        mcpProject: { projectId: "project-1", bundleId: "bundle-1" },
      });
      expect(listBodies).toHaveLength(2);
    });

    it("gives up after a single retry", async () => {
      const { listBodies } = stubAccountApi(
        [[{ id: "project-1", bundles: [mcpBundle("bundle-1")] }]],
        {
          listErrors: [UNAVAILABLE, UNAVAILABLE],
        }
      );

      await expect(resolve()).rejects.toMatchObject({
        name: "UnavailableError",
        upstream: "account-api",
      });
      expect(listBodies).toHaveLength(2);
    });

    it("does not retry final errors", async () => {
      const { listBodies } = stubAccountApi(
        [[{ id: "project-1", bundles: [mcpBundle("bundle-1")] }]],
        {
          listErrors: [FORBIDDEN],
        }
      );

      await expect(resolve()).rejects.toMatchObject({
        name: "ForbiddenError",
        upstream: "account-api",
        data: { status: 403 },
      });
      expect(listBodies).toHaveLength(1);
    });

    it("does not retry an expired deadline", async () => {
      const mockFetch = vi.fn(async () => {
        throw timeoutError();
      });
      vi.stubGlobal("fetch", mockFetch);

      await expect(resolve()).rejects.toMatchObject({
        name: "InterruptedError",
        upstream: "account-api",
      });
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("indeterminate project details", () => {
    it("stops the walk when a project's detail never answers", async () => {
      const { getProjectBodies } = stubAccountApi([
        [
          { id: "project-1", timesOut: true },
          { id: "project-2", bundles: [mcpBundle("bundle-2")] },
        ],
      ]);

      await expect(resolve()).rejects.toThrow(InterruptedError);
      expect(getProjectBodies.map((body) => body.id)).toEqual(["project-1", "project-2"]);
    });

    it("stops the walk when a project's detail fails server-side", async () => {
      const { getProjectBodies } = stubAccountApi([
        [
          { id: "project-1", errorStatus: 503 },
          { id: "project-2", bundles: [mcpBundle("bundle-2")] },
        ],
      ]);

      await expect(resolve()).rejects.toMatchObject({
        name: "UnavailableError",
        upstream: "account-api",
        data: { status: 503 },
      });
      expect(getProjectBodies.filter((body) => body.id === "project-1")).toHaveLength(2);
    });

    it("stops at an indeterminate project even when a client error comes before it", async () => {
      stubAccountApi([
        [
          { id: "project-1", errorStatus: 403 },
          { id: "project-2", errorStatus: 503 },
          { id: "project-3", bundles: [mcpBundle("bundle-3")] },
        ],
      ]);

      await expect(resolve()).rejects.toMatchObject({ name: "UnavailableError" });
    });

    it("says in the log why the lookup stopped", async () => {
      const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
      stubAccountApi([
        [
          { id: "project-1", timesOut: true },
          { id: "project-2", bundles: [mcpBundle("bundle-2")] },
        ],
      ]);

      await resolve().catch(() => undefined);

      expect(warnSpy).toHaveBeenLastCalledWith(
        { projectId: "project-1" },
        "Project detail unavailable, stopping lookup rather than scoping to a later project"
      );
    });
  });

  describe("logging", () => {
    it("logs and counts each failed attempt with the account API's own request id", async () => {
      metricsRegistry.getSingleMetric("mcp_upstream_failures_total")?.reset();
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      stubAccountApi([[]], { listErrors: [UNAVAILABLE, UNAVAILABLE] });

      await resolve().catch(() => undefined);

      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          upstream: "account-api",
          errorKind: "UnavailableError",
          code: "unavailable",
          upstreamRequestId: "acct-req-123",
          willRetry: true,
        }),
        "Upstream call failed"
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ willRetry: false }),
        "Upstream call failed"
      );
      expect(await metricValues("mcp_upstream_failures_total")).toEqual([
        { labels: { upstream: "account-api", error_kind: "UnavailableError" }, value: 2 },
      ]);
    });
  });
});
