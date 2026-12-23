# Coding Guidelines

Normative for every change in this repository. Each concern has one owner, and this file links to the others
rather than restating them:

| For | Read |
|---|---|
| The shared vocabulary: integrator, standard host, response detail, geometry, app data | [`CONTEXT.md`](./CONTEXT.md) |
| Why a design is the way it is | [`docs/adr/`](./docs/adr/README.md) |
| Adding a tool or a tool input, and the checks that enforce it | [`Adding_new_tools.md`](./Adding_new_tools.md) |
| Sign-off, formatting scope, the PR process | [`CONTRIBUTING.md`](./CONTRIBUTING.md) |
| Keeping the docs portal's MCP pages in step | § 10 below, and the `tomtom-mcp-docs-update-pr` skill |
| TomTom's tone of voice in public copy | § 10 below, and the `tomtom-mcp-tov` skill |
| Verifying a finished change | the `tomtom-mcp-preflight` skill |
| Reviewing a branch, a pull request or whole files, once or in a loop until clean | the `tomtom-mcp-review` skill |
| Writing its pull request | the `tomtom-mcp-pr-description` skill |

The vendored `mcp-builder` skill is generic MCP guidance. Where it disagrees with this repository — snake_case
tool names, a `response_format` switch, `structuredContent` ([ADR 0007](./docs/adr/0007-geometry-key-in-text-json.md)) —
the documents above win.

`biome.json` decides what a linter can decide, and CI enforces `pnpm lint` plus `pnpm format:changed`. Nothing
below restates those. Everything here is a judgement Biome and `tsc` cannot make for you.

## 1. Reuse before adding

- **Search before writing.** `git grep` the concept first. The shared homes:

  | Concern | Lives in |
  |---|---|
  | API key | `runWithApiKey()` in `src/services/base/tomtomClient.ts`; services spread `tomtomCallParams()` into every SDK call, never a bare `apiKey` (`src/tomtomApiKeyAccess.test.ts`) |
  | Tracking id, session and client | `RequestContextHolder` in `src/requestContextHolder.ts`: opened per request by `logRequests()`, stamped on every log line by the logger, never passed by hand |
  | Narrowing a string input to the SDK's values | `src/services/shared/sdkInputs.ts` |
  | The `show_ui` and `response_detail` inputs | `src/schemas/shared/responseOptions.ts` |
  | The tool result: trim, app data, geometry, errors | `buildToolResponse()` / `buildErrorResponse()` in `src/tools/shared/response-trimmer.ts`; app data in `app-data.ts`, features in `geometry-response.ts`, the vertex cap in `simplify.ts` |
  | A place name, an area or POI categories in a tool input | the schemas in `src/schemas/shared/`: `locationInput.ts`, `where.ts`, `poiCategories.ts`, which import no resolver (`src/schemas/schemaImports.test.ts`); resolved in `src/tools/shared/inputs/`: `location-input.ts`, `resolve-where.ts`, `resolve-poi-categories.ts`, candidates ranked by name and area in `place-names.ts` |
  | An object or array argument a client sends as a JSON string | `orJsonString()` in `src/schemas/shared/jsonString.ts` |
  | Geometry math | `src/services/map/geometryUtils.ts` |
  | Registering a tool with its app | one row in `src/tools/tool-registry.ts`; a result of places, routes or a search area reuses `PLACES_AND_ROUTES_APP` |
  | HTTP outside the maps-sdk | `fetch` from `src/utils/http.ts` for TomTom's auth and account services; a user's `data_url` only through `src/tools/services/data-viz.ts`'s validated, pinned fetch |
  | Calling the maps-sdk | `upstreamCall()` in `src/services/base/upstreamCall.ts`: the deadline, the error kind and the upstream of every SDK call (`src/upstreamErrors.test.ts`) |
  | Errors and logging | `src/types/types.ts`, `src/utils/apiErrorHandler.ts`, `src/utils/logger.ts`; an error's HTTP status and message on the HTTP path in `src/httpErrorResponses.ts` |
  | Stubbed requests and API responses in tests | `src/services/shared/recordFetch.ts`, `cannedApiResponses.ts` |
  | Code two MCP apps share | `src/apps/shared/` |

- **One concept, one definition.** A second type with the same shape, a second constant with the same value, a
  second helper with the same job — extend or parameterise the existing one instead.
- **Extend, don't fork.** A variant of existing behaviour is an argument or a narrowed type on the existing
  function, never a copy with two lines changed.
- **Data duplicates too** — enumerated values come from the SDK's runtime lists
  ([`Adding_new_tools.md`](./Adding_new_tools.md)), and a category table or unit factor has one home. Add a
  named entry to it rather than a second literal.
