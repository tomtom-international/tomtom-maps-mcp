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

import { setTimeout as sleep } from "node:timers/promises";
import { LRUCache } from "lru-cache";
import { upstreamFailuresTotal } from "../metrics/metrics";
import { ErrorWithData, FaultError, UnavailableError } from "../types/types";
import { kindForStatus } from "../utils/apiErrorHandler";
import { chunks } from "../utils/chunks";
import { fetch, readJson } from "../utils/http";
import { logger } from "../utils/logger";

/** Product code marking a bundle as MCP-enabled (bundle type is BUNDLE_TYPE_GENERIC either way) */
const MCP_PRODUCT_CODE = "MCPServer";

const LIST_PROJECTS_PATH = "/project.v3.ProjectService/ListProjects";
const GET_PROJECT_PATH = "/project.v3.ProjectService/GetProject";

/** The largest page project.v3 ListProjects serves; its permissions come in one batched OpenFGA call. */
const PROJECTS_PAGE_SIZE = 200;
/** GetProject calls in flight at once while looking for the MCP bundle. */
const PROJECT_DETAIL_CONCURRENCY = 4;
/** ULS refuses a key scoped to a project the user cannot write to, so only those are looked at. */
const WRITE_PERMISSION = "can_write";
const DEFAULT_RETRY_DELAY_MS = 200;

const LOOKUP_CACHE_MAX_USERS = 10_000;
const SCOPED_LOOKUP_TTL_MS = 5 * 60_000;
/** Shorter, so a bundle attached to a project, or a scope ULS now accepts, shows up sooner. */
const NONE_LOOKUP_TTL_MS = 60_000;

export interface McpProjectResolverConfig {
  /** Base URL for account/project endpoints (e.g. https://account.cx.tomtom.com) */
  accountApiBaseUrl: string;
  /** Delay before the single retry of a request the account API reported as transiently unavailable */
  retryDelayMs?: number;
}

export interface McpProject {
  projectId: string;
  bundleId: string;
}

export type McpProjectLookup =
  | { project: "scoped"; mcpProject: McpProject }
  | {
      project: "none";
      reason: "no-projects" | "no-writable-project" | "no-mcp-bundle" | "scope-refused";
    };

/** Exchanges the user's token for an Account API token, called only when the lookup is not cached. */
type AccountTokenSource = () => Promise<string>;

interface ProjectSummary {
  id: string;
  name?: string;
  /** Keyed by ReBAC relation, such as `can_write`. */
  permissions?: Record<string, boolean>;
}

interface ProjectsPage {
  projects?: ProjectSummary[];
  nextPageToken?: string;
}

interface BundleProduct {
  info?: {
    code?: string;
    name?: string;
  };
}

type BundleType =
  | "BUNDLE_TYPE_UNSPECIFIED"
  | "BUNDLE_TYPE_GENERIC"
  | "BUNDLE_TYPE_SDK"
  | "BUNDLE_TYPE_FEATURE";

type BundleStatus = "BUNDLE_STATUS_UNSPECIFIED" | "BUNDLE_STATUS_ACTIVE" | "BUNDLE_STATUS_INACTIVE";

interface Bundle {
  id: string;
  name?: string;
  type?: BundleType;
  /** Whether the bundle is currently active; only active bundles are treated as a match. */
  isActive?: boolean;
  status?: BundleStatus;
  products?: BundleProduct[];
}

interface ProjectDetail {
  id: string;
  bundles?: Bundle[];
}

interface ConnectError {
  code?: string;
  message?: string;
  details?: Array<{ type?: string; debug?: { requestId?: string } }>;
}

type Attempt<T> =
  | { ok: true; value: T }
  | { ok: false; retryable: boolean; indeterminate: boolean; error: ErrorWithData };

type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; indeterminate: boolean; error: ErrorWithData };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function upstreamRequestId(error: ConnectError | null): string | undefined {
  return error?.details?.find((detail) => detail.debug?.requestId != null)?.debug?.requestId;
}

