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

import type { Server } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest, RequestIdSchema } from "@modelcontextprotocol/sdk/types.js";
import compression from "compression";
import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import { appConfig, getAppConfig } from "./appConfig";
import { buildClientMetadataDocument, buildClientMetadataUrl } from "./auth/clientMetadata";
import { JwtVerifier } from "./auth/jwtVerifier";
import { type McpProject, McpProjectResolver } from "./auth/mcpProjectResolver";
import {
  buildTestAuthorizeClientDocument,
  buildTestAuthorizeClientUrl,
} from "./auth/testClientMetadata";
import { TokenExchanger } from "./auth/tokenExchanger";
import { UlsApiKeyResolver } from "./auth/ulsApiKeyResolver";
import { isUlsScopeRefusal } from "./auth/ulsErrors";
import { appsOverride, type ClientApps, classifyClient } from "./clientApps";
import { type ClientSession, clientName, mintSessionId, requestSession } from "./clientSession";
import {
  ENDPOINT_HEALTH,
  ENDPOINT_MCP,
  ENDPOINT_OAUTH_CLIENT_METADATA,
  ENDPOINT_OAUTH_PROTECTED_RESOURCE,
  ENDPOINT_TEST_AUTHORIZE_CLIENT,
  DEFAULT_METRICS_PORT,
  SCOPES_SUPPORTED,
} from "./constants";
import { createServer, warnIfMapsEnvSet } from "./createServer";
import { runWithApiKey, setHttpMode } from "./services/base/tomtomClient";
import { httpErrorResponse } from "./httpErrorResponses";
import { startMetricsServer } from "./metrics/metricsServer";
import { RequestContextHolder } from "./requestContextHolder";
import { type AuthMethod, logRequests } from "./requestLog";
import { ErrorWithData, errorOutcome, FaultError } from "./types/types";
import { logger } from "./utils/logger";
import { readVersion } from "./utils/readVersion";
import { registerErrorHandlers } from "./utils/uncaughtErrorHandlers";

registerErrorHandlers();

export interface HttpServerOptions {
  port?: number;
  allowedOrigins?: string;
}

export interface HttpServerResult {
  app: Express;
  httpServer: Server;
  shutdown: () => Promise<void>;
}

/** Returns null if the header is absent or blank. */
function extractApiKey(req: Request): string | null {
  return req.header("tomtom-api-key")?.trim() || null;
}

/**
 * Returns null if token is absent/malformed.
 */
