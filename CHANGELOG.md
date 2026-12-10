# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.7.0] - 2026-12-02

### Added
- `tomtom-plan-route` explains each route as well as measuring it:
  - Every route lists its `roads`: the numbered roads over 1 km, the 10 longest in driving order, each with the number on its signs and the kind of road. It also lists its `countries` in driving order, with the distance, driving time, toll road and motorway length in each.
  - Each alternative carries `comparedToFirstRoute`: the extra time and distance, the roads only it takes, and what it adds or avoids compared with the first route, such as tolls, ferries, motorways, low-emission zones, traffic delay and road closures.
  - `curves: true` counts the route's bends, hairpins and hard curves, gives a curviness score and lists its three longest curvy stretches. It suits a passenger who gets car sick or a motorcyclist looking for a twisty road.
  - `compareWithUsualRoute: true` plans the same trip with usual traffic. It says whether today's route takes the usual roads, which roads each one takes, how much longer today's drive takes than the usual one on a usual day (`liveRouteExtraTravelTimeInSeconds`), and which incidents the live route avoids. If the comparison fails, the route still comes back, and `usualRoute.unavailable` says why.
  - `insertStops` takes up to 10 stops and slots each one in where it fits best along the route. Waypoints added this way are marked `inserted`. A stop named in both `locations` and `insertStops`, or twice, is visited once, and the server looks up each place name once. An `insertStops` entry that is the trip's origin or destination returns an error.
  - `checkpoints` finds where you'll be after a driving time or distance, such as four hours or 300 km, and names the town nearby. If the town can't be looked up, `nearUnavailable` says why.
  - Every route has a `boundingBox`, so how far north or west it goes needs no route line.
  - Sections such as traffic jams and tolls carry `startsAfterMeters` and `travelTimeInSeconds`, so the answer can say how far ahead each one starts.
  - Every route's `traffic` gives the total delay, the number of jams and the first jam: how far ahead it starts, how long it is and the delay it adds. `delayVersusUsualInSeconds` says how much longer than usual today's drive takes on the same roads, and the summary gives the time with usual traffic and on empty roads, from the same request.
  - Every route gives the distance at each speed limit, its tunnels and their length, and how far it runs through built-up areas.
  - Every route's `guidance` counts its turns, slight turns, forks, roundabouts, U-turns, motorway exits and merges from its turn-by-turn instructions. `directions: true` lists the first route's steps, up to 150, each with how far along it comes and the routing service's own wording, such as "Take exit 31 onto the N230 toward Utrecht-Noord."
  - A `note` says turns are counted in `guidance`, not `curvature`, and that the route line comes only with `response_detail: "geometry"`.
- The server sends `instructions` when a client connects. They say that tools resolve place names themselves, that a place or area an earlier result returned is passed back rather than named again, and that an answer the results don't hold, such as whether a charger is free right now, should be stated as unknown.
- An area `tomtom-discover-places` or `tomtom-get-traffic` found by name comes back in `searched.resolvedAreas` with an `area`: its name, bounding box and the id of its outline. `tomtom-locate-place` returns one for a city, district or neighbourhood. Pass it back in `where.areas` to search the same area again without looking up its name.
- `tomtom-discover-places` searches around several points in one call: `where.positions` takes up to 50, such as the chargers an earlier result listed, each searched within `radiusMeters`. Each place says which point it is nearest (`nearPosition`) and how far from it (`distance`). Asked for restaurants near each of 34 chargers, a model made 34 calls; now it needs one. When a search returns its most, an area or point it found nothing in is searched again on its own, so a busy one can't crowd out a quiet one.
- Places from `tomtom-discover-places` and `tomtom-locate-place` say whether they are open now, their hours today and on each of the next seven days (`openingHours.week`), and when they next close or open, in local time. A later day's hours need no second search.
- A `language` the Search API doesn't support, such as "en" or "en-NL", returns an error that lists the ones it does, rather than a bad request from the API. Tags are read in any case.
- `departAt` and `arriveAt` take a time without a UTC offset as local time at the origin or destination. "Leave at 8:00" now means 8am where the trip starts, not 8am UTC. `departureTime` and `arrivalTime` come back in UTC, and the result says to give the user local times. When live traffic finds no route at all, as when a mountain pass is shut for the season, the error says what to try instead.
- Place, route and traffic results are kept on the server for 10 minutes after they were last used, for the caller who asked, and each result names its `dataset_id`. Three new tools work on them:
  - `tomtom-analyse-datasets` runs JavaScript over one or more datasets and returns only what the code returns, so a question about every place, incident or route section, or about two results together, needs no rows in the conversation. Helpers read opening hours at a given time, chargers' connectors and brands, and where a point lies along a route and after how long. The code may name its own variables after the helpers and data it is given, and a feature's field read without `properties` (`features[0].sections`) still answers. A route's dataset gives each section where it starts, its length and its driving time, and an incidents dataset along a drive gives each incident's `startsAfterMeters`, as the results do. A dataset also holds what the result says it searched, such as `searched.route.lengthInMeters`, and a place's opening hours as the result shows them, beside the API's time ranges. The code runs in a separate process that cannot read files or environment variables. It can still reach the network, so an HTTP server serves this tool and `tomtom-derive-datasets` only when `DATASET_CODE_OVER_HTTP` is `true`.
  - `tomtom-derive-datasets` runs JavaScript over one or more datasets and keeps what the code returns as a new dataset: any GeoJSON, such as the fast chargers near a closure, a buffer around a route or one row per road. It returns the new `dataset_id` with its count, geometry types and fields, so the next step can search inside it, route through it, draw it or derive from it again. A search inside a dataset's polygons takes up to 500 of them, such as a buffer around each of 100 places.
  - `tomtom-describe-dataset` says what a dataset holds: its count, its fields and how often each is present, and the values of fields with few of them.
