/*
 * Copyright (C) 2026 TomTom Navigation B.V.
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
 * The deprecated tools' handlers, as release 1.6.16 answered them.
 */

import type { DiscoverPlacesResponse } from "@tomtom-org/maps-sdk/services";
import type { Feature, Polygon } from "geojson";
import type { TrafficAppData } from "../../apps/traffic/incidents/framing";
import type {
  AreaSearchParams,
  EvSearchParams,
  FuzzySearchParams,
  GeocodeSearchParams,
  NearbySearchParams,
  PoiSearchParams,
  ReverseGeocodeSearchParams,
  RoutingParams,
  SearchAlongRouteParams,
  TrafficParams,
} from "../../schemas/deprecated/deprecatedSchemas";
import { getRoute } from "../../services/deprecated/routingService";
import {
  type AreaSearchOptions,
  fuzzySearch,
  geocodeAddress,
  poiSearch,
  reverseGeocode,
  type SearchAlongRouteResult,
  searchAlongRoute,
  searchEVStations,
  searchInArea,
  searchNearby,
  toSearchArea,
} from "../../services/deprecated/searchService";
import { generateCirclePoints } from "../../services/map/geometryUtils";
import { toBBox } from "../../services/shared/sdkInputs";
import { getTrafficIncidents } from "../../services/traffic/trafficService";
import { IncorrectError } from "../../types/types";
import { logger } from "../../utils/logger";
import { incidentFeatures, routeFeaturesFromGeoJSON } from "../shared/geometry-response";
import {
  buildErrorResponse,
  buildToolResponse,
  capTrafficIncidents,
  MAP_RENDERING_SECTIONS,
  trimSearchResponse as trimReverseGeocodeResponse,
  trimRoutingResponse,
  trimTrafficResponse,
} from "../shared/response-trimmer";
import type { ToolResponse } from "../shared/tool-entry";
import { boundaryFeature, requestedSearchFields, trimSearchResponse } from "./response-trimmer";

