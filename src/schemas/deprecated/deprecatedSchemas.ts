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
 * The input schemas of the deprecated tools, as release 1.6.16 published them.
 */

import {
  avoidableTypes,
  connectorTypes,
  type Fuel,
  geographyTypes,
  geopoliticalViews,
  inputSectionTypes,
  type TrafficIncidentTimeValidity,
  trafficIncidentRequestCategories,
} from "@tomtom-org/maps-sdk/core";
import { routeTypes } from "@tomtom-org/maps-sdk/services";
import { z } from "zod";
import { coordinateSchema } from "../routing/common";
import {
  geometryResponseDetailSchema,
  responseDetailSchema,
  uiVisibilityParam,
} from "../shared/responseOptions";

/** The SDK types Fuel but exports no list: keyed, so a fuel it adds or drops fails to compile. */
export const FUEL_TYPES: Record<Fuel, true> = {
  Petrol: true,
  LPG: true,
  Diesel: true,
  Biodiesel: true,
  DieselForCommercialVehicles: true,
  E85: true,
  LNG: true,
  CNG: true,
  Hydrogen: true,
  AdBlue: true,
};

/** For the geography filters, which take a comma-separated string. */
const GEOGRAPHY_TYPES_HINT = `comma-separated: ${geographyTypes.join(", ")}`;

const baseSearchParams = {
  response_detail: responseDetailSchema,

  limit: z
    .number()
    .min(1)
    .max(100)
    .optional()
    .describe("Maximum number of results to return (1-100). Default: 10."),

  language: z
    .string()
    .optional()
    .describe(
      "Preferred language for results using IETF language tags. Examples: 'en-US', 'fr-FR', 'de-DE', 'es-ES'"
    ),

  countries: z
    .array(z.string())
    .optional()
    .describe(
      "Limit results to specific countries using ISO alpha-2 codes. Example: ['US'], ['FR', 'GB'], ['NL', 'DE']"
    ),

  view: z
    .enum(geopoliticalViews)
    .optional()
    .describe("Geopolitical view for disputed territories."),

  cursor: z
    .string()
    .optional()
    .describe(
      "The next page of results: the nextCursor of the previous response, with the same other parameters."
    ),

  extendedPostalCodesFor: z
    .string()
    .optional()
    .describe(
      "Comma-separated index types whose results carry extended postal codes: Geo, PAD, Addr, Str, XStr, and POI for POI results. Default: every type except Geo, so listing types removes the codes from the others. Examples: 'PAD,Addr', 'Geo'."
    ),

  mapcodes: z
    .array(z.string())
    .optional()
    .describe(
      "Include mapcode information in the response. Mapcodes represent specific locations within a few meters and are designed to be short, easy to recognize and communicate. Options: Local, International, Alternative. Examples: ['Local'] (local mapcode only), ['Local', 'Alternative'] (multiple types)."
    ),
};

/** POI search only: geocoding results carry no time zone. */
const timeZoneParams = {
  timeZone: z
    .string()
    .optional()
    .describe(
      "Used to indicate the mode in which the timeZone object should be returned. Values: iana Mode shows the IANA ID which allows the user to determine the current time zone for the POI. Usage examples: timeZone=iana"
    ),
};

const locationBiasParams = {
  position: z
    .array(z.number())
    .length(2)
    .optional()
    .describe(
      "Center position as [longitude, latitude] for location bias (GeoJSON convention). " +
        "Example: [4.89707, 52.377956] for Amsterdam. Not with boundingBox."
    ),

  radius: z
    .number()
    .optional()
    .describe("Search radius in meters around position; needs position."),
};

const boundingBoxParams = {
  boundingBox: z
    .array(z.number())
    .length(4)
    .optional()
    .describe(
      "Bounding box as [minLon, minLat, maxLon, maxLat] (GeoJSON convention). " +
        "Example: [4.8, 52.3, 4.95, 52.45] for Amsterdam area. Not with position."
    ),
};