- A `dataset_id` also works as an input: `{ dataset_id, featureIndex? }` is a location for any tool, `where.within` takes `dataset_ids` (an area `tomtom-locate-place` found, or polygons `tomtom-derive-datasets` built), the route modes `alongRoute` and `maxDetour` take the `dataset_id` of a planned route or a line in place of `locations`, `where.nearby` takes `dataset_id`, and `tomtom-data-viz` draws a `dataset_id`.
- `response_detail: "dataset"` on `tomtom-discover-places`, `tomtom-locate-place`, `tomtom-plan-route` and `tomtom-get-traffic` returns the summary and `dataset_id` without the rows, for a set you'll analyse rather than read.

### Changed
- **BREAKING**: The model sees 8 tools, shaped around tasks rather than endpoints. A place is named directly wherever a tool takes one (`{ query }` or `{ position }`), and an area in `where`, so no geocode or category lookup comes first:
  - `tomtom-discover-places` replaces `tomtom-fuzzy-search`, `tomtom-poi-search`, `tomtom-nearby`, `tomtom-area-search`, `tomtom-ev-search` and `tomtom-search-along-route`.
    - **Modes:** `where.mode` is `within` (up to 10 city, district or neighbourhood names, each searched within its outline, or its bounding box when it has none, or a `boundingBox` or `geometries`), `nearby` (a `position` or a landmark `query`, with `radiusMeters`), `alongRoute` (places within `withinMeters` of a drive between `locations`, up to 100, in the order the drive reaches them), `maxDetour` (stops along a drive between `locations`, within `maxDetourTimeSeconds`, in the order `sortBy` names: the order the drive reaches them or the extra time each adds) or `global`. `within` returns the places nearest the centre of each area first, and only those inside the area: the Search API lets in places just past an outline's edge, such as a café in Falkensee for Berlin. An area named with words such as "city centre" or "old town" is the place it names: "Utrecht city centre" searches Utrecht.
    - **Along a drive:** each place found carries `alongRoute`: how far along the drive it is, in metres and driving time, and how far off the route. Mode `alongRoute` searches the corridor in pieces the Search API takes whole, splits a piece whose search returns its 100-result limit, and keeps only the places within `withinMeters` of the route. If part of the corridor holds more places than it can return, `searched.incomplete` names that part.
    - **Stretch:** both route modes take a `stretch`, which picks part of the drive: a window by distance, driving time or share of the length, or the end of the drive by any of those, such as the last hour, kept to some countries or section types, such as motorways or low-emission zones, and without others. The server cuts the route itself and searches each separate stretch, and `searched.stretch` lists them. A place two stretches both reach is listed once. A country or section type the drive doesn't have returns an error that lists the ones it has.
    - **Chargers:** `minPowerKW`, `maxPowerKW` and `connectors` keep only the charging stations that have a matching charger, and search charging stations when nothing else is asked for. `searched.chargers` repeats the filters and says each station's other connectors are listed too.
    - **Summary:** a `summary` counts the places returned by category, and chargers by connector type and power, and says whether more matched. A search that returns 100 places, the most one search can, says there are at least that many, and the result leaves out the Search API's own `totalResults`, which stops at 100 too. When `limit` cuts a search in driving order short, it also says how far into the drive the places returned reach.
    - **Categories:** `poiCategories` accepts natural language and reports the words it could not match; a word that spells a code, such as "cafe", needs no lookup. Given a `where` but neither `query` nor `poiCategories`, it searches the commonest kinds of place, such as restaurants, cafés, shops and hotels.
    - **Errors:** a `where` without a `mode`, or with an input its mode doesn't take, returns an error that lists what each mode takes. A country named in `within` returns an error that suggests a region or city, or mode `global` with `countries`. Modes `within`, `alongRoute` and `maxDetour` ignore `countries`, since the area or the drive already says where.
  - `tomtom-locate-place` replaces `tomtom-geocode`. Every place input resolves a name the same way.
    - **One request for most names:** it searches places and addresses, and looks the name up among areas only when the search's first match isn't called exactly what was asked, in the area the query names. It prefers a match in that area ("Dam Square, Amsterdam"). The area a query names can be a town, a state or province, or a country by its English name, its code or a common name such as "UK".
    - **Named first:** a country's name goes to the area lookup first, so "Malta" is the country, though the search lists only towns of that name. Otherwise the search's first match wins when it carries exactly the name asked for, in the area the query names, and isn't a street: "Colosseum" is the monument in Rome, not the town in Queensland. Failing that, so does the area lookup's first match, which also beats a street of the same name: "Montmartre" is the neighbourhood in Paris. Only that first match counts, so "Frankfurt" stays Frankfurt am Main rather than Frankfurt (Oder). Then the search's first match again, when it's called what was asked in short: "Oxford St".
    - **Ranking:** otherwise the search's order stands, with a match in the area the query names first. A country named exactly what was asked comes first, so "Greece" is the country, not Greece, New York. Of two matches the search scores the same, one with a website or phone number comes first, so "Westerkerk, Amsterdam" is the church, not a park of that name. A name matches with or without a leading article ("De Jordaan" is the Jordaan), and abbreviated ("Oxford St", "1600 Pennsylvania Ave NW").
    - **Areas:** when the search's first match isn't called what was asked, an area of that name that holds what the search found comes first. "Jordaan" is the neighbourhood in Amsterdam, not a bar named after it. `response_detail: "geometry"` returns a city, district or neighbourhood's boundary polygon, and never changes which place is found.
  - `tomtom-plan-route` replaces `tomtom-routing`. Each of its `locations` is an object, a place name `{ query }` or coordinates `{ position: [longitude, latitude] }`, where `tomtom-routing` took bare `[longitude, latitude]` pairs.
  - `tomtom-get-traffic` replaces `tomtom-traffic`.
    - **Where:** it takes `where` (`within`, `nearby` or `alongRoute`) in place of `bbox`, and returns only the incidents inside the area's outline, or its bounding box when it has none, the circle, or the corridor `withinMeters` either side of a drive, which covers a drive of any length, or only the part of it a `stretch` picks. In mode `alongRoute` the incidents come in the order the drive meets them, each with how far along it starts. `onRoute` marks the ones on the drive itself, as opposed to on a side road or the other carriageway, and `searched.route` gives the drive's own delay next to how many incidents it meets (`incidentsOnRoute`).
    - **Summary:** every result has an `incidentSummary` over all the incidents found, with the total delay and counts by category, magnitude and road number, even when only the most severe are listed.
    - **Order:** the worst incidents come first: the longest delays, then closures, roadworks and other incidents with no delay, by magnitude. The worst jam right now tops the list, ahead of a city's long-running closures.
    - **Requests:** areas close enough to fit under the 10,000 km² limit together share one request. When part of the area can't be queried, the result says why, such as a rate limit.
  - `tomtom-reverse-geocode`, `tomtom-poi-categories`, `tomtom-dynamic-map` and `tomtom-data-viz` keep their names. `tomtom-data-viz`'s result changes, as described below.
  - Calling one of the nine replaced tools by name returns an error naming the tool that replaces it and how its inputs map, so a script or a permission list that names an old tool shows what to change.
