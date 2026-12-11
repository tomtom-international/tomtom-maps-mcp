# Agent Toolkit — Tools

The tool registry, the `ToolEntry` shape, and how to add / replace / remove tools.
See [base reference](../agent-toolkit.md) for setup and `MapAgentOptions`.

---

## `DEFAULT_TOOLS` registry

Flat record of the 25 default tools; `TOOL_NAMES` lists their names and `ToolName` is the union type. The traffic
history tools register only with a MOVE Portal key — see [Traffic tools](#traffic-tools). No default tool runs
model-written code in the page; MapLibre work no tool covers is a [custom tool](#add-a-custom-tool).

- **Location**: `locatePlace`. `locatePlace` with no `query` names the place at its
  `where: { mode: 'nearby' }` point (`position`, `viewport: true` for the map centre at any zoom, or `alongRoute`), and
  otherwise returns its pick with up to three `alternatives`, other places the name matched (a venue's with its
  address), `matchNote` when none is named exactly what was asked, and `ambiguityNote` when several are. A location of `setRoute`, `editRouteWaypoints` or `findReachableAreas`
  takes `{ viewport: true }` for the map centre, and every location input (`discoverPlaces`' `where.nearby` too)
  takes `{ myLocation: true }` for where the user is ([Device location](#device-location)); `recallState()` returns the view in `camera: { center, zoom, bbox,
  pitch, bearing }`
- **Places & search**: `discoverPlaces`, whose `poiCategories` takes plain words ("italian restaurant") or exact codes. It asks for the next seven days of opening
  hours and each place's time zone, and takes `chargers: { minPowerKW?, maxPowerKW?, connectors? }`, which alone
  searches charging locations. Its result lists five places, or `limit` of them, each with `distance` (whole meters), `openingHours:
  { openNow?, today?, closesAt?, opensAt?, openDays? }` and a charging park's `connectors`, and counts every place it
  returned `byCategory`, every charging park `byConnector` (`{ connectorType, ratedPowerKW?, stations, connectors }`)
  and how many are `openNow`. `limit` sets how many places it returns and shows, best first (by default every place
  found, up to 100, or 10 for `maxDetour`, of which one detour request returns at most 20); `moreMatched: true` says
  more matched than it returned, so the counts cover only those places. `sortBy: 'detourOffset'` lists the
  first stops the drive reaches. A search in `within` outlines, a route corridor or a range keeps only the places
  inside them, which the service applies only roughly; `within` areas list their places nearest each area's center
  first, the areas taken in turn. A listed place's hours say whether that one is open now or on
  a given day; which of the others are open is `analyseDatasets`. `deriveDatasets` and `recallState` on a places dataset return the same
  counts and per-place fields. `locatePlace` of a venue returns `distance`, `openingHours` and `connectors`.
- **Named areas**: a `where.queries` lookup (`discoverPlaces`, `getTrafficIncidents`) geocodes the area, and an area can be a whole country. `getTrafficIncidents` rejects one over 10,000 km², so name a
  city or a region. When the candidates carry only its generic words ("Utrecht city centre" → City Centres
  elsewhere), it is looked up again by the word they lost. The candidate called the name, in the area after the
  comma, wins ("Sant Antoni, Barcelona" is the neighborhood, not Sant Antoni de Vilamajor); a district the geocoder
  knows only by its neighborhoods is every one of them in its town ("Eixample", "De Pijp"). `locatePlace` takes its
  area in `within.query`
- **Named places**: a name `locatePlace`, a route stop or a `nearby` query resolves (`locatePlaces`) is searched over
  every index first, which ranks 10 candidates: those in the area after the comma first, judged by
  municipality, region or country (a part such as "UK" or "Holland" by its country code), then the one called what was
  asked ("Dam Square, Amsterdam" is not the business in Zeist; "Amsterdam Centraal" is not in Indiana). A first named
  exactly that, in that area, and no street, is the answer with no other request. Otherwise the area geocode's first,
  when called what was asked in that area, is taken ("De Jordaan, Amsterdam" is the neighborhood, boundary included).
  Else the search's first when called what was asked, an abbreviation matching the words it shortens one for one
  ("Oxford St" is Oxford Street, not Oxford Avenue or New Oxford Street) and a house number exactly. Else a street or
  square of that name in that area ("Marienplatz, Munich"; "Dam Square, Amsterdam" is Dam, by its local name). A
  place inside the bounds of the area after the comma is in it, whatever language its address uses ("Hofbräuhaus,
  Munich" in München). A country's name, or a former one, asks the area geocode first ("Greece" is not Greece, NY;
  "Turkey" is Türkiye). A route stop, range origin or `nearby` place that resolves
  only to a place neither called the name nor in its area is refused with an error asking for a more precise name or a position; `locatePlace` still
  answers with its best pick
- **Routing**: `setRoute`, `editRouteWaypoints({ replace?, remove?, origin?, destination?, stops?, show? })` — every edit in one
  recalculation, applied in that order; `stops` go where they fit best along the route
- **A point along a route**: `alongRoute: { routeId?, travelTimeSeconds | distanceMeters }` ("1 hour into the drive",
  "50 km in") reads the point off the selected alternative of a stored route, shown or hidden, with no recalculation.
  `moveCamera`'s `where` flies there, the `nearby` bias of `discoverPlaces` and `locatePlace` searches around it, and
  `locatePlace` with no `query` names the place there. Each returns
  `routePoint: { routeId, routeIndex, position, travelTimeInSeconds, distanceInMeters }`; a hidden route uses index 0,
  and a value past the end lands on the destination
- **A part of a route**: `stretch` on `discoverPlaces` (`where.route` or `maxDetour`) and `getTrafficIncidents`
  (`where.route`) keeps part of the selected alternative. `from` and `to` are each `travelTimeSeconds` or
  `distanceMeters`, the same fields as `alongRoute`, or `percent` of the length; `last` is the final part in those
  fields. Countries (ISO alpha-2 or alpha-3) and section types narrow it further. A hidden route uses alternative 0,
  and a value past the end lands on the destination. The result's `searchedStretch` names the alternative and the
  parts covered. `maxDetour` searches the selected alternative with or without a stretch. A point into the drive stays
  `alongRoute`
- **Reachable areas**: `findReachableAreas({ origins, budgets, when?, show, fillStyle?, originPins?, fitBounds?, hidePreviousDatasets? })` → `{ datasetId, ranges, departAt?, skipped? }` — calls `calculateReachableRanges`, in private preview: the API key needs Calculate Reachable Range access ([routing.md](../routing.md#reachable-ranges-isochrones)). Each budget in `ranges` carries the `areaKm2` its polygon covers, which the polygon's properties and `recallState` keep too
- **Departure time**: `when` on `findReachableAreas`, and `setRoute`'s `parameters.when` with its `option` (`departAt` or `arriveBy`), is an ISO 8601 `date`, or a coming `day` (`today`, `tomorrow`, `weekday`, `monday` … `sunday`) at a `time` (`HH:mm`), so the model names "8:00 on a weekday" without knowing today's date. The day comes from the device's calendar; a time without a UTC offset is the wall-clock time at the origin (the destination for `arriveBy`)
- **The camera after a show**: every tool whose `show` is a boolean (`setRoute`, `editRouteWaypoints`,
  `findReachableAreas`, `getTrafficAreaAnalytics`, `getTrafficIncidents`) takes `fitBounds`, default `true`; `false`
  shows the result and keeps the map where it is. `updateDatasetDisplay`'s `fitBounds` defaults to fitting when the
  call names datasets to show (`add` / `addMatching`) or a focus finds sections, so a restyle of the latest dataset
  keeps the camera where it is. The places and custom-dataset tools, whose `show` is an
  object, take its `zoomMode: 'auto' | 'none'`
- **Custom datasets**: `addCustomSource`, `setCustomLayers` — [custom-datasets.md](./custom-datasets.md)
- **Traffic incidents**: `getTrafficIncidents` ([below](#gettrafficincidents-where)); `updateDatasetDisplay`'s `focus`
  highlights some of them; `clusterIncidents` groups them into hotspots ([Traffic tools](#traffic-tools))
- **Live refresh**: `setDatasetMonitor({ id, enabled, intervalMs? })` → `{ id, monitors: 'route' | 'incidents' | 'derived' | 'eventRule', enabled, alreadyInState? }`
  keeps any dataset or event rule live, or pauses it, by its id alone: a route recalculates (live-traffic delays) and
  an incidents dataset re-fetches on a cadence (`intervalMs`, default 60 s; only a shown incidents dataset), a dataset
  `deriveDatasets` wrote with `persist: 'monitor'` or an analysis `analyseDatasets` kept re-derives when its sources
  change, and an event rule checks its condition, keeping its alerts while paused. A new event rule takes an id no dataset holds
  when it is created. `alreadyInState: true` says a route, incidents or event rule monitor already was in that state, so an
  enable of a route or incidents monitor ignored a new `intervalMs`. A traffic history dataset never refreshes and returns `{ error }`. `setRoute` and
  `getTrafficIncidents` arm one as they load with `monitor: true | { intervalMs }`
- **Traffic history**: `getTrafficAreaAnalytics`, the usual traffic of an area or its traffic on chosen dates, and
  `compareTraffic` ([Traffic tools](#traffic-tools)). Their `area` is exactly one of `query` (a named area, read
  within its boundary), `datasetId` (a places, ranges or custom dataset id, or a place id: its polygons),
  `boundingBox` or `viewport: true`. They need the MOVE Portal key of `services.trafficAreaAnalytics`
  ([base reference](../agent-toolkit.md#mapagentoptions)); the look of the hexgrid is `setMapStyling`'s
- **Event rules (geofence / proximity / threshold alerts)**: `createEventRule`; `setDatasetMonitor({ id: ruleId, enabled })` pauses and resumes one; `recallState({ slice: 'eventRules' })` reads them; app-defined watches: the `createEventRule` function ([below](#create-an-event-rule-in-a-custom-tool))
- **Data tools (scopable)**: `analyseDatasets`, `deriveDatasets` — [data-tools.md](./data-tools.md); app-defined derivations: the `deriveDatasets` function ([below](#derive-a-dataset-in-a-custom-tool)); app-defined analyses: the `analyseDatasets` function ([below](#run-an-analysis-in-a-custom-tool))
- **Map display**: `updateDatasetDisplay` — which datasets of a slice show, and the display options their tool
  took, such as a polygon's fill; colors and widths are `setMapStyling`'s
- **Map control**: `moveCamera({ where?, zoomBy?, pitch?, bearing? })` (`where` is `{ boundingBox, padding? }`,
  `{ datasetIds, padding? }` to frame loaded datasets of any kind, `{ position, zoom? }` or `{ alongRoute, zoom? }`, not
  with `zoomBy`), `setMapLocale`
- **Map styling**: `setMapStyling` — the standard style (`styleId`, switched before its other fields), what the base map shows (layer groups, POI icons, the live traffic overlays) and how it looks, and the look of every layer the agent drew
- **MapLibre direct**: `setLayerProperties` (`changes: [{ layerId, paint?, layout? }]`). `layerId` is an exact id, or part of one matching every layer whose type takes the property; a change with neither `paint` nor `layout` reads the matching layers. Each change returns `{ layerIds, set, errors? }`, or `{ layers }` for a read
- **State**: `recallState`, `setDatasetMode`, `resetState`
- **Utilities**: `clarifyIntent`, `help`

Names are stable; reference entries as `DEFAULT_TOOLS.locatePlace`. Fourteen entries are builders (`ToolEntryBuilder`):
`discoverPlaces`, `analyseDatasets`, `deriveDatasets`, `setRoute`, `getTrafficIncidents`, `clusterIncidents`,
`createEventRule`, `setDatasetMonitor`, `getTrafficAreaAnalytics`, `updateDatasetDisplay`,
`moveCamera`, `addCustomSource`, `setMapStyling`, `recallState`. Call one with `ToolBuildOptions` to get its `ToolEntry` before you spread or wrap it.

`TOOLS_BY_DATASET_KIND` maps each `DatasetKind` to the tools dropped when `datasets[kind].enabled` is `false`.
`updateDatasetDisplay` narrows its `slice` to the enabled kinds, and `setDatasetMonitor` its description; both stay
whatever kinds are disabled. `TOOLS_REQUIRING_MAP` lists the default tools an agent created without
a map leaves out (`requiresMap`).

`getDefaultToolPrompts()` returns `Record<ToolName, readonly string[]>` of every tool's `examplePrompts` — chat-UI starter
suggestions from the same source as the `help` tool.

### Notes on specific tools

- **`setMapStyling`** — `{ styleId?, set?, reset?, preset?, theme? }`, applied in the order styleId → reset → preset → theme → set.
  `set` takes every knob id of the `StylingFoundationsModule`, `BaseMapModule`, `POIsModule`, `TrafficFlowModule`,
  `TrafficIncidentsModule` and `TerrainModule` catalogs, under the map-wide prefixes `''`, `pois.`, `traffic.flow.`,
  `traffic.incidents.` and `terrain.`: `labels.sizeFactor`, `groups.buildings3D.visible`, `pois.visible`,
  `pois.filters.categories.values`, `traffic.flow.visible`, `traffic.incidents.filters.magnitudes.values`,
  `terrain.elevation.visible`, … (not the base map's `buildings3D.hover.*` and `buildings3D.click.*`, which show only under
  a base-map event handler the agent never registers); `reset: true` resets every knob, visibility included, or pass ids; `preset` calls `applyMapPreset`;
  scopable: the classifier emits `{ kinds }` from `look`, `baseMap`, `pois`, `trafficFlow`, `trafficIncidents`, `terrain`
  and the `set` description lists only those families' ids, a long value list several knobs share (the label fonts,
  road categories) written once as `$name = …`, while any id stays settable; an unknown id is refused with
  the closest ones (`did you mean pois.label.color?`);
  the layers the agent drew take their module catalogs under `places.` (`PlacesModule`, the ranges' origin pins too),
  `routes.` (`RoutingModule`), `geometries.` (custom datasets drawn in a fill style, place boundaries, ranges drawn as geometries),
  `ranges.` (`ReachableRangesModule`), `traffic.areaAnalytics.` and `traffic.incidentDetails.`, minus `visible`,
  `markerType` and `fill.style`, which the display tools set per dataset; families `places`, `routes`, `geometries`,
  `ranges`, `trafficAreaAnalytics`, `trafficIncidentDetails`; each slice's `SliceKnobs` (`state.routing.knobs`,
  `state.places.geometriesKnobs`, …) sets the knob on every module of that kind and on each one created later;
  `theme: { colors | imageUrl, mode }` themes the map and returns `switchedStyle` when it had to switch the standard style. A call that sets `styleId` keeps that style.
  See [map-styling.md](../map-styling.md), [map-theming.md](../map-theming.md).
- **`setMapLocale`** — `{ language?, geopoliticalView? }`, at least one. Sets each on the map and in `TomTomConfig`,
  so later searches follow; `geopoliticalView` from `geopoliticalViews`, `null` resets to the default view.
  `tools: { setMapLocale: createSetMapLocaleTool({ geopoliticalView: false }) }` keeps it as `{ language }` alone (see
  [Replace / remove default tools](#replace--remove-default-tools)).
- **`setRoute`** — requests every travel time (`computeTravelTimeFor: 'all'`) and, besides the default sections,
  `curve` and `curvyStretch`, which the SDK finds in the geometry with no extra request (no guidance, so a turn at a
  junction counts as a curve). Each route summary also carries
  `sectionCounts` (`tollRoad`, `ferry`, `traffic`, … above zero), the `countries` crossed (ISO3), `via`, its main
  roads (`getImportantRoads`; among alternatives, those on its `sections.distinct`), and `timeInCurvesPercent`, the
  share of its travel time in curves (absent below 0.5%). An alternative adds
  `comparedToBest: { adds?, avoids? }`, the section counts it takes on and stays clear of against route 0
  (`compareRoutes`). A route held up by traffic adds `jams: { count, first }`, `first` being the jam met first:
  `startsAfterMeters`, `lengthInMeters`, `delayInSeconds`, its `road` and `categories`. `editRouteWaypoints` and `recallState({ slice: 'routing', id })` return the same summary.
  It takes no display options beyond `show` and `fitBounds`: the pins are `updateDatasetDisplay`'s `waypoints`, the summary bubbles
  `setMapStyling`'s `routes.summaryBubbles.visible`.
- **`updateDatasetDisplay`** — `{ slice, add?, remove?, addMatching?, removeMatching?, drop?, fitBounds?, … }` shows,
  hides or drops datasets of one slice; `{ clear: true }` with no `slice` hides everything every slice draws. A builder:
  the `slice` enum drops the slices of disabled kinds, but `ranges` always stays. Places add `markerType` and `geometry` (boundaries). Routing
  adds `waypoints`, `selectedIndex`, `focus` and `planningSlots: true`, which shows the staged waypoints without a route.
  Ranges add `fillStyle` and `originPins`, custom `fillStyle`, which also switches a dataset drawn with layers to its
  polygons in that style, and trafficIncidents `focus: { incidentIds, reason? }`, `{ roads, reason? }` for the
  incidents on those road numbers, or `{ categories, reason? }` for those of the categories (`['road-closed']`), which highlights those incidents of the
  dataset `add` / `addMatching` names first, else the latest the call leaves shown, else the latest, and dims the rest
  (the result's `focusedIncidents` is `{ datasetId, focusedCount, droppedIds }`; ids none of which are on that dataset
  refuse the call before it changes the map, as does a focus with `clear` and no `add` / `addMatching`; a hidden
  dataset the focus lands on is shown without moving the camera). `focus: null` clears the focus of the datasets `add` / `addMatching`
  name, or of every one, and the result's `focusCleared` lists them. Each display option a producer took when it drew
  the dataset changes here, never by recalculating it.
  `waypoints: false` hides a dataset's pins, which monitor ticks and re-shows keep until the dataset is hidden
  (`RoutingState.setWaypointsShown`, or `showDataset(id, { showWaypoints })` for a hidden one); `selectedIndex` calls `RoutingModule.selectRoute`; `focus: { sectionTypes?, roads?, pick? }`
  rings sections of each targeted dataset's selected route with `setSectionFocus` and fits the camera to them, and
  `focus: null` clears the ring. `sectionTypes` are the counted types plus `motorway`, `distinct`, `leg`, `country`,
  `curve` and `curvyStretch`, `roads` match road numbers or street names, and `pick` is `'all'` (default), `'longest'`,
  `'mostDelay'`, `'curviest'` (highest `curvinessScore`) or a 0-based index in driving order. Drawing every curve is
  `setMapStyling`'s `routes.sections.curve.visible` and `routes.sections.curvyStretch.visible`. With no `add` / `addMatching`, the display fields of places, routing, ranges and custom target the latest dataset; the result's `focused` lists
  each dataset's `sectionCount` and `lengthInMeters`. The camera moves only for `add` / `addMatching` or a focus that
  finds sections. A monitor tick keeps the selected alternative and rings the same focus on the recalculated route.
- **Errors** — a failed TomTom service or map call returns `{ error, code }`, `code` being the `SDKErrorCode`, the
  error text ending with whether retrying helps.
- **`recallState`** — reads state, never fetches. No args: session snapshot (every dataset slice's index, dataset
  modes, `camera` — the map view's centre, zoom, bounds, pitch and bearing — map style, POIs, traffic). `{ slice }`: that slice's index; `routing`'s also lists the `planningSlots` staged for
  the next `setRoute`. `{ slice, id }`: one dataset's summarized detail. Slices: `places`, `routing`, `ranges`,
  `geometries` (place footprints and ranges polygons), `custom` (every custom dataset with its profile, `source`,
  `display` — `{ layerCount }` or `{ fill }` — and `shown`), `trafficIncidents`, `trafficAreaAnalytics`, `eventRules`
  (each event rule, whether it's firing, and its alert log; `id` narrows to one, `sinceMs` to the newer events).
- **`help`** — `{ mode: 'summary' | 'detail', query?, tag? }`, surfacing each tool's `description`, `examplePrompts` and `relatedTools`.
- **`setDatasetMode`** — `{ slice, mode }`; see [state.md](./state.md).

---

## `ToolEntry` shape

```ts
type ToolEntry<S extends ToolState = ToolState, Scope = unknown> = {
    description: string;            // sent to the model
    inputSchema: z.ZodType;         // Zod-validated input
    outputSchema?: z.ZodType;       // structured output (dropped when outputSchemas: false)
    execute: (input: any, state: S, options?: ToolExecuteOptions) => Promise<any>; // never throw — return { error }

    // classifier and help metadata
    classificationPrompt?: string;  // one-liner the classifier reads (never the description)
    tags?: string[];                // category labels, filterable in help
    examplePrompts?: string[];      // shown by help
    relatedTools?: string[];        // listed by help
    dependsOn?: string[];           // tools that must run first; shown to the classifier

    // loop control
    alwaysActive?: boolean;         // active every step regardless of the classifier
    endsTurnOnCall?: boolean;       // calling it stops the loop (e.g. a tool whose UI collects the answer)
    requiresMap?: boolean;          // only shows, moves or styles a map: left out of an agent created without one

    // per-turn scope — data-tools.md
    scopeSchema?: z.ZodType<Scope>; // shape of `toolScopes[name]` the classifier emits
    scopePrompt?: string;           // explains the scope shape to the classifier
};
```

`inputSchema` must have an object at its root: a model API refuses a tool whose parameters are a union or a single value, so `createMapAgent` throws a `TypeError` naming it. Put a choice in a field of the object, such as `kind: z.enum([...])`, instead of a `z.discriminatedUnion` at the root.

The agent makes every object in an `inputSchema` strict, nested ones included, a scope's rebuilt one too: a key the model invents fails the call with `Unrecognized key "<name>".` at its path, the key it likely meant (`Did you mean "radiusMeters"?`) and the keys the object takes, which the model sees and can correct, rather than vanishing from `input`. An object built open to other keys (`z.looseObject`, `.catchall()`) stays open, and a `z.intersection` is left as it is. The SDK services behave the same way for their own parameters (`services-config.md`).

### Cancellation — `options.signal`

`execute`'s third argument carries the AI SDK's `abortSignal` for the call, which fires when the turn is cancelled:

```ts
type ToolExecuteOptions = { signal?: AbortSignal };
```

Forward it to every `@tomtom-org/maps-sdk/services` call; an aborted call rejects with `SDKAbortError`:

```ts
import { geocode, SDKAbortError } from '@tomtom-org/maps-sdk/services';

execute: async ({ query }, state, options) => {
    try {
        const results = await geocode({ query, signal: options?.signal });
        // ...
    } catch (error) {
        if (error instanceof SDKAbortError) return { error: 'Cancelled.' };
        return { error: `Search failed: ${error instanceof Error ? error.message : String(error)}` };
    }
},
```

**Never forward it into work that outlives the turn** (a monitor tick, a deferred job): it has already aborted by then,
and a monitor treats a rejected tick as fatal and clears its interval.

### Builders — `ToolEntryBuilder`

```ts
type ToolEntryBuilder<S, Scope = unknown> = (options: ToolBuildOptions<Scope>) => ToolEntry<S, Scope>;

type ToolBuildOptions<Scope = unknown> = {
    featureFlags?: FeatureFlags;
    scope?: Scope;                            // undefined at creation and when the turn emitted no scope
    enabledDataKinds?: readonly AnalysableDatasetKind[]; // kinds left enabled by datasets
    registeredToolNames?: ReadonlySet<string>; // tools the agent registers; leave out mentions of the others
};
```

Builders are called once at creation and again per turn when scoped — [data-tools.md](./data-tools.md).

---

## Add a custom tool

```ts
import { z } from 'zod';
import type { Place } from '@tomtom-org/maps-sdk/core';
import type { ToolEntry } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

const getFleetVehicle: ToolEntry = {
    description: 'Get the current map position of a fleet vehicle by ID and add it to the places history.',
    classificationPrompt: 'Locate or display a fleet vehicle on the map by its ID.',
    inputSchema: z.object({ vehicleId: z.string() }),
    execute: async ({ vehicleId }, state) => {
        const position = await fleetApi.getPosition(vehicleId);
        const place: Place = {
            type: 'Feature',
            id: `vehicle-${vehicleId}`,
            geometry: { type: 'Point', coordinates: position },
            properties: {
                type: 'POI',
                address: { freeformAddress: '' },
                poi: { name: `Vehicle ${vehicleId}`, categories: [], localizedCategories: [] },
            },
        };
        // Appends a places dataset; the model shows it with updateDatasetDisplay.
        const datasetId = await state.places.addDataset({ label: `Vehicle ${vehicleId}`, data: { type: 'FeatureCollection', features: [place] } });
        return { vehicleId, datasetId, position };
    },
    tags: ['location'],
    examplePrompts: ['Where is vehicle TT-001?', 'Show fleet vehicle on the map'],
};

createMapAgent(map, { model, tools: { getFleetVehicle } });
```

### Custom tools on an agent without a map

`createMapAgent(undefined, …)`: `state.baseMap.ttMap` / `mapLibreMap` throw. A tool that only shows, moves or styles the
map sets `requiresMap: true` (left out of such an agent); one that also works without a map checks `state.baseMap.hasMap`
before touching it.

### Resolve a place in a custom tool

`locatePlace(query, bias?, executeOptions?)` runs the `locatePlace` tool's lookup and returns the best `Place` or `null`.
Write the area after a comma (`'Dam Square, Amsterdam'`) so a place in it ranks first; `bias` is a `position` to favor or a
`boundingBox` to keep results inside.
`getViewportBias(state.baseMap)` returns the map center as
`[lng, lat]`, or `undefined` below zoom `MIN_VIEWPORT_BIAS_ZOOM` (6) or without a map. A failed or cancelled lookup rejects:

```ts
import { getViewportBias, locatePlace } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

execute: async ({ name }, state, options) => {
    try {
        const position = getViewportBias(state.baseMap);
        const place = await locatePlace(name, position && { position }, options);
        if (!place) return { status: 'not_found' };
        return { datasetId: await state.places.addDataset({ label: name, data: { type: 'FeatureCollection', features: [place] } }) };
    } catch (error) {
        return { error: `Lookup failed: ${error instanceof Error ? error.message : String(error)}` };
    }
},
```

### Create an event rule in a custom tool

The `createEventRule(state, parameters, executeOptions?)` function is the `createEventRule` tool's `execute`: it dry-runs `parameters.code`, registers the
event rule, re-runs its code whenever a watched dataset changes, and returns the same result (`ruleId`, `watching`,
`firingNow`, `summary`) or `{ error }` (`CreateEventRuleResult`). `parameters` (`CreateEventRuleParams`) is `SomeMultiInputIds` (the `*DatasetIDs` fields, at least
one, of datasets already in state; a call with none doesn't compile) plus `name` (slugged into the id), `condition` (display text) and `code` (sandbox JS
returning `{ active, members, summary }`, `featureIds` as strings (any other id fails the creation-time gate, and drops a re-run's verdict), reading `customByDataset[id]` etc. as in [data-tools.md](./data-tools.md)).
Optional `resolveAfterMs` (app code only; the tool's schema doesn't offer it) holds the resolve until the verdict has
stayed inactive that long in source-data time (the datasets' latest `timestamp`, not the wall clock): a verdict active
again meanwhile keeps the open alert with no new `opened`, so a feed that flickers each refresh doesn't churn
opened/resolved. The hold is checked only when the rule recomputes, so it resolves at the first recompute after the hold,
and a rule whose datasets stop changing stays open past it. Without it, the first inactive verdict resolves. A negative or
non-finite value returns `{ error }`; `eventRuleParamsOf` gives it back.
Remove it with `state.eventRules.unregister(ruleId)`, never add one with `state.eventRules.register` (it stores the record
without its job, so it never fires); alerts arrive as `rule-event` on `state.eventRules.events`. Each rule in
`state.eventRules.rules` counts its `checks`, the verdicts its code returned on fresh data while enabled (none a model
call), and `state.eventRules.checks` sums them, cleared rules' included, until a reset (`resetState` or `destroy`); a check alone emits no
`event-rules-change`, so poll it.

Use it when the app knows the watch in advance: a compact tool (`watchZone({ zone })`) instead of `createEventRule`, whose
schema is several thousand characters per request and whose code the model must write. Interpolate only trusted values
into `code`, e.g. a `z.enum` value or `JSON.stringify(value)`.

```ts
import { createEventRule } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

inputSchema: z.object({ zone: z.enum(['north', 'south', 'harbour']) }),
execute: async ({ zone }, state) => {
    const quoted = JSON.stringify(zone);
    return createEventRule(state, {
        customDatasetIDs: ['vehicles'],
        name: `zone-${zone}`,
        condition: `A vehicle is in the ${zone} zone`,
        code: `const hits = customByDataset.vehicles.features.filter((f) => f.properties.zone === ${quoted});
return { active: hits.length > 0, members: [{ datasetId: 'vehicles', featureIds: hits.map((f) => String(f.id)) }], summary: hits.length + ' vehicle(s) in ' + ${quoted} };`,
    });
},
```

### Derive a dataset in a custom tool

The `deriveDatasets(state, parameters, executeOptions?)` function is the `deriveDatasets` tool's `execute`: it runs
`parameters.code` in the sandbox, writes one new places or custom dataset, and returns the same result
or `{ error }` (`DeriveDatasetsResult`). `parameters` (`DeriveDatasetsParams`) is `SomeMultiInputIds` (the
`*DatasetIDs` fields, at least one, of datasets already in state; a call with none doesn't compile) plus `code` (sandbox
JS returning `{ places?, placeConnections?, geometries?, fitOnMap?, custom?, rows?, chart? }`, as in [data-tools.md](./data-tools.md)),
`persist` (`'none'` writes once, `'monitor'` re-derives in place whenever a source changes), and optional `label`,
`datasetId`, `operation`, `show`, `connectMarkerType`, `keepHistory` (a monitored run also samples each run into the custom
dataset `historyDatasetId` names, `<datasetId>_history`, as in [data-tools.md](./data-tools.md), so an app or event rule
reads the trend without sampling it itself), `keepEmpty` (a monitored run whose code returns its output empty still
writes it and keeps it live). `monitoring: true` in the result confirms a monitored run (a ranges-only read, or an id
shared with a source, stays one-shot; a first run that writes nothing returns `{ error }` and starts no monitor, unless
`keepEmpty` is set); stop it with `state.derivedDatasets.remove(datasetId)`. A `datasetId` naming a monitored dataset
of the kind the code returns rewrites that one in place instead (`revised: true`, as in [data-tools.md](./data-tools.md)).
A `custom` or `rows` result has no layers, so it draws nothing until you give it some, while standalone `geometries`
draw in a fill style ([custom-datasets.md](./custom-datasets.md)).

Use it when the app knows the derivation in advance: a compact tool (`showLateVehicles({ minutes })`) instead of
`deriveDatasets`, whose code the model must write. Interpolate only trusted values into `code`, as for `createEventRule`.

```ts
import { deriveDatasets } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

inputSchema: z.object({ minutes: z.number().int().min(1).max(120) }),
execute: async ({ minutes }, state) =>
    deriveDatasets(state, {
        customDatasetIDs: ['vehicles'],
        label: `Late by ${minutes} min or more`,
        code: `const v = customByDataset.vehicles;
return { custom: { ...v, features: v.features.filter((f) => f.properties.delayMinutes >= ${minutes}) } };`,
        persist: 'monitor',
    }),
```

### Run an analysis in a custom tool

The `analyseDatasets(state, parameters, executeOptions?)` function is the `analyseDatasets` tool's `execute`: it runs
`parameters.code` in the sandbox and returns the same result or `{ error }` (`AnalyseDatasetsResult`). `parameters`
(`AnalyseDatasetsParams`) is `SomeMultiInputIds` plus `name`, `code` (sandbox JS returning the result, as in
[data-tools.md](./data-tools.md)) and `persist` (`'none'` returns it only, `'attach'` keeps it as the custom dataset
`name`, paused, `'monitor'` also recomputes it whenever a source changes). A chart needs a kept analysis, so
`'none'` returning one answers `{ error }`. `monitoring: true` in the result confirms a monitored run; stop it with
`state.derivedDatasets.remove(name)` and drop its rows with `state.custom.removeDataset(name)`. The same `name` replaces
the dataset in place.

Use it when the app knows a computed value in advance, most often for an event rule to watch: pass the dataset id in
`createEventRule`'s `customDatasetIDs` and read the row as `customByDataset[id].features[0].properties`. Interpolate only
trusted values into `code`, as for `createEventRule`.

```ts
import { analyseDatasets, createEventRule } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

inputSchema: z.object({ minutes: z.number().int().min(1).max(120) }),
execute: async ({ minutes }, state) => {
    const analysis = await analyseDatasets(state, {
        customDatasetIDs: ['vehicles'],
        name: 'fleet-delay',
        code: `const delays = customByDataset.vehicles.features.map((f) => f.properties.delayMinutes);
return { averageMinutes: delays.reduce((sum, d) => sum + d, 0) / (delays.length || 1) };`,
        persist: 'monitor',
    });
    if (!('customDatasetId' in analysis)) return analysis;
    const id = JSON.stringify(analysis.customDatasetId);
    return createEventRule(state, {
        customDatasetIDs: [analysis.customDatasetId],
        name: `fleet-late-${minutes}`,
        condition: `The fleet runs ${minutes} min late on average`,
        code: `const { averageMinutes } = customByDataset[${id}].features[0].properties;
return { active: averageMinutes >= ${minutes}, members: [], summary: 'Average delay: ' + Math.round(averageMinutes) + ' min' };`,
    });
},
```

### Save and restore event rules and live derived datasets

`eventRuleParamsOf(state, ruleId)` returns a copy of the `CreateEventRuleParams` a live event rule was created with (by
the model's tool or the function), `undefined` once paused or cleared; `derivedDatasetParamsOf(state, datasetId)`
returns the `DeriveDatasetsParams` of a dataset kept live with `persist: 'monitor'` (its `datasetId` and
`persist: 'monitor'` set, the latest revision's code with the label and display the dataset kept), `undefined` for a
one-shot, paused, stopped or gone one, and for a kept `analyseDatasets` result; `analysisParamsOf(state, name)` returns
the `AnalyseDatasetsParams` of a kept analysis (the latest run's code, `persist: 'monitor'` while live or `'attach'`
while paused), `undefined` for one that is gone or follows no source dataset (reachable ranges only, or its sources
removed). `state.derivedDatasets.datasetIds` lists both, in every slice, each after the ones it reads, so restoring in
that order finds every source. Save them (JSON-safe) and pass them back to `createEventRule` / `deriveDatasets` /
`analyseDatasets` in a later session to bring the agent's standing work back with no model call:

```ts
const saved = {
    rules: state.eventRules.rules.map((rule) => eventRuleParamsOf(state, rule.id)),
    kept: state.derivedDatasets.datasetIds.map(
        (datasetId) => derivedDatasetParamsOf(state, datasetId) ?? analysisParamsOf(state, datasetId),
    ),
};
localStorage.setItem('agent-setup', JSON.stringify(saved));
// later, once their source datasets are back in state; kept ones first (in datasetIds order), since rules may read them
const restored: typeof saved = JSON.parse(localStorage.getItem('agent-setup') ?? '{ "rules": [], "kept": [] }');
for (const parameters of restored.kept) {
    if (parameters && 'name' in parameters) await analyseDatasets(state, parameters); // an analysis has a `name`
    else if (parameters) await deriveDatasets(state, parameters);
}
for (const parameters of restored.rules) if (parameters) await createEventRule(state, parameters);
```

A derived dataset takes its saved `datasetId` when free, and an analysis keeps its `name` as its dataset id; a rule's
id is re-slugged from its `name`, so it can differ (`hospitals-2` can come back as `hospitals`). The saved
`code` runs in the sandbox again: restore only parameters your app stored.

## Replace / remove default tools

```ts
createMapAgent(map, {
    model,
    tools: {
        setRoute: false,                       // remove
        help: myHelpTool,                      // replace (full ToolEntry)
        setMapLocale: createSetMapLocaleTool({ geopoliticalView: false }), // keep, with one input off
    },
});
```

A tool you add or replace overrides `datasets[kind].enabled: false`.

`resolveTools(defaults, overrides)` is the same merge as a function: it returns a new record with `overrides` entries
added or replacing `defaults` and `false` / `undefined` entries removed, without applying `datasets`. Use it to log or
test a tool set before `createMapAgent`, e.g. `Object.keys(resolveTools(DEFAULT_TOOLS, tools))`.

To keep a default tool but turn off one of its inputs, replace it with the one its factory builds:
`createSetMapLocaleTool({ geopoliticalView: false })` (`SetMapLocaleToolOptions`). `false` removes the whole tool. The
factory takes the input out of the tool's schema, description, classifier prompt and example prompts, and its `execute`
ignores it, so the map keeps the view the app sets (or the SDK's per-country default). `createSetMapLocaleTool()` builds
the default. Don't wrap `DEFAULT_TOOLS.setMapLocale` in a copied `ToolEntry` for this: its copied text drifts from the
toolkit's on every release. `getDefaultToolPrompts()` still lists the default's border prompts, so a chat UI reads the
replacement's `examplePrompts` for its starters.

## Device location

`{ myLocation: true }` as a location of `locatePlace`, `discoverPlaces`, `setRoute`, `editRouteWaypoints` or
`findReachableAreas` reads the
browser's geolocation. Default: position rounded to 3 decimals (~100 m), `accuracy` of 111 m (or the device's, if
coarser), no `timestamp`, from a non-high-accuracy fix up to 60 s old. `deviceLocation: { fullPrecision: true }` sends
the exact fix, device accuracy and timestamp from a fresh high-accuracy fix. `deviceLocation: { locate }` reads the
position from your app instead (a fleet system, a server) and sends it as returned, so it takes no `fullPrecision`.
`deviceLocation: false` refuses it, so the model asks the
user or uses the viewport.

```ts
createMapAgent(map, { model, deviceLocation: { fullPrecision: true } });
createMapAgent(undefined, { model, deviceLocation: { locate: async () => fleetApi.getDriverPosition() } });
```

## `clarifyIntent` — prose or form

Default `clarifyIntent` is `alwaysActive` and asks the user in prose. For a UI that renders the questions as a form:

```ts
import { createClarifyIntentTool } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

createMapAgent(map, {
    model,
    tools: { clarifyIntent: createClarifyIntentTool({ rendersForm: true }) },
});
```

- `rendersForm: true` sets `endsTurnOnCall`: the turn ends on the call with no prose; render the call's
  `{ intro?, questions }` (`clarifyIntentSchema`, each question per `questionSchema`: `id`, `question`, `options`, `multiSelect`)
  and send the user's choices back as the next message.
- Default (`rendersForm: false`): the model narrates the questions as prose for form-less UIs.
- Other options: `description`, `classificationPrompt`, `examplePrompts`, `alwaysActive` (default `true`).
- Prompts: `CLARIFY_PROSE_PROMPT`, `CLARIFY_FORM_PROMPT`.

## `getTrafficIncidents` `where`

`where: { mode: 'within', … }` takes the same multi-region fields as `discoverPlaces` (`viewport`, `boundingBox`, `queries`,
`placeIds`, `geometries`, `range`, `route`). Incidents come from the areas' outlines (an area's bbox when it has none),
the range and the route corridor, whose bbox together must stay ≤ 10,000 km²; `viewport` or `boundingBox` alone is a
bbox query. `route.stretch` keeps part of the selected alternative, and a gap between its parts is left out.
Omitted `where` means the viewport. A named area beats `viewport: true` when the model sends both.

```ts
getTrafficIncidents({});                                                                       // viewport
getTrafficIncidents({ where: { mode: 'within', queries: ['Paris'] } });
getTrafficIncidents({ where: { mode: 'within', route: { widthMeters: 1000 } } });              // corridor around the latest route
getTrafficIncidents({ where: { mode: 'within', route: { widthMeters: 500, stretch: { includeCountries: ['BE'] } } } }); // Belgian part of the selected alternative
getTrafficIncidents({ where: { mode: 'within', queries: ['Amsterdam'], placeIds: ['G55fc4abe-...'] } });
```

Other inputs: `categoryFilter`, `timeValidityFilter` (default `['present']`), `label`, `show` (default `true`), `fitBounds`,
`monitor` (default `true` when shown; `{ intervalMs }` sets the cadence, default 60 s).

The result's `summary` counts every incident fetched: `byCategory`, `byMagnitude`, `totalDelayInSeconds` and `byRoad`,
the 10 roads (first road number) with most incidents, each with its delay. It names no single incident.
A route's corridor also holds side roads and the other carriageway, so with `where.route` the result's
`onRoute: { incidents, delayInSeconds }` counts those the selected alternative itself drives through (its traffic
sections name them) and the delay they add to it.
`recallState({ slice: 'trafficIncidents', id })` returns that same `summary`.

## Traffic tools

Live traffic needs only the Maps key: `getTrafficIncidents` loads incidents and `clusterIncidents` groups them into
hotspots. Traffic history (an area's usual traffic, a past period compared, whether a live jam is unusual) comes from
Traffic Area Analytics, which takes a MOVE Portal key. Give the key and the history tools register:

```ts
import { createMapAgent } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

const agent = createMapAgent(map, {
    model,
    services: { trafficAreaAnalytics: { getKey: fetchMoveKey } }, // MOVE Portal key of the history tools
});
agent.unavailableTools; // readonly UnavailableTool[]: { name: ToolName; reason: string }, empty with the key
```

- With the key, the agent has `getTrafficAreaAnalytics`, `compareTraffic` and `getTrafficIncidents` `withUsual`. With
  `datasets: { custom: { enabled: false } }`, `compareTraffic` drops (it writes a custom dataset),
  `getTrafficIncidents` takes no `withUsual`, and `getTrafficAreaAnalytics` stays: it draws its hexgrid, writes no
  custom dataset and returns `datasetIds: { hexgrid }` alone.
- Without `services.trafficAreaAnalytics`, `getTrafficAreaAnalytics` and `compareTraffic` don't
  register, even re-added from `DEFAULT_TOOLS` (a tool of your own under one of those names stays), and
  `getTrafficIncidents` takes no `withUsual`; `clusterIncidents` and `getTrafficIncidents` need only the Maps key.
  The agent says what it left out: `agent.unavailableTools` lists each tool, its `reason` naming the
  `services.trafficAreaAnalytics` option, and the system prompt tells the model the app offers no traffic history,
  so it tells the user instead of guessing from live incidents. Nothing goes to the console.
  `datasets: { trafficAreaAnalytics: { enabled: false } }` leaves them out on purpose: an empty list, no model
  notice.
- The history tools (`getTrafficAreaAnalytics`, `compareTraffic`) take `area` (exactly one of
  `query`, `datasetId`, `boundingBox`, `viewport: true`) and `timeZone` (IANA,
  required): every day and hour, in and out, is local to it. `window: { days?, fromHour, toHour }` keeps some local
  hours, `days` being `'all'` (default), `'weekdays'`, `'weekends'` or a weekday (`'monday'`…), `toHour` exclusive and,
  at or below `fromHour`, running past midnight, which only `days: 'all'` takes. `roadClasses` is `'main'` (default,
  motorways down to the important local roads) or `'all'`, and `excludeDays` drops days such as public holidays.
  The two refuse an id that
  holds a custom dataset of another kind, and the custom slice's `single` mode, which would drop the other datasets.
- Identical history queries share one request across the agents on the page that send the same MOVE key (the latest 16
  are kept), and a turn's
  abort stops only its own wait.
- **`getTrafficAreaAnalytics({ area, timeZone, weeks?, days?, startDate?, endDate?, window?, roadClasses?, excludeDays?, top?, usualTrafficId?, show?, fitBounds? })`** — the
  usual traffic over the latest 1–4 published `weeks` (default 4), or the traffic of a period named instead: `days`, or
  `startDate` with `endDate`, up to 31 days and no later than the latest published day (4 days ago). At most one of
  `weeks`, `days` and the range. Returns `usualTrafficId`, `datasetIds: { week, tiles, hexgrid }`,
  `days: { from, to, count, excluded? }`, the `week`'s numbers, its 3 `worstHours` and `bestHours`,
  `weekdaysAgainstWeekends`, `dailyRange?: { leastCongested, mostCongested }`, `resolvedAreas?` (where a `query`
  resolved), `window?` (that window's own numbers) and `hotSpots`, the `top` (default 5, at most 20) most congested tiles, in
  `window` when given. Each number set is `{ congestionPercent?, speedKmh?, freeFlowSpeedKmh?, ratio? }`, `ratio`
  being speed over free-flow speed. It writes two custom datasets, replaced when the same `usualTrafficId` (default
  from the area) runs again, their labels naming the area and their descriptions the days and hours:
  - `<id>_week`: one Point per local weekday and hour, at the area's centre, with the SDK metric names (`speed`,
    `freeFlowSpeed`, `congestionLevel`, `travelTime`, …), `day` (1 = Monday), `hour`, `label` (`'Tue 08:00'`),
    `ratio` and `timeZone`, and a Chart.js line chart beside it.
  - `<id>_tiles`: the tiles as points with `id`, the metrics, `ratio` and `congestionPercentile`. With a `window`,
    they cover its hours, and the collection's `properties` add its `weekdays` (1 = Monday) and `hours`.

  The map draws (`show`, default `true`, the camera fitting unless `fitBounds: false`) those tiles as a hexgrid: the
  `trafficAreaAnalytics` dataset `<id>_hexgrid` (`datasetIds.hexgrid`), replaced with the other two, which the
  `traffic.areaAnalytics.*` knobs and `updateDatasetDisplay` style. The `<id>_tiles` dataset stays hidden.
- **`compareTraffic({ area, timeZone, period, against, window?, roadClasses?, excludeDays?, comparisonId? })`** — a past
  `period`, `{ lastDays }` (the latest published days; the latest is 4 days ago, as the request is in local time), `{ days }` or `{ startDate, endDate }`,
  up to 31 days, judged `against` `{ kind: 'usual' }` (the same weekdays over the 4 weeks before),
  `{ kind: 'previous' }` (the period before, shifted by whole weeks), `{ kind: 'days', days }` or
  `{ kind: 'area', area, timeZone? }` (the same days elsewhere). Returns `{ datasetId, timeZone, window?, period,
  baseline, change, hoursMovedMost }`, `period` and `baseline` each `{ area, from, to, count }`, and writes
  `<id>_compare`: per local weekday and hour, each metric, `<metric>Baseline` and `<metric>Change`, with a line chart.
- History datasets carry `producedFrom: { kind: 'history', description }` and never refresh: `setDatasetMonitor` on one
  returns `{ error }`. Read them with `analyseDatasets`, `deriveDatasets` or `createEventRule`
  (`customDatasetIDs: ['<id>_week', '<id>_tiles']`) and `trafficUtils` ([data-tools.md](./data-tools.md#inputs)).
- **`getTrafficIncidents({ …, withUsual })`** — a `usualTrafficId`. Each incident gets `usualRatio` (its road's usual
  ratio at that local hour) and `unusual: true` where it slows traffic (a jam or a delay) on a road whose usual ratio
  is 0.8 or more. The result adds `unusualCount`, and monitor ticks keep marking.
- **`clusterIncidents`** — groups loaded incidents into hotspots; see [data-tools.md](./data-tools.md#clusterincidents).
  Each cluster of incidents loaded `withUsual` adds `unusualShare`, the share of its incidents marked unusual.

## Start blank, hand-pick built-ins

`tools` takes `ToolDefinition | false` — an entry, a builder or a `DEFAULT_TOOLS` value, no cast:

```ts
import { createMapAgent, DEFAULT_TOOLS } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

createMapAgent(map, {
    model,
    includeDefaultTools: false,
    tools: {
        getFleetVehicle,
        locatePlace: DEFAULT_TOOLS.locatePlace,
        moveCamera: DEFAULT_TOOLS.moveCamera,
        analyseDatasets: DEFAULT_TOOLS.analyseDatasets,
    },
});
```

For a **scopable** custom tool (`scopeSchema` + `scopePrompt` + `ToolEntryBuilder`), see [data-tools.md](./data-tools.md).
