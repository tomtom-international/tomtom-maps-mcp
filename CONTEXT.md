# Context

Shared vocabulary for the TomTom Maps MCP server. Use these terms in code, issues and reviews. Design decisions that use them are recorded in [docs/adr/](docs/adr/).

## Consumers

**Integrator**
A customer whose own code runs the MCP client, usually inside an agent they built. Their code can read any part of a tool result and consume it directly, for example by drawing a route on their own map. The integrator is the primary consumer of geometry ([ADR 0001](docs/adr/0001-geometry-serves-integrators.md)).

**Standard host**
An off-the-shelf MCP client whose model reads tool results: Claude, ChatGPT, VS Code Copilot, Cursor. What reaches the model differs per host, and none of them reliably keeps a field away from the model.

**Client name**
The `clientInfo.name` a client sends at `initialize`, kept as sent so the logs and the gateway's analytics hold the exact provenance and any grouping happens in the queries, except in metrics, which group it into a client family; `unknown` without a name. Over HTTP it travels base64url-encoded in the `Mcp-Session-Id` and reaches the analytics as `client` in `TomTom-Upstream-Metadata`. A request that sends no `Mcp-Session-Id`, as ChatGPT does on its tool calls, is named by its raw `User-Agent` instead, and one carrying an id the server never minted is `unknown`. Over both transports it is also the second token of every `TomTom-User-Agent` the server and its MCP Apps send to the TomTom APIs, percent-encoded, which the gateway stores as `sdk_app_name`.

**Client family**
The closed group a client name falls into for metrics, from `clientFamily` (`src/clientSession.ts`): `claude`, `openai`, `vscode`, `canary`, `other`, or `unknown` without a name. Metrics keep a series per label value, so they carry the family and never the raw name. `canary` holds our own checks, the tool canary and the OAuth e2e clients, which dashboards leave out by default.

**Model context cost**
The part of a tool result that reaches the model, measured in tokens. It is paid on every call, and by the whole conversation after it.

## Tool surface

**Retired tool**
A tool name a release listed that the server no longer registers, kept in `RETIRED_TOOLS` (`src/tools/retiredTools.ts`). It is never listed, and a call to it gets an error naming the tools that replace it ([ADR 0010](docs/adr/0010-retired-tool-names-answer.md)).

**Tool name ledger**
`src/tools/toolNames.json`: every tool name ever merged, live or retired. Names are only added, so a name that leaves the server must become a retired tool.

**Contract change**
A breaking change to the inputs or the result of a tool that kept its name. An input break is kept in `CONTRACT_CHANGES` (`src/tools/contractChanges.ts`): a call that still uses a removed input, or a string where the input is now a list, gets an error that says what changed. A result-only change has no call to reject, so the changelog and the tool description carry it. Retiring the tool deletes the entry, and the retired-tool error answers the name ([ADR 0011](docs/adr/0011-previous-contract-answers.md)).

## Response content

**Point coordinates**
The single position of a place: a geocode result, a POI, a route's start and end. Always returned.

**Geometry**
Coordinate data beyond a single point: route lines, traffic incident locations, area-search boundaries. Omitted by default.

**Response detail**
The `response_detail` parameter, one value per job ([ADR 0003](docs/adr/0003-response-detail-geometry-value.md)):
- `compact` (default): answer the user. Essential fields and point coordinates, no geometry.
- `geometry`: draw it. `compact` plus size-reduced geometry as a GeoJSON FeatureCollection ([ADR 0004](docs/adr/0004-geometry-format-geojson.md)). Only on tools that have geometry.
- `full`: everything the API said. The untrimmed response, lossless, at many times the size.

**Vertex cap**
The maximum number of vertices per geometry feature in a `geometry` response: 1,000. Features above it are simplified and report `original_points`, `points` and `max_error_m` ([ADR 0005](docs/adr/0005-vertex-cap-simplification.md)).

**Join key**
A property on each geometry feature that gives its position in the compact response, such as `{"route": 0}` or `{"incident": 12}`. Valid only within one response; not an identifier ([ADR 0006](docs/adr/0006-feature-contents-and-join-keys.md)).

## Widget