const poiFilterParams = {
  brandSet: z
    .string()
    .optional()
    .describe("Filter by brand names, comma-separated. Examples: 'Starbucks', 'Marriott,Hilton'."),

  connectorSet: z
    .string()
    .optional()
    .describe(
      "EV connector types, comma-separated. Examples: 'IEC62196Type2CCS', 'IEC62196Type2CableAttached,Chademo', 'Tesla'."
    ),

  fuelSet: z
    .string()
    .optional()
    .describe(`Fuel types, comma-separated: ${Object.keys(FUEL_TYPES).join(", ")}.`),

  minPowerKW: z.number().optional().describe("Minimum charging power in kW for EV stations"),

  maxPowerKW: z.number().optional().describe("Maximum charging power in kW for EV stations"),

  openingHours: z
    .string()
    .optional()
    .describe(
      "List of opening hours for a POI (Points of Interest).Value: `nextSevenDays` Mode shows the opening hours for next week, starting with the current day in the local time of the POI. Usage example: openingHours=nextSevenDays"
    ),
};

const relatedPoisParam = z
  .string()
  .optional()
  .describe(
    "Include related points of interest: 'off', 'child', 'parent' or 'all'. Default: 'off'."
  );

const poiCategoryCodesParam = z
  .array(z.string())
  .max(10)
  .optional()
  .describe(
    "Filter POI results by UPPER_SNAKE_CASE text category codes (e.g. 'RESTAURANT', 'PARKING_GARAGE'), NOT numeric IDs. IMPORTANT: Never guess codes — always call tomtom-poi-categories first with the user's intent as keywords to discover valid codes."
  );

const entityTypeSetParam = z
  .string()
  .optional()
  .describe(
    `Filter results by geographic entity types, ${GEOGRAPHY_TYPES_HINT}. Note: This parameter is for geographic entities only, not POIs. For POI filtering, use poiCategories instead`
  );

export const tomtomFuzzySearchSchema = {
  query: z
    .string()
    .describe(
      "Natural language search query. Works with addresses, POI names, coordinates, or free-form text. Examples: 'restaurants near Central Park', 'IKEA stores', '52.3791,4.8994', 'coffee shops downtown'"
    ),
  ...uiVisibilityParam,
  ...baseSearchParams,
  ...timeZoneParams,
  ...locationBiasParams,
  ...boundingBoxParams,
  ...poiFilterParams,
  typeahead: z
    .boolean()
    .optional()
    .describe(
      "Enable autocomplete mode for partial queries. Use for search-as-you-type interfaces."
    ),
  radius: z
    .number()
    .optional()
    .describe(
      "Search radius in meters around position; needs position. Examples: 1000 (neighborhood), 5000 (city area), 20000 (metro area)."
    ),
  maxFuzzyLevel: z.number().optional().describe("Maximum fuzzy matching level (1-4)"),
  minFuzzyLevel: z.number().optional().describe("Minimum fuzzy matching level (1-4)"),
  entityTypeSet: entityTypeSetParam,
  idxSet: z
    .string()
    .optional()
    .describe(
      "Search only these indexes, comma-separated: 'Geo' (geographies), 'PAD' (point addresses), 'Addr' (address ranges), 'Str' (streets), 'XStr' (cross streets), 'POI'."
    ),
  relatedPois: relatedPoisParam,
  poiCategories: poiCategoryCodesParam,
};

export const tomtomPOISearchSchema = {
  query: z
    .string()
    .describe(
      "Name of the POI to search for. If the intended query is a POI category like 'restaurant', provide an empty string for this param and use the category filter parameter to apply the desired category filter."
    ),
  ...uiVisibilityParam,
  ...baseSearchParams,
  ...timeZoneParams,
  ...locationBiasParams,
  ...boundingBoxParams,
  ...poiFilterParams,
  radius: z
    .number()
    .optional()
    .describe(
      "Search radius in meters around position; needs position. Examples: 1000 (walking), 5000 (driving), 20000 (wide area)."
    ),
  typeahead: z
    .boolean()
    .optional()
    .describe("Autocomplete mode for partial queries. Use for search interfaces."),
  relatedPois: relatedPoisParam,
  poiCategories: poiCategoryCodesParam,
};

