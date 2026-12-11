# Agent Toolkit — custom datasets

GeoJSON with no fixed schema, held as `custom` datasets in `state.custom` (`CustomState`), ids `custom-0`, `custom-1`, …:
the user's own data (fetched from a URL, passed inline, or added by your app), the polygons and GeoJSON `deriveDatasets`
writes, and the rows of an `analyseDatasets` result it keeps.
Tools: `addCustomSource`, `setCustomLayers`, and `updateDatasetDisplay` with `slice: 'custom'`.
See [tools.md](./tools.md) for the registry, [state.md](./state.md) for the `custom` slice,
[data-tools.md](./data-tools.md) for custom datasets as `analyseDatasets` / `deriveDatasets` inputs and outputs.

---

## Where a custom dataset comes from

`producedFrom` is a `CustomProducedFrom`:

| Written by | `producedFrom` | Display it starts with |
|---|---|---|
| `addCustomSource({ url })` / `({ data })` | `{ kind: 'url', url }` / `{ kind: 'inline' }` | `{ layers: [] }`: draws nothing |
| Your app's `addDataset` / `upsertDataset` | `{ kind: 'integrator', description? }` (the default) | the `display` you pass, else `{ layers: [] }` |
| `deriveDatasets` returning `geometries` without `places` | `{ kind: 'derived', sourceIds, operation? }` | `{ fill: show.custom.fillStyle ?? 'outline' }` |
| `deriveDatasets` returning `custom` or `rows` | `{ kind: 'derived', sourceIds, operation? }` | `{ layers: [] }` |
| `analyseDatasets` with `persist: 'attach'` / `'monitor'` (rows, under its `name`) | `{ kind: 'analysis' }` | `{ layers: [] }` (rows have no location) |
| A dataset board copy (`joinDatasetBoard` reads) | `{ kind: 'board', owner, description? }` | `{ layers: [] }` |
| `getTrafficAreaAnalytics` (`<id>_week`, `<id>_tiles`) / `compareTraffic` (`<id>_compare`) | `{ kind: 'history', description }`, never refreshed | `<id>_tiles`: circles coloured by `ratio`; the others `{ layers: [] }`, with a chart |

`sourceIds` are the tagged ids of the polygon sources the run read, as `geometriesDatasetIDs` takes them.

## Display: layers or a fill style

Each dataset has ONE `CustomDatasetDisplay`:

```ts
type CustomDatasetDisplay = { layers: CustomGeoJSONLayerSpec[] } | { fill: GeometryFillStyle }; // 'outline' | 'filled' | 'inverted'
```

- `{ layers }` — drawn on a `CustomGeoJSONModule` with one source named `data`. An empty list draws nothing.
- `{ fill }` — the dataset's polygons, drawn on a `GeometriesModule`. The `geometries.*` knobs of `setMapStyling`
  restyle them through `state.custom.knobs`.

Who writes which:

- `setCustomLayers` → `{ layers }`, replacing the layers or the fill style.
- `deriveDatasets` `geometries` → `{ fill }`; `show: { custom: { fillStyle?, hidePreviousDatasets?, mode? } }` picks the
  style and draws it.
- `updateDatasetDisplay({ slice: 'custom', add: [id], fillStyle })` → `{ fill }`, also on a dataset drawn with layers.

From app code:

```ts
await agent.state.custom.addDataset({ label: 'Depots', data, display?, chart?, producedFrom?, id? }); // a CustomDatasetInput
agent.state.custom.getDatasetDisplay(id);   // { layers: [] } until something sets one
agent.state.custom.getDatasetLayers(id);    // [] for a dataset drawn with a fill style
await agent.state.custom.setDatasetDisplay(id, { fill: 'filled' }); // or { layers: [...] }
await agent.state.custom.showDataset(id, { mode?: 'add' | 'replace' }); // mode: fill-style datasets only
await agent.state.custom.getDatasetModule(id);           // the module its display draws on
await agent.state.custom.getDatasetLayersModule(id);     // CustomGeoJSONModule; rejects a fill-style dataset or one with no layers
await agent.state.custom.getDatasetGeometriesModule(id); // GeometriesModule; rejects a dataset drawn with layers
```

- `showDataset` on a dataset with no layers is a no-op, not an error.
- `setDatasetDisplay` on a shown dataset applies live: new layers through the module's `applyConfig`, a new fill style
  through its `GeometriesModule`. Switching between layers and a fill clears the old module and draws on the other one.
  An empty layer list hides the dataset. It throws on an unknown id.

Mirroring a live feed: call `await agent.state.custom.upsertDataset({ id: 'vehicles', label, data, timestamp? })` on every
update instead of `findById(id) ? replaceDatasetData(…) : addDataset(…)`. A new `id` adds the dataset (`'added'`); a
known one replaces its data and timestamp (`'replaced'`), redrawing it and re-running its event rules and monitored analyses,
and keeps its `label` and its display; it takes a `producedFrom` you pass, and keeps the old one otherwise.
A `chart` you pass replaces the dataset's chart, `chart: undefined` drops it, and leaving it out keeps it
([data-tools.md](./data-tools.md)). `replaceCustomResult(id, { data, chart }, timestamp)` swaps both at once.
A slice's upserts and `removeDataset` calls run in call order, so the last one wins: a dataset removed right after an
upsert stays removed, with no queue of your own. The removed dataset leaves `datasets` only then, so await
`removeDataset` before adding another under its id (else the new one gets a `-2` suffix).

## Tools

