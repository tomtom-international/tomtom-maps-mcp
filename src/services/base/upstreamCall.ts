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

import type { SDKErrorCode } from "@tomtom-org/maps-sdk/core";
import { SDKError, SDKServiceError } from "@tomtom-org/maps-sdk/services";
import { UPSTREAM_REQUEST_TIMEOUT_MS } from "../../constants";
import { upstreamDurationSeconds, upstreamFailuresTotal } from "../../metrics/metrics";
import {
  BusyError,
  type ErrorKind,
  type ErrorWithData,
  type Upstream,
  FaultError,
  ForbiddenError,
  IncorrectError,
  InterruptedError,
  NotFoundError,
  UnavailableError,
  UnknownError,
} from "../../types/types";
import { inputIssues, REQUEST_FAILED_MESSAGE } from "../../utils/apiErrorHandler";
import { logger } from "../../utils/logger";
import { type ApiKeySource, currentApiKeySource } from "./tomtomClient";

/** A failure's message, or how to word it from the failure when who can fix it varies. */
type Message = string | ((error: SDKError) => string);

const KIND_BY_CODE: Record<SDKErrorCode, { kind: ErrorKind; message: Message }> = {
  RATE_LIMITED: {
    kind: BusyError,
    message: "The TomTom service is busy: wait a moment and retry.",
  },
  LIVE_SERVICE_NOT_AVAILABLE: {
    kind: UnavailableError,
    message: "The TomTom service is unavailable right now: retry later.",
  },
  NETWORK_NOT_AVAILABLE: {
    kind: UnavailableError,
    message: "The TomTom service is unavailable right now: retry later.",
  },
  ABORTED: {
    kind: InterruptedError,
    message: "The TomTom service took too long to answer: retry.",
  },
  INVALID_CREDENTIALS: {
    kind: ForbiddenError,
    message: () => INVALID_KEY_MESSAGE[currentApiKeySource()],
  },
  INSUFFICIENT_PERMISSIONS: { kind: ForbiddenError, message: refusedKeyMessage },
  NOT_FOUND: {
    kind: NotFoundError,
    message: "The TomTom service found nothing for this request: change the inputs.",
  },
  INVALID_REQUEST: {
    kind: IncorrectError,
    message: "The TomTom service rejected the request: check the inputs.",
  },
  INTERNAL: {
    kind: FaultError,
    message: "The TomTom service failed: retry later.",
  },
  INSECURE_BASE_URL: {
    kind: UnknownError,
    message: REQUEST_FAILED_MESSAGE,
  },
  WEBGL_UNSUPPORTED: {
    kind: UnknownError,
    message: REQUEST_FAILED_MESSAGE,
  },
  WEBGL_CONTEXT_LOST: {
    kind: UnknownError,
    message: REQUEST_FAILED_MESSAGE,
  },
  STYLE_LOAD_FAILED: {
    kind: UnknownError,
    message: REQUEST_FAILED_MESSAGE,
  },
};

const PRICING = "Plans and free allowances: https://docs.tomtom.com/pricing";

const INVALID_KEY_MESSAGE: Record<ApiKeySource, string> = {
  environment:
    "TomTom rejected the API key as missing or invalid: check the server's TOMTOM_API_KEY.",
  "tomtom-api-key":
    "TomTom rejected the API key as missing or invalid: check the request's tomtom-api-key header.",
  oauth: "TomTom rejected the API key of the user's sign-in: reconnect to sign in again.",
};

const REFUSED_KEY_MESSAGE: Record<ApiKeySource, string> = {
  environment:
    "TomTom refused this request for the server's API key (TOMTOM_API_KEY): its account has used up its free requests for this API, its plan does not include this API, or this API is not among the key's products. " +
    `Retrying will not help, so tell the user. ${PRICING}`,
  "tomtom-api-key":
    "TomTom refused this request for the API key in the tomtom-api-key header: its account has used up its free requests for this API, its plan does not include this API, or this API is not among the key's products. " +
    `Retrying will not help, so tell the user. ${PRICING}`,
  oauth:
    "TomTom refused this request for the signed-in user's account: it has used up its free requests for this API, or its plan does not include this API. " +
    `Retrying will not help, so tell the user, who can upgrade their plan at https://my.tomtom.com. ${PRICING}`,
};

// A key restricted to the websites it lists refuses every server, which sends no website
const DOMAIN_RESTRICTED_KEY_MESSAGE =
  "TomTom refused the API key because it only accepts requests from the websites it lists, and this server's requests come from none of them: use a key without a domain restriction. " +
  "Retrying will not help, so tell the user.";

function refusedKeyMessage(error: SDKError): string {
  return apiErrorCodeOf(error) === "InvalidReferer"
    ? DOMAIN_RESTRICTED_KEY_MESSAGE
    : REFUSED_KEY_MESSAGE[currentApiKeySource()];
}

const apiErrorCodeOf = (error: SDKError) =>
  error instanceof SDKServiceError ? error.apiErrorCode : undefined;

/** The SDK's failure as this server's error kind, its data the fields the failure's log line carries. */
function serviceFailure(error: SDKError, upstream: Upstream): ErrorWithData {
  const { kind, message } = KIND_BY_CODE[error.code];
  const apiErrorCode = apiErrorCodeOf(error);
  return new kind(
    typeof message === "string" ? message : message(error),
    {
      code: error.code,
      status: error instanceof SDKServiceError ? error.status : undefined,
      ...(apiErrorCode && { apiErrorCode }),
    },
    { cause: error, upstream }
  );
}

export async function upstreamCall<T>(
  upstream: Upstream,
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const started = performance.now();
  try {
    return await run(AbortSignal.timeout(UPSTREAM_REQUEST_TIMEOUT_MS));
  } catch (error) {
    if (!(error instanceof SDKError)) throw error;
    if (error.code === "INVALID_REQUEST" && !(error instanceof SDKServiceError)) {
      throw new IncorrectError(
        "The inputs are invalid: fix them and call again.",
        error.issues ? { issues: inputIssues(error.issues) } : {},
        { cause: error }
      );
    }
    const failure = serviceFailure(error, upstream);
    logger.error(
      {
        upstream,
        errorKind: failure.name,
        ...failure.data,
        elapsedMs: Math.round(performance.now() - started),
      },
      "Upstream call failed"
    );
    upstreamFailuresTotal.inc({ upstream, error_kind: failure.name });
    throw failure;
  } finally {
    upstreamDurationSeconds.observe({ upstream }, (performance.now() - started) / 1000);
  }
}