export const tomtomNearbySearchSchema = {
  position: z
    .array(z.number())
    .length(2)
    .describe(
      "Center position as [longitude, latitude] for nearby search (GeoJSON convention). " +
        "Example: [4.89707, 52.377956] for Amsterdam. Use precise coordinates from geocoding."
    ),
  ...uiVisibilityParam,
  ...baseSearchParams,
  limit: baseSearchParams.limit.describe(
    "Maximum number of results to return (1-100). Default: 20."
  ),
  ...timeZoneParams,
  ...poiFilterParams,
  radius: z
    .number()
    .optional()
    .describe(
      "Search radius in meters. Default: 1000. Recommended: 500 (walking), 1000 (local), 5000 (driving), 20000 (wide area)."
    ),
  poiCategories: z
    .array(z.string())
    .max(10)
    .optional()
    .describe(
      "POI categories to find, as UPPER_SNAKE_CASE codes (e.g. 'RESTAURANT', 'PARKING_GARAGE'), NOT numeric IDs. Required unless brandSet, connectorSet, fuelSet, minPowerKW or maxPowerKW is given. IMPORTANT: Never guess codes — always call tomtom-poi-categories first with the user's intent as keywords to discover valid codes."
    ),
  relatedPois: relatedPoisParam,
};

export const tomtomGeocodeSearchSchema = {
  query: z
    .string()
    .describe(
      "Full address to convert to coordinates. Include as much detail as possible (street, city, country) for accurate results. Examples: '1600 Pennsylvania Ave, Washington DC', 'Eiffel Tower, Paris, France'"
    ),
  ...uiVisibilityParam,
  ...baseSearchParams,
  ...locationBiasParams,
  ...boundingBoxParams,
  entityTypeSet: entityTypeSetParam,
};

export const tomtomAreaSearchSchema = {
  query: z
    .string()
    .describe(
      "What to search for in the area. Examples: 'restaurant', 'hotel', 'parking', 'pharmacy', 'ATM'."
    ),

  center: z
    .array(z.number())
    .length(2)
    .optional()
    .describe(
      "Center position as [longitude, latitude] for circular area search (GeoJSON convention). Use with radius. " +
        "Example: [4.89707, 52.377956] for Amsterdam."
    ),

  radius: z
    .number()
    .positive()
    .optional()
    .describe(
      "Radius in meters for circular area search. Required with center. Examples: 500, 1000, 5000."
    ),

  polygon: z
    .array(z.array(z.number()).length(2))
    .min(3)
    .optional()
    .describe(
      "Polygon vertices as [[longitude, latitude], ...] (GeoJSON convention). Minimum 3 points, automatically closed. " +
        "Use instead of center/radius for irregular areas."
    ),

  boundingBox: z
    .array(z.array(z.number()).length(2))
    .length(2)
    .optional()
    .describe(
      "Rectangular bounding box as [[topLeftLon, topLeftLat], [bottomRightLon, bottomRightLat]] (GeoJSON convention). " +
        "Use instead of center/radius or polygon. Example: [[4.8, 52.45], [4.95, 52.3]] for Amsterdam area."
    ),

  limit: z
    .number()
    .min(1)
    .max(100)
    .optional()
    .describe("Maximum number of results (1-100). Default: 10."),

  poiCategories: poiCategoryCodesParam,

  language: z
    .string()
    .optional()
    .describe("Language for results (IETF tag). Examples: 'en-US', 'de-DE'."),

  ...uiVisibilityParam,
  response_detail: geometryResponseDetailSchema,
};

export const tomtomEvSearchSchema = {
  query: z
    .string()
    .optional()
    .default("")
    .describe(
      "Search query for EV charging stations. Can be a station name or brand (e.g., 'Tesla Supercharger', 'ChargePoint'). Leave empty to find all nearby stations."
    ),

  position: z
    .array(z.number())
    .length(2)
    .describe(
      "Center position as [longitude, latitude] for EV station search (GeoJSON convention). " +
        "Required for location-based results. Example: [4.89707, 52.377956] for Amsterdam."
    ),

  radius: z
    .number()
    .min(1)
    .optional()
    .describe(
      "Search radius in meters. Without it, results are biased toward position with no distance limit. Examples: 1000 (walking), 5000 (local), 20000 (wide area)."
    ),

  connectorTypes: z
    .array(z.enum(connectorTypes))
    .max(10)
    .optional()
    .describe(
      "Filter by EV connector types: 'IEC62196Type2CableAttached' is Type 2/Mennekes, 'IEC62196Type2CCS' CCS2, 'IEC62196Type1CCS' CCS1, 'IEC62196Type1' Type 1/J1772, 'StandardHouseholdCountrySpecific' a domestic plug."
    ),

  minPowerKW: z
    .number()
    .optional()
    .describe(
      "Minimum charging power in kW. Examples: 7 (slow AC), 22 (fast AC), 50 (DC fast), 150 (ultra-fast DC)."
    ),

  limit: z
    .number()
    .min(1)
    .max(100)
    .optional()
    .describe("Maximum number of results (1-100). Default: 10."),

  language: z
    .string()
    .optional()
    .describe("Language for results (IETF tag). Examples: 'en-US', 'de-DE', 'fr-FR'."),

  countries: z
    .array(z.string())
    .optional()
    .describe("Limit results to countries (ISO alpha-2 codes). Example: ['US'], ['DE', 'FR']."),

  cursor: baseSearchParams.cursor,

  ...uiVisibilityParam,
  response_detail: responseDetailSchema,
};

