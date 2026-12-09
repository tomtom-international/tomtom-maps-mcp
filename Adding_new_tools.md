# Adding new tools to TomTom Maps MCP

How to add a **tool** (an API integration the model can call) and, optionally, the
**MCP app** that visualises its result.

Read [`docs/tools-architecture.md`](./docs/tools-architecture.md) first if you
haven't — especially *"Two audiences, one tool"*. Most of the steps below only make
sense once you know that a tool serves the model and the app differently.

The short version: **a tool is a row in `src/tools/tool-registry.ts`.** Everything
else exists to fill that row in.

Every tool that calls a TomTom API goes through the
[maps-sdk](https://www.npmjs.com/package/@tomtom-org/maps-sdk), and every input a
tool advertises must reach the API request.
[ADR 0008](docs/adr/0008-tool-inputs-reach-the-sdk.md) records why. Type-check and
the unit tests enforce it, so the steps below are also what CI checks.

---

## 1. Gather the API details

* Check that `@tomtom-org/maps-sdk` covers the endpoint. If the SDK cannot send a
  request or an input, the tool cannot offer it.
* Auth, methods, query/path parameters.
* Request/response payloads — get a **real** response, not just the docs. You need
  to know what is verbose enough to trim.
* Rate limits, quotas, timeouts, error format.

---

## 2. Service layer — `src/services/<domain>/`

Talks to the API. Nothing about MCP belongs here.

```
src/services/elevation/
├── elevationService.ts
├── types.ts
└── elevationService.test.ts
```

* Spread `tomtomCallParams()` from `services/base/tomtomClient.ts` into every SDK
  call: it carries the API key and the user agent that names the client. Never pass
  a bare `apiKey`; `src/tomtomApiKeyAccess.test.ts` fails if a service reads the key.
* Take `(positional input, options: Pick<Schema, …>)`, and list in the options
  `Pick` every tool input the service maps.
* Build the SDK parameters in a variable of the SDK's type
  (`const params: GeocodingParams = …`), so a wrong key or value type fails
  type-check. Never cast into an SDK type: `sdkParamTyping.test.ts` rejects casts
  and `@ts-ignore` in the builders.
* Narrow strings with a converter from `services/shared/sdkInputs.ts` (`toBBox`,
  `toLanguage`, `toGeographyTypes`, …). Converters check values against the SDK's
  lists and throw an `IncorrectError` listing the valid values.
* If an input only works with other inputs, reject the bad combinations with an
  `IncorrectError` that names them, instead of letting the SDK drop the input.
* Call the live API with and without each input, in the combinations the tool
  allows. If the response is the same, the API ignores the input there: remove it,
  or reject that combination. The runtime check in step 7 stubs the API, so it
  cannot see this.
* Return the API response **untrimmed**. Trimming is a tool-layer concern, and the
  app needs the full payload.

---

## 3. Input schema — `src/schemas/<domain>/`

Export a **Zod raw shape** (a plain object of Zod validators, not a `z.object`) —
that is what `registerTool` takes.

```ts
export const tomtomElevationSchema = {
  positions: z.array(z.tuple([z.number(), z.number()]))
    .describe("Points as [longitude, latitude] (GeoJSON order)"),
  ...uiVisibilityParam,     // show_ui — include if the tool has an app
  response_detail: responseDetailSchema,
};
export type ElevationParams = z.input<z.ZodObject<typeof tomtomElevationSchema>>;
```

Every `.describe()` is read by the model. Say the units and the coordinate order;
`[lon, lat]` vs `[lat, lon]` is the single most common model error here.

Take enumerated values from the SDK's runtime list, e.g. `z.enum(routeTypes)`, so
tools/list and validation follow SDK upgrades.

---

## 4. Handler — `src/tools/services/<domain>.ts`

Call the service, then hand the result to `buildToolResponse`; failures go to
`buildErrorResponse`:

```ts
export async function elevationHandler(params: ElevationParams): Promise<ToolResponse> {
  const { positions, show_ui = false, response_detail = "compact", ...options } = params;
  try {
    const result = await getElevation(positions, options);
    return await buildToolResponse(result, trimElevationResponse, {
      showUI: show_ui,
      responseDetail: response_detail,
    });
  } catch (error: unknown) {
    return buildErrorResponse(error);
  }
}
```

`buildToolResponse` handles the `full` escape hatch, `geometry` (pass a
`geometry` builder from `geometry-response.ts`), the full payload for the
app in the result's `_meta`, and minified JSON. `context` carries fields the tool adds about how it
got the result (where inputs resolved, what was searched), kept at every detail
level. Reject bad input by throwing `IncorrectError` inside the `try`, with the
values in its `data` rather than its message.

Put the trim in `src/tools/shared/response-trimmer.ts` with the other
projections, not in the handler.

---

## 5. Register it — one row in `src/tools/tool-registry.ts`

```ts
{
  name: "tomtom-elevation",
  title: "TomTom Elevation",
  description:
    "Look up ground elevation in metres for one or more coordinates. " +
    "Use when the user asks about height, altitude, or terrain at a point. " +
    "Do NOT use for route gradients — use tomtom-plan-route.",
  inputSchema: tomtomElevationSchema,
  handler: elevationHandler,
  app: app("elevation", "elevation-profile"),  // omit if no app
  examplePrompts: [
    "How high above sea level is Mont Blanc?",
    "What's the elevation at 52.379, 4.899?",
  ],
}
```

Nothing else to touch. `register.ts` picks the row up, applies
`READ_ONLY_ANNOTATIONS`, and registers the app resource if `app` is set. Do **not**
add a `registerAppTool` call — there is exactly one in the codebase. Set
`openWorldHint: false` for a tool that answers from a fixed list or draws without
calling out, and `uiOnly: true` for a tool that only exists to draw, so clients
that render no MCP apps do not get it.

A tool whose result is places, routes or a search area uses `PLACES_AND_ROUTES_APP`
rather than an app of its own: a host reads every app's HTML while connecting, one
after another, so each extra app adds a read. That app tells results apart by their
shape (`src/apps/map/places-and-routes/mapContent.ts`).

### The description is the feature

Tool selection is decided almost entirely here. What works:

* Lead with what it does, in the user's words.
* Name the tools it is confusable with, and say when to use them instead — every
  existing near-miss pair does this (`discover-places` vs `locate-place`,
  `plan-route` vs `get-traffic`, `dynamic-map` vs `data-viz`).
* Encode ordering constraints explicitly in the description.

### `examplePrompts` are selection cases, not decoration

`evals/scenarios/` reads them via `getDefaultToolPrompts()`. The **first** prompt
becomes the always-on canonical selection test; the rest run under
`SCENARIOS_FULL=1`. A tool with none fails `tool-registry.test.ts`.

Write prompts a user would actually type — including a misspelling or a vague one,
since that is what the description has to survive.

---

## 6. MCP app (optional) — `src/apps/<category>/<appName>/`

Only if the result is worth *drawing*, and only if `PLACES_AND_ROUTES_APP` cannot
draw it. See the sequence diagram in
[`docs/tools-architecture.md`](./docs/tools-architecture.md#the-full-round-trip)
for the data flow.

1. Create `src/apps/<category>/<appName>/` with `app.ts` + `index.html`. Copy the
   closest sibling; `src/apps/shared/` has the API key, map controls, POI popups.
2. Get the full data with `trackAppData(app, { tool })` from
   `apps/shared/appData.ts`: `load(result, agentResponse)` decodes the app data
   from the result's `_meta`, and `drawn()` or `failed(error)` reports the
   outcome to `tomtom-report-app-status`, so a widget never fails silently.
3. Point the registry row's `app` at it with `app("<category>", "<appName>")`. The
   two must match the directory — it locates the built HTML, and a mismatch
   renders an "App not found" placeholder instead of failing loudly.
4. `pnpm build:apps` (or `pnpm build:apps:<category>`).

Include `...uiVisibilityParam` in the schema so the model can pass `show_ui`.
Without an app, skip `app` **and** `show_ui` — `tomtom-poi-categories` has an app
but no `show_ui`, because its result is a lookup table.

> An app directory that no registry row references still gets built, silently, on
> every build — nothing warns you. If you retire a tool, delete its app directory
> in the same commit.

---

## 7. Tests

| Test | Where |
| --- | --- |
| Service against the real API | `src/services/<domain>/*.test.ts` |
| The exact API parameter, where a mix-up is plausible (min/max bounds, two inputs of one type) | the service's request test, with `recordFetch` from `services/shared/recordFetch.ts` |
| Handler with the service mocked | `src/tools/services/<domain>.test.ts` |
| Every input is in the service options or the handler's own list | `src/tools/toolInputsMapped.test.ts`: assert `Unmapped<Schema, Options, "<positional input>">` is `never` |
| Every input changes the API request | `src/tools/toolBaselines.ts`: an `API_TOOLS` entry, which the reach test and the client tests call the tool with; then a `SAMPLES` value per new input in `src/tools/toolInputsReachApi.test.ts` |
| Its place in tools/list | `src/appListings.ts`: a `TOOLS_LIST` row with its app URI and whether it takes `show_ui`, or `"app-only"`. A new app also needs its file in `APP_FILES` (`src/createServer.clients.test.ts`) and a budget in `src/payloadBudgets.test.ts` |
| Registry invariants, registration, boot | already generic — your row is covered automatically |
| Tool-selection prompts | `examplePrompts` (step 5); `tool-registry.test.ts` fails without them |
| Tool scenarios over stdio and HTTP | `tests/test-stdio-tools.js`, `tests/test-http-tools.js` |
| Its name in the tool name ledger | `src/tools/toolNames.json`, in order; `retiredTools.test.ts` fails until it's there |

In `toolInputsReachApi.test.ts`, an input that needs other inputs or a different
value gets a `COMPANIONS` entry. An input that only works with a partner goes in
`with` together with the partner, so the check changes only the input itself. An
input that by design changes no request goes in `NOT_SENT` with the reason; keep
that list short. A tool that calls no TomTom API, such as `tomtom-data-viz`, goes
in `NOT_API_TOOLS` in `src/tools/toolBaselines.ts`. So does `tomtom-dynamic-map`, whose route plans are nested
inputs: type-check covers their keys, and `dynamicMapService.test.ts` checks that
they reach `getRoute`.

If the tool unlocks a question that was previously unanswerable, add a task to
`evals/capability/tasks.ts` — `expected: "pass"` if it works now, `expected:
"blocked"` with a `blockedBy` reason if the data is still being trimmed away.

---

## 8. Document it

* Add a row to **Available Tools** in [`README.md`](./README.md), with a docs link.
* Add it to the tool-surface table in
  [`docs/tools-architecture.md`](./docs/tools-architecture.md#the-tool-surface).
* Add it to the `tools` list in `manifest-binary.json`.
* Add it to the CHANGELOG.
* Open the docs portal's sibling PR
  ([`CODING_GUIDELINES.md`](./CODING_GUIDELINES.md) § 10; the
  `tomtom-mcp-docs-update-pr` skill does it).
* A `docs/<tool>.md` page only if it has real setup or quirks.

---

## Adding an input to an existing tool

1. **Schema** (§ 3). Take enumerated values from the SDK's runtime list.
2. **Options.** Add the key to the service's options `Pick`. Until you do,
   `pnpm type-check` fails in `toolInputsMapped.test.ts` with `ExpectNever<"yourKey">`.
3. **Builder** (§ 2). Set the SDK parameter in the SDK-typed builder, narrow it with
   an `sdkInputs` converter, reject combinations the API ignores, and call the live
   API with and without the input.
4. **Runtime check.** Add a `SAMPLES` value, or a `COMPANIONS` entry, in
   `toolInputsReachApi.test.ts` (§ 7).
5. **Name check**, where a mix-up is plausible: assert the exact API parameter with
   `recordFetch` (§ 7).

If the SDK cannot send the input, do not add it. An advertised input the SDK cannot
send leaves the schema, recorded under **BREAKING** in the CHANGELOG.

---

## Replacing a tool

A tool that a new tool replaces keeps running until a major release ([ADR 0013](docs/adr/0013-replaced-tools-are-deprecated-first.md)):

1. **Deprecate it.** Give its registry row `deprecated: { replacedBy: [<the new tools>] }`, and start its description with `deprecationNotice` of the same tools. `tool-registry.test.ts` checks both.
2. **Hide it**, now or in a later release, with `hidden: true` in the same field: `tools/list` leaves it out, and a call that names it still runs it.
3. **Keep its contract.** Its inputs, result and `CONTRACT_CHANGES` entry stay as they are. Code that the new tool changes is copied into the `deprecated/` folders first.
4. **Changelog:** a **Deprecated** entry naming the tools to use instead.

Retire it in a major release, as below.

## Retiring or removing a tool

A tool's name stays answered after the tool is gone ([ADR 0010](docs/adr/0010-retired-tool-names-answer.md)). Retire a deprecated tool, or remove one that can no longer run, such as a tool whose API is gone:

1. **Retire the name.** Add an entry to `RETIRED_TOOLS` in `src/tools/retiredTools.ts` with `lastRelease`, `replacedBy` and the `message` the caller reads ([CODING_GUIDELINES.md](CODING_GUIDELINES.md) § 7). A rename gets an entry for the old name.
2. **Drop its contract.** Delete the name from `CONTRACT_CHANGES` if it is there ([ADR 0011](docs/adr/0011-previous-contract-answers.md)). The retired-tool error answers the name, so the previous contract has no call of its own.
3. **Keep the ledger.** Leave the name in `src/tools/toolNames.json`; add the new name for a rename.
4. **Follow replacements.** Any entry whose `replacedBy` names the tool you remove moves on to its replacement, with its `message` rewritten to match.
5. **Remove the rest:** the tool's tests, its scenarios in `tests/`, its MCP app if no tool uses it, and its entries in the README and `manifest-binary.json`.
6. **Changelog:** a **BREAKING** entry naming the tools to use instead.

## Changing a tool's contract

A tool that keeps its name and breaks its inputs gets an entry in `CONTRACT_CHANGES` ([ADR 0011](docs/adr/0011-previous-contract-answers.md), [CODING_GUIDELINES.md](CODING_GUIDELINES.md) § 7):

1. **Record the change.** Add or extend the tool's entry with `lastRelease`, a trigger for each input that shows a call is on the previous contract, and the `message` the caller reads. `present` is an input the schema no longer accepts, including a nested path such as `center.label`. `string` is an input that stayed but used to be a string and is now a list.
2. **Say what changed.** The message names every trigger and how the old input maps, or why it has no counterpart, and what the result no longer contains.
3. **Leave the current call alone.** A call that matches the current schema runs. Do not translate the old arguments.
4. **Changelog:** a **BREAKING** entry for the removed or reshaped input.

A change to the result alone, with no input a caller still sends, has no call to reject. The changelog and the tool's description carry it.

## Before opening a PR

```
pnpm type-check && pnpm type-check:evals && pnpm lint && pnpm format:changed && pnpm test && pnpm test:evals
pnpm build && pnpm test:tools:stdio && pnpm test:tools:http
pnpm test:soak && pnpm test:e2e:protocol
pnpm ui:build && pnpm exec playwright test e2e/tools.spec.ts e2e/hostProfiles.spec.ts
```

The unit, tool and spec host tests need `TOMTOM_API_KEY` in `.env`; the soak and the protocol probe need none. CI runs all of them. The `Agent review` check fails the PR
until the `tomtom-mcp-review` skill has posted a review.

## Checklist

* [ ] The SDK sends every input the tool advertises
* [ ] Service returns the **untrimmed** response; spreads `tomtomCallParams()`, and uses an options `Pick`, an SDK-typed builder and the `sdkInputs` converters
* [ ] Schema is a Zod raw shape; every `.describe()` states units and coordinate order
* [ ] Handler via `buildToolResponse` / `buildErrorResponse`; projection lives in `response-trimmer.ts`
* [ ] One registry row — no new `registerAppTool` call
* [ ] Description names the tools it is confusable with
* [ ] `examplePrompts` present
* [ ] `PLACES_AND_ROUTES_APP` reused where it can draw the result; a new app wired via `app` **and** built, or omitted entirely (no orphan directory)
* [ ] `toolInputsMapped.test.ts` and `toolInputsReachApi.test.ts` cover the new inputs; `toolBaselines.ts` and `appListings.ts` list the tool
* [ ] Its name added to `src/tools/toolNames.json`; a tool it replaces deprecated, not retired; a retired tool's name in `RETIRED_TOOLS`
* [ ] README, architecture doc, `manifest-binary.json` and CHANGELOG updated
* [ ] Docs portal sibling PR opened, or `no page affected` in the PR description
