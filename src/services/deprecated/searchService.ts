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
 * The deprecated search tools' calls to the maps-sdk, as release 1.6.16 made them.
 */

import {
  type ConnectorType,
  connectorTypes,
  type Fuel,
  type MapcodeType,
  type OpeningHoursMode,
  type Places,
  polygonFromBBox,
  type Routes,
} from "@tomtom-org/maps-sdk/core";
import {
  type Circle,
  type DiscoverPlacesResponse,
  discoverPlaces,
  type FuzzySearchParams,
  type GeocodingParams,
  type GeocodingResponse,
  type GeometrySearchParams,
  geocode,
  type PlaceFilters,
  type RelatedPoisRequest,
  type ReverseGeocodingParams,
  type ReverseGeocodingResponse,
  type SearchFilters,
  type SearchGeometryInput,
  type SearchIndexType,
  reverseGeocode as sdkReverseGeocode,
  type TimeZoneRequest,
} from "@tomtom-org/maps-sdk/services";
import * as turf from "@turf/turf";
import type { Polygon, Position } from "geojson";
import {
  type AreaSearchParams,
  type EvSearchParams,
  FUEL_TYPES,
  type FuzzySearchParams as FuzzySearchInput,
  type GeocodeSearchParams,
  type NearbySearchParams,
  type PoiSearchParams,
  type ReverseGeocodeSearchParams,
  type SearchAlongRouteParams,
} from "../../schemas/deprecated/deprecatedSchemas";
import { FaultError, IncorrectError, NotFoundError } from "../../types/types";
import { logger } from "../../utils/logger";
import { tomtomCallParams } from "../base/tomtomClient";
import { upstreamCall } from "../base/upstreamCall";
import {
  isOneOf,
  narrowAll,
  splitList,
  toGeoBias,
  toGeographyTypes,
  toLanguage,
  toPOICategories,
  toSupportedLanguage,
} from "../shared/sdkInputs";
import { getRoute } from "./routingService";

// The SDK exports these value types but no runtime lists. Keyed records, so a
// value the SDK adds or drops fails to compile here.
const MAPCODE_TYPES: Record<MapcodeType, true> = {
  Local: true,
  International: true,
  Alternative: true,
};
const SEARCH_INDEX_TYPES: Record<SearchIndexType, true> = {
  Geo: true,
  PAD: true,
  Addr: true,
  Str: true,
  XStr: true,
  POI: true,
};
type GeocodingIndexType = NonNullable<GeocodingParams["extendedPostalCodesFor"]>[number];
const GEOCODING_INDEX_TYPES: Record<GeocodingIndexType, true> = {
  Geo: true,
  PAD: true,
  Addr: true,
  Str: true,
  XStr: true,
};
const OPENING_HOURS_MODES: Record<OpeningHoursMode, true> = { nextSevenDays: true };
const TIME_ZONE_MODES: Record<TimeZoneRequest, true> = { iana: true };
const RELATED_POIS_MODES: Record<RelatedPoisRequest, true> = {
  off: true,
  child: true,
  parent: true,
  all: true,
};

function toValues<T extends string>(
  allowed: Record<T, true>,
  values: string[] | undefined,
  field: string
): T[] | undefined {
  if (!values?.length) return undefined;
  const isAllowed = (value: string): value is T => Object.hasOwn(allowed, value);
  return narrowAll(
    values,
    isAllowed,
    (unknown) =>
      new IncorrectError("Unknown option values", {
        field,
        unknown_values: unknown,
        valid_values: Object.keys(allowed),
      })
  );
}

function toValue<T extends string>(
  allowed: Record<T, true>,
  value: string | undefined,
  field: string
): T | undefined {
  return toValues(allowed, value === undefined ? undefined : [value], field)?.[0];
}

/** The Search API takes at most 10 values per filter list. */
function requireAtMostTen(list: string[], param: string): void {
  if (list.length > 10) {
    throw new IncorrectError(`${param} takes at most 10 values`, { [param]: list });
  }
}

