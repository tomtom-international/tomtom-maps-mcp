# Tool architecture

How the MCP tool layer is put together, and how tools relate to MCP apps.

- To **add** a tool, follow [`../Adding_new_tools.md`](../Adding_new_tools.md).
- For **why** the tools are shaped around tasks, see
  [ADR 0012](./adr/0012-tools-shaped-around-tasks.md).

---

## Two audiences, one tool

Every data tool serves two consumers at once, and almost every design decision in
this layer follows from that:

| | The **model** | The **MCP app** |
| --- | --- | --- |
| Wants | The smallest text that answers the question | The data it draws |
| Gets | A trimmed projection in the result's text | The data its app draws, gzipped in the same result's `_meta` |
| Cares about | `description`, `inputSchema` | `_meta.ui.resourceUri`, `_meta["com.tomtom/app-data"]` |
| Cost of getting it wrong | Wrong tool picked, or context blown | Nothing to render |

A single tool call therefore produces **two different views of one result**. The
server renders no images and keeps no app data: it builds state and returns it with
the text ([ADR 0009](./adr/0009-app-data-in-the-tool-result.md)). What it keeps, in
each process, is every result's full data as a dataset for the model
([ADR 0013](./adr/0013-server-held-datasets.md)).

```mermaid
flowchart LR
  subgraph Registry["src/tools/tool-registry.ts"]
    ROW["one ToolEntry row<br/>name · description · inputSchema<br/>handler · app"]
  end

  ROW -->|"description + inputSchema"| MODEL["The model<br/>picks and calls the tool"]
  ROW -->|"app.resourceUri"| APPRES["App HTML resource<br/>ui://…/app.html"]

  MODEL --> HANDLER["handler()"]
  HANDLER -->|"text: trimmed projection"| MODEL
  HANDLER -->|"_meta: app data, gzip + base64"| APP
  APPRES --> APP["MCP app in the client"]
```

### The full round trip

```mermaid
sequenceDiagram
  participant M as Model
  participant S as MCP server
  participant A as MCP app (client-side)

  M->>S: call tomtom-discover-places { poiCategories, where }
  S->>S: service call → TomTom API
  S-->>M: { content: trimmed text, _meta: { "com.tomtom/app-data": gzip+base64 } }
  Note over M: sees ~2 KB, not ~200 KB

  S-->>A: the same tool result + _meta.ui.resourceUri
  A->>S: read resource ui://tomtom-map/places-and-routes/app.html
  S-->>A: app HTML (from dist/apps/…)
  Note over A: decodes the app data, draws the live map client-side
  A->>S: callServerTool tomtom-report-app-status { status: "drawn" }
```

Consequences worth internalising:

1. **The whole result stays under 120,000 characters**, a margin under the 150,000 Claude inlines.
   `buildCompressedResponse` simplifies route lines until it fits; data that still
   doesn't fit is left out, and the app shows an error.
2. **A TomTom tool never runs again for its app.** That would be a second billed
   request. Only `tomtom-data-viz`, whose registry row sets `refetch`, runs again
   through `tomtom-get-app-data`, and it only downloads `data_url` again.
3. **The API key never travels in app data.** The maps-sdk echoes its request into
   the features it returns, so `buildCompressedResponse` strips credential-named
   properties first (`src/utils/redact.ts`).
4. **Clients without app support degrade to text.** They get the trimmed
   projection and no `_meta`.

### Why four tools are hidden from the model

`tomtom-get-api-key`, `tomtom-get-app-config`, `tomtom-get-app-data` and
`tomtom-report-app-status` exist *only* to serve the apps. They are registered
with `visibility: "app"`, which `register.ts` turns into
`_meta.ui.visibility = ["app"]`, and a non-app client never sees them.
`evals/harness/transport.test.ts` asserts that over a real transport, under
`pnpm evals:live` after `pnpm build` and not in CI — a leak
would put "fetch the raw payload" in the model's toolbox and undo the entire
trimming design.

### Apps are built separately from the server

```mermaid
flowchart LR
  SRC["src/apps/&lt;category&gt;/&lt;appName&gt;/app.ts"] -->|"pnpm build:apps<br/>(vite, single-file)"| DIST["dist/apps/&lt;category&gt;/&lt;appName&gt;/app.html"]
  ROW["ToolEntry.app<br/>{ category, appName, resourceUri }"] --> REG["registerAppResourceFromPath()"]
  DIST --> REG
  REG --> URI["ui://&lt;ns&gt;/&lt;appName&gt;/app.html"]
```