function extractBearerToken(req: Request): string | null {
  const auth = req.header("Authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

/**
 * A `resources/read`, which returns an MCP App template: static HTML of up to
 * about 2 MB, which a host such as ChatGPT reads for every app while connecting.
 */
function isResourceRead(req: Request): boolean {
  return req.body?.method === "resources/read";
}

/**
 * Compresses only the app templates. Tool results stay uncompressed: they can
 * hold a secret next to text the caller chose, which is what compression-length
 * attacks such as BREACH need.
 */
function shouldCompress(req: Request, res: Response): boolean {
  return isResourceRead(req) && compression.filter(req, res);
}

/**
 * The methods that never call the TomTom API: an OAuth request made only of
 * these gets no API key, which spares it the ULS exchange.
 */
const KEYLESS_METHODS = new Set([
  "initialize",
  "ping",
  "tools/list",
  "resources/list",
  "resources/templates/list",
  "resources/read",
  "prompts/list",
]);

/**
 * Whether a request body can reach the TomTom API. Anything that is not a
 * known keyless method or a notification, including a JSON-RPC response or an
 * empty batch, counts as needing the key.
 */
export function needsApiKey(body: unknown): boolean {
  const messages = Array.isArray(body) ? body : [body];
  if (messages.length === 0) return true;
  return messages.some((message) => {
    const method = (message as { method?: unknown } | null)?.method;
    if (typeof method !== "string") return true;
    return !KEYLESS_METHODS.has(method) && !method.startsWith("notifications/");
  });
}

/**
 * Builds an RFC 9728 WWW-Authenticate Bearer challenge that points to the
 * MCP server's OAuth protected-resource metadata endpoint. Optional `error`
 * / `description` follow RFC 6750.
 */
export function buildWwwAuthenticate(
  resourceMetadataUrl: string,
  opts: { error?: string; description?: string } = {}
): string {
  const params = [`resource_metadata="${resourceMetadataUrl}"`];
  if (opts.error) params.push(`error="${opts.error}"`);
  if (opts.description) {
    const safe = opts.description.replace(/[^\x20-\x21\x23-\x5B\x5D-\x7E]/g, " ");
    params.push(`error_description="${safe}"`);
  }
  return `Bearer ${params.join(", ")}`;
}

/**
 * Creates and starts the HTTP server. Exported for integration testing.
 *
 * Each incoming request gets its own McpServer + transport pair, created on-the-fly.
 * This ensures full isolation between concurrent requests — no shared state, no locking.
 * createServer() is lightweight (in-memory tool registration, no network calls).
 */
export async function createHttpServer(options: HttpServerOptions = {}): Promise<HttpServerResult> {
  const config = getAppConfig();
  const { port = appConfig.port, allowedOrigins = appConfig.allowedOrigins } = options;
  const { ciamTenantId, ciamDomain, workforceTenantId, authorizationServerUrl } = config;
  warnIfMapsEnvSet();
  const oauthConfigured = !!(ciamTenantId && ciamDomain);
  if (oauthConfigured && config.oauthAudiences.length === 0) {
    throw new FaultError(
      "OAUTH_AUDIENCE is not set: with CIAM_TENANT_ID and CIAM_DOMAIN configured, bearer tokens must be checked against the audience of this deployment's Entra resource apps. Set OAUTH_AUDIENCE to the comma-separated application IDs.",
      { variable: "OAUTH_AUDIENCE" }
    );
  }

  const resourceMetadataUrl = `${config.baseUrl}/${ENDPOINT_OAUTH_PROTECTED_RESOURCE}${config.baseUrlPath}`;

  const jwtVerifier = oauthConfigured
    ? new JwtVerifier({
        issuers: [
          {
            jwksUri: `https://${ciamDomain}.ciamlogin.com/${ciamTenantId}/discovery/v2.0/keys`,
            expectedIssuer: `https://${ciamTenantId}.ciamlogin.com/${ciamTenantId}/v2.0`,
          },
          ...(workforceTenantId
            ? [
                {
                  jwksUri: `https://login.microsoftonline.com/${workforceTenantId}/discovery/v2.0/keys`,
                  expectedIssuer: `https://login.microsoftonline.com/${workforceTenantId}/v2.0`,
                },
              ]
            : []),
        ],
        audiences: config.oauthAudiences,
      })
    : null;
  const ulsApiKeyResolver = new UlsApiKeyResolver({
    ulsTokenEndpoint: config.ulsTokenEndpoint,
    clientId: config.ulsClientId,
    resource: config.ulsResource,
  });

  const tokenExchanger = new TokenExchanger({
    tokenEndpoint: config.ulsTokenEndpoint,
    clientId: config.ulsClientId,
    audience: config.accountApiAudience,
    scope: config.accountApiScope,
  });

  const mcpProjectResolver = new McpProjectResolver({
    accountApiBaseUrl: config.accountApiBaseUrl,
  });

  const oauth: OAuthDependencies | null = jwtVerifier && {
    jwtVerifier,
    resourceMetadataUrl,
    tokenExchanger,
    mcpProjectResolver,
  };

  const app = express();
  app.use(express.json());
  // A template goes through in a few large chunks: with zlib's default 16 KB, a
  // 2 MB template took about 0.7 s to compress instead of about 0.1 s.
  app.use(compression({ filter: shouldCompress, chunkSize: 1024 * 1024 }));
  app.use(
    cors({
      origin: corsOrigin(allowedOrigins),
      methods: ["POST", "GET", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "tomtom-api-key",
        "mcp-protocol-version",
        "mcp-session-id",
        "tracking-id",
      ],
      exposedHeaders: ["mcp-session-id", "tracking-id"],
      maxAge: 86400,
    })
  );

  const logRequest = logRequests(config.sessionHashSecret);

  app.post(`/${ENDPOINT_MCP}`, logRequest("mcp"), async (req: Request, res: Response) => {
    const apiKey = extractApiKey(req);
    const authMethod: AuthMethod = apiKey != null ? "tomtom-api-key" : "oauth";
    const { sessionId, clientSession, override, clientVersion } = identifyClient(req);
    RequestContextHolder.nameClient(clientSession.clientName);
    warnIfBackendHeaderSent(req);
    res.locals.mcpRequest = {
      method: typeof req.body?.method === "string" ? req.body.method : undefined,
      clientVersion,
      apps: clientSession.apps,
      appsChosen: override !== undefined,
      auth: authMethod,
    };
    // The token is verified on every request; only the key exchange is skipped
    // for requests that cannot call the TomTom API.
    const keyNeeded = needsApiKey(req.body);
    try {
      let bearer: VerifiedBearer | undefined;
      let projectUser: ProjectUser | null = null;
      if (apiKey == null) {
        bearer = await verifyBearer(req, res, oauth);
        if (!bearer) return;
        if (keyNeeded && oauth) projectUser = await resolveMcpProject(bearer, oauth);
      }

      const server = await createServer(
        override ?? (clientSession.apps === "text-only" ? "text-only" : undefined)
      );
      const transport = await connectTransport(req, res, server, sessionId);

      const resolvedApiKey =
        bearer && keyNeeded && oauth
          ? await resolveOAuthApiKey(bearer, projectUser, ulsApiKeyResolver, oauth)
          : apiKey;

      setUpstreamMetadata(res, authMethod, clientSession.clientName);
      await runWithApiKey({ apiKey: resolvedApiKey ?? undefined }, async () => {
        await transport.handleRequest(req, res, req.body);
      });
    } catch (error) {
      if (error instanceof ErrorWithData) {
        if (!res.headersSent) sendErrorResponse(res, error, req.body);
        return;
      }
      logger.error({ error }, "Request failed");
      if (!res.headersSent) sendJsonRpcError(res, 500, -32603, "Internal server error", req.body);
    }
  });

  // No server-side session to stream on or to end: a session ID only carries what initialize decided.
  app.get(`/${ENDPOINT_MCP}`, (_req: Request, res: Response) => {
    res.status(405).set("Allow", "POST").send("Method Not Allowed");
  });
  app.delete(`/${ENDPOINT_MCP}`, (_req: Request, res: Response) => {
    res.status(405).set("Allow", "POST").send("Method Not Allowed");
  });

  app.get(`/${ENDPOINT_HEALTH}`, (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      version: readVersion(),
    });
  });

  app.get(
    `/${ENDPOINT_OAUTH_PROTECTED_RESOURCE}${config.baseUrlPath}`,
    logRequest("protected_resource"),
    (_req: Request, res: Response) => {
      res.json({
        resource: `${config.baseUrl}${config.baseUrlPath}`,
        authorization_servers: [authorizationServerUrl],
        scopes_supported: SCOPES_SUPPORTED,
      });
    }
  );

  app.get(
    `/${ENDPOINT_OAUTH_CLIENT_METADATA}${config.baseUrlPath}`,
    logRequest("client_metadata"),
    (_req: Request, res: Response) => {
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.json(
        buildClientMetadataDocument(buildClientMetadataUrl(config.baseUrl, config.baseUrlPath))
      );
    }
  );

  if (config.testAuthorizeClientEnabled) {
    // Root path, no baseUrlPath prefix: the gateway route rewrites the public
    // prefixed path to this one, while the client_id URL keeps the prefix.
    app.get(
      `/${ENDPOINT_TEST_AUTHORIZE_CLIENT}`,
      logRequest("inspector_client"),
      (_req: Request, res: Response) => {
        res.setHeader("Cache-Control", "public, max-age=300");
        res.json(
          buildTestAuthorizeClientDocument(
            buildTestAuthorizeClientUrl(config.baseUrl, config.baseUrlPath)
          )
        );
      }
    );
  }

  const httpServer = app.listen(port, () => {
    logger.info({ port }, "TomTom MCP HTTP Server started");
  });

  const shutdown = async (): Promise<void> => {
    logger.info("Shutting down...");
    return new Promise((resolve) => {
      httpServer.close(() => {
        resolve();
      });
    });
  };

  return { app, httpServer, shutdown };
}