/** Brand names are free text: split the comma-separated list, check only its length. */
function toBrands(value: string | undefined): string[] | undefined {
  const brands = splitList(value);
  if (!brands?.length) return undefined;
  requireAtMostTen(brands, "brandSet");
  return brands;
}

/** The search tools' comma-separated connectorSet. */
function toConnectorTypes(value: string | undefined): ConnectorType[] | undefined {
  const list = splitList(value);
  if (!list?.length) return undefined;
  requireAtMostTen(list, "connectorSet");
  return narrowAll(
    list,
    (item): item is ConnectorType => isOneOf(connectorTypes, item),
    (unknown) =>
      new IncorrectError("Unknown connector types", {
        unknown_connectors: unknown,
        valid_values: connectorTypes,
      })
  );
}

const toFuelTypes = (value: string | undefined): Fuel[] | undefined =>
  toValues(FUEL_TYPES, splitList(value), "fuelSet");

const toSearchIndexTypes = (
  value: string | undefined,
  field = "extendedPostalCodesFor"
): SearchIndexType[] | undefined => toValues(SEARCH_INDEX_TYPES, splitList(value), field);

type FuzzyLevel = NonNullable<FuzzySearchParams["minFuzzyLevel"]>;
const FUZZY_LEVELS: readonly FuzzyLevel[] = [1, 2, 3, 4];

/** A fuzzy level input, which the API takes from 1 to 4. */
function toFuzzyLevel(value: number | undefined, field: string): FuzzyLevel | undefined {
  if (value === undefined) return undefined;
  const level = FUZZY_LEVELS.find((candidate) => candidate === value);
  if (level === undefined) {
    throw new IncorrectError("A fuzzy level is a whole number from 1 to 4", { [field]: value });
  }
  return level;
}

function nonEmpty<T extends object>(value: T): T | undefined {
  return Object.keys(value).length > 0 ? value : undefined;
}

/** The paged searches' fields: language, geopolitical view and the page to continue. */
type PlacesFieldKey = "language" | "view" | "cursor";
type PlacesFields = Pick<FuzzySearchParams, "language" | "geopoliticalView" | "cursor">;

function buildPlacesFields(options: Partial<Pick<FuzzySearchInput, PlacesFieldKey>>): PlacesFields {
  const fields: PlacesFields = {};
  const language = toLanguage(options.language);
  if (language) fields.language = language;
  if (options.view) fields.geopoliticalView = options.view;
  if (options.cursor) fields.cursor = options.cursor;
  return fields;
}

/** The geometry searches' language, the one places field their tools take. */
function buildLanguageField(options: { language?: string }): Pick<FuzzySearchParams, "language"> {
  const language = toLanguage(options.language);
  return language ? { language } : {};
}

/** Optional result fields fuzzy, POI and nearby search can add (tool parameters of the same name). */
type SearchExtraFieldKey =
  | "mapcodes"
  | "extendedPostalCodesFor"
  | "openingHours"
  | "timeZone"
  | "relatedPois";

function buildSearchExtraFields(
  options: Partial<Pick<FuzzySearchInput, SearchExtraFieldKey>>
): Pick<FuzzySearchParams, SearchExtraFieldKey> {
  const fields: Pick<FuzzySearchParams, SearchExtraFieldKey> = {};
  const mapcodes = toValues(MAPCODE_TYPES, options.mapcodes, "mapcodes");
  if (mapcodes) fields.mapcodes = mapcodes;
  const extendedPostalCodesFor = toSearchIndexTypes(options.extendedPostalCodesFor);
  if (extendedPostalCodesFor) fields.extendedPostalCodesFor = extendedPostalCodesFor;
  const openingHours = toValue(OPENING_HOURS_MODES, options.openingHours, "openingHours");
  if (openingHours) fields.openingHours = openingHours;
  const timeZone = toValue(TIME_ZONE_MODES, options.timeZone, "timeZone");
  if (timeZone) fields.timeZone = timeZone;
  const relatedPois = toValue(RELATED_POIS_MODES, options.relatedPois, "relatedPois");
  if (relatedPois) fields.relatedPois = relatedPois;
  return fields;
}