All 8 model-visible tools declare an app, and 4 apps are built: the five search and
routing tools share `PLACES_AND_ROUTES_APP`. A built app no row references is an orphan.

The registry row is the only link between a tool and its app. `app.category` and
`app.appName` locate the built HTML on disk; `app.resourceUri` is what the tool
advertises and the resource registers under. Get them out of step and the app
resolves to the "App not found — run `npm run build:apps`" placeholder rather than
failing loudly, so `tool-registry.test.ts` asserts the URI is derived from
`appName`.

> **Orphaned apps are silent.** Nothing warns when an app directory has no
> registry row — the build just keeps shipping it. Retiring a tool, or removing a
> row's `app`, deletes its `src/apps/<category>/<appName>/` in the same commit.

---

## Layering

The tool layer is a table plus two shared functions.

```mermaid
flowchart TB
  A1["tools/tool-registry.ts<br/><i>one row per tool</i>"]
  A2["tools/register.ts<br/><i>the only registerAppTool call</i>"]
  A3["tools/shared/response-trimmer.ts<br/><i>buildToolResponse / buildErrorResponse</i>"]
  A4["tools/services/*.ts<br/><i>resolve inputs, call services</i>"]
  A6["tools/shared/inputs/<br/><i>locations, where, POI categories</i>"]
  A5["services/**"]
  A1 --> A2
  A1 --> A4
  A4 --> A6
  A4 --> A3
  A4 --> A5
```

| Concern | Lives in |
| --- | --- |
| Tool metadata (name, description, schema, annotations, app) | one row in `tool-registry.ts` |
| `registerAppTool` | called once, in `register.ts` |
| Annotations | `READ_ONLY_ANNOTATIONS`, applied once |
| Response shaping (`full` / `geometry` / compact, app data) | `buildToolResponse()` |
| `catch` + `handleApiError` + log | `buildErrorResponse()` |
| Token-saving projections | `tools/shared/response-trimmer.ts` |
| API key | `requireApiKey()` |

### Anatomy of a registry row

```ts
{
  name: "tomtom-discover-places",     // what the model calls
  title: "TomTom Discover Places",    // client UI + annotations.title
  description: "Find places — businesses, POIs, addresses — in an area…", // drives tool selection
  inputSchema: tomtomDiscoverPlacesSchema, // Zod raw shape
  handler: discoverPlacesHandler,
  app: PLACES_AND_ROUTES_APP,         // its MCP app
  examplePrompts: [                   // ← the eval corpus, not decoration
    "Find Italian restaurants in Amsterdam",
    "Where can I stop for coffee on the drive from Amsterdam to Brussels?",
  ],
}
```

`examplePrompts` is load-bearing: `evals/scenarios/` reads it through
`getDefaultToolPrompts()`, so a prompt added here becomes a tool-selection test on
the next run, and `tool-registry.test.ts` fails if any model-visible tool has
none. The field names follow the agent toolkit's registry so the two surfaces can
be compared field by field.

### The response pipeline

```mermaid
flowchart LR
  IN["params"] --> RESOLVE["resolve inputs<br/><i>names → positions, where → areas</i>"]
  RESOLVE --> EXEC["call services"]
  EXEC --> FULL{"response_detail"}
  FULL -->|"full"| RAW["raw response + context"]
  FULL -->|"compact / geometry"| PROJ["trim() + context<br/><i>+ geometry features</i>"]
  PROJ --> BUILD["return trimmed text<br/>+ app data in _meta"]
  RESOLVE -.->|"IncorrectError"| CATCH["buildErrorResponse → isError"]
  EXEC -.->|"throws"| CATCH
```

A handler resolves its inputs, calls the services, and passes the raw result to
`buildToolResponse` with its trim, its geometry builder and its `context` (where
inputs resolved, what was searched — kept at every detail level).
`buildToolResponse` owns the `full` escape hatch, the app data and the
minified JSON; `buildErrorResponse` owns error shaping. Bad input is an
`IncorrectError` thrown inside the handler's `try`.

`poiCategoriesHandler` builds its own response (a small static lookup — nothing
to draw, nothing to trim), and `dataVizHandler` has no upstream API call and
returns a *summary* rather than data.

### Layout

