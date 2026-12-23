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
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  GeocodeSearchParams,
  ReverseGeocodeSearchParams,
  RoutingParams,
  TrafficParams,
} from "../../schemas/deprecated/deprecatedSchemas";
import { expectDropped, expectKept, loadFixture } from "../shared/__fixtures__";
import { APP_DATA } from "../shared/app-data";
import { withRecordedOutcome } from "../shared/tool-call-outcome";

const mocks = vi.hoisted(() => ({
  searchService: {
    geocodeAddress: vi.fn(),
    reverseGeocode: vi.fn(),
    fuzzySearch: vi.fn(),
    poiSearch: vi.fn(),
    searchNearby: vi.fn(),
    searchInArea: vi.fn(),
    searchEVStations: vi.fn(),
    searchAlongRoute: vi.fn(),
  },
  getRoute: vi.fn(),
  getTrafficIncidents: vi.fn(),
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

vi.mock("../../services/deprecated/searchService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/deprecated/searchService")>()),
  ...mocks.searchService,
}));
vi.mock("../../services/deprecated/routingService", () => ({ getRoute: mocks.getRoute }));
vi.mock("../../services/traffic/trafficService", () => ({
  getTrafficIncidents: mocks.getTrafficIncidents,
}));
vi.mock("../../utils/logger", () => ({ logger: mocks.logger }));

const {
  areaSearchHandler,
  evSearchHandler,
  fuzzySearchHandler,
  geocodeHandler,
  nearbySearchHandler,
  poiSearchHandler,
  reverseGeocodeHandler,
  routingHandler,
  searchAlongRouteHandler,
  trafficHandler,
} = await import("./handlers");

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.clearAllMocks());

describe("geocodeHandler", () => {
  it("returns the geocoded result for a valid query", async () => {
    const fakeResult = loadFixture("orbis-geocode");
    mocks.searchService.geocodeAddress.mockResolvedValue(fakeResult);
    const response = await geocodeHandler({
      query: "Dam 1, Amsterdam",
      response_detail: "full",
    });
    expect(mocks.searchService.geocodeAddress).toHaveBeenCalledWith("Dam 1, Amsterdam", {});
    expect(response).toEqual({
      content: [{ type: "text", text: JSON.stringify({ ...fakeResult, show_ui: false }) }],
      _meta: { show_ui: false },
    });
    expect(response.content[0].text).not.toContain('"_meta"');
    expect(mocks.logger.error).not.toHaveBeenCalled();
  });

  it("returns a trimmed, minified result by default", async () => {
    const fakeResult = loadFixture("orbis-geocode");
    mocks.searchService.geocodeAddress.mockResolvedValue(fakeResult);
    const response = await geocodeHandler({ query: "Dam 1, Amsterdam", show_ui: false });
    const text = response.content[0].text;
    expect(text).not.toContain("\n");
    const parsed = JSON.parse(text);
    expect(parsed.features[0].properties.address.freeformAddress).toBe(
      fakeResult.features[0].properties.address.freeformAddress
    );
    expect(parsed.features[0].properties.matchConfidence).toBeUndefined();
    expect(parsed).not.toHaveProperty("_meta");
    expect(parsed.show_ui).toBe(false);
    expect(response._meta).toEqual({ show_ui: false });
  });

  it("answers an error from geocodeAddress", async () => {
    mocks.searchService.geocodeAddress.mockRejectedValue(new Error("fail"));
    const { result: response, outcome } = await withRecordedOutcome(() =>
      geocodeHandler({ query: "Bad Address" })
    );
    expect(response.isError).toBe(true);
    expect(response.content[0].text).toContain("fail");
    expect(outcome).toMatchObject({ outcome: "tool_error", errorKind: "UnknownError" });
  });

  it("answers an error when the query is missing", async () => {
    const { result: response, outcome } = await withRecordedOutcome(() =>
      // A missing required input, past the type check, as a client may send it.
      geocodeHandler({} as GeocodeSearchParams)
    );
    expect(response.isError).toBe(true);
    expect(response.content[0].text).toMatch(/error/i);
    expect(outcome).toMatchObject({ outcome: "tool_error" });
  });

  it("returns an empty result with its summary trimmed", async () => {
    // SDK shape: the API summary sits under the collection's properties
    mocks.searchService.geocodeAddress.mockResolvedValue({
      type: "FeatureCollection",
      properties: {
        query: "Empty",
        queryType: "NON_NEAR",
        queryTime: 1,
        numResults: 0,
        offset: 0,
        totalResults: 0,
        fuzzyLevel: 1,
      },
      features: [],
    });
    const parsed = JSON.parse((await geocodeHandler({ query: "Empty" })).content[0].text);
    expect(parsed.properties.query).toBe("Empty");
    expect(parsed.properties.queryTime).toBeUndefined();
    expect(parsed.properties.totalResults).toBe(0);
    expect(parsed.features).toEqual([]);
  });
});

