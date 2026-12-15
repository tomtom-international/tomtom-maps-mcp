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

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const originalEnv = { ...process.env };

process.env.TOMTOM_API_KEY = "test-api-key";

import { TomTomConfig } from "@tomtom-org/maps-sdk/core";
import { geocode } from "@tomtom-org/maps-sdk/services";
import { RequestContextHolder } from "../../requestContextHolder";
import { AI_CLIENTS } from "../../testClients";
import { ForbiddenError } from "../../types/types";
import { VERSION } from "../../version";
import { cannedApiResponse } from "../shared/cannedApiResponses";
import { recordFetch } from "../shared/recordFetch";
import {
  isHttpMode,
  requireApiKey,
  runWithApiKey,
  serverUserAgentName,
  setHttpMode,
  tomtomCallParams,
} from "./tomtomClient";

const inRequestOf = <T>(client: string, fn: () => T): T =>
  RequestContextHolder.run({ trackingId: "request-1", client }, () =>
    runWithApiKey({ apiKey: "request-key", source: "tomtom-api-key" }, fn)
  );

// The `tomtom-user-agent` key is absent from the public GlobalConfig type
function getSdkUserAgent(): unknown {
  return (TomTomConfig.instance.get() as unknown as Record<string, unknown>)["tomtom-user-agent"];
}

describe("TomTom Client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    process.env.TOMTOM_API_KEY = "test-api-key"; // Restore for most tests
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("should return the API key when one is set", () => {
    expect(requireApiKey()).toBeTruthy();
  });

  it("should use the request's own key inside a request", () => {
    expect(
      runWithApiKey({ apiKey: "request-key", source: "tomtom-api-key" }, () => requireApiKey())
    ).toBe("request-key");
  });

  it("should never fall back to the server's key inside a request that has none", () => {
    expect(() =>
      runWithApiKey({ apiKey: undefined, source: "tomtom-api-key" }, () => requireApiKey())
    ).toThrow(ForbiddenError);
  });

  it("should tag the maps-sdk global config at module load so SDK calls are attributed to the MCP", () => {
    // Without it every SDK call reports the default "MapsSDKJS/<ver>" in API analytics.
    expect(getSdkUserAgent()).toBe(`TomTomMCPSDK/${VERSION} unknown`);
    // Exported live binding consumers derive dependent identities from,
    // e.g. the MCP App user-agent in src/tools/app-tools.ts
    expect(serverUserAgentName).toBe("TomTomMCPSDK");
  });

  it("should switch the user-agent with the mode", () => {
    // Default mode (stdio)
    expect(isHttpMode).toBe(false);
    expect(getSdkUserAgent()).toBe(`TomTomMCPSDK/${VERSION} unknown`);

    // Set HTTP mode (default HTTP identity, no env override)
    setHttpMode();
    expect(isHttpMode).toBe(true);
    expect(getSdkUserAgent()).toBe(`TomTomMCPSDKHttp/${VERSION} unknown`);
    // Live binding follows the mode switch
    expect(serverUserAgentName).toBe("TomTomMCPSDKHttp");
  });

  it("should apply a grammar-conforming MCP_TRANSPORT_MODE override", () => {
    setHttpMode("TomTomMCPSDKHttpTT-PROD");
    expect(isHttpMode).toBe(true);
    expect(getSdkUserAgent()).toBe(`TomTomMCPSDKHttpTT-PROD/${VERSION} unknown`);
    // Live binding exposes the override for dependent-identity derivation
    expect(serverUserAgentName).toBe("TomTomMCPSDKHttpTT-PROD");
  });

  it("should throw on MCP_TRANSPORT_MODE values outside the naming grammar", () => {
    // sdk_name analytics depend on predictable values, so bad config must
    // fail at startup instead of polluting the analytics column
    expect(() => setHttpMode("CustomMCPType")).toThrow(/MCP_TRANSPORT_MODE/);
  });

  it("should use the default identity when the override is unset", () => {
    setHttpMode();
    expect(isHttpMode).toBe(true);
    expect(getSdkUserAgent()).toBe(`TomTomMCPSDKHttp/${VERSION} unknown`);
  });
});

describe("tomtomCallParams", () => {
  beforeEach(() => {
    setHttpMode("TomTomMCPSDKHttpTT-PROD");
  });

  it("should name no client over stdio before one initializes", () => {
    expect(tomtomCallParams()["tomtom-user-agent"]).toBe(
      `TomTomMCPSDKHttpTT-PROD/${VERSION} unknown`
    );
  });

  it.each(AI_CLIENTS)(
    "should pass the session's key and name client $name",
    ({ name, userAgentToken }) => {
      const params = inRequestOf(name, () => tomtomCallParams());

      expect(params).toMatchObject({
        apiKey: "request-key",
        "tomtom-user-agent": `TomTomMCPSDKHttpTT-PROD/${VERSION} ${userAgentToken}`,
      });
    }
  );

  it("should keep the clients of concurrent sessions apart", async () => {
    const userAgentAfter = async (ms: number) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return tomtomCallParams()["tomtom-user-agent"];
    };

    // Each session waits longer than the next, so their awaits interleave
    const userAgents = await Promise.all(
      AI_CLIENTS.map(({ name }, index) =>
        inRequestOf(name, () => userAgentAfter((AI_CLIENTS.length - index) * 5))
      )
    );

    expect(userAgents).toEqual(
      AI_CLIENTS.map(({ userAgentToken }) => `TomTomMCPSDKHttpTT-PROD/${VERSION} ${userAgentToken}`)
    );
  });

  it("should send the request's tracking id to TomTom, so the gateway records the call under it", async () => {
    const requests = recordFetch(cannedApiResponse);
    const trackingId = "0b7e3f52-6a1d-4c9e-9f3a-2d5b8c7e1a40";

    await RequestContextHolder.run({ trackingId, client: "claude-ai" }, () =>
      runWithApiKey({ apiKey: "request-key", source: "tomtom-api-key" }, () =>
        geocode({ ...tomtomCallParams(), query: "Amsterdam Centraal" })
      )
    );

    expect(requests.map(({ headers }) => headers.get("tracking-id"))).toEqual([trackingId]);
    vi.unstubAllGlobals();
  });

  it("should send no tracking id outside a request, leaving the gateway to mint one", async () => {
    const requests = recordFetch(cannedApiResponse);

    await geocode({ ...tomtomCallParams(), query: "Amsterdam Centraal" });

    expect(requests.map(({ headers }) => headers.has("tracking-id"))).toEqual([false]);
    vi.unstubAllGlobals();
  });

  it("should name the stdio client outside a session once it initializes", () => {
    RequestContextHolder.nameClient("claude-code");

    expect(tomtomCallParams()["tomtom-user-agent"]).toBe(
      `TomTomMCPSDKHttpTT-PROD/${VERSION} claude-code`
    );
  });
});