/** POI filters every places search but geocoding takes; the API applies them to the whole result set. */
const POI_FILTER_KEYS = [
  "poiCategories",
  "brandSet",
  "connectorSet",
  "fuelSet",
  "minPowerKW",
  "maxPowerKW",
] as const;
type PoiFilterKey = (typeof POI_FILTER_KEYS)[number];

function toPlaceFilters(options: Partial<Pick<FuzzySearchInput, PoiFilterKey>>): PlaceFilters {
  const filters: PlaceFilters = {};
  const poiCategories = toPOICategories(options.poiCategories);
  if (poiCategories) filters.poiCategories = poiCategories;
  const brands = toBrands(options.brandSet);
  if (brands) filters.poiBrands = brands;
  const connectors = toConnectorTypes(options.connectorSet);
  if (connectors) filters.connectors = connectors;
  const fuelTypes = toFuelTypes(options.fuelSet);
  if (fuelTypes) filters.fuelTypes = fuelTypes;
  if (options.minPowerKW !== undefined) filters.minPowerKW = options.minPowerKW;
  if (options.maxPowerKW !== undefined) filters.maxPowerKW = options.maxPowerKW;
  return filters;
}

/** Place filters plus countries, which only the searches without a geometry take. */
function withCountries(filters: PlaceFilters, countries?: string[]): SearchFilters | undefined {
  return nonEmpty(countries?.length ? { ...filters, countries } : filters);
}

// The tool inputs each search function maps to SDK parameters
export type FuzzySearchOptions = Pick<
  FuzzySearchInput,
  | "limit"
  | "countries"
  | "position"
  | "radius"
  | "boundingBox"
  | "typeahead"
  | "minFuzzyLevel"
  | "maxFuzzyLevel"
  | "entityTypeSet"
  | "idxSet"
  | PlacesFieldKey
  | SearchExtraFieldKey
  | PoiFilterKey
>;
export type PoiSearchOptions = Pick<
  PoiSearchParams,
  | "limit"
  | "countries"
  | "position"
  | "radius"
  | "boundingBox"
  | "typeahead"
  | PlacesFieldKey
  | SearchExtraFieldKey
  | PoiFilterKey
>;
export type GeocodeOptions = Pick<
  GeocodeSearchParams,
  | "limit"
  | "countries"
  | "position"
  | "boundingBox"
  | "radius"
  | "mapcodes"
  | "extendedPostalCodesFor"
  | "entityTypeSet"
  | PlacesFieldKey
>;
export type NearbySearchOptions = Pick<
  NearbySearchParams,
  "radius" | "limit" | "countries" | PlacesFieldKey | SearchExtraFieldKey | PoiFilterKey
>;

/** Performs a fuzzy search for places, addresses, and POIs with advanced options. */
export async function fuzzySearch(
  query: string,
  options: FuzzySearchOptions = {}
): Promise<DiscoverPlacesResponse> {
  const callParams = tomtomCallParams();

  logger.debug({ query }, "Fuzzy searching via SDK");

  const params: FuzzySearchParams = {
    ...callParams,
    query,
    limit: options.limit ?? 10,
    ...buildPlacesFields(options),
    ...buildSearchExtraFields(options),
  };
  const filters: SearchFilters = toPlaceFilters(options);
  const geographyTypes = toGeographyTypes(options.entityTypeSet, "entityTypeSet");
  if (geographyTypes) filters.geographyTypes = geographyTypes;
  const indexes = toSearchIndexTypes(options.idxSet, "idxSet");
  if (indexes) filters.indexes = indexes;
  params.filters = withCountries(filters, options.countries);
  const geoBias = toGeoBias(options);
  if (geoBias) params.geoBias = geoBias;
  if (options.typeahead !== undefined) params.typeahead = options.typeahead;
  const minFuzzyLevel = toFuzzyLevel(options.minFuzzyLevel, "minFuzzyLevel");
  if (minFuzzyLevel !== undefined) params.minFuzzyLevel = minFuzzyLevel;
  const maxFuzzyLevel = toFuzzyLevel(options.maxFuzzyLevel, "maxFuzzyLevel");
  if (maxFuzzyLevel !== undefined) params.maxFuzzyLevel = maxFuzzyLevel;

  return upstreamCall("tomtom-search", (signal) => discoverPlaces({ ...params, signal }));
}