interface OAuthDependencies {
  jwtVerifier: JwtVerifier;
  resourceMetadataUrl: string;
  tokenExchanger: TokenExchanger;
  mcpProjectResolver: McpProjectResolver;
}

interface VerifiedBearer {
  bearerToken: string;
  /** `${tid}:${oid}`; absent when the token names no tenant or object id. */
  userKey?: string;
}

/** A user whose API key is scoped to their MCP project. */
interface ProjectUser {
  userKey: string;
  mcpProject: McpProject;
}

interface RequestClient {
  sessionId?: string; // Minted on /initialize, returned in mcp-session-id, and sent back on every request.
  clientSession: ClientSession;
  override: ClientApps | undefined;
  clientVersion?: string;
}

function sendJsonRpcError(
  res: Response,
  status: number,
  code: number,
  message: string | undefined,
  body: { id?: unknown } | null | undefined
): void {
  const id = RequestIdSchema.safeParse(body?.id);
  res.status(status).json({
    jsonrpc: "2.0",
    error: { code, message },
    id: id.success ? id.data : null,
  });
}

function corsOrigin(allowedOrigins: string | undefined): string | string[] | false {
  if (allowedOrigins == null) return false;
  if (allowedOrigins === "*") {
    logger.warn(
      "ALLOWED_ORIGINS=* lets any website call this server from its visitors' browsers; list the origins that need access instead"
    );
    return "*";
  }
  return allowedOrigins.split(",").map((origin) => origin.trim());
}