- **BREAKING**: The new tools drop inputs the tools they replace took. `position`, `radius`, `boundingBox`, `polygon`, `center`, `origin` and `destination` aren't lost: they moved into `where`.
  - `tomtom-discover-places` has no `brandSet`, `fuelSet`, `openingHours`, `cursor`, `typeahead`, `view`, `timeZone`, `relatedPois`, `mapcodes`, `extendedPostalCodesFor`, `entityTypeSet`, `idxSet`, `minFuzzyLevel` or `maxFuzzyLevel`. A brand goes in `query`, and `connectorSet` and `connectorTypes` become `connectors`. It doesn't page: it returns up to `limit` results, at most 100, or 20 per stretch with mode `maxDetour`.
  - `tomtom-search-along-route`'s `corridorWidth` and `routeType` are gone. Mode `maxDetour` limits each stop by the extra driving time it adds, `maxDetourTimeSeconds`.
  - `tomtom-discover-places` takes `response_detail` `compact` or `full`, not `geometry`. With `full`, the result carries the outline a `within` or `nearby` search covered, as `_searchBoundary`, or the drive a route mode planned, as `route`. For an area's boundary or a route line as `geometry`, ask `tomtom-locate-place` or `tomtom-plan-route`.
  - `tomtom-locate-place` has no `limit`, `language`, `countries`, `cursor`, `entityTypeSet`, `extendedPostalCodesFor`, `mapcodes` or `view`. It returns one place, and names up to three others the query also matched, each venue with its address, so two places of one name can be told apart.
  - `tomtom-plan-route` has no `vehicleMaxSpeed`, `vehicleWeight`, `vehicleHeading` or `sectionType`.
- **BREAKING**: `tomtom-data-viz`'s result describes the data in a new `summary`. `feature_count`, `geometry_types`, `property_names`, `numeric_properties` and `sample_properties` are replaced by:
  - `count`, `geometryTypes` and `bbox`.
  - `properties`, a profile of up to 200 property paths: each one's type, how many features have it, how many distinct values it takes and, for up to 12, the values themselves. `sampledFrom` says how many features the profile scanned, at most 500, and `propertiesOmitted` how many paths past 200 it leaves out.
  - `sample`, the properties of the first two features, with long strings and arrays cut.
- Compact places drop `id`, and the address parts `freeformAddress` already spells out: `streetName`, `streetNumber`, `postalCode`, and `country` when `countryCode` is there. Distances are whole metres. `response_detail: "full"` keeps them all.
- `tomtom-data-viz` takes a bare array of GeoJSON Features, in `geojson` or at `data_url`, as well as a FeatureCollection, a Feature or a geometry, a GeometryCollection included.
- The maps-sdk is 1.0.0-rc.7, with MapLibre GL JS 6.15, which that release requires.
  - Ten POI sub-categories have codes of their own, such as `SCHOOL_GENERIC`, which `tomtom-poi-categories` returns. A place in one of them carries that code rather than its parent's, such as `SCHOOL`.
  - `zh-Hans` and `zh-Hant` get answers in Simplified and Traditional Chinese, and `hi-IN`, `ja-JP`, `en-CA` and `es-MX` are answered where they returned an error.
  - A rate-limited TomTom request waits before it retries, instead of retrying at once.

### Fixed
- Tools take an object or array argument sent as a JSON string, or an array whose items are, as Claude sometimes sends them. A place nested deeper, such as in `where.locations`, is taken the same way. "Plan a route from Rotterdam to Amsterdam" used to fail a few times in Claude before it worked. A place in neither shape gets an error naming both.