/** Search specifically for Points of Interest (POIs). */
export async function poiSearch(query: string, options: PoiSearchOptions = {}): Promise<Places> {
  const callParams = tomtomCallParams();

  logger.debug({ query }, "POI searching via SDK");

  const params: FuzzySearchParams = {
    ...callParams,
    query,
    limit: options.limit ?? 10,
    filters: withCountries({ ...toPlaceFilters(options), indexes: ["POI"] }, options.countries),
    ...buildPlacesFields(options),
    ...buildSearchExtraFields(options),
  };
  const geoBias = toGeoBias(options);
  if (geoBias) params.geoBias = geoBias;
  if (options.typeahead !== undefined) params.typeahead = options.typeahead;

  return upstreamCall("tomtom-search", (signal) => discoverPlaces({ ...params, signal }));
}

/** Geocodes an address to coordinates. */
export async function geocodeAddress(
  query: string,
  options: GeocodeOptions = {}
): Promise<GeocodingResponse> {
  const callParams = tomtomCallParams();

  logger.debug({ query }, "Geocoding via SDK");

  const params: GeocodingParams = {
    ...callParams,
    query,
    limit: options.limit ?? 10,
    ...buildPlacesFields(options),
  };
  const filters: NonNullable<GeocodingParams["filters"]> = {};
  if (options.countries?.length) filters.countries = options.countries;
  const geographyTypes = toGeographyTypes(options.entityTypeSet, "entityTypeSet");
  if (geographyTypes) filters.geographyTypes = geographyTypes;
  if (nonEmpty(filters)) params.filters = filters;
  const geoBias = toGeoBias(options);
  if (geoBias) params.geoBias = geoBias;
  // Geocoding has no openingHours, timeZone or POI index
  const mapcodes = toValues(MAPCODE_TYPES, options.mapcodes, "mapcodes");
  if (mapcodes) params.mapcodes = mapcodes;
  const extendedPostalCodesFor = toValues(
    GEOCODING_INDEX_TYPES,
    splitList(options.extendedPostalCodesFor),
    "extendedPostalCodesFor"
  );
  if (extendedPostalCodesFor) params.extendedPostalCodesFor = extendedPostalCodesFor;

  return upstreamCall("tomtom-geocoding", (signal) => geocode({ ...params, signal }));
}

/**
 * Searches for points of interest (POIs) near a location.
 * @param position [longitude, latitude] (GeoJSON convention)
 */
export async function searchNearby(
  position: Position,
  options: NearbySearchOptions = {}
): Promise<DiscoverPlacesResponse> {
  const callParams = tomtomCallParams();
  const radiusMeters = options.radius ?? 1000;

  logger.debug(
    { lng: position[0], lat: position[1], radius: radiusMeters },
    "Nearby search via SDK"
  );

  const placeFilters = toPlaceFilters(options);
  if (!nonEmpty(placeFilters)) {
    throw new IncorrectError(
      "Nearby search needs poiCategories or a POI filter: without one the Search API returns no results",
      { filters: POI_FILTER_KEYS }
    );
  }

  return upstreamCall("tomtom-search", (signal) =>
    discoverPlaces({
      ...callParams,
      signal,
      query: "*",
      geoBias: { position, radiusMeters },
      limit: options.limit ?? 20,
      filters: withCountries(placeFilters, options.countries),
      ...buildPlacesFields(options),
      ...buildSearchExtraFields(options),
    })
  );
}

