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
 * The POI category lookup: the search tool that is not a variant of "find places",
 * and optional, since `discover-places` resolves natural language itself.
 */

import type { PoiCategoriesParams } from "../../schemas/search/searchSchema";
import { fetchPOICategories } from "../../services/search/searchService";
import { logger } from "../../utils/logger";
import { buildCompressedResponse, buildErrorResponse } from "../shared/response-trimmer";
import type { ToolResponse } from "../shared/tool-entry";

/**
 * POI categories is not a data tool: it returns a small static lookup table, so
 * it sends an app nothing and has nothing to trim.
 */
export async function poiCategoriesHandler(params: PoiCategoriesParams): Promise<ToolResponse> {
  logger.debug("POI categories lookup");
  try {
    const result = await fetchPOICategories(params.filters);
    return buildCompressedResponse(result, null, { showUI: false });
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}