## [1.6.16] - 2026-11-13

### Added
- Every response to the MCP endpoint carries a `Tracking-Id`, the id the server's log lines for that request carry. Quote it when reporting a problem. A request that arrives with a UUID `Tracking-Id`, as every request through TomTom's API gateway does, keeps it, and sends it on the TomTom API calls it makes for that request, so the gateway's records of both and the server's logs share one id.
- Every request to the MCP endpoint or the OAuth metadata logs one `Request completed` line once it is answered: its status, how long it took, the JSON-RPC method, the client and whether it signed in with an API key or OAuth. Health checks are not logged.
- Every tool call logs one `Tool called` line: the tool, its `outcome` (`ok`, `tool_error`, `upstream_error`, `retired` or `previous_contract`), how long it took and the size in bytes of what the model and the app received. It names the optional inputs the call sent and the option it chose for an input with a fixed list, never the values the caller typed. A `tomtom-dynamic-map` call that drew its map with routes missing is marked `degraded`.
- Every log line of a request carries its `trackingId`, client and `User-Agent`. Set `SESSION_HASH_SECRET` and it also carries `session`, which groups the lines of one conversation: a keyed hash of the client's `Mcp-Session-Id`, or of ChatGPT's `x-openai-session`, never the id itself. Without the secret, lines carry no session.
- For a workforce user, the logs say whether their API key was scoped to their MCP project, or why it was not: they have no MCP project, or the project lookup failed. In both cases they keep the freemium key.
- The logs say which upstream a failure came from. A failed TomTom API call logs one line with the `upstream` (for example `tomtom-routing`), the kind of error, its status and how long the call took, without the API's own error text. A failed ULS, Account API or `data_url` call names its `upstream` too, for example `uls-api-key` or `data-url`. Every such line reads `Upstream call failed`, whichever upstream it was.
- In HTTP mode, the server serves Prometheus metrics at `/metrics` on port 9090 (`METRICS_PORT`), a port of its own, so they never reach the public one. They count and time requests by JSON-RPC method, status and sign-in method; tool calls by tool, outcome and client family (`claude`, `openai`, `vscode`, `canary`, `other` or `unknown`), with the size of their results and the optional inputs they sent; and calls to each upstream with their failures by kind. Rejected bearer tokens are counted by reason: `missing`, `untrusted_issuer`, `expired` or `invalid`. `mcp_build_info` carries the running version. Every label takes a value from a fixed list, never a raw client name or input value.
- A tool canary checks the TomTom APIs behind a running server: `CANARY_MCP_URL=<server>/mcp TOMTOM_API_KEY=<key> node dist/canary.esm.js` geocodes, reverse geocodes, searches, looks up POI categories, plans a route and reads traffic, and checks each answer, a geocode within 1 km and a route of 30 to 60 km for example. It logs one `Canary result` line per check and exits with `1` when any fails.
- `tomtom-dynamic-map` says when a route it was asked for could not be calculated: its summary carries `routesNote`, e.g. "1 of 3 routes could not be calculated: retry for the missing ones.", next to the routes it did draw. When retrying will not help, as with an API key that may not plan routes, the note says why instead. When no route could be calculated, the call fails instead of returning a map without routes.

### Changed
- **BREAKING**: Over HTTP, the server allows no cross-origin browser requests unless `ALLOWED_ORIGINS` lists the origins that need them. Until now it allowed any origin by default. AI clients that connect from a desktop app or a server are not affected. Set `ALLOWED_ORIGINS=*` to allow any origin, and the server warns at startup that it does.
- A tool that fails because an upstream did answers with one plain message per kind of failure, for example "The TomTom service is busy: wait a moment and retry." It no longer passes on the upstream's own error text, and neither a TomTom `400` nor a failed `data_url`, such as a `404`, carries `details` any more. An error the server did not expect answers "The request failed: retry, or tell the user." instead of its raw message. Inputs the maps-sdk rejects before it calls TomTom, such as a latitude above 90, are not an upstream failure: the call is a `tool_error`, and `details` lists each invalid input with what is wrong with it.
- Calls to the TomTom APIs time out after 10 seconds, as the ULS and Account API calls already did. A call that times out answers "The TomTom service took too long to answer: retry."
- `tomtom-search-along-route` reports no route between its two ends as nothing found: "No route connects the origin and destination: check that both can be reached by road."
- The log line for a failed ULS or Account API call names it in `upstream`, where until now it was `call`.
- A call to a removed tool or with a previous contract is logged as `Tool called`, with `outcome` `retired` or `previous_contract`, instead of `Retired tool called` and `Previous tool contract called`. A previous-contract call still names the old inputs it sent, in `inputs`.
- A tool call's own steps, such as `Geocoding` or `Route calculation`, are logged at `debug` instead of `info`, since its `Tool called` line already says what it did. So is a request that sends no bearer token, which every client does when it first connects.
- Over HTTP, the server no longer logs `Client initialized`: the `Request completed` line of the `initialize` request names the client and its version.
- A failed sign-in over HTTP answers with a status that says why, where until now every one was a `502 "Internal server error"`: `403` when ULS will not hand the account an API key, `503` with `Retry-After` when ULS, APIM or Entra is unavailable, `504` when one takes too long, `429` when one is rate limiting and `502` when one fails. An Account API failure never reaches the client: the workforce user falls back to the freemium key.