function sendErrorResponse(
  res: Response,
  error: ErrorWithData,
  body: { id?: unknown } | null | undefined
): void {
  const { status, message, retryAfterSeconds } = httpErrorResponse(error);
  const log = status >= 500 ? logger.error : logger.warn;
  log({ status, ...errorOutcome(error) }, "Request refused");
  if (retryAfterSeconds !== undefined) res.setHeader("Retry-After", String(retryAfterSeconds));
  sendJsonRpcError(res, status, -32001, message, body);
}

function warnIfBackendHeaderSent(req: Request): void {
  const backendHeader = req.headers["tomtom-maps-backend"];
  if (backendHeader) {
    logger.warn(
      { "tomtom-maps-backend": backendHeader },
      "The tomtom-maps-backend header is no longer read; all tools use the TomTom Orbis Maps APIs"
    );
  }
}

async function verifyBearer(
  req: Request,
  res: Response,
  oauth: OAuthDependencies | null
): Promise<VerifiedBearer | undefined> {
  if (!oauth) {
    const message = "Authentication required: provide a tomtom-api-key header or a Bearer token";
    sendJsonRpcError(res, 401, -32001, message, req.body);
    return undefined;
  }
  const bearerToken = extractBearerToken(req);
  const verification = await oauth.jwtVerifier.verifyBearerToken(bearerToken);
  if (!verification.valid || bearerToken == null) {
    const challenge = { error: "invalid_token", description: verification.reason };
    res.set("WWW-Authenticate", buildWwwAuthenticate(oauth.resourceMetadataUrl, challenge));
    sendJsonRpcError(res, 401, -32001, verification.reason, req.body);
    return undefined;
  }
  const { tid, oid } = verification.payload ?? {};
  const userKey = typeof tid === "string" && typeof oid === "string" ? `${tid}:${oid}` : undefined;
  return { bearerToken, userKey };
}