export const tomtomSearchAlongRouteSchema = {
  origin: z
    .array(z.number())
    .length(2)
    .describe(
      "Route starting point as [longitude, latitude] (GeoJSON convention). " +
        "Use precise coordinates from geocoding. Example: [4.89707, 52.377956]."
    ),

  destination: z
    .array(z.number())
    .length(2)
    .describe(
      "Route ending point as [longitude, latitude] (GeoJSON convention). " +
        "Use precise coordinates from geocoding. Example: [13.404954, 52.520008]."
    ),

  query: z
    .string()
    .describe(
      "What to search for along the route. Examples: 'gas station', 'restaurant', 'coffee', 'hotel', 'EV charging'."
    ),

  corridorWidth: z
    .number()
    .optional()
    .describe(
      "Search corridor width in meters from the route centerline. Default: 5000 (5km). Smaller values = closer to route."
    ),

  limit: z
    .number()
    .min(1)
    .max(100)
    .optional()
    .describe("Maximum number of POI results (1-100). Default: 10."),

  poiCategories: poiCategoryCodesParam,

  language: z
    .string()
    .optional()
    .describe("Language for results (IETF tag). Examples: 'en-US', 'de-DE'."),

  routeType: z
    .enum(routeTypes)
    .optional()
    .describe(
      "Route optimization for the base route: 'fast', 'short', 'efficient' or 'thrilling'. Default: 'fast'."
    ),

  ...uiVisibilityParam,
  response_detail: geometryResponseDetailSchema,
};

/** The routing options as 1.6.16 listed them; tomtom-plan-route's describe its own inputs. */
const routingOptionsSchema = {
  response_detail: geometryResponseDetailSchema,

  routeType: z
    .enum(routeTypes)
    .optional()
    .describe(
      "Route optimization: 'fast' (time-optimized), 'short' (distance-optimized), 'efficient' (fuel-efficient), 'thrilling' (scenic). Default: 'fast'."
    ),

  travelMode: z.enum(["car"]).optional().describe("Transportation mode. Default: 'car'."),

  traffic: z
    .enum(["live", "historical"])
    .optional()
    .describe(
      "Traffic consideration: 'live' (real-time + historical), 'historical' (historical only)."
    ),

  avoid: z
    .array(z.enum(avoidableTypes))
    .optional()
    .describe("Route features to avoid. May increase travel time."),

  departAt: z
    .string()
    .optional()
    .describe(
      "Departure time in ISO format (e.g., '2025-06-24T14:30:00Z'). Cannot be used with arriveAt."
    ),

  arriveAt: z
    .string()
    .optional()
    .describe(
      "Arrival time in ISO format (e.g., '2025-06-24T17:00:00Z'). Cannot be used with departAt."
    ),

  maxAlternatives: z
    .number()
    .optional()
    .describe(
      "Number of alternative routes (0-5). More alternatives = more options but larger response."
    ),
};