```ts
addCustomSource({ label, url?, data?, datasetId? });   // exactly one of url / data
// → { customDatasetId, label, source: { kind: 'url', url } | { kind: 'inline' }, profile }

setCustomLayers({
    datasetId,
    layers: [{ type, paint?, layout?, filter?, id?, beforeID? }], // ≥ 1; replaces the layers or the fill style
    show?: { zoomMode: 'auto' | 'none', hidePreviousDatasets?: 'all' | string[] }, // render a hidden dataset / re-fit
});
// → { datasetId, label, layerCount, layerTypes, shown? }

updateDatasetDisplay({ slice: 'custom', add?, remove?, addMatching?, removeMatching?, clear?, drop?, fitBounds?, fillStyle? });
// clear: hides every shown custom dataset, and with add swaps to those; drop: hides and removes them from history
// fillStyle: draws the targeted datasets' polygons in that style

recallState({ slice: 'custom' });
// → { datasets: [{ id, label, timestamp, featureCount, geometryTypes, propertyNames, source, display, shown }], datasetMode }
//   display: { layerCount } | { fill }
recallState({ slice: 'custom', id });
// → the same row plus the safe `profile`, `chartType` when a chart is kept, `derivation` when the dataset is kept live
```

`recallState({ slice: 'geometries' })` lists only place footprints and ranges polygons; custom datasets list under
`slice: 'custom'`. Any custom dataset's polygons are readable as the tagged geometries id `{ kind: 'custom', id }`.

## Profile

Every ingest path infers a `DatasetProfile` locally, in one pass: `featureCount`, `geometryTypes`, and per property
`name`, JSON `types`, `coverage` and capped `examples` (`propertiesOmitted` when capped). `addCustomSource` returns it,
and so does a `deriveDatasets` run that writes or revises a custom dataset (`profile` beside `customDatasetId` /
`customFeatureCount`, the `deriveDatasets` function's result included); `recallState({ slice: 'custom' })` lists
`propertyNames`, and `{ slice: 'custom', id }` returns the profile.

## Untrusted data

Model-facing results get a safe profile: **string** example values are withheld (prompt-injection vector),
`name` / `types` / `coverage` and numeric / boolean examples stay. `recallState` never returns the raw `FeatureCollection`;
the full profile stays in `state.custom.profile(id)` for your UI. The model computes over values with `analyseDatasets` / `deriveDatasets`.

## URL fetch policy

Every URL fetch: http(s) only, 25 MB cap, 15 s timeout, `credentials: 'omit'`, `redirect: 'error'`. Any fetch
failure (network, HTTP status, size, timeout, redirect, non-JSON, not a FeatureCollection) returns one generic error to
the model — no status, body fragment or host-existence signal.

Default policy (no `validateSourceUrl`): **public `https:` URLs only**. Refused before any request: `http:`, the page's
own origin, `localhost` / `*.localhost` / `*.local` / `*.localdomain` / `*.internal` / `*.home.arpa` / single-label hostnames, and loopback, private
(RFC 1918, `fc00::/7`), link-local (`169.254/16` — cloud metadata — and `fe80::/10`) and other non-public IP literals.
No DNS resolution in the browser, so a public hostname resolving to a private address passes.

`validateSourceUrl`, a `CustomSourceUrlValidator` returning a `CustomSourceUrlValidation`, **replaces** the default
policy (the fetch limits above still apply):

```ts
createMapAgent(map, {
    model,
    custom: {
        validateSourceUrl: (url) =>
            url.protocol === 'https:' && url.hostname === 'data.example.com'
                ? { valid: true }
                : { valid: false, reason: 'Host not allowed' },
    },
});
```

- `url` is a `URL`; sync or async; runs after the http(s) check, before the fetch.
- To load from your own origin or a local dev server (`http://localhost:…`), allow exactly those URLs here.
- `reason` is surfaced to the model as the tool error. Inline `data` is not gated.
- Stored on `state.custom.sourceUrlValidator`.

## Layers

A dataset from `addCustomSource` has **no layers** and renders nothing. The model picks them from the profile with
`setCustomLayers` — its only way to draw such a dataset with layers: graduate `circle-radius` by a number, color a
`fill` / `line` by category, switch points to `symbol`, …

- `type` must suit the geometry: points → `circle` / `symbol` / `heatmap`, lines → `line`, polygons → `fill` / `fill-extrusion`.
- On a shown dataset the new layers apply live; `show` renders a hidden one or re-fits the camera.
- An invalid spec is rejected with a semantic error and the previous display stays.
- An explicit layer `id` must be unique within the call, unused by another custom dataset and absent from the map.

### Layer placement (`beforeID`)

A style layer id to draw **below**; omit for the top. Prefer the SDK's `mapStyleLayerIDs` anchors, as raw names (the
schema is a plain string): `'Borders - Treaty label'` (`lowestLabel`) for fill / line / heatmap so labels stay above,
`'Tunnel - Railway outline'` (`lowestRoadLine`) when roads should paint over a fill; omit for points.
An id absent from the current style puts the layer on top.

## Disabling custom datasets

```ts
createMapAgent(map, {
    model,
    datasets: {
        custom: { enabled: false }, // drops customDatasetIDs from analyseDatasets / deriveDatasets, deriveDatasets' own
                                    // polygons, `custom` from updateDatasetDisplay's slices, and addCustomSource /
                                    // setCustomLayers; geometriesDatasetIDs stays while places are enabled
    },
});
```

With `custom` disabled, nothing can hold a kept analysis, so `analyseDatasets` takes only `persist: 'none'`.