- **Delete what you replaced.** A superseded helper, type or constant leaves in the same change as its
  successor, including the import that reached it — `noUnusedImports` is only a warning here, so nothing
  fails when you forget. A retired tool takes its `src/apps/<category>/<app>/` directory with it: an orphaned
  app still builds, silently.

## 2. Types: make illegal states unrepresentable

- **Discriminated unions over co-optional properties** in internal types. Properties that cannot coexist, or
  that must appear together, belong in a union behind a literal discriminant — not in separate `?:` fields
  guarded at runtime.

  ```typescript
  // Nothing rejects `{ radiusMeters: 500, boundingBox }`
  type BadArea = { radiusMeters?: number; boundingBox?: BBox };

  type Area = { mode: "radius"; radiusMeters: number } | { mode: "boundingBox"; boundingBox: BBox };
  ```

  A tool's input schema is the exception: it stays flat, as the model sees it, and the service rejects the
  invalid combinations ([`Adding_new_tools.md`](./Adding_new_tools.md), step 3 of adding an input).
- **`?` means "absent is a valid state"** — not "required in some other mode". If a field is mandatory in one
  mode, model the modes.
- **Derive, never restate.** A handler's parameters are its schema's `z.input` type and a service's options a
  `Pick` of it; `Omit`, `Extract`, `keyof` and indexed access do the rest.
- **Literal unions over `string` and `number`** whenever the value set is known. Use an `as const` array or
  object plus `(typeof values)[number]` when the values are needed at runtime too.
- **No cast a narrow would do.** `as` discards the case the compiler found — add the type guard or fix the
  type. (`as const` is not a cast in this sense.)
- **Return precisely.** Return what the function produces, not a union covering every caller; split into
  overloads or add a type parameter instead.
- **Types shared across a domain** go in its `types.ts` (`src/services/<domain>/types.ts`); a type one file
  uses stays in that file.

## 3. Comments and docs: compact

- **Comment only what the code cannot state** — a unit, an invariant, an ordering constraint, a workaround and
  its cause.
- **Never narrate the next line.** A comment restating the statement below it doubles what a reader has to keep
  correct and says nothing the code did not.
- **Explain a concept once, where it belongs** — at the type, the module header, `CONTEXT.md` or the ADR that
  owns it, and point at that from everywhere else.
- **Document the end state, not the change.** No "was renamed", "no longer throws", "used to" in code comments
  and JSDoc — the diff, `CHANGELOG.md` and the ADRs carry history.
- **JSDoc on exports**: one-line summary, then `@param` / `@returns` only where the name does not already
  carry it. A tag that repeats the signature is noise.
- **Keep prose short**: at most three lines per paragraph and two paragraphs per block. Beyond that, switch to a
  bullet list or a table.
- **No filler** — "this is useful for…", "simply", "note that", "as you can see", emoji.
- **A tool's `description` and `.describe()` texts are product, not commentary** — they decide what the model
  calls and how. A coordinate states its order, a quantity its unit, and a sentence every tool shares comes
  from a helper such as `omittedUnlessGeometry()`; `src/tools/tool-registry.test.ts` pins the ones that
  must agree across tools.
- **A new source file starts with the Apache licence header its neighbours carry**: the full one in the server
  tree, `scripts/` and `e2e/`, the two-line one in `src/apps/`. `node add-file-headers.mjs` adds the full one to
  every `.ts` and `.js` file in the tree that lacks a header, `src/apps/` included.

## 4. Structure and imports

- **Import from the file that defines a symbol.** The tool files take schemas through `src/schemas/index.ts`;
  add no other barrel, and no file forwards a symbol that originates elsewhere.
- **Export nothing that need not be public** — an export nobody imports is dead code that looks alive.
- **MCP apps are separate bundles.** `src/apps/**` is built by Vite into single-file HTML, so an app may import
  pure data and helpers from the server tree but never anything that reaches Node (`node:*`, the logger,
  `appConfig`).

## 5. Naming

- **Never abbreviate.** `response` not `res`, `request` not `req`, `error` not `err`, `index` not `idx`,
  `element` not `el`, `reference` not `ref`, `argument` not `arg`, `destination` not `dest`, `source` not
  `src`, `message` not `msg`, `previous` not `prev`, `current` not `curr`.
- **Three exceptions: loop counters, `config`, and `params`.** The SDK's types already carry the last two —
  `GeocodingParams`, `TomTomConfig` — so spelling them out in new code alone puts two words for one concept in
  the same file.
- **Use the terms of [`CONTEXT.md`](./CONTEXT.md)** in code, issues and reviews; a new concept gets its entry
  there.