describe("fuzzySearchHandler", () => {
  it("returns the fuzzy search results", async () => {
    mocks.searchService.fuzzySearch.mockResolvedValue({
      summary: { query: "coffee", numResults: 2 },
      results: [{ address: { freeformAddress: "Coffee Shop" } }],
    });
    const response = await fuzzySearchHandler({ query: "coffee", response_detail: "full" });
    expect(mocks.searchService.fuzzySearch).toHaveBeenCalled();
    expect(response.content[0].text).toContain("Coffee Shop");
  });

  it("answers an error from fuzzySearch without its message", async () => {
    mocks.searchService.fuzzySearch.mockRejectedValue(new Error("fuzzy fail"));
    const response = await fuzzySearchHandler({ query: "bad" });
    expect(response.isError).toBe(true);
    expect(response.content[0].text).not.toContain("fuzzy fail");
  });
});

describe("poiSearchHandler", () => {
  it("returns the POI search results", async () => {
    mocks.searchService.poiSearch.mockResolvedValue({
      summary: { query: "restaurant" },
      results: [{ poi: { name: "Test Restaurant" } }],
    });
    const response = await poiSearchHandler({ query: "restaurant", response_detail: "full" });
    expect(response.content[0].text).toContain("Test Restaurant");
  });

  it("answers an error from poiSearch", async () => {
    mocks.searchService.poiSearch.mockRejectedValue(new Error("poi fail"));
    expect((await poiSearchHandler({ query: "bad" })).isError).toBe(true);
  });

  it("keeps openingHours, timeZone, mapcodes and extendedPostalCode when the call asks for them", async () => {
    const fakeResult = loadFixture("orbis-poi-search-requested");
    mocks.searchService.poiSearch.mockResolvedValue(fakeResult);
    const base = { query: "restaurant", show_ui: false };
    const paths = [
      "features[].properties.poi.openingHours",
      "features[].properties.poi.timeZone",
      "features[].properties.mapcodes",
      "features[].properties.address.extendedPostalCode",
    ];

    expectDropped(fakeResult, JSON.parse((await poiSearchHandler(base)).content[0].text), paths);

    const requested = await poiSearchHandler({
      ...base,
      openingHours: "nextSevenDays",
      timeZone: "iana",
      mapcodes: ["Local"],
      extendedPostalCodesFor: "POI",
    });
    expectKept(JSON.parse(requested.content[0].text), paths);
  });
});

describe("nearbySearchHandler", () => {
  it("returns the nearby search results", async () => {
    mocks.searchService.searchNearby.mockResolvedValue({
      summary: { numResults: 1 },
      results: [{ poi: { name: "Nearby Cafe" } }],
    });
    const response = await nearbySearchHandler({
      position: [4.89, 52.37],
      response_detail: "full",
    });
    expect(response.content[0].text).toContain("Nearby Cafe");
  });

  it("answers an error from searchNearby", async () => {
    mocks.searchService.searchNearby.mockRejectedValue(new Error("nearby fail"));
    expect((await nearbySearchHandler({ position: [0, 0] })).isError).toBe(true);
  });
});

describe("evSearchHandler", () => {
  it("returns the stations' connectors", async () => {
    mocks.searchService.searchEVStations.mockResolvedValue(loadFixture("orbis-ev-search"));
    const response = await evSearchHandler({ position: [4.9041, 52.3676], show_ui: false });

    expectKept(JSON.parse(response.content[0].text), [
      "features[].properties.chargingPark.connectors[].type",
      "features[].properties.chargingPark.connectors[].ratedPowerKW",
    ]);
  });

  it("answers an error from searchEVStations", async () => {
    mocks.searchService.searchEVStations.mockRejectedValue(new Error("ev fail"));
    expect((await evSearchHandler({ position: [4.9041, 52.3676] })).isError).toBe(true);
  });
});