export const tomtomRoutingSchema = {
  locations: z
    .array(coordinateSchema)
    .min(2)
    .describe(
      "Ordered list of coordinates [origin, ...intermediateStops, destination]. Minimum 2 (origin + destination); add intermediate positions for multi-stop routes. Use geocoding for accurate coordinates."
    ),
  ...uiVisibilityParam,
  ...routingOptionsSchema,
  vehicleMaxSpeed: z
    .number()
    .positive()
    .optional()
    .describe("Maximum vehicle speed in km/h for commercial routing."),
  vehicleWeight: z.number().positive().optional().describe("Vehicle weight in kg."),
  sectionType: z
    .array(z.enum(inputSectionTypes))
    .optional()
    .describe(
      "Keep only these section types in the route, besides leg. Default: all types the route has. Compact responses drop the map-rendering types (urban, tunnel, motorway, lowEmissionZone, pedestrian, speedLimit, roadShields, vehicleRestricted); they appear only with response_detail 'full'."
    ),
  vehicleHeading: z
    .number()
    .min(0)
    .max(359)
    .optional()
    .describe(
      "Heading of the vehicle at the origin, in degrees clockwise from north (0-359), for a route that starts in the direction of travel."
    ),
};

export const tomtomTrafficSchema = {
  ...uiVisibilityParam,
  response_detail: geometryResponseDetailSchema,

  bbox: z
    .array(z.number())
    .length(4)
    .describe(
      "Bounding box as [minLon, minLat, maxLon, maxLat] (GeoJSON convention). " +
        "Example: [-74.02, 40.70, -73.96, 40.80] for lower Manhattan. Use smaller areas for better results."
    ),

  language: z
    .string()
    .optional()
    .describe(
      "Language for incident descriptions: 'en-GB', 'de-DE', 'fr-FR', 'es-ES'. Default: 'en-GB'."
    ),

  categoryFilter: z
    .array(z.enum(trafficIncidentRequestCategories))
    .optional()
    .describe("Incident categories to return. Default: all categories."),

  timeValidityFilter: z
    .array(z.enum(["present", "future"] satisfies TrafficIncidentTimeValidity[]))
    .optional()
    .describe(
      "Which incidents to return by time: 'present' (happening now), 'future' (planned, e.g. road works). Default: ['present']."
    ),

  maxResults: z
    .number()
    .min(1)
    .max(1000)
    .optional()
    .describe(
      "Maximum number of incidents to return (1-1000). Default: 100. " +
        "When more incidents match, the most severe are returned and the response includes an incidentSummary with full totals."
    ),
};

export type FuzzySearchParams = z.input<z.ZodObject<typeof tomtomFuzzySearchSchema>>;
export type PoiSearchParams = z.input<z.ZodObject<typeof tomtomPOISearchSchema>>;
export type NearbySearchParams = z.input<z.ZodObject<typeof tomtomNearbySearchSchema>>;
export type GeocodeSearchParams = z.input<z.ZodObject<typeof tomtomGeocodeSearchSchema>>;
export type AreaSearchParams = z.input<z.ZodObject<typeof tomtomAreaSearchSchema>>;
export type EvSearchParams = z.input<z.ZodObject<typeof tomtomEvSearchSchema>>;
export type SearchAlongRouteParams = z.input<z.ZodObject<typeof tomtomSearchAlongRouteSchema>>;
export type RoutingParams = z.input<z.ZodObject<typeof tomtomRoutingSchema>>;
export type TrafficParams = z.input<z.ZodObject<typeof tomtomTrafficSchema>>;

export const tomtomReverseGeocodeSearchSchema = {
  position: coordinateSchema.describe(
    "Position as [longitude, latitude] to reverse geocode (GeoJSON convention). " +
      "Precision to 4+ decimal places recommended. Example: [4.89707, 52.377956]."
  ),
  ...uiVisibilityParam,
  response_detail: responseDetailSchema,
  language: z
    .string()
    .optional()
    .describe(
      "Preferred language for results using IETF language tags. Examples: 'en-US', 'fr-FR', 'de-DE', 'es-ES'"
    ),
  view: z
    .enum(geopoliticalViews)
    .optional()
    .describe("Geopolitical view for disputed territories."),
  radius: z.number().optional().describe("Search radius in meters. Default: 100"),
  heading: z
    .number()
    .optional()
    .describe("Heading direction in degrees (0-360) for improved accuracy on roads"),
  entityType: z
    .string()
    .optional()
    .describe(
      `Filter by geography entity types, comma-separated: ${geographyTypes.join(", ")}. ` +
        "Not with heading, which the API then ignores."
    ),
};

export type ReverseGeocodeSearchParams = z.input<
  z.ZodObject<typeof tomtomReverseGeocodeSearchSchema>
>;
