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

import { describe, expectTypeOf, it } from "vitest";
import type * as Deprecated from "../schemas/deprecated/deprecatedSchemas";
import type { DynamicMapParams } from "../schemas/map/dynamicMapSchema";
import type { PlanRouteParams } from "../schemas/routing/planRouteSchema";
import type {
  DiscoverPlacesParams,
  LocatePlaceParams,
} from "../schemas/search/discoverPlacesSchema";
import type { GetTrafficParams } from "../schemas/traffic/trafficSchema";
import type { RouteOptions as DeprecatedRouteOptions } from "../services/deprecated/routingService";
import type * as DeprecatedSearch from "../services/deprecated/searchService";
import type { RouteOptions } from "../services/routing/routingService";
import type {
  FuzzySearchOptions,
  LookupOptions,
  ReverseGeocodeOptions,
} from "../services/search/searchService";
import type { TrafficIncidentsOptions } from "../services/traffic/types";

// Each service's options type lists the tool inputs it maps to SDK parameters,
// and the SDK parameter types check those mappings. These assertions close the
// other side: a tool input that is in neither the options nor the handler's own
// list fails `pnpm type-check`, so a new schema key cannot be dropped silently.
// toolInputsReachApi.test.ts then checks at runtime that each mapping reaches
// the request, and each `where` mode's inputs.

/** Inputs every handler consumes itself: they shape the tool result. */
type HandlerInput = "show_ui" | "response_detail";

/** The tool inputs neither the service options nor the handler take: must be never. */
type Unmapped<Schema, Options, Handled extends PropertyKey = never> = Exclude<
  keyof Schema,
  keyof Options | HandlerInput | Handled
>;

describe("every tool input is mapped", () => {
  it("plan route", () => {
    // The handler plans extra routes for these, reverse-geocodes the checkpoints and lists the
    // guidance as directions.
    type Orchestrated =
      | "locations"
      | "insertStops"
      | "compareWithUsualRoute"
      | "checkpoints"
      | "directions";
    expectTypeOf<Unmapped<PlanRouteParams, RouteOptions, Orchestrated>>().toBeNever();
  });

  it("dynamic-map route plans", () => {
    type RoutePlan = NonNullable<DynamicMapParams["routePlans"]>[number];
    type Drawn = "origin" | "destination" | "waypoints" | "label" | "color";
    expectTypeOf<Unmapped<RoutePlan, RouteOptions, Drawn>>().toBeNever();
  });

  it("traffic", () => {
    expectTypeOf<
      Unmapped<GetTrafficParams, TrafficIncidentsOptions, "where" | "maxResults">
    >().toBeNever();
  });

  it("discover places", () => {
    // The handler resolves `where` to a scope and picks the search for it.
    expectTypeOf<
      Unmapped<DiscoverPlacesParams, FuzzySearchOptions, "query" | "where">
    >().toBeNever();
  });

  it("locate place", () => {
    // The handler resolves `where` to a scope, and reverse geocodes a `position`.
    expectTypeOf<
      Unmapped<
        LocatePlaceParams,
        LookupOptions & ReverseGeocodeOptions,
        "query" | "where" | "position"
      >
    >().toBeNever();
  });

  it("deprecated tools", () => {
    expectTypeOf<
      Unmapped<Deprecated.GeocodeSearchParams, DeprecatedSearch.GeocodeOptions, "query">
    >().toBeNever();
    expectTypeOf<
      Unmapped<Deprecated.FuzzySearchParams, DeprecatedSearch.FuzzySearchOptions, "query">
    >().toBeNever();
    expectTypeOf<
      Unmapped<Deprecated.PoiSearchParams, DeprecatedSearch.PoiSearchOptions, "query">
    >().toBeNever();
    expectTypeOf<
      Unmapped<Deprecated.NearbySearchParams, DeprecatedSearch.NearbySearchOptions, "position">
    >().toBeNever();
    expectTypeOf<
      Unmapped<Deprecated.AreaSearchParams, DeprecatedSearch.AreaSearchOptions>
    >().toBeNever();
    expectTypeOf<
      Unmapped<Deprecated.EvSearchParams, DeprecatedSearch.EVSearchOptions>
    >().toBeNever();
    expectTypeOf<
      Unmapped<Deprecated.SearchAlongRouteParams, DeprecatedSearch.SearchAlongRouteOptions>
    >().toBeNever();
    expectTypeOf<
      Unmapped<
        Deprecated.ReverseGeocodeSearchParams,
        DeprecatedSearch.ReverseGeocodeOptions,
        "position"
      >
    >().toBeNever();
    expectTypeOf<
      Unmapped<Deprecated.RoutingParams, DeprecatedRouteOptions, "locations">
    >().toBeNever();
    expectTypeOf<
      Unmapped<Deprecated.TrafficParams, TrafficIncidentsOptions, "bbox" | "maxResults">
    >().toBeNever();
  });
});