describe("the search tools share one trim", () => {
  const summaryDropped = ["properties.queryTime", "properties.fuzzyLevel"];

  it("area search trims the collection summary like the other search tools", async () => {
    const fakeResult = loadFixture("orbis-poi-search");
    mocks.searchService.searchInArea.mockResolvedValue(fakeResult);
    const response = await areaSearchHandler({
      query: "restaurant",
      center: [4.9041, 52.3676],
      radius: 1000,
      show_ui: false,
    });

    expectDropped(fakeResult, JSON.parse(response.content[0].text), summaryDropped);
  });

  it("area search returns its circle as a boundary with response_detail geometry", async () => {
    mocks.searchService.searchInArea.mockResolvedValue(loadFixture("orbis-poi-search"));
    const response = await areaSearchHandler({
      query: "restaurant",
      center: [4.9041, 52.3676],
      radius: 1000,
      show_ui: false,
      response_detail: "geometry",
    });
    const parsed = JSON.parse(response.content[0].text);

    expect(parsed.geometry.features).toEqual([
      expect.objectContaining({
        geometry: expect.objectContaining({ type: "Polygon" }),
        properties: { boundary: "circle" },
      }),
    ]);
  });

  it("EV search trims the collection summary like the other search tools", async () => {
    const fakeResult = loadFixture("orbis-ev-search");
    mocks.searchService.searchEVStations.mockResolvedValue(fakeResult);
    const response = await evSearchHandler({ position: [4.9041, 52.3676], show_ui: false });

    expectDropped(fakeResult, JSON.parse(response.content[0].text), summaryDropped);
  });

  it("search along route trims its POIs like the other search tools", async () => {
    const fakeResult = {
      route: loadFixture("orbis-route"),
      pois: loadFixture("orbis-poi-search"),
      summary: { routeLengthMeters: 45515, routeTravelTimeSeconds: 2496, poiCount: 2 },
    };
    mocks.searchService.searchAlongRoute.mockResolvedValue(fakeResult);
    const response = await searchAlongRouteHandler({
      origin: [4.9041, 52.3676],
      destination: [5.1214, 52.0907],
      query: "petrol station",
      show_ui: false,
      response_detail: "compact",
    });
    const parsed = JSON.parse(response.content[0].text);

    expectDropped(fakeResult, parsed, [
      ...summaryDropped.map((path) => `pois.${path}`),
      "pois.features[].properties.score",
      "route.features[].bbox",
    ]);
    expectKept(parsed, ["route.features[].properties.summary", "pois.features[].properties.poi"]);
  });
});

describe("routingHandler", () => {
  const twoStops: RoutingParams = {
    locations: [
      [1, 2],
      [3, 4],
    ],
  };

  it("returns the route summary without its coordinates", async () => {
    const fakeResult = loadFixture("orbis-route");
    mocks.getRoute.mockResolvedValue(fakeResult);
    const response = await routingHandler(twoStops);
    expect(mocks.getRoute).toHaveBeenCalled();
    const parsed = JSON.parse(response.content[0].text);
    expect(parsed.features[0].properties.summary).toEqual(
      fakeResult.features[0].properties.summary
    );
    expect(parsed.features[0].geometry.coordinates).toBeUndefined();
    expect(mocks.logger.error).not.toHaveBeenCalled();
  });

  it("returns a multi-stop route for 3+ locations", async () => {
    mocks.getRoute.mockResolvedValue({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {} }],
    });
    const response = await routingHandler({
      locations: [
        [1, 2],
        [2, 3],
        [3, 4],
      ],
    });
    expect(mocks.getRoute).toHaveBeenCalled();
    expect(response.content[0].text).toContain("FeatureCollection");
  });

  it("keeps the section types the route analysis of tomtom-plan-route summarises", async () => {
    const sections = {
      leg: [{ startPointIndex: 0, endPointIndex: 9, summary: { lengthInMeters: 10 } }],
      country: [{ countryCodeISO3: "NLD", startPointIndex: 0, endPointIndex: 9 }],
      tunnel: [{ startPointIndex: 2, endPointIndex: 3, name: "IJtunnel" }],
    };
    mocks.getRoute.mockResolvedValue({
      type: "FeatureCollection",
      features: [{ type: "Feature", geometry: null, properties: { sections } }],
    });
    const parsed = JSON.parse((await routingHandler(twoStops)).content[0].text);

    expect(parsed.features[0].properties.sections).toEqual({
      leg: [{ summary: { lengthInMeters: 10 } }],
      country: [{ countryCodeISO3: "NLD" }],
    });
  });

  it("answers an error from getRoute", async () => {
    mocks.getRoute.mockRejectedValue(new Error("fail"));
    const { result: response, outcome } = await withRecordedOutcome(() => routingHandler(twoStops));
    expect(response.isError).toBe(true);
    expect(response.content[0].text).toContain("fail");
    expect(outcome).toMatchObject({ outcome: "tool_error", errorKind: "UnknownError" });
  });
});