- **Specific over generic** in an exported signature: `routeIndex`, `placeQuery` — not `index`, `query`.
- **A new tool input follows the naming of its tool's existing inputs**, casing included; `show_ui` and
  `response_detail` are snake_case everywhere. A new quantity names its unit (`radiusMeters`) unless
  its tool already names that quantity without one, as the search tools' `radius` does.
- **A new file follows its neighbours' casing.**
- **A tool name is `tomtom-` plus kebab-case**, like the existing ones. Renaming one breaks every client that
  calls it.

## 6. Syntax Biome leaves to you

- **Match the file.** `function` declarations are this codebase's norm, arrows its norm for callbacks and
  one-expression helpers. Don't convert code the change does not otherwise touch.

## 7. Domain rules

- **Coordinates are `[longitude, latitude]`** (GeoJSON order) in schemas and code. Where an API wants
  `"lat,lon"`, convert at the service boundary.
- **Country codes are ISO 3166-1 alpha-2** (`"NL"`) in tool inputs, as `countries` takes them; a new country
  input says so in its `.describe()` text.
- **stdout belongs to JSON-RPC.** In stdio mode a stray write to stdout corrupts the protocol stream, so server
  code (`src/` outside `src/apps/`) never calls `console.*`; it logs through `logger` (`src/utils/logger.ts`),
  which writes to stderr.
- **Errors are `ErrorWithData` subclasses** from `src/types/types.ts`, picked by failure category
  (`IncorrectError`, `NotFoundError`, …); `upstreamCall` (`src/services/base/upstreamCall.ts`) maps an SDK
  failure onto them and names its `upstream`, and a handler returns `buildErrorResponse()` rather than
  throwing.
  - Do not interpolate values into the `message`. Pass them in the `data` argument, and only those worth having
    when debugging.
  - The message may name the parameters, and names the next valid action: "Unknown POI categories. Use
    tomtom-poi-categories to find valid category codes." An `IncorrectError`'s `data` reaches the model as
    `details` (`toErrorPayload`), so the offending and valid values go there. An upstream's error reaches it
    as one generic message per kind, with no `details`: its status and text stay in the logs.
- **Geometry reaches the model only when asked for** ([ADR 0001](./docs/adr/0001-geometry-serves-integrators.md)):
  a tool with geometry offers `response_detail: "geometry"` and builds it through `geometry-response.ts`.
- **Every tool input reaches the API request** ([ADR 0008](./docs/adr/0008-tool-inputs-reach-the-sdk.md)); the
  steps and checks are in [`Adding_new_tools.md`](./Adding_new_tools.md).
- **No service result carries the API key** — the maps-sdk copies request parameters into some results.
  `src/services/apiKeyLeak.test.ts` covers each service function; a new one gets a case there.
- **A replaced tool is deprecated before it is retired** ([ADR 0013](./docs/adr/0013-replaced-tools-are-deprecated-first.md)).
  Its registry row gets `deprecated: { replacedBy }`, with `hidden: true` to leave it out of `tools/list`, and
  its description starts with `deprecationNotice(replacedBy)`. It keeps running, and keeps its `CONTRACT_CHANGES`
  entry, until a major release retires it.
- **A tool name, once merged, is never free again** ([ADR 0010](./docs/adr/0010-retired-tool-names-answer.md)).
  A new tool adds its name to `src/tools/toolNames.json`, and no name ever leaves that file. A retired tool, or a
  removed one that can no longer run, gets an entry in `RETIRED_TOOLS` (`src/tools/retiredTools.ts`):
  - `lastRelease` is the latest release tag whose `src/` registers it, for a removal not yet released the latest
    release.
  - `replacedBy` lists only tools the server registers. When a replacement is retired in turn, the entry moves
    on to its replacement.
  - `message` follows the error rules above: it names the tools to call instead and how the old inputs map onto
    them, or why no tool does.
  - Delete its `CONTRACT_CHANGES` entry in the same change, if it has one. The retired-tool error answers
    the name.

  `retiredTools.test.ts` fails on a name that left the server without an entry.
- **A tool that keeps its name and breaks its contract** gets an entry in `CONTRACT_CHANGES`
  (`src/tools/contractChanges.ts`, [ADR 0011](./docs/adr/0011-previous-contract-answers.md)):
  - `lastRelease` is the latest release tag whose schema still had the previous inputs.
  - `triggers` name the arguments that show a call is on that contract: `present` for an input this schema
    does not accept, `string` for an input that stayed but used to be a string and is now a list.
  - `message` follows the error rules above: it says how the old inputs map, or why they have no counterpart,
    and what the result no longer contains.

  A call that matches a trigger is not run. A call on the current contract is. A result-only change has no
  call to reject, so the changelog and the tool description carry it. Retiring the tool deletes the entry.
  `contractChanges.test.ts` fails when an entry names a tool the server does not register or has retired,
  or a `present` input the schema still accepts.