/** The user's MCP project for the key exchange; null when they get the freemium key, logging why. */
async function resolveMcpProject(
  bearer: VerifiedBearer,
  oauth: OAuthDependencies
): Promise<ProjectUser | null> {
  const { userKey } = bearer;
  if (userKey == null) {
    logger.info({ project: "none", reason: "no-identity" }, "MCP project lookup");
    return null;
  }
  try {
    const lookup = await oauth.mcpProjectResolver.resolveMcpProject(userKey, () =>
      oauth.tokenExchanger.exchangeToken(bearer.bearerToken)
    );
    if (lookup.project === "scoped") {
      logger.info({ project: "scoped", ...lookup.mcpProject }, "MCP project lookup");
      return { userKey, mcpProject: lookup.mcpProject };
    }
    logger.info({ project: "none", reason: lookup.reason }, "MCP project lookup");
    return null;
  } catch (error) {
    if (!(error instanceof ErrorWithData)) throw error;
    logger.warn({ project: "lookup_failed", ...errorOutcome(error) }, "MCP project lookup");
    return null;
  }
}

/**
 * The user's API key, scoped to their MCP project when they have one. ULS refusing that
 * scope falls back to the freemium key, and the user's next calls skip the scope for a while.
 */
async function resolveOAuthApiKey(
  bearer: VerifiedBearer,
  projectUser: ProjectUser | null,
  ulsApiKeyResolver: UlsApiKeyResolver,
  oauth: OAuthDependencies
): Promise<string> {
  if (projectUser == null) return ulsApiKeyResolver.resolveApiKey(bearer.bearerToken);
  try {
    return await ulsApiKeyResolver.resolveApiKey(bearer.bearerToken, projectUser.mcpProject);
  } catch (error) {
    if (!isUlsScopeRefusal(error)) throw error;
    oauth.mcpProjectResolver.rememberScopeRefused(projectUser.userKey);
    logger.warn(
      { ...projectUser.mcpProject },
      "ULS refused the MCP project scope, falling back to the freemium key"
    );
    return ulsApiKeyResolver.resolveApiKey(bearer.bearerToken);
  }
}

/**
 * Who sent the request. ?apps= comes with every request; otherwise only
 * initialize shows the client, and the session ID passes on what it showed.
 */
function identifyClient(req: Request): RequestClient {
  const override = appsOverride(req.query.apps);
  if (!isInitializeRequest(req.body)) {
    return {
      clientSession: requestSession(req.header("mcp-session-id"), req.header("user-agent")),
      override,
    };
  }
  const { capabilities, clientInfo } = req.body.params;
  const clientSession: ClientSession = {
    apps: override ?? classifyClient(capabilities, clientInfo),
    clientName: clientName(clientInfo.name),
  };
  return {
    sessionId: mintSessionId(clientSession),
    clientSession,
    override,
    clientVersion: clientInfo.version,
  };
}

/**
 * A transport for this request only, closed with the server when the response
 * ends. A template read is answered as plain JSON, which can be compressed: the
 * SSE stream is marked no-transform, and a single resource has nothing to stream.
 */
async function connectTransport(
  req: Request,
  res: Response,
  server: Awaited<ReturnType<typeof createServer>>,
  sessionId: string | undefined
): Promise<StreamableHTTPServerTransport> {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: sessionId ? () => sessionId : undefined,
    enableJsonResponse: isResourceRead(req),
  });
  await server.connect(transport);
  res.on("close", () => {
    transport.close();
    server.close();
  });
  return transport;
}

function setUpstreamMetadata(res: Response, authMethod: AuthMethod, clientName: string): void {
  const metadata = JSON.stringify({ auth_method: authMethod, client: clientName });
  res.setHeader("TomTom-Upstream-Metadata", Buffer.from(metadata).toString("base64"));
}

async function main(): Promise<void> {
  try {
    setHttpMode(getAppConfig().mcpTransportMode);
    const port = parseInt(process.env.PORT || "3000", 10);
    const { shutdown } = await createHttpServer({ port });
    const metricsPort = parseInt(process.env.METRICS_PORT || String(DEFAULT_METRICS_PORT), 10);
    const metricsServer = await startMetricsServer(metricsPort);

    const stop = async () => {
      metricsServer.close();
      await shutdown();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.stack : error }, "Startup failed");
    process.exit(1);
  }
}

main();