export type AreaSearchOptions = Pick<
  AreaSearchParams,
  "query" | "center" | "radius" | "polygon" | "boundingBox" | "limit" | "poiCategories" | "language"
>;

/** The area to search: a circle, or a polygon drawn from the polygon or bounding box inputs. */
type SearchArea =
  | { kind: "circle"; circle: Circle }
  | { kind: "polygon" | "boundingBox"; polygon: Polygon };

/**
 * The search area from the tool inputs: center and radius, a polygon or a bounding
 * box. Throws when more than one is given. The handler draws the same area on the map.
 */
export function toSearchArea(
  params: Pick<AreaSearchOptions, "center" | "radius" | "polygon" | "boundingBox">
): SearchArea | undefined {
  if (Boolean(params.center) !== Boolean(params.radius)) {
    throw new IncorrectError("center and radius go together", {
      center: params.center,
      radius: params.radius,
    });
  }
  const given = (["center", "polygon", "boundingBox"] as const).filter((key) => params[key]);
  if (given.length > 1) {
    throw new IncorrectError("Give one search area: center with radius, polygon or boundingBox", {
      given,
    });
  }
  if (params.center && params.radius) {
    return {
      kind: "circle",
      circle: { type: "Circle", coordinates: params.center, radius: params.radius },
    };
  }
  if (params.polygon && params.polygon.length >= 3) {
    const ring = params.polygon.map((p) => [p[0], p[1]]);
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
    return { kind: "polygon", polygon: { type: "Polygon", coordinates: [ring] } };
  }
  if (params.boundingBox) {
    // [[topLeftLon, topLeftLat], [bottomRightLon, bottomRightLat]]
    const [[tlLon, tlLat], [brLon, brLat]] = params.boundingBox;
    return { kind: "boundingBox", polygon: polygonFromBBox([tlLon, brLat, brLon, tlLat]).geometry };
  }
  return undefined;
}

/** Search for POIs within a circle (center + radius), a polygon, or a bounding box. */
export async function searchInArea(params: AreaSearchOptions): Promise<DiscoverPlacesResponse> {
  const callParams = tomtomCallParams();

  const area = toSearchArea(params);
  if (!area) {
    throw new IncorrectError("Give a search area: center with radius, polygon or boundingBox", {});
  }
  const geometry: SearchGeometryInput = area.kind === "circle" ? area.circle : area.polygon;
  logger.debug({ geometryType: area.kind }, "Area search via SDK");

  const searchParams: GeometrySearchParams = {
    ...callParams,
    query: params.query,
    geometries: [geometry],
    limit: params.limit ?? 10,
    filters: nonEmpty(toPlaceFilters(params)),
    ...buildLanguageField(params),
  };

  return upstreamCall("tomtom-search", (signal) => discoverPlaces({ ...searchParams, signal }));
}

export type EVSearchOptions = Pick<
  EvSearchParams,
  | "query"
  | "position"
  | "radius"
  | "connectorTypes"
  | "minPowerKW"
  | "limit"
  | "language"
  | "countries"
  | "cursor"
>;

/** Search for EV charging stations: discoverPlaces filtered to charging locations. */
export async function searchEVStations(params: EVSearchOptions): Promise<Places> {
  const callParams = tomtomCallParams();

  logger.debug(
    { lng: params.position[0], lat: params.position[1], radius: params.radius },
    "Searching EV charging stations via SDK"
  );

  const filters: SearchFilters = { poiCategories: ["CHARGING_LOCATION"] };
  if (params.connectorTypes?.length) filters.connectors = params.connectorTypes;
  if (params.minPowerKW !== undefined) filters.minPowerKW = params.minPowerKW;
  if (params.countries?.length) filters.countries = params.countries;

  return upstreamCall("tomtom-search", (signal) =>
    discoverPlaces({
      ...callParams,
      signal,
      query: params.query || "EV charging station",
      geoBias: toGeoBias(params),
      limit: params.limit ?? 10,
      filters,
      ...buildPlacesFields(params),
    })
  );
}