```
src/
├── apps/                        # MCP app sources — built to dist/apps/
│   ├── <category>/<appName>/    #   map/, traffic/, data-viz/
│   └── shared/                  #   api-key, appData (decode the app data, report status), map-controls
├── schemas/                     # Zod raw shapes — the model-facing input contract
├── services/
│   ├── base/tomtomClient.ts     # key resolution, the client in the user agent, server identity
│   ├── datasets/
│   │   ├── geojson.ts           # shared FeatureCollection normalisation
│   │   └── summarize.ts         # describe data without shipping it
│   └── search|routing|traffic|map/
├── tools/
│   ├── tool-registry.ts         # ← THE TABLE. Start here.
│   ├── register.ts              # the only registerAppTool call
│   ├── app-tools.ts             # the 4 app-only handlers
│   ├── services/                # per-tool handlers
│   └── shared/
│       ├── tool-entry.ts        # ToolEntry, READ_ONLY_ANNOTATIONS
│       ├── inputs/              # locations, where, POI categories
│       ├── response-trimmer.ts  # every token-saving projection + the response builders
│       ├── app-data.ts          # encode app data, fit it to the inline limit
│       └── resource-registry.ts # app HTML → MCP resource
├── createServer.ts              # builds McpServer, calls registerTools()
└── index.ts / indexHttp.ts      # stdio / HTTP entry points

evals/                           # model-in-the-loop tests (see evals/README.md)
```

---

## The tool surface

**11 model-visible tools + 4 app-internal.** All are read-only, idempotent
lookups, so `READ_ONLY_ANNOTATIONS` applies to every one. The three dataset
tools read and write only the server's own dataset store: `tomtom-derive-datasets`
adds a dataset to it, which outlives no call it isn't read by.

| Tool | App |
| --- | --- |
| `tomtom-discover-places` | ✓ |
| `tomtom-locate-place` | ✓ |
| `tomtom-reverse-geocode` | ✓ |
| `tomtom-poi-categories` | ✓ |
| `tomtom-plan-route` | ✓ |
| `tomtom-get-traffic` | ✓ |
| `tomtom-dynamic-map` | ✓ |
| `tomtom-data-viz` | ✓ |
| `tomtom-describe-dataset` | — |
| `tomtom-analyse-datasets` | — |
| `tomtom-derive-datasets` | — |
| `tomtom-get-api-key` | app-only |
| `tomtom-get-app-config` | app-only |
| `tomtom-get-app-data` | app-only |
| `tomtom-report-app-status` | app-only |

Shared input machinery lives in `src/tools/shared/inputs/`:

- the **location** input — a place name (`{ query }`) or a `{ position }` —
  accepted by every tool that means "a place";
- the **`where`** resolver: `within` resolves city, district or neighbourhood names to
  their outlines, `nearby` a point or landmark plus a radius, `maxDetour` a drive
  between locations, `alongRoute` a corridor either side of one, `global` nothing; a
  `stretch` on either route mode picks part of the drive (`route-stretch.ts`), and
  `shared/corridor.ts` searches a places corridor in polygons the Search API takes whole;
- **POI categories** in natural language, through the SDK's `resolvePOICategories`.

They are what let one search tool replace six, and `plan-route` and `get-traffic`
reuse them, so naming a place or an area works identically everywhere.

> **One tool, one app.** The MCP UI resource is bound to the tool DEFINITION, not
> the result — so a tool cannot pick its renderer at call time. That is why
> `dynamic-map` and `data-viz` are still separate: merging them means merging two
> substantially different renderers, not just their schemas.

---

## Testing the tool layer

| What | Where | Needs |
| --- | --- | --- |
| Registry invariants (unique names, URI derived from `appName`, every tool has prompts) | `src/tools/tool-registry.test.ts` | — |
| Registration (all rows registered once, annotations applied, app resources, visibility) | `src/tools/register.test.ts` | — |
| Real `McpServer` boots and exposes the exact 8-tool model-visible surface | `src/createServer.smoke.test.ts` | — |
| Per-tool handlers | `src/tools/services/*.test.ts` | — |
| Tools work over the wire, no model | `tests/test-stdio-tools.js`, `tests/test-http-tools.js` | API key |
| Wire surface == registry, under `pnpm evals:live`, not in CI | `evals/harness/transport.test.ts` | `pnpm build` |
| Does a model pick the right tool? | `evals/scenarios/` | model key |
| Can a model actually answer? | `evals/capability/` | model + API key |