/**
 * Finds the user's project whose bundle contains the MCP Server product, using
 * the account gateway (Connect-go protocol):
 * 1. ListProjects, page by page, of active projects with the caller's permissions; summaries carry no bundles
 * 2. GetProject with with_products, for the projects the user can write to: populates project.bundles[].products
 *
 * The first writable project (in ListProjects order) with an active MCP-enabled bundle wins,
 * so later pages are only fetched while no match has been found.
 */
export class McpProjectResolver {
  private readonly accountApiBaseUrl: string;
  private readonly retryDelayMs: number;
  // Per instance, so each replica sees a bundle change within its own TTL; a shared cache would make them agree.
  private readonly lookups: LRUCache<string, McpProjectLookup, AccountTokenSource>;

  constructor(config: McpProjectResolverConfig) {
    this.accountApiBaseUrl = config.accountApiBaseUrl;
    this.retryDelayMs = config.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    this.lookups = new LRUCache({
      max: LOOKUP_CACHE_MAX_USERS,
      ttl: SCOPED_LOOKUP_TTL_MS,
      // rememberScopeRefused() must not fail a lookup that concurrent requests are waiting on.
      ignoreFetchAbort: true,
      fetchMethod: async (_userKey, _stale, { options, context }) => {
        const lookup = await this.lookUp(await context());
        if (lookup.project === "none") options.ttl = NONE_LOOKUP_TTL_MS;
        return lookup;
      },
    });
  }

  /**
   * The user's MCP project, cached per user; concurrent calls for one user share a lookup,
   * and a failed lookup is not cached.
   * @param userKey identifies the user across tokens, such as `${tid}:${oid}`
   */
  async resolveMcpProject(
    userKey: string,
    getAccountToken: AccountTokenSource
  ): Promise<McpProjectLookup> {
    const lookup = await this.lookups.fetch(userKey, { context: getAccountToken });
    if (lookup === undefined) {
      throw new FaultError("The MCP project lookup was abandoned", {}, { upstream: "account-api" });
    }
    return lookup;
  }

  /** Answers the user's next lookups with no project for a while, as ULS refused to scope a key to it. */
  rememberScopeRefused(userKey: string): void {
    this.lookups.set(
      userKey,
      { project: "none", reason: "scope-refused" },
      { ttl: NONE_LOOKUP_TTL_MS }
    );
  }

  private async lookUp(accountToken: string): Promise<McpProjectLookup> {
    let pageToken: string | undefined;
    let projectCount = 0;
    let writableCount = 0;

    do {
      const page = await this.listProjectsPage(accountToken, pageToken);
      if (!page.ok) throw page.error;

      const projects = page.value.projects ?? [];
      const writable = projects.filter(
        (summary) => summary.permissions?.[WRITE_PERMISSION] === true
      );
      projectCount += projects.length;
      writableCount += writable.length;

      const scan = await this.scanPage(accountToken, writable);
      if (!scan.ok) throw scan.error;
      if (scan.value != null) return { project: "scoped", mcpProject: scan.value };

      // The account API drops rows that fail its permission check after fetching a page,
      // so a short or even empty page is not the last one; only the token says so.
      pageToken = page.value.nextPageToken || undefined;
    } while (pageToken != null);

    if (projectCount === 0) return { project: "none", reason: "no-projects" };
    if (writableCount === 0) return { project: "none", reason: "no-writable-project" };
    return { project: "none", reason: "no-mcp-bundle" };
  }

  /** Fetches project details a chunk at a time, but decides in list order. */
  private async scanPage(
    token: string,
    projects: ProjectSummary[]
  ): Promise<Outcome<McpProject | null>> {
    for (const chunk of chunks(projects, PROJECT_DETAIL_CONCURRENCY)) {
      const details = await Promise.all(
        chunk.map(async ({ id }) => ({
          projectId: id,
          bundle: await this.findMcpBundle(token, id),
        }))
      );

      for (const { projectId, bundle } of details) {
        if (!bundle.ok) {
          if (bundle.indeterminate) {
            logger.warn(
              { projectId },
              "Project detail unavailable, stopping lookup rather than scoping to a later project"
            );
            return bundle;
          }
          continue;
        }

        if (bundle.value != null) {
          logger.debug({ projectId, bundleId: bundle.value.id }, "Resolved MCP project and bundle");
          return { ok: true, value: { projectId, bundleId: bundle.value.id } };
        }
      }
    }

    return { ok: true, value: null };
  }