describe("trafficHandler", () => {
  it("returns the traffic incidents for a box", async () => {
    mocks.getTrafficIncidents.mockResolvedValue(loadFixture("orbis-traffic"));
    const params: TrafficParams = { bbox: [1, 2, 3, 4] };
    const response = await trafficHandler(params);
    expect(mocks.getTrafficIncidents).toHaveBeenCalled();
    expect(response.content[0].text).toContain('"category":"road-closed"');
    expect(mocks.logger.error).not.toHaveBeenCalled();
  });

  it("passes the lookup options to the service and applies maxResults itself", async () => {
    mocks.getTrafficIncidents.mockResolvedValue(loadFixture("orbis-traffic"));
    const options: Omit<TrafficParams, "bbox"> = {
      language: "nl-NL",
      categoryFilter: ["road-closed", "roadworks"],
      timeValidityFilter: ["present", "future"],
    };
    const response = await trafficHandler({
      bbox: [1, 2, 3, 4],
      show_ui: false,
      maxResults: 1,
      ...options,
    });

    expect(mocks.getTrafficIncidents).toHaveBeenCalledWith([1, 2, 3, 4], options);
    const body = JSON.parse(response.content[0].text);
    expect(body.incidents).toHaveLength(1);
    expect(body.incidentSummary).toMatchObject({ totalIncidents: 2, returnedIncidents: 1 });
  });

  it.each([
    ["keeps", ["present", "future"], "present"],
    ["drops", ["present"], undefined],
  ] as const)("%s timeValidity when the filter is %j", async (_action, filter, expected) => {
    mocks.getTrafficIncidents.mockResolvedValue(loadFixture("orbis-traffic"));
    const response = await trafficHandler({
      bbox: [1, 2, 3, 4],
      timeValidityFilter: [...filter],
    });

    const [incident] = JSON.parse(response.content[0].text).incidents;
    expect(incident.timeValidity).toBe(expected);
  });

  it("gives the traffic app the box to frame, since it draws live incidents itself", async () => {
    mocks.getTrafficIncidents.mockResolvedValue(loadFixture("orbis-traffic"));
    const response = await trafficHandler({ bbox: [1, 2, 3, 4], show_ui: true });

    expect(response[APP_DATA]?.data).toEqual({ bbox: [1, 2, 3, 4] });
  });

  it("answers an error from getTrafficIncidents", async () => {
    mocks.getTrafficIncidents.mockRejectedValue(new Error("fail"));
    const { result: response, outcome } = await withRecordedOutcome(() =>
      trafficHandler({ bbox: [1, 2, 3, 4] })
    );
    expect(response.isError).toBe(true);
    expect(response.content[0].text).toContain("fail");
    expect(outcome).toMatchObject({ outcome: "tool_error", errorKind: "UnknownError" });
  });
});

describe("reverseGeocodeHandler", () => {
  it("returns the address at the coordinates", async () => {
    mocks.searchService.reverseGeocode.mockResolvedValue({
      summary: { queryTime: 1, numResults: 1 },
      addresses: [{ address: { freeformAddress: "Dam Square" }, position: "52.37,4.89" }],
    });
    const response = await reverseGeocodeHandler({
      position: [4.89, 52.37],
    } as unknown as ReverseGeocodeSearchParams);
    expect(mocks.searchService.reverseGeocode).toHaveBeenCalledWith([4.89, 52.37], {});
    expect(response.content[0].text).toContain("Dam Square");
  });

  it("answers an error from reverseGeocode", async () => {
    mocks.searchService.reverseGeocode.mockRejectedValue(new Error("fail"));
    const response = await reverseGeocodeHandler({
      position: [0, 0],
    } as unknown as ReverseGeocodeSearchParams);
    expect(response.isError).toBe(true);
    expect(response.content[0].text).toContain("fail");
  });
});
