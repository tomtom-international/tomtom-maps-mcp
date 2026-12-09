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
 * How the deprecated search tools trim a result, as release 1.6.16 did.
 */

import type { ConnectorCount } from "@tomtom-org/maps-sdk/core";
import type { Feature, Polygon } from "geojson";
import { type GeometryFeature, toFeature } from "../shared/geometry-response";

/**
 * Optional fields that compact drops unless the caller asked for them with the
 * matching tool parameter (openingHours, timeZone, mapcodes,
 * extendedPostalCodesFor, relatedPois, addressRanges).
 */
interface RequestedFields {
  openingHours?: boolean;
  timeZone?: boolean;
  mapcodes?: boolean;
  extendedPostalCode?: boolean;
  relatedPois?: boolean;
  addressRanges?: boolean;
}

const isSet = (value: unknown) => (Array.isArray(value) ? value.length > 0 : Boolean(value));

/** Which optional search fields a tool call asked for, from its parameters. */
export function requestedSearchFields(params: {
  openingHours?: unknown;
  timeZone?: unknown;
  mapcodes?: unknown;
  extendedPostalCodesFor?: unknown;
  relatedPois?: unknown;
  addressRanges?: unknown;
}): RequestedFields {
  return {
    openingHours: isSet(params.openingHours),
    timeZone: isSet(params.timeZone),
    mapcodes: isSet(params.mapcodes),
    extendedPostalCode: isSet(params.extendedPostalCodesFor),
    relatedPois: isSet(params.relatedPois) && params.relatedPois !== "off",
    addressRanges: isSet(params.addressRanges),
  };
}

/**
 * Flatten the SDK's grouped connectors to the fields an agent reasons about.
 * Drops voltage and current, which follow from the rated power.
 */
function flattenConnectors(connectors: ConnectorCount[]): Array<Record<string, unknown>> {
  return connectors.map((c) => ({
    type: c.connector?.type,
    ratedPowerKW: c.connector?.ratedPowerKW,
    currentType: c.connector?.currentType,
    chargingSpeed: c.connector?.chargingSpeed,
    count: c.count,
  }));
}

/**
 * Trim the properties of an SDK place feature in place.
 *
 * Removes:
 *   - POI: localizedCategories (the category codes stay)
 *   - Charging: chargingPark.chargingStations, per charging point (the connectors summarize them)
 *   - Metadata: dataSources, matchConfidence, info, score, entryPoints
 *   - Address: countryCodeISO3, countrySubdivisionCode(Iso), countrySubdivisionName, localName
 *   - Unless requested: poi.openingHours, poi.timeZone, mapcodes, address.extendedPostalCode,
 *     relatedPois, addressRanges
 */
function trimGeoJSONFeatureProperties(
  props: Record<string, unknown>,
  requested: RequestedFields
): void {
  const poi = props.poi as Record<string, unknown> | undefined;
  if (poi) {
    delete poi.localizedCategories;
    if (!requested.timeZone) delete poi.timeZone;
    if (!requested.openingHours) delete poi.openingHours;
  }

  // The flattened entries replace the SDK's ConnectorCount objects in place.
  const chargingPark = props.chargingPark as Record<string, unknown> | undefined;
  if (chargingPark) {
    delete chargingPark.chargingStations;
    if (Array.isArray(chargingPark.connectors)) {
      chargingPark.connectors = flattenConnectors(chargingPark.connectors as ConnectorCount[]);
    }
  }

  delete props.dataSources;
  delete props.matchConfidence;
  delete props.info;
  delete props.score;
  delete props.entryPoints;
  if (!requested.mapcodes) delete props.mapcodes;
  if (!requested.addressRanges) delete props.addressRanges;
  if (!requested.relatedPois) delete props.relatedPois;

  const address = props.address as Record<string, unknown> | undefined;
  if (address) {
    delete address.countryCodeISO3;
    delete address.countrySubdivisionCode;
    delete address.countrySubdivisionCodeIso; // reverse geocode's countrySubdivisionCode
    delete address.countrySubdivisionName; // duplicate of countrySubdivision
    delete address.localName; // usually same as municipality
    if (!requested.extendedPostalCode) delete address.extendedPostalCode;
  }
}

/**
 * Trim a search result: query timing and internal metadata from the collection summary
 * (result counts and nextCursor stay), and from each place its feature.bbox, the SDK's
 * home for the API's viewport, and the properties {@link trimGeoJSONFeatureProperties} drops.
 */
export function trimSearchResponse(response: unknown, requested: RequestedFields = {}): unknown {
  if (!response) return response;
  const resp = response as Record<string, unknown>;
  if (!Array.isArray(resp.features)) return response;

  const trimmed = structuredClone(resp);
  const summary = trimmed.properties as Record<string, unknown> | undefined;
  if (summary) {
    delete summary.queryTime;
    delete summary.fuzzyLevel;
    delete summary.geoBias;
  }
  for (const feature of trimmed.features as Array<Record<string, unknown>>) {
    delete feature.bbox;
    const props = feature.properties as Record<string, unknown> | undefined;
    if (props) trimGeoJSONFeatureProperties(props, requested);
  }
  return trimmed;
}

/** The outline an area search covered, as a geometry feature. */
export function boundaryFeature(boundary: Feature<Polygon> | null): GeometryFeature[] {
  if (!boundary) return [];
  const shape = boundary.properties?.geometryType;
  const feature = toFeature(boundary.geometry, {
    boundary: typeof shape === "string" ? shape : "polygon",
  });
  return feature ? [feature] : [];
}
