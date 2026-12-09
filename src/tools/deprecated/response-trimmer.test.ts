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

// Ported from 1.6.16 with the trimmer they test, which trims the deprecated search tools' results.
// Reverse geocoding is a current tool, so its cases stay with the current trimmer.

import { describe, expect, it } from "vitest";
import { expectDropped, expectKept, loadFixture, valuesAt } from "../shared/__fixtures__";
import { requestedSearchFields, trimSearchResponse } from "./response-trimmer";

describe("trimSearchResponse", () => {
  const address = "features[].properties.address";

  it("should return the response unchanged when it is not GeoJSON", () => {
    const response = { error: "No results" };
    expect(trimSearchResponse(response)).toEqual(response);
  });

  it("should trim collection metadata under properties, where the SDK puts it", () => {
    const response = loadFixture("orbis-fuzzy-search");
    const trimmed = trimSearchResponse(response);

    expectDropped(response, trimmed, [
      "properties.queryTime",
      "properties.geoBias",
      // Fuzzy level is a matching internal
      "properties.fuzzyLevel",
    ]);
    // nextCursor pages on, as the tools' cursor input
    expectKept(trimmed, [
      "properties.numResults",
      "properties.totalResults",
      "properties.nextCursor",
    ]);
  });

  it("should trim place features", () => {
    const response = loadFixture("orbis-poi-search");
    const trimmed = trimSearchResponse(response);

    expectDropped(response, trimmed, [
      "features[].properties.score",
      "features[].properties.info",
      "features[].properties.entryPoints",
      "features[].properties.poi.localizedCategories",
      `${address}.countryCodeISO3`,
      `${address}.countrySubdivisionCode`,
      `${address}.countrySubdivisionName`,
      `${address}.localName`,
      `${address}.extendedPostalCode`,
    ]);
    expectKept(trimmed, [
      "features[].geometry.coordinates",
      "features[].properties.distance",
      "features[].properties.poi.name",
      "features[].properties.poi.categories",
      "features[].properties.poi.phone",
      "features[].properties.poi.brands",
      `${address}.freeformAddress`,
      `${address}.postalCode`,
      `${address}.countryCode`,
    ]);
  });

  it("should drop geocode match metadata", () => {
    const response = loadFixture("orbis-geocode");
    const trimmed = trimSearchResponse(response);

    expectDropped(response, trimmed, [
      "features[].properties.matchConfidence",
      "features[].properties.score",
      "features[].properties.entryPoints",
    ]);
    expectKept(trimmed, ["features[].geometry.coordinates", `${address}.freeformAddress`]);
  });

  it("should flatten EV connectors", () => {
    const response = loadFixture("orbis-ev-search");
    const trimmed = trimSearchResponse(response);
    const park = "features[].properties.chargingPark";

    expectDropped(response, trimmed, [
      `${park}.chargingStations`,
      `${park}.connectors[].connector`,
    ]);
    expectKept(trimmed, [
      `${park}.connectors[].type`,
      `${park}.connectors[].ratedPowerKW`,
      `${park}.connectors[].currentType`,
      `${park}.connectors[].count`,
    ]);
    const first = response.features[0].properties.chargingPark.connectors[0];
    expect(valuesAt(trimmed, `${park}.connectors[]`)[0]).toEqual({
      type: first.connector.type,
      ratedPowerKW: first.connector.ratedPowerKW,
      currentType: first.connector.currentType,
      chargingSpeed: first.connector.chargingSpeed,
      count: first.count,
    });
  });

  it("should drop data source ids", () => {
    const response = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [4.89, 52.37] },
          properties: { type: "POI", dataSources: { poiDetails: [{ id: "poi-1" }] } },
        },
      ],
    };

    expectDropped(response, trimSearchResponse(response), ["features[].properties.dataSources"]);
  });
});

describe("requested fields (fixtures)", () => {
  const allRequested = requestedSearchFields({
    openingHours: "nextSevenDays",
    timeZone: "iana",
    mapcodes: ["Local"],
    extendedPostalCodesFor: "POI,PAD",
  });

  it("should read which optional fields the tool parameters ask for", () => {
    expect(allRequested).toEqual({
      openingHours: true,
      timeZone: true,
      mapcodes: true,
      extendedPostalCode: true,
      relatedPois: false,
      addressRanges: false,
    });
    expect(requestedSearchFields({ mapcodes: [], relatedPois: "off" })).toEqual({
      openingHours: false,
      timeZone: false,
      mapcodes: false,
      extendedPostalCode: false,
      relatedPois: false,
      addressRanges: false,
    });
    expect(requestedSearchFields({ relatedPois: "child", addressRanges: true })).toEqual(
      expect.objectContaining({ relatedPois: true, addressRanges: true })
    );
  });

  it("should keep openingHours, timeZone, mapcodes and extendedPostalCode only when requested", () => {
    const response = loadFixture("orbis-poi-search-requested");
    const paths = [
      "features[].properties.poi.openingHours",
      "features[].properties.poi.timeZone",
      "features[].properties.mapcodes",
      "features[].properties.address.extendedPostalCode",
    ];

    expectDropped(response, trimSearchResponse(response), paths);
    expectKept(trimSearchResponse(response, allRequested), paths);
  });
});