## 8. Tests

- **A sibling `<name>.test.ts` beside the source it covers** (`src/**/*.test.ts` and `scripts/**/*.test.ts` are what `pnpm test` runs).
- **Live API calls stay in the service tests** (`src/services/**/*Service.test.ts`) — they run under `pnpm test`
  and spend quota. Everywhere else, stub `fetch` with `recordFetch` or `cannedApiResponse`. The one exception is
  the spec host suites (`e2e/tools.spec.ts`, `e2e/hostProfiles.spec.ts`): an app can only be shown to draw with
  real data. They cost about 25 calls per CI run, retry once, and skip without a key.
- **The evals (`evals/`) are the other exception**: a model is in the loop, and the capability benchmark and
  the scenarios over stdio call the live API, so a run needs a model key and costs money. They stay out of
  `pnpm test` and CI, which run only their offline tests (`pnpm test:evals`).
- **The conversation e2e (`e2e/conversation.spec.ts`) combines both**: a model answers each prompt over the
  live API, then the spec host replays the call. A run costs model tokens and about 12 API calls, so it has
  its own config and stays out of `pnpm test:e2e` and CI.
- **Assert, don't log.** A test whose body prints a response instead of expecting something is not a test.

## 9. Dependencies

- **Add with `pnpm add`, and commit the matching `pnpm-lock.yaml`** — CI's `--frozen-lockfile` fails before
  running any code without it. `ui/` is a workspace member on the same lockfile; a package both declare moves
  in both at once.
- **Transitive security pins** go in `overrides` in `pnpm-workspace.yaml`, with no other home.
- **Renaming or removing a tool, a tool input or an environment variable is a repo-wide change.** Start from
  `git grep -l '<oldName>'` — the preflight skill walks the surfaces that go stale without a compile error. A
  tool's old name is also retired (§ 7).

## 10. Public documentation

The [docs portal's MCP pages](https://docs.tomtom.com/tomtom-maps-mcp/documentation/overview) live outside
this repository, in [`documentation/tomtom-maps-mcp/`](https://github.com/tomtom-internal/devportal-documentation/tree/develop/documentation/tomtom-maps-mcp)
of the internal `devportal-documentation` repository. Nothing fails when they go stale, so every PR checks them.

- **A change those pages describe ships a sibling PR there.** That is the tool surface (the preflight skill's
  definition), the hosted server's endpoint, headers and authentication, installing or configuring the server
  or the desktop extension, and which clients render the MCP apps. A change with a `CHANGELOG.md` entry, or
  one renaming something a page names, is a candidate; refactors, tests and CI never are.
- **The sibling branches from `develop` and targets it**, as that repository's
  [`CLAUDE.md`](https://github.com/tomtom-internal/devportal-documentation/blob/develop/CLAUDE.md) requires,
  or stacks on an open docs PR rewriting the same pages until that one merges. It stays a draft until this
  PR merges.
- **Releasing this server releases its siblings**, since the hosted server is what readers connect to, and a
  merge to `develop` there is not production. Whoever releases lists the open siblings:

  ```bash
  gh pr list -R tomtom-internal/devportal-documentation --state open --json url,headRefName,isDraft --jq '.[] | select(.headRefName | startswith("tomtom-maps-mcp/"))'
  ```

  They mark ready those whose MCP PR the release carries and request the review of the pages' CODEOWNERS.
  Once those merge, the *Create production release PR* workflow, run for `tomtom-maps-mcp`, opens the
  `develop` to `master` PR that publishes them.
- **The two PR descriptions link each other.** When no page is affected, this PR's description says so.
- **Pages describe the released server, for a first-time reader** — the end state, as in § 3. Version history
  belongs in the release notes, and the page's style is that repository's.
- **Public copy follows TomTom's tone of voice**, in the `tomtom-mcp-tov` skill. Public copy means the portal
  pages, `README.md`, `CHANGELOG.md` entries and the manifest's description. A tool's `description` is not:
  the model reads it (§ 3).
- **A screenshot or video showing the old surface** cannot be regenerated by an agent: the sibling PR lists it
  as left out, for a person to replace.
- **No access to that repository** — a contributor outside TomTom — leaves the sibling PR to the maintainer
  reviewing theirs.

The `tomtom-mcp-docs-update-pr` skill finds the pages that disagree with the server and opens or updates the
draft sibling PR. The preflight skill runs it on the diff before a push; run it alone to audit every page
against the latest release.
