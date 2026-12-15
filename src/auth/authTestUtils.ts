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

import { exportJWK, generateKeyPair, SignJWT } from "jose";
import type { JwtVerifierConfig } from "./jwtVerifier";

export const TEST_AUTHORIZATION_SERVER = "https://auth.test.example.com";
export const TEST_JWKS_URI = `${TEST_AUTHORIZATION_SERVER}/.well-known/jwks.json`;
export const TEST_ISSUER = `${TEST_AUTHORIZATION_SERVER}/`;
export const TEST_AUDIENCE = "test-mcp-resource-app";
export const TEST_JWT_VERIFIER_CONFIG: JwtVerifierConfig = {
  issuers: [
    {
      jwksUri: TEST_JWKS_URI,
      expectedIssuer: TEST_ISSUER,
    },
  ],
  audiences: [TEST_AUDIENCE],
};
const TEST_KID = "test-key";

/** The issuer of tokens from an External ID (CIAM) tenant, for B2C and PAYG users. */
export const ciamIssuer = (tenantId: string) =>
  `https://${tenantId}.ciamlogin.com/${tenantId}/v2.0`;
/** The issuer of tokens from the workforce (B2B) tenant. */
export const workforceIssuer = (tenantId: string) =>
  `https://login.microsoftonline.com/${tenantId}/v2.0`;

const MCP_PRODUCT = { info: { code: "MCPServer", name: "MCP Server" } };
export const OTHER_PRODUCT = { info: { code: "OnlineMaps", name: "Map Display API" } };

/** A project.v3 bundle holding the MCP Server product, as GetProject with with_products returns it. */
export function mcpBundle(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: "Test Bundle",
    type: "BUNDLE_TYPE_GENERIC",
    isActive: true,
    status: "BUNDLE_STATUS_ACTIVE",
    products: [OTHER_PRODUCT, MCP_PRODUCT],
    ...overrides,
  };
}

/** A project summary as project.v3 ListProjects returns it with with_permissions. */
export function projectSummary(id: string, writable = true) {
  return { id, permissions: { project_can_read: true, project_can_write: writable } };
}

export async function generateTestKeyPair() {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const publicJwk = await exportJWK(publicKey);
  publicJwk.kid = TEST_KID;
  publicJwk.use = "sig";
  publicJwk.alg = "ES256";
  return { publicKey, privateKey, publicJwk };
}

export async function signTestJwt(
  privateKey: CryptoKey,
  overrides: {
    authorizationServer?: string;
    issuer?: string;
    expirationTime?: string | number;
    audience?: string | null;
    tenantId?: string;
    objectId?: string;
  } = {}
) {
  const authorizationServer = overrides.authorizationServer ?? TEST_AUTHORIZATION_SERVER;
  const jwt = new SignJWT({
    sub: "test-user",
    ...(overrides.tenantId && { tid: overrides.tenantId }),
    ...(overrides.objectId && { oid: overrides.objectId }),
  })
    .setProtectedHeader({ alg: "ES256", kid: TEST_KID })
    .setIssuedAt()
    .setIssuer(overrides.issuer ?? `${authorizationServer}/`)
    .setExpirationTime(overrides.expirationTime ?? "1h");
  const audience = overrides.audience === undefined ? TEST_AUDIENCE : overrides.audience;
  if (audience !== null) jwt.setAudience(audience);
  return await jwt.sign(privateKey);
}

export function makeJwksResponse(publicJwk: object): Response {
  return new Response(JSON.stringify({ keys: [publicJwk] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

export function resolveUrl(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
}
