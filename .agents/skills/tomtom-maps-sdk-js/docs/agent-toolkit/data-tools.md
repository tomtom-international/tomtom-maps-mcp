# Agent Toolkit — Scope-aware data tools

The unified `analyseDatasets` / `deriveDatasets` tools, the sandbox their generated code runs in (`createEventRule` and
`clusterIncidents` code too), and per-turn scoping.
See [base reference](../agent-toolkit.md) for setup, [tools.md](./tools.md) for the registry.

---

## Inputs

Both tools take any combination of `placesDatasetIDs` / `routesDatasetIDs` / `incidentsDatasetIDs` / `geometriesDatasetIDs` /
`trafficAreaAnalyticsDatasetIDs` / `customDatasetIDs` plus a `code` string (a JS function body). The sandbox receives one
per-dataset record per input — no merged collection:

| Kind (`AnalysableDatasetKind`) | Input | Sandbox identifier | Value per dataset |
|---|---|---|---|
| `places` | `placesDatasetIDs` | `placesByDataset` | `FeatureCollection` |
| `routes` | `routesDatasetIDs` | `routesByDataset` | `FeatureCollection` |
| `incidents` | `incidentsDatasetIDs` | `incidentsByDataset` | `FeatureCollection` (`TrafficIncidentDetails`) |
| `trafficAreaAnalytics` | `trafficAreaAnalyticsDatasetIDs` | `trafficAreaAnalyticsByDataset` | `FeatureCollection` of tile / hex regions |
| `custom` | `customDatasetIDs` | `customByDataset` | `FeatureCollection`, geometry types mixed |
| `places`, `custom` | `geometriesDatasetIDs` (tagged ids) | `geometriesByDataset` | polygon array, keyed by the tagged source `${kind}:${id}`, such as `custom:custom-0` (a place's, a range's or a custom dataset's polygons) |

`places` and `custom` both bring `geometriesDatasetIDs`. Disabling `custom` drops `customDatasetIDs` and the `custom`
tag of `geometriesDatasetIDs`, while place footprints and reachable ranges stay readable as long as `places` is enabled.

Span datasets with `Object.values(...)` (`.flatMap((fc) => fc.features)` for collections, `.flat()` for geometries' arrays).

Libraries also injected: `turf`, `h3`, `routeUtils` (core's route section and progress helpers, `getSectionsWithin`,
`getImportantRoads`, `compareRoutes` and `isHairpin` included), `trafficUtils` (below), `cluster(incidents, params?, previous?, now?)`
(DBSCAN over one dataset's collection or a filtered incident array, `{ eps?, minMembers?, maxClusters?, preFilter?, properties? }`;
`properties` names what to read off features named otherwise than TomTom incidents, such as a custom dataset's:
`{ id?, delay?, delayUnit?: 'seconds' | 'minutes', roads?, category? }`, defaulting to `id`, `delayInSeconds`, seconds,
`roadNumbers` and `category`; a feature with no id counts by its position). Code that can re-run (a kept analysis, an event rule, a monitor tick) gets
`previous`, `now`, `log` from its first run, so a top-level `const` or `let` of one of those names fails at creation.

`trafficUtils` reads the datasets `getTrafficAreaAnalytics` writes ([tools.md](./tools.md#traffic-tools)),
`week = customByDataset['<id>_week']` and `tiles = customByDataset['<id>_tiles']`, local to the week's `timeZone`:

- `usualAt(week, date)` — the usual hour at `date`'s local weekday and hour: `{ day, hour, label, speed, freeFlowSpeed,
  congestionLevel, ratio, … }`, or `undefined`.
- `tileAt(tiles, [lng, lat])` — the tile feature under a position, or `undefined`.
- `usualRatioAt(week, tiles, [lng, lat], date)` — the usual speed ratio there and then (1 runs free; a jam where it is
  0.8 or more is unusual): the tile's ratio scaled by how the week's hour departs from its mean over the hours the
  tiles were studied over, a window's `weekdays` and `hours` when `tiles.properties` names them.
- `localDayHour(date, timeZone)` — `{ day, hour }`, 1 = Monday.

## `analyseDatasets`

- Extra inputs: `name` and the required `persist`, which says what happens to the result:
  - `'none'` returns the result as `analysis` and keeps nothing. The model picks it for a one-off count, percentage
    or average it states in chat or feeds into another tool. It can't return a chart.
  - `'attach'` keeps the result as rows: the custom dataset `name` (its id and label), written as `deriveDatasets`
    writes `rows` below. Its job stays paused until `setDatasetMonitor({ id: name, enabled: true })`.
  - `'monitor'` keeps it the same way and rewrites it in place on every source change from the start. The model picks
    it for a live chart or metric. A re-run with `'attach'` keeps a live one live.
- A kept result becomes rows: an array gives one row per item (a non-object item becomes `{ value }`), an object one
  row, a scalar `{ value }`, and a Chart.js config (`bar` / `line` / `pie` / `doughnut` / `radar` / `polarArea` /
  `scatter` / `bubble`) one row per label, `{ label, <series>: value }`, or one row per point, `{ series, x, y }`, for
  a chart with no labels, with the chart kept beside them. A series with no `label` is named `series 1`, `series 2`
  and on. `{ rows, chart }` keeps rows of its own beside the chart. Rows that share an `id` fail.
- A kept result is marked `producedFrom: { kind: 'analysis' }`, so its `name` must be free or held by a kept analysis: any
  other custom dataset under it, an empty one or a board reader's copy included, returns `{ error }`.
  In the `custom` slice's `single` mode, which keeps one dataset at a time, keeping one returns `{ error }` too, rather than
  drop the dataset the slice holds. With the `custom` kind disabled, `persist` takes only `'none'`.
- A kept run returns the `deriveDatasets` custom report (`customDatasetId`, `customFeatureCount`, `chartType?`,
  `monitoring?`, `revised?`) plus `name`, `rows` and the `chart` config, for a chat UI to draw. A re-run with the same
  `name` rewrites the dataset in place. Its code reads `previous`, the value it returned last, not the rows.
- Event rules and other code read a kept analysis as any custom dataset: `customDatasetIDs: [name]`, then
  `customByDataset[name].features[i].properties`. `derivedDatasetParamsOf` returns `undefined` for one;
  `analysisParamsOf(state, name)` gives back what it was run with.
- App code runs one with the `analyseDatasets` function, such as a value an event rule watches
  ([tools.md](./tools.md#run-an-analysis-in-a-custom-tool)).

## `deriveDatasets`

- Extra inputs: `persist` (required), `label?`, `datasetId?` (overwrite), `operation?`, `show?`, `keepHistory?`,
  `keepEmpty?`.
- `persist: 'none'` writes the new dataset once. `persist: 'monitor'` also re-derives it in place whenever a monitored
  source dataset refreshes, without moving the camera, and reports `monitoring: true`. A new route or search adds
  another dataset, which it doesn't follow. A re-derive that returns nothing empties the dataset, and one that throws or
  returns another kind leaves it as it was. `setDatasetMonitor({ id, enabled })` toggles it later by the new
  dataset's id.
- Monitored code reads `previous`, the result the dataset was last written from (`undefined` on the first run and after
  a revision), and `now`, when its sources were sampled, such as to carry each feature's first-seen time across re-derives.
- `keepHistory: true` with `persist: 'monitor'` also keeps the custom dataset `<datasetId>_history`, named by
  `historyDatasetId` in the result and in the `recallState` `derivation`, so the model reads a trend or a peak instead
  of keeping notes. One feature per run that wrote: an empty `GeometryCollection` with `{ at (ISO), features (count),
  <each finite numeric property>: total rounded to 0.1 }`, over 6 h of source-data time and at most 360 samples; runs
  within 20 s of a sample's first run are that one sample, the latest of them, and an update's second write up to 2 s
  past that joins it, so a faster feed still keeps one about every 20 s and a two-write update stays one. Read it with
  `analyseDatasets` (`customByDataset['<datasetId>_history']`) or watch it with `createEventRule`. It goes with the job
  (`state.derivedDatasets.remove`, a run that finds the dataset gone, its sources gone, a reset) and stays while paused.
  A revision, paused or not, keeps it under the same id, so rules watching it survive, and starts the samples afresh;
  one that sets `keepHistory: false` removes it, unless its code reads it, which leaves it as a plain custom dataset.
  None is kept, and none sampled, while the `custom` slice is in `single` mode, nor when the code reads its own history
  or another dataset already holds `<datasetId>_history`.
- A first run whose code returns its `places`, `geometries`, `custom` or `rows` empty writes nothing and returns `{ error }`, so
  no monitor starts. `keepEmpty: true` with `persist: 'monitor'` writes that dataset empty instead and keeps it live, for
  a watch that matches nothing yet: it fills as its sources change, a `keepHistory` history starts at a zero sample, and
  `drift` measures against the first run that writes features and never counts an empty run. A run that can't follow
  its sources (ranges only, an id shared with a source) keeps no empty dataset and returns `{ error }`. A revision that
  may come back empty sets it again; a revision without it doesn't inherit it.
- Judging and fixing a live one: the dataset's `recallState` detail carries `derivation: { tool, code, sourceDatasetIds,
  monitoring, lastRun?, historyDatasetId? }`, where `tool` is the one a fix calls again (`'analyseDatasets'` for a kept
  analysis, under its `name`) and `lastRun` is `{ at, featureCount, drift? }` or `{ at, error }`. `drift` says how a run
  that wrote strayed from what `deriveDatasets` first wrote (armed or revised): no feature from sources that have some,
  or a property on at least half of the features it first wrote now missing, on under half of the run's, or of a
  non-null type it never had (a narrower mix, or values that were all `null`, don't count). A call whose `datasetId` names
  that dataset and whose code returns the same kind rewrites it in place (same id, label and display), reports
  `revised: true`, and re-derives with the new code; with `persist: 'none'` it stops following its sources. App code
  reads `state.derivedDatasets.lastRun(datasetId)` or subscribes to `state.derivedDatasets.events.on('derived-dataset-run',
  ({ datasetId, run }) => …)`.
- `code` returns one of `{ places }` (optionally with attached `geometries` and `placeConnections`), `{ geometries }`
  (a new custom dataset drawn as `{ fill }`, `'outline'` unless `show.custom.fillStyle` picks another), `{ custom }` or
  `{ rows }` (a new custom dataset with no layers, drawn once `setCustomLayers` gives it some); `fitOnMap` composes with
  any of them. See [custom-datasets.md](./custom-datasets.md) for the display.
- `rows`, an array of plain objects, writes a custom dataset of features with no location: an empty `GeometryCollection`
  each, the row as its properties, and the row's `id` (or its index) as its id. For a per-category count, a ranking or a
  time series that other code, event rules and `recallState` then read as a dataset. Returning both `rows` and `custom`
  fails.
- `chart`, a Chart.js config (the `analyseDatasets` chart types) returned beside `rows` or `custom`, is kept beside the
  custom dataset, read with `state.custom.getDatasetChart(id)`, and reported as `chartType` in the result and the
  `recallState` detail. Each re-derive replaces it, and one that returns none drops it; removing the dataset drops it
  too. `state.custom.replaceCustomResult(id, { data, chart? }, timestamp)` does the same from app code, and `addDataset` /
  `upsertDataset` take a `chart` in their input (an upsert without one keeps the chart, and `chart: undefined` drops it). The map never draws it: your
  app renders it on the `datasets-change` that carries the dataset, or on `state.custom.events.on('chart-change',
  ({ datasetId, chart }) => …)`, which fires just before that event when the chart changes, with `chart: undefined`
  when it goes.
- Nothing kept (an empty collection, or `turf.bbox` of one in `fitOnMap`) fails with an error saying no feature
  passed the filter, so the model reports that none matched rather than calling again. With `persist: 'monitor'`, the
  error also offers the `keepEmpty` retry above.

## `clusterIncidents`

A default tool that needs only the Maps key ([tools.md](./tools.md#traffic-tools)). Groups incidents into hotspots;
scopable too. Unscoped it covers incidents only; scoped, it also accepts the context kinds
(places, routes, …) the query filters against. Optional `code` filters or combines the inputs and returns `cluster(...)`,
in the sandbox; without it the default clustering runs. Each cluster of incidents loaded `withUsual` adds `unusualShare`.

---

## Sandbox

- **Browser:** `analyseDatasets` / `deriveDatasets` / `createEventRule` / `clusterIncidents` code runs in a Web Worker inside a sandboxed opaque-origin iframe with CSP
  `default-src 'none'` — no DOM, network or storage. The worker is terminated on timeout (`codeExecution.timeoutMs`,
  default 10 s). The worker libraries load lazily, as a ~780 kB chunk from wherever the app serves the plugin's chunks.
  If the iframe cannot start, the tool returns an error to the model and runs nothing (`console.warn` once); a call
  30 seconds or more later retries. A page with a `document` but no `Worker` fails the same way.
  `codeExecution.allowMainThreadFallback: true` runs the code on the page's main thread instead, NOT isolated,
  and does not retry the iframe.
  `agent.getCodeExecutionMode()` → `CodeExecutionMode`: `'not-started' | 'iframe-worker' | 'unavailable' | 'main-thread'`.
- **Host page CSP** (inherited by the `srcdoc` iframe and its worker): `script-src` needs `'unsafe-inline'` (start-up
  script; ignored, so the start fails, when `script-src` lists a nonce or hash) and `'unsafe-eval'`; `worker-src` (or
  `script-src`) needs `blob:`; `script-src` must also allow the origin serving the plugin's chunks. Each start-up
  signal (iframe script, then worker) must arrive within 2 s; `timeoutMs` bounds runs, not the start.
- **Node / SSR:** main thread, no isolation.
- **Everywhere:** `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `localStorage`, `sessionStorage`, `indexedDB`,
  `document`, `window`, `globalThis`, `self`, `navigator`, `importScripts`, `process` are shadowed to `undefined` —
  a tripwire, not a boundary. The iframe worker also shadows its own `postMessage`, `onmessage`, `addEventListener`,
  `removeEventListener` and `close`, so a run can't take over or end the worker. Code runs with a null-prototype
  `this`, so `this.fetch` finds nothing. Inputs are copied, so code can mutate them.
- **Error hints:** a thrown error reaches the model with a `Hint:`. A read on a `<kind>ByDataset` record the call
  left `undefined` (no matching `*DatasetIDs`) names the input to pass, rather than blaming the code.
  `analyseDatasets`, `deriveDatasets` and `createEventRule` also fail before running when the code reads a literal
  id its call doesn't list (`placesByDataset["hospitals"]`), naming the id and the input to add it to.

```ts
createMapAgent(map, {
    model,
    codeExecution: {
        timeoutMs: 5_000,
        // Self-host the worker libraries; the source must define self.turf and self.h3
        // (plus self.routeUtils / self.trafficUtils / self.cluster if generated code uses them).
        loadWorkerLibrarySource: async () => (await fetch('/sandbox-libs.js')).text(),
    },
});
```

Threat model: [code generation guide](https://docs.tomtom.com/maps-sdk-js/guides/plugins/agent-toolkit/code-generation.md).

---

## Per-turn scope

An unscoped data tool documents every enabled kind with its schema docs. To keep each request small, the classifier emits
`toolScopes[<name>] = { kinds: [...] }` for every scopable tool it picks (`analyseDatasets`, `deriveDatasets`, `createEventRule`,
`clusterIncidents`; `setMapStyling` scopes the same way by knob family, see [tools.md](./tools.md#notes-on-specific-tools)),
and `prepareStep` rebuilds that tool's `description` + `inputSchema` for the turn with only those kinds. Scoped or not, the
helper docs follow the active kinds: the cross-kind cheat-sheet when more than one is active, `routeUtils` with routes,
`trafficUtils` with custom when the agent has `getTrafficAreaAnalytics` (a MOVE Portal key), `cluster` with incidents or custom. `createEventRule` leaves those helper docs out.

- **Contract:** picking a scopable tool without a valid scope fails classifier validation. Two attempts; then the tool keeps
  its unscoped surface for the turn.
- **`classifier: false`:** scoping never engages.
- **`datasets[kind].enabled: false`:** the kind leaves both surfaces and the scope enum.
- **Observe:** `onClassify` receives `activeToolNames` and `toolScopes`:

```ts
onClassify: (result) => {
    console.log(result?.activeToolNames); // ['analyseDatasets', 'recallState']
    console.log(result?.toolScopes);      // { analyseDatasets: { kinds: ['places', 'routes'] } }
},
```

## Add a scopable custom tool

Declare `scopeSchema` + `scopePrompt` and build the entry from a `ToolEntryBuilder` that reads `options.scope`:

```ts
import { z } from 'zod';
import type { ToolEntryBuilder } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

type FleetScope = { kinds: ('vehicles' | 'jobs')[] };

const fleetScopeSchema = z.object({
    kinds: z.array(z.enum(['vehicles', 'jobs'])).min(1),
});

const fleetAnalyseBuilder: ToolEntryBuilder<MyState, FleetScope> = ({ scope }) => ({
    description: scope ? `Analyze ${scope.kinds.join(' + ')} datasets via dynamic JS.` : 'Analyze fleet data.',
    inputSchema: buildFleetSchema(scope),
    execute: executeFleetAnalyse,
    scopeSchema: fleetScopeSchema,
    scopePrompt: 'Emit `{ kinds: ["vehicles" | "jobs"] }` listing only the kinds the user query touches.',
});

createMapAgent<MyState>(map, {
    model,
    state: { fleet: new FleetState() },
    tools: { fleetAnalyse: fleetAnalyseBuilder },
});
```

`scope` is `undefined` at creation and on turns without a scope — return a working unscoped entry then.