### Fixed
- `ALLOWED_ORIGINS=*` allows any origin. Until now the server read `*` as an origin name and allowed none.
- An error response over HTTP carries the request's `id` only when it is a string or an integer, and `null` otherwise. Until now any value was sent back, and an `id` of `0` came back as `null`.
- When Entra cannot hand out its signing keys, a request fails with `503` instead of `401`, so clients are no longer sent to sign in again while Entra is down.

## [1.6.15] - 2026-11-02

### Added
- Calling a removed tool by name returns an error naming the tool to use instead, or why none does, rather than `Tool not found`. The error's `details` carry the tool, the last release that listed it and the replacements the client is offered. This covers `tomtom-static-map`, `tomtom-waypoint-routing`, `tomtom-ev-routing`, `tomtom-reachable-range` and `tomtom-get-viz-data`. Removed tools stay out of the tool list, so they cost the model nothing.
- Every call to the TomTom APIs names the AI client in its `TomTom-User-Agent`, after the server's own name and version, e.g. `TomTomMCPSDKHttp/<version> openai-mcp%20(Codex)`. This covers the server's calls and the MCP apps' calls, over HTTP and stdio, so local installs now send the client's name too. The name is the client's `clientInfo.name`, percent-encoded so it stays one token. Over HTTP, a request without an `Mcp-Session-Id`, as ChatGPT sends its tool calls, is named by its raw `User-Agent` instead, e.g. `openai-mcp%2F1.0.0`. The name is `unknown` when neither is usable.

### Changed
- Over HTTP, `client` in the `TomTom-Upstream-Metadata` response header and in the logs follows the same rule: a request without an `Mcp-Session-Id` is named by its raw `User-Agent`, where until now it was `unknown`.
- **BREAKING**: Calling a tool with an input removed in 1.6.12, or with a string where `tomtom-traffic`'s `categoryFilter` or `timeValidityFilter` now takes a list, returns an error that says what changed. The call does not run. Until now the schema stripped an unknown input and ran the call. `details` carries the tool, the last release that had the previous contract (`1.6.11`) and the inputs that triggered it.

### Fixed
- Reading an MCP app whose bundle is missing on the server fails with a JSON-RPC error, the app's URI in its `data`, instead of returning an error page that showed the server's file path.

## [1.6.14] - 2026-10-27

### Changed
- Every data tool keeps its `_meta` in one place, on the result: `show_ui`, and for a result with app data, the tool name and the data under `com.tomtom/app-data`. Until now `show_ui` and the tool name sat in a second `_meta` inside the JSON text. The text carries `show_ui` as a plain field, and the tool name when the result has app data, so a host that drops the result `_meta` can still hide the map.

## [1.6.13] - 2026-10-22

### Removed
- The app-only `tomtom-get-viz-data` tool and the `viz_id` in tool results. The data-viz app calls `tomtom-get-app-data` instead when its data is missing from the result.

### Added
- The HTTP server names the AI client as `client` in the `TomTom-Upstream-Metadata` response header, next to `auth_method`: the `clientInfo.name` the client sent at `initialize`, or `unknown`.
- The app-only `tomtom-report-app-status` tool. Every app reports whether it drew its data, and the server logs it.

### Changed
- **BREAKING** for HTTP servers configured for OAuth (`CIAM_TENANT_ID` and `CIAM_DOMAIN` set): the server refuses to start without `OAUTH_AUDIENCE`. A bearer token must carry the audience of this deployment's Entra resource app; until now an unset `OAUTH_AUDIENCE` only logged a warning and accepted tokens issued for any other TomTom application. Servers that take only API keys need no change.
- The maps-sdk is 1.0.0-rc.2. MapLibre GL JS is 6.13, which that release requires.
- `tomtom-data-viz` reports invalid input as an incorrect-input error, with the offending values (such as the feature count or layer count) under `details` instead of in the error message.
- `tomtom-data-viz` reports an HTTP error from `data_url` by its status: refused access (401, 403), rate limited (429), unavailable (503) or a server error (other 5xx). Any other status, such as a 404 or a redirect, is an incorrect-input error with the status under `details`.
- A TomTom API 403 no longer reads as a bad API key. TomTom answers 401 to a missing or unknown key, and 403 to a valid key that may not call the API: its account has used up its free requests for the API, its plan leaves the API out, or the API is missing from the key's products. The 403 error says the request was refused for the account behind the key, links the pricing page and tells the model that retrying will not help. The 401 error names the key, and where it comes from.

### Fixed
- Maps from the hosted server came up blank about half the time. An app fetched its data from the server instance that ran the tool, and the fetch often reached another instance, which didn't have it. The data now travels inside the tool result, with long route lines simplified to fit the size Claude passes to an app (a 3,300 km route keeps about 9,600 points, within 8 m). A map app without its data, in a host that drops the result's `_meta`, shows an error rather than calling TomTom again. The data-viz app alone runs `tomtom-data-viz` again when its data is missing from the result, which any instance answers. The server keeps no app data, and the result's `_meta` names the `tool`.
- A map whose data can't be loaded shows an error instead of an empty frame.
- `tomtom-traffic` sends its app no data: the app draws live traffic for the bbox and never read the incident list.
- Map apps render again in ChatGPT. Its sandbox allows workers only from `blob:` URLs, and that rule also covers a module worker's imports, so MapLibre's worker could not be started from jsDelivr and every map stayed blank. The worker is now bundled into each app (about 0.5 MB more HTML, 0.15 MB gzipped); MapLibre itself still loads from jsDelivr.

## [1.6.12] - 2026-10-09