export async function geocodeHandler(params: GeocodeSearchParams): Promise<ToolResponse> {
  try {
    const { query, show_ui = false, response_detail = "compact", ...options } = params;
    const result = await geocodeAddress(query, options);
    return await buildToolResponse(
      result,
      (r) => trimSearchResponse(r, requestedSearchFields(params)),
      { showUI: show_ui, responseDetail: response_detail }
    );
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

export async function fuzzySearchHandler(params: FuzzySearchParams): Promise<ToolResponse> {
  try {
    const { show_ui = false, response_detail = "compact", ...searchParams } = params;
    const result = await fuzzySearch(searchParams.query, searchParams);
    return await buildToolResponse(
      result,
      (r) => trimSearchResponse(r, requestedSearchFields(params)),
      { showUI: show_ui, responseDetail: response_detail }
    );
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

export async function poiSearchHandler(params: PoiSearchParams): Promise<ToolResponse> {
  try {
    const { show_ui = false, response_detail = "compact", ...searchParams } = params;
    const result = await poiSearch(searchParams.query, searchParams);
    return await buildToolResponse(
      result,
      (r) => trimSearchResponse(r, requestedSearchFields(params)),
      { showUI: show_ui, responseDetail: response_detail }
    );
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

export async function nearbySearchHandler(params: NearbySearchParams): Promise<ToolResponse> {
  try {
    const { position, show_ui = false, response_detail = "compact", ...options } = params;
    const result = await searchNearby(position, options);
    return await buildToolResponse(
      result,
      (r) => trimSearchResponse(r, requestedSearchFields(params)),
      { showUI: show_ui, responseDetail: response_detail }
    );
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

/** The outline the app draws for an area search: the circle as a 64-sided polygon. */
function buildSearchBoundaryFeature(searchParams: AreaSearchOptions): Feature<Polygon> | null {
  const area = toSearchArea(searchParams);
  if (!area) return null;

  if (area.kind === "circle") {
    const [centerLon, centerLat] = area.circle.coordinates;
    const points = generateCirclePoints(centerLat, centerLon, area.circle.radius, 64);
    const coordinates = points.map((p) => [p.lon, p.lat]);
    coordinates.push([...coordinates[0]]);
    return {
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [coordinates] },
      properties: { geometryType: "circle" },
    };
  }

  return { type: "Feature", geometry: area.polygon, properties: { geometryType: area.kind } };
}

export async function areaSearchHandler(params: AreaSearchParams): Promise<ToolResponse> {
  try {
    const { show_ui = false, response_detail = "compact", ...searchParams } = params;
    const result = await searchInArea(searchParams);

    const boundary = buildSearchBoundaryFeature(searchParams);
    const resultWithBoundary: DiscoverPlacesResponse & { _searchBoundary?: Feature<Polygon> } =
      boundary ? { ...result, _searchBoundary: boundary } : result;

    return await buildToolResponse(resultWithBoundary, () => trimSearchResponse(result), {
      showUI: show_ui,
      responseDetail: response_detail,
      geometry: () => boundaryFeature(boundary),
    });
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

export async function evSearchHandler(params: EvSearchParams): Promise<ToolResponse> {
  try {
    const { show_ui = false, response_detail = "compact", ...searchParams } = params;
    const result = await searchEVStations(searchParams);
    return await buildToolResponse(result, (r) => trimSearchResponse(r), {
      showUI: show_ui,
      responseDetail: response_detail,
    });
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

/** The places trimmed as every search trims them, and the route down to its two ends. */
function trimSearchAlongRouteResponse(response: SearchAlongRouteResult): SearchAlongRouteResult {
  const trimmed = structuredClone(response);
  if (trimmed.pois?.features) {
    trimmed.pois = trimSearchResponse(trimmed.pois) as SearchAlongRouteResult["pois"];
  }

  for (const feature of trimmed.route?.features ?? []) {
    const geometry = feature.geometry as { coordinates?: unknown[] } | undefined;
    const coordinates = geometry?.coordinates;
    if (geometry && Array.isArray(coordinates) && coordinates.length > 2) {
      geometry.coordinates = [coordinates[0], coordinates[coordinates.length - 1]];
    }
    delete (feature as { bbox?: unknown }).bbox;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    delete props.sections;
    delete props.progress;
    delete props.guidance;
  }

  return trimmed;
}

export async function searchAlongRouteHandler(
  params: SearchAlongRouteParams
): Promise<ToolResponse> {
  try {
    const { show_ui = false, response_detail = "compact", ...searchParams } = params;
    const result = await searchAlongRoute(searchParams);
    return await buildToolResponse(result, trimSearchAlongRouteResponse, {
      showUI: show_ui,
      responseDetail: response_detail,
      geometry: (r) => routeFeaturesFromGeoJSON(r.route),
    });
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

export async function routingHandler(params: RoutingParams): Promise<ToolResponse> {
  const { show_ui = false, response_detail = "compact", locations, ...options } = params;
  logger.debug({ location_count: locations.length }, "Route calculation");
  try {
    const result = await getRoute(locations, options);
    return await buildToolResponse(
      result,
      (r) => trimRoutingResponse(r, [], MAP_RENDERING_SECTIONS),
      { showUI: show_ui, responseDetail: response_detail, geometry: routeFeaturesFromGeoJSON }
    );
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

export async function trafficHandler(params: TrafficParams): Promise<ToolResponse> {
  try {
    const {
      show_ui = false,
      response_detail = "compact",
      bbox: bboxInput,
      maxResults,
      ...options
    } = params;
    const bbox = toBBox(bboxInput);
    if (!bbox) throw new IncorrectError("bbox parameter must be provided", {});

    logger.debug({ bbox }, "Traffic lookup");
    const result = await getTrafficIncidents(bbox, options);
    const keepTimeValidity = options.timeValidityFilter?.includes("future") ?? false;
    return await buildToolResponse(
      capTrafficIncidents(result, maxResults),
      (capped) => trimTrafficResponse(capped, keepTimeValidity),
      {
        showUI: show_ui,
        responseDetail: response_detail,
        // The traffic app draws live incidents itself, framed on the searched box.
        appData: { bbox } satisfies TrafficAppData,
        geometry: incidentFeatures,
      }
    );
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}

export async function reverseGeocodeHandler(
  params: ReverseGeocodeSearchParams
): Promise<ToolResponse> {
  const { position, show_ui = false, response_detail = "compact", ...options } = params;
  logger.debug({ lng: position[0], lat: position[1] }, "Reverse geocoding");
  try {
    const result = await reverseGeocode(position, options);
    return await buildToolResponse(result, trimReverseGeocodeResponse, {
      showUI: show_ui,
      responseDetail: response_detail,
    });
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}