  private async listProjectsPage(
    token: string,
    pageToken: string | undefined
  ): Promise<Outcome<ProjectsPage>> {
    return this.connectRequest<ProjectsPage>(token, LIST_PROJECTS_PATH, {
      page_size: PROJECTS_PAGE_SIZE,
      filter: { status: "PROJECT_STATUS_ACTIVE" },
      with_permissions: true,
      ...(pageToken != null && { page_token: pageToken }),
    });
  }

  private async findMcpBundle(token: string, projectId: string): Promise<Outcome<Bundle | null>> {
    const outcome = await this.connectRequest<{ project?: ProjectDetail }>(
      token,
      GET_PROJECT_PATH,
      { id: projectId, with_products: true }
    );
    if (!outcome.ok) {
      return outcome;
    }

    return {
      ok: true,
      value:
        outcome.value.project?.bundles?.find(
          (bundle) =>
            bundle.isActive &&
            bundle.products?.some((product) => product.info?.code === MCP_PRODUCT_CODE)
        ) ?? null,
    };
  }

  private async connectRequest<T>(
    token: string,
    path: string,
    body: Record<string, unknown>
  ): Promise<Outcome<T>> {
    const url = `${this.accountApiBaseUrl}${path}`;

    let attempt = await this.send<T>(url, token, body, false);
    if (!attempt.ok && attempt.retryable) {
      await sleep(this.retryDelayMs);
      attempt = await this.send<T>(url, token, body, true);
    }
    return attempt.ok
      ? { ok: true, value: attempt.value }
      : { ok: false, indeterminate: attempt.indeterminate, error: attempt.error };
  }

  private async send<T>(
    url: string,
    token: string,
    body: Record<string, unknown>,
    isRetry: boolean
  ): Promise<Attempt<T>> {
    logger.debug({ url, isRetry }, "Account API request");

    let response: Response;
    try {
      response = await fetch(
        "account-api",
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        },
        { isRetry }
      );
    } catch (error) {
      if (!(error instanceof ErrorWithData)) throw error;
      return { ok: false, retryable: false, indeterminate: true, error };
    }

    if (response.ok) {
      try {
        return { ok: true, value: await readJson<T>("account-api", response, { url }) };
      } catch (error) {
        if (!(error instanceof ErrorWithData)) throw error;
        return { ok: false, retryable: false, indeterminate: true, error };
      }
    }

    const error = (await response.json().catch(() => null)) as ConnectError | null;
    // The account API classifies its OpenFGA permission-check deadlines as `unavailable`
    // and retryable; everything else (auth, not found, validation) is final.
    const retryable = (response.status === 503 || error?.code === "unavailable") && !isRetry;
    // A server-side failure leaves the project's bundles unknown, whereas a client error (auth, not found, validation) is a real answer about it.
    const indeterminate = response.status >= 500 || error?.code === "unavailable";
    const kind = error?.code === "unavailable" ? UnavailableError : kindForStatus(response.status);
    const failure = new kind(
      "The Account API refused the project lookup",
      { status: response.status, code: error?.code },
      { upstream: "account-api" }
    );
    logger.error(
      {
        upstream: "account-api",
        errorKind: failure.name,
        url,
        status: response.status,
        code: error?.code,
        message: error?.message,
        upstreamRequestId: upstreamRequestId(error),
        willRetry: retryable,
      },
      "Upstream call failed"
    );
    upstreamFailuresTotal.inc({ upstream: "account-api", error_kind: failure.name });
    return { ok: false, retryable, indeterminate, error: failure };
  }
}