### Removed
- **BREAKING**: The `tomtom-reachable-range` tool and its MCP app (`ui://tomtom-routing/reachable-range/app.html`). The Reachable Range API answers 403 to default TomTom API keys, including the keys mcp.tomtom.com issues, so the tool failed for them.
- **BREAKING**: Removed tool inputs that never reached the TomTom API, because neither the maps-sdk nor the service sent them:
  - `tomtom-fuzzy-search`, `tomtom-poi-search`, `tomtom-nearby`: `vehicleTypeSet`, `ext`; `tomtom-nearby` also `parkingAvailability`.
  - `tomtom-geocode`: `timeZone`.
  - `tomtom-reverse-geocode`: `limit`, `countries`, `extendedPostalCodesFor`, `timeZone`, `returnMatchType`, `returnRoadClass`, `callback`, `filter`; and `mapcodes`, `returnSpeedLimit` and `allowFreeformNewLine`, since the maps-sdk reverse geocodes on the Places API v2, which takes none of them.
  - `tomtom-routing`: `alternativeType`, `supportingPoints`, `minDeviationDistance`, `minDeviationTime`, `supportingPointIndexOfOrigin`, `reconstructionMode`, `routeRepresentation`, `extendedRouteRepresentation`, `vehicleHasElectricTollCollectionTransponder`, `arrivalSidePreference`.
  - `tomtom-dynamic-map`: `routeInfoDetail` and `center.label`.
- **BREAKING**: The `TOMTOM_API_BASE_URL` environment variable. Only `tomtom-traffic` read it; every tool now calls the API through the maps-sdk at `https://api.tomtom.com`.
- **BREAKING**: EV route planning, vehicle consumption models and real-time charger availability, which the maps-sdk 1.0 no longer offers:
  - The `tomtom-ev-routing` tool and its MCP app. Charging stops are no longer planned; use `tomtom-routing` for the route and `tomtom-ev-search` for chargers.
  - `tomtom-routing` describes the vehicle with `vehicleMaxSpeed`, `vehicleWeight` and `vehicleHeading` only. `vehicleEngineType`, `currentChargeInkWh`, `maxChargeInkWh`, `constantSpeedConsumptionInkWhPerHundredkm`, `auxiliaryPowerInkW`, `constantSpeedConsumptionInLitersPerHundredkm`, `currentFuelInLiters`, `auxiliaryPowerInLitersPerHour`, `fuelEnergyDensityInMJoulesPerLiter`, `accelerationEfficiency`, `decelerationEfficiency`, `uphillEfficiency`, `downhillEfficiency`, `consumptionInkWhPerkmAltitudeGain` and `recuperationInkWhPerkmAltitudeLoss` are removed, and route summaries no longer carry battery or fuel consumption.
  - `tomtom-ev-search`'s `includeAvailability` and `tomtom-poi-search`'s `chargingAvailability`. Charging stations still list their connectors and power, without their real-time status.

### Changed
- Clients known to render no MCP Apps, such as Claude Code, Gemini CLI, Cline and Zed, no longer get `tomtom-dynamic-map`, `tomtom-data-viz`, the app-only tools (one of which returned the API key), the app resources, or the data tools' `show_ui` and result `_meta`. They drew no map, yet the results read as if they had. Clients that advertise the MCP Apps extension (Claude, ChatGPT, VS Code, Cursor) and any client the server doesn't recognise keep every tool, as some clients render apps without advertising the extension. This works over stdio and HTTP: the stateless HTTP server records the classification in the `Mcp-Session-Id` it returns, which CORS now allows and exposes. A client can choose for itself with `?apps=false` or `?apps=true` on the MCP URL, or `MCP_APPS` over stdio.
- The HTTP server gzips MCP App templates for clients that accept gzip, which cuts a map app from about 0.7 MB to about 0.2 MB on the wire. A `resources/read` is now answered as plain JSON instead of an event stream, which the SDK marks `no-transform`. Other responses stay uncompressed, as tool results can hold a secret next to caller-supplied text.
- An OAuth request that cannot call the TomTom API (`initialize`, `tools/list`, `resources/list`, `resources/read`, `ping`, notifications) no longer exchanges the bearer token for an API key. The token is still verified on every request. A token without access to the API now connects, and fails at its first tool call with the 502 it used to get when connecting. Inside an HTTP request, the server's own `TOMTOM_API_KEY` is never used in place of the request's key.
- The search tools, `tomtom-search-along-route` and `tomtom-routing` share one MCP app, `ui://tomtom-map/places-and-routes/app.html`, in place of ten (`ui://tomtom-search/<tool>/app.html` and `ui://tomtom-routing/route-planner/app.html`, which are gone). A host reads every app's HTML while connecting, one after another, so it now reads 5 apps instead of 14. The app tells results apart by their shape. The EV and area search maps gain the traffic toggles the other maps have, and their POI popups show the place name at the size the other maps use.
- `OAUTH_AUDIENCE` (comma-separated) makes the HTTP server reject bearer tokens issued for any other audience. Unset, the audience is not checked and the server logs a warning at startup.
- Tools reject input combinations the API ignores or refuses, naming the inputs, instead of passing them on:
  - `tomtom-nearby` without `poiCategories` or a brand, fuel, connector or charging-power filter. The Search API returned no results for it.
  - `tomtom-area-search` with more than one area (`center` and `radius`, `polygon`, `boundingBox`), or with `center` or `radius` alone. Only the first area was searched.
  - `tomtom-routing` with both `departAt` and `arriveAt`. `arriveAt` was dropped.
  - `tomtom-geocode`, `tomtom-fuzzy-search` and `tomtom-poi-search` with `radius` but no `position`. The radius was ignored.
  - `tomtom-reverse-geocode` with `entityType` and `heading`, which the API ignores for an `entityType` lookup.
  - `tomtom-geocode`, `tomtom-fuzzy-search` and `tomtom-poi-search` with both `position` and `boundingBox`. The maps-sdk takes one or the other.
  - `tomtom-area-search` with a `polygon` of fewer than 3 points or a `radius` of 0, and `tomtom-routing` with a `vehicleMaxSpeed` or `vehicleWeight` of 0, which the SDK dropped.
  - More than 10 `poiCategories`, `brandSet`, `connectorSet` or `connectorTypes` values, which the Search API refuses.