**Widget**
The interactive map that hosts supporting MCP Apps render next to a tool result. Requested with `show_ui`, which adds no coordinates to the text the model reads: the widget's data, coordinates included, travels in the result's `_meta` (App data).

**App data**
What a widget draws: the untrimmed response, or a tool's own map state. It travels gzipped and base64-encoded in the tool result's `_meta` under `com.tomtom/app-data`, with route lines simplified until the whole result stays under 120,000 characters. That `_meta` is the result's only one. The text carries `show_ui`, and the tool name when the result has app data, so a host that drops the result `_meta` can still hide the map. A widget without it shows an error: a TomTom tool never runs again for its widget, since that would be a second billed request. The data-viz widget alone calls `tomtom-get-app-data` with its own input, and any replica runs `tomtom-data-viz` again, which only downloads `data_url`. The server keeps none of it ([ADR 0009](docs/adr/0009-app-data-in-the-tool-result.md)).

**App status**
What the server logs about app data, one line per event, with the tool, the client and its User-Agent:
- `App data`: how the result carried it (`delivery` "inline" or "too_large"), its sizes, and any `simplification`.
- `App data too large for the result: the app can't draw` (warn): a TomTom tool's data didn't fit even simplified, so its widget shows an error.
- `App data fetched`: the data-viz widget ran `tomtom-data-viz` again for data too large to inline.
- `App data fetched: host dropped it` (warn): the data was inline, so the host lost the result's `_meta`.
- `App data fetched: app failed to decode it` (warn): the data was inline and reached the widget, which couldn't decode it.
- `App data fetch failed` (warn): a tool other than `tomtom-data-viz`, arguments it rejects, or a run that failed.
- `App drawn` (info) and `App failed` (warn): what each widget reports to `tomtom-report-app-status`, with the data's `source`, the failing `stage` and the time taken.

## Sign-in

**MCP project**
The first active project a signed-in user can write to whose active bundle holds the MCP Server product. Over HTTP, an OAuth user's API key is scoped to it and that bundle (`src/auth/mcpProjectResolver.ts`), and each pod remembers it per user for a few minutes.

**Freemium key**
The API key ULS issues a signed-in user without a project scope. A user gets it when they have no MCP project, when the lookup fails, or when ULS refuses the scope.

## Logs

**Request context**
What every log line of a request carries without being passed by hand: its tracking id, `session`, client and `User-Agent`. `logRequests` fills it when a request arrives, the handler names the client once it is known, and the logger stamps it on each line; `RequestContextHolder` (`src/requestContextHolder.ts`) holds it. Over stdio there is no request, so lines carry only the client. The API key never goes in it.

**Session key**
The `session` on a log line: an HMAC of the client's `Mcp-Session-Id`, or of ChatGPT's `x-openai-session`, under `SESSION_HASH_SECRET`, cut to 16 hex characters. It groups the lines of one conversation, from which tool chains are read, without logging the id. Without the secret, lines carry none.

**Tool called**
The one line a tool call logs, from `logToolCalls` (`src/tools/callLog/toolCallLog.ts`), with its `outcome`: `ok`, `tool_error` when the tool failed, `upstream_error` when an upstream did, `retired` or `previous_contract`. It names the optional inputs sent and the options chosen from fixed lists, never a value. A failed upstream also logs `Upstream call failed`, joined to it by the tracking id.

**Upstream**
A service the server calls over HTTP: a TomTom API, ULS, the Account API, Entra's signing keys or a user's `data_url`. The closed list is `UPSTREAMS` in `src/types/types.ts`.

## Geometry delivery

**Inline geometry**
Geometry carried in the tool result itself, returned only when the caller asks for it, under a `geometry` key in the result's JSON. The chosen delivery ([ADR 0002](docs/adr/0002-inline-geometry-first.md), [ADR 0007](docs/adr/0007-geometry-key-in-text-json.md)).

**Handle** (deferred)
A reference returned instead of geometry, which the integrator's code uses to fetch it separately. A *stored handle* points at server-side storage; a *replay handle* encodes the request and re-runs it. Replay handles are rejected ([ADR 0002](docs/adr/0002-inline-geometry-first.md)).