export interface SearchAlongRouteResult {
  route: Routes;
  pois: DiscoverPlacesResponse;
  summary: {
    routeLengthMeters: number | undefined;
    routeTravelTimeSeconds: number | undefined;
    poiCount: number;
    corridorWidthMeters: number;
  };
}

export type SearchAlongRouteOptions = Pick<
  SearchAlongRouteParams,
  | "origin"
  | "destination"
  | "query"
  | "corridorWidth"
  | "limit"
  | "poiCategories"
  | "language"
  | "routeType"
>;

/**
 * Search for POIs along a route corridor: the route between origin and destination,
 * buffered into a polygon, then searched as a geometry.
 */
export async function searchAlongRoute(
  params: SearchAlongRouteOptions
): Promise<SearchAlongRouteResult> {
  const callParams = tomtomCallParams();

  logger.debug(
    {
      origin: { lng: params.origin[0], lat: params.origin[1] },
      destination: { lng: params.destination[0], lat: params.destination[1] },
      query: params.query,
    },
    "Searching along route via SDK"
  );

  const routeResult = await getRoute([params.origin, params.destination], {
    routeType: params.routeType,
  });

  if (!routeResult.features?.length) {
    throw new NotFoundError(
      "No route connects the origin and destination: check that both can be reached by road."
    );
  }

  const routeFeature = routeResult.features[0];

  // The SDK searches a Polygon or Circle, not a LineString.
  const corridorWidth = params.corridorWidth || 5000;
  const buffered = turf.buffer(routeFeature, corridorWidth / 1000, { units: "kilometers" });
  if (!buffered) {
    throw new FaultError("Could not build the search corridor around the route.");
  }

  const searchParams: GeometrySearchParams = {
    ...callParams,
    query: params.query,
    geometries: [buffered.geometry],
    limit: params.limit ?? 10,
    filters: nonEmpty(toPlaceFilters(params)),
    ...buildLanguageField(params),
  };

  const searchResult = await upstreamCall("tomtom-search", (signal) =>
    discoverPlaces({ ...searchParams, signal })
  );

  return {
    route: routeResult,
    pois: searchResult,
    summary: {
      routeLengthMeters: routeFeature.properties?.summary?.lengthInMeters,
      routeTravelTimeSeconds: routeFeature.properties?.summary?.travelTimeInSeconds,
      poiCount: searchResult.features?.length || 0,
      corridorWidthMeters: corridorWidth,
    },
  };
}

export type ReverseGeocodeOptions = Pick<
  ReverseGeocodeSearchParams,
  "language" | "view" | "radius" | "heading" | "entityType"
>;

/**
 * Reverse geocodes coordinates to an address.
 * @param position [longitude, latitude] (GeoJSON convention)
 */
export async function reverseGeocode(
  position: Position,
  options: ReverseGeocodeOptions = {}
): Promise<ReverseGeocodingResponse> {
  const callParams = tomtomCallParams();

  logger.debug({ lng: position[0], lat: position[1] }, "Reverse geocoding via SDK");

  if (options.entityType !== undefined && options.heading !== undefined) {
    throw new IncorrectError("entityType ignores heading: give one or the other", {
      entityType: options.entityType,
      heading: options.heading,
    });
  }

  const params: ReverseGeocodingParams = {
    ...callParams,
    position,
  };

  const language = toSupportedLanguage(options.language);
  if (language) params.language = language;
  if (options.view) params.geopoliticalView = options.view;
  if (options.radius !== undefined) params.radiusMeters = options.radius;
  if (options.heading !== undefined) params.heading = options.heading;
  const geographyTypes = toGeographyTypes(options.entityType, "entityType");
  if (geographyTypes) params.geographyTypes = geographyTypes;

  return upstreamCall("tomtom-reverse-geocoding", (signal) =>
    sdkReverseGeocode({ ...params, signal })
  );
}