- `tomtom-routing`'s `sectionType` is described as what it is: a filter on the section types in the response. Compact responses still drop the map-rendering types.
- `tomtom-search-along-route` accepts the `thrilling` `routeType`, like `tomtom-routing`.
- `tomtom-traffic` requires `bbox` in its schema; a call without one always failed.
- `tomtom-data-viz`'s `show_ui` defaults to `true`, as its MCP app already assumed.
- The search tools' `view`, `tomtom-routing`'s `sectionType`, `tomtom-routing`'s and `tomtom-dynamic-map`'s `avoid`, and `tomtom-ev-search`'s `connectorTypes` list their valid values in the tool schema, taken from the maps-sdk. `avoid` now shows `borderCrossings`, `tunnels`, `carTrains` and `lowEmissionZones`, which it accepted but did not list.
- Dropped the unused `jsonwebtoken`, `node-fetch` and `tslib` dependencies.
- The map MCP apps load MapLibre GL JS from jsDelivr (`https://cdn.jsdelivr.net/npm/maplibre-gl@<version>/`, pinned to the installed version) instead of bundling it, which cuts each map app's HTML from about 2.3 MB to about 0.7 MB. The apps' CSP declares `https://cdn.jsdelivr.net` in place of `https://unpkg.com`, so a map app no longer renders where the client cannot reach jsDelivr.
  - The dynamic-map app no longer loads the MapLibre 4 stylesheet from unpkg, which kept the maps-sdk from applying the stylesheet of the MapLibre it runs.
- The maps-sdk is 1.0.0-rc.1 (was 0.51):
  - **BREAKING**: `tomtom-fuzzy-search`, `tomtom-poi-search`, `tomtom-nearby` and `tomtom-geocode` page with `cursor` instead of `ofs`: pass the `nextCursor` of the previous response, which compact responses now keep. `tomtom-ev-search` takes `cursor` too.
  - **BREAKING**: `poiCategories` takes the maps-sdk's current category codes, which `tomtom-poi-categories` returns. 75 codes changed, such as `GAS_STATION` (now `FUEL_STATION`), `ELECTRIC_VEHICLE_STATION` (`CHARGING_LOCATION`) and `SUPERMARKETS_HYPERMARKETS` (`SUPERMARKET`); an old code is rejected, naming it.
  - **BREAKING**: `tomtom-reverse-geocode` answers from the Places API v2. Addresses no longer carry `buildingNumber`, `street`, `streetNameAndNumber`, `routeNumbers` or `localName`, `neighbourhood` is `neighborhood`, and a position with no address nearby returns a feature without `properties`.
  - `tomtom-traffic` calls Traffic Incident Details v2. Its `full` incidents no longer carry `tmc`.
  - `tomtom-poi-categories` returns each keyword's best-matching categories, ignoring accents: `bar` finds Bar, not the 15 categories whose names contain it.
  - Every EV place now lists its charging points under `chargingPark.chargingStations`. Compact responses drop the list, as the connectors summarise it.
- **BREAKING**: `tomtom-traffic` calls the Traffic API through the maps-sdk, like the other tools:
  - `categoryFilter` takes a list of names (`accident`, `jam`, `road-closed`, `roadworks`, …) instead of comma-separated codes, and `timeValidityFilter` a list (`["present", "future"]`) instead of a comma-separated string.
  - `fields` is removed. The SDK always requests the fields that were its default; the only other field, `aci`, is always empty.
  - Incidents carry the SDK's names: compact responses have `category` and `magnitudeOfDelay` names (`road-closed`, `major`) and `lengthInMeters` and `delayInSeconds`, instead of `iconCategory` and `magnitudeOfDelay` codes and `length` and `delay`. `incidentSummary.incidentsByCategory` replaces `incidentsByIconCategory`. `full` returns a GeoJSON FeatureCollection instead of an `incidents` list.
  - `maxResults` still caps the incidents returned, but is no longer sent to the API, which ignored it.

### Fixed
- Tool inputs that were accepted but never sent now reach the TomTom API:
  - `tomtom-ev-search` applies `minPowerKW` across all stations in range. It filtered only the first page, so where the nearest chargers were slow it returned none.
  - `tomtom-fuzzy-search`, `tomtom-poi-search`, `tomtom-nearby`: `minPowerKW`, `maxPowerKW`, `brandSet`, `connectorSet`, `fuelSet`, `view`; fuzzy search also `entityTypeSet`, `idxSet`; POI search also `boundingBox` and `typeahead`.
  - `tomtom-geocode`: `radius`, `view`, `entityTypeSet`.
  - `tomtom-reverse-geocode`: `heading`, `entityType`, `view`.
  - `tomtom-routing`: every vehicle input (`vehicleMaxSpeed`, `vehicleWeight`, `vehicleHeading`) and `sectionType`.
- `tomtom-traffic`'s `categoryFilter` described the category codes wrongly (`0` as accidents, `8` as road works), so it returned other incidents than asked for. It now takes category names.
- `tomtom-dynamic-map` uses a `center` given without `zoom`, zooming to keep the content in view around it, and a `zoom` given without `center`; it ignored each unless both were set. It draws `routes` alongside `routePlans`, where it dropped them, and keeps a polygon `strokeWidth` of 0, which it drew as 2.
- TomTom API errors map to the key, rate-limit and server-error messages again for every tool. Errors from the maps-sdk other than a 403 ended as unknown errors, and `tomtom-data-viz` reported a failing `data_url` as a TomTom API key or server problem.
- Tool descriptions that stated wrong defaults: the search tools' `limit` (10, not 5; `tomtom-nearby` 20), and `tomtom-ev-search`'s `radius` (no default; without it there is no distance limit).

## [1.6.11] - 2026-10-05

### Added
- `response_detail: "geometry"` on `tomtom-routing`, `tomtom-ev-routing`, `tomtom-reachable-range`, `tomtom-traffic`, `tomtom-area-search` and `tomtom-search-along-route`. It returns the compact response plus a GeoJSON FeatureCollection of the route lines, areas or incidents, capped at 1,000 vertices per feature. The design is in [docs/adr/](docs/adr/README.md), ADRs 0001 to 0007.

### Removed
- **BREAKING**: Dropped the second ("Genesis") maps backend. All tools now run on the TomTom Orbis Maps APIs, which were the HTTP server's default; the stdio server used Genesis unless `MAPS=tomtom-orbis-maps` was set.
  - The `MAPS` environment variable and the `tomtom-maps-backend` HTTP header are no longer read. The header is also no longer in the CORS allow-list, so browser clients that still send it fail preflight.
  - The `tomtom-static-map` tool is gone; the Orbis APIs have no static-map endpoint. Use `tomtom-dynamic-map`.
  - The `tomtom-waypoint-routing` tool is gone. Use `tomtom-routing`, whose `locations` takes the origin, any stops and the destination.
  - Clients that ran on Genesis now get the Orbis tool schemas: search tools take `position` ([lon, lat]), `countries`, `boundingBox` and `poiCategories` instead of `lat`/`lon`, `countrySet`, `topLeft`/`btmRight` and `categorySet`; `tomtom-routing` takes `locations` instead of `origin`/`destination`; the truck parameters (`vehicleWidth`, `vehicleHeight`, `vehicleLoadType` and the like) are gone. They also gain `tomtom-area-search`, `tomtom-ev-search`, `tomtom-search-along-route`, `tomtom-poi-categories`, `tomtom-ev-routing` and `tomtom-data-viz`.
  - `tomtom-dynamic-map`'s `routePlans[].routeType` now takes `fast`/`short`/`efficient`/`thrilling` (was `fastest`/`shortest`/`eco`/`thrilling`), and `travelMode` accepts only `car` — matching `tomtom-routing`.
- **BREAKING**: `tomtom-dynamic-map` no longer renders a server-side image. The map is drawn by its MCP app, so the visual needs a client that supports MCP apps; other clients get a JSON summary of its view, markers, routes and areas. The `detail` parameter is removed, `show_ui` now defaults to `true`, and `width`/`height` are no longer capped at 800×600 (the schema allows up to 2048).

### Changed
- Dropped the `Orbis` qualifier from file names, types and log messages now that there is only one backend. This is internal only; tool names, tool schemas and MCP app resource URIs are unchanged.
- The MCP server now always reports its name as `TomTom Maps MCP Server`.
- **BREAKING**: `tomtom-reachable-range` computes only the requested budget, with one API call instead of up to four. The response holds one range, and the top-level `requestedBudgetValue` is gone. The MCP app's Range selector fetches the other budgets (0.5×–2×) when you pick them.
- Compact responses, the default, are about 37% smaller: they drop output that carries no information and add back fields that answer common questions.
- Tool descriptions promise only what each tool returns, name the geometry that compact responses leave out, and no longer send agents to `tomtom-dynamic-map` from the data tools.
- `tomtom-reachable-range` rejects the efficiency inputs without `vehicleWeight`, naming it. The API refuses that combination; it only seemed to work while the inputs were dropped.
- Every outbound call the HTTP server makes to authenticate a request has a deadline, so a silent upstream fails the request instead of leaving it open.
- The maps-sdk is 0.51.3 and the MCP apps run on MapLibre GL JS 6.

### Fixed
- `tomtom-reachable-range` returned the caller's TomTom API key in `full` responses and in the data its MCP app reads.
- `tomtom-ev-search` with `minPowerKW` dropped every charging station that had connector data.
- `tomtom-geocode`'s `countries` and `tomtom-reverse-geocode`'s `radius` now reach the TomTom API.
- `tomtom-reachable-range`'s `vehicleMaxSpeed`, `vehicleWeight` and efficiency inputs now reach the TomTom API.
- Clicking a place marker in the search apps opens its popup again.
- `tomtom-traffic` now honours its `fields` parameter.
- `tomtom-dynamic-map` accepts a map framed by `bbox` alone, and draws route labels when `showLabels` is set.

Versions 1.1.1 to 1.6.10 have no entry here; see the [GitHub releases](https://github.com/tomtom-international/tomtom-maps-mcp/releases) for them.

## [1.1.0] - 2025-09-18

### Added
- Added support for TomTom Orbis Maps
- New tool added `dynamic-map-tool` allows to add markers, routes and polygons on map

## [1.0.0] - 2025-06-30

### Added
- Initial open source release of TomTom MCP Server
