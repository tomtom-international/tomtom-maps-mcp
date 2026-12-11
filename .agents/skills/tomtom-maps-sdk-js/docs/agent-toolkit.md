# Agent Toolkit Plugin Reference

Headless conversational agent that gives any LLM tool-based control over a `TomTomMap` and TomTom services.
Built on [Vercel AI SDK](https://ai-sdk.dev/) v7 (`ToolLoopAgent`, `DirectChatTransport`).
No chat UI and no LLM provider are bundled — bring both.

> [Public preview](https://docs.tomtom.com/legal/public-preview) — package is `@tomtom-org/maps-sdk-plugin-agent-toolkit`.

This is the **base reference**: setup, `MapAgentOptions`, the turn lifecycle, compacting history (`compactMessages`,
`createAgentMemory`), sharing a model between agents (`createTurnQueue`), and gotchas.
Subsystems live in `docs/agent-toolkit/` — read the matching file too.

## Sub-topic references

**Tools registry & custom tools**: `agent-toolkit/tools.md`

`DEFAULT_TOOLS` / `TOOL_NAMES`, `ToolEntry` / `ToolEntryBuilder`, add / replace / remove / hand-pick tools, the merge as
a function (`resolveTools`), `locatePlace` / `getViewportBias`, `createEventRule` function / `CreateEventRuleParams` /
`resolveAfterMs`, `deriveDatasets` function / `DeriveDatasetsParams` / `SomeMultiInputIds`, `analyseDatasets` function /
`AnalyseDatasetsParams` (an analysis an event rule watches), save and restore with `eventRuleParamsOf` /
`derivedDatasetParamsOf` / `analysisParamsOf`, `createSetMapLocaleTool` (language-only `setMapLocale`),
`createClarifyIntentTool`, `deviceLocation` / `myLocation`, `getTrafficIncidents` `where` / `monitor`, route `stretch`,
`searchedStretch`, `findReachableAreas` `when` (rush-hour reach) and `areaKm2`, a departure on a coming `day`, the
traffic tools (`getTrafficAreaAnalytics`, `compareTraffic`, `getTrafficIncidents` `withUsual`, `clusterIncidents`),
their MOVE Portal key and `unavailableTools`

**Scope-aware data tools**: `agent-toolkit/data-tools.md`

`analyseDatasets` (whether a result is kept, with `persist`) / `deriveDatasets` (whether its dataset stays live, with
`persist`, keeps a history of its runs, with `keepHistory`, starts empty, with `keepEmpty`, and writes plain records as
`rows` with a `chart`, `getDatasetChart`, `chart-change`, `replaceCustomResult`), an `analyseDatasets` result kept as
rows, `setDatasetMonitor` on a live one / `createEventRule` / `clusterIncidents`, the sandbox and its injected
identifiers (`trafficUtils` included), per-turn scoping, scopable custom tools

**State**: `agent-toolkit/state.md`

`ToolState` slices and their module accessors, tagged geometries ids, custom slices, dataset mode, `getStateDigest`

**Classifier & system prompt**: `agent-toolkit/prompt-and-classifier.md`

`createDefaultClassifier` (its `temperature`) / custom classifier, `classificationPrompt`, `alwaysActive`,
`BASE_SYSTEM_PROMPT` / `SYSTEM_PROMPT_SECTIONS` / `composeSystemPrompt`, prefix / suffix, a `systemPrompt` function read
every turn

**Custom datasets**: `agent-toolkit/custom-datasets.md`

The `custom` slice (`CustomState`): the user's own GeoJSON, derived polygons and kept analyses; `addCustomSource` /
`setCustomLayers`; each dataset's `CustomDatasetDisplay`, layers or a fill style, and `setDatasetDisplay`;
`DatasetProfile` (also on a `deriveDatasets` result), untrusted-data handling, the default public-https URL policy and
`custom.validateSourceUrl`

**Sharing datasets between agents**: `agent-toolkit/sharing.md`

Several agents on one page: `createDatasetBoard` / `joinDatasetBoard`, publications with an owner, audience and version,
`reads` / `publishes` (`from`, `follow`, prefixes for ids chosen at runtime, `remove`), a publication's `description`,
what wakes an agent (`WakeReason`), analyses and rules over what it reads

Read `${CLAUDE_SKILL_DIR}/docs/agent-toolkit/<filename>` directly.
For multi-topic tasks, read several.

---

## Imports

```ts
import {
    createMapAgent,
    createDefaultClassifier,
    DEFAULT_TOOLS,
    TOOL_NAMES,
    BASE_SYSTEM_PROMPT,
    composeSystemPrompt,
    SYSTEM_PROMPT_SECTIONS,
    DATASET_MODE_SLICE_NAMES,
    getViewportBias,
    locatePlace,
    type AnalysableDatasetKind,
    type CustomSystemPrompt,
    type DatasetModeSliceName,
    type MapAgentInstance,
    type MapAgentOptions,
    type StateSlice,
    type SystemPromptSection,
    type SystemPromptSectionOverrides,
    type ToolBuildOptions,
    type ToolEntry,
    type ToolEntryBuilder,
    type ToolState,
    type TrafficAreaAnalyticsKeySource,
    type UnavailableTool,
} from '@tomtom-org/maps-sdk-plugin-agent-toolkit';
```

## Installation

```bash
npm i @tomtom-org/maps-sdk @tomtom-org/maps-sdk-plugin-agent-toolkit ai zod
# Plus one Vercel AI SDK provider, e.g.:
npm i @ai-sdk/openai
```

Peer deps (all required): `@tomtom-org/maps-sdk` (`^1.0.0-rc.4`, any 1.x), `@tomtom-org/maps-sdk-plugin-map-theme`, `ai@^7.0.173`,
`zod@^4.6.7`, `maplibre-gl@^6.15.0`, `@turf/turf`, `chart.js`, `h3-js`.

---

## Quick start

```ts
import { TomTomConfig } from '@tomtom-org/maps-sdk/core';
import { TomTomMap } from '@tomtom-org/maps-sdk/map';
import { createMapAgent } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';
import { openai } from '@ai-sdk/openai';
import type { ModelMessage } from 'ai';

TomTomConfig.instance.put({ apiKey: 'YOUR_API_KEY' });

const map = new TomTomMap({ mapLibre: { container: 'map' } });
const agent = createMapAgent(map, { model: openai('gpt-4o') });

// One-shot:
const { text } = await agent.generate({
    messages: [{ role: 'user', content: 'Find coffee shops near Dam Square' }],
});

// Streamed, keeping the history yourself: append every step's tool calls and results, since
// (await result.response).messages holds only the final step on AI SDK 7.
const messages: ModelMessage[] = [];
messages.push({ role: 'user', content: 'Find a bakery near Dam Square' });
const result = await agent.stream({ messages });
messages.push(...(await result.responseMessages));

// Chat UI: the agent is a real ToolLoopAgent — new DirectChatTransport({ agent }) with useChat.
```

`createMapAgent` returns a `ToolLoopAgent` (`MapAgentInstance`) with two extras:

```ts
agent.state;     // live ToolState (typed as your extended state when you pass custom slices)
agent.destroy(); // calls reset() on every state slice that implements StateSlice
```

---

## Without a map

Pass `undefined` as the map to `createMapAgent` (server route, worker, tests). Tools that only show, move or style a map
are left out; the others store their results as datasets in `agent.state` without showing them.

One turn in a Node.js script, then its results read back:

```ts
const agent = createMapAgent(undefined, { model });
const { text } = await agent.generate({ prompt: 'Find cafés near Dam, Amsterdam' });
for (const { id, label, data } of agent.state.places.datasets) console.log(id, label, data.features.length); // data: Places
agent.destroy();
```

- No viewport means no search bias: name the city with the place ("Dam, Amsterdam"), or a landmark can resolve in
  another country.
- A TomTom key restricted to browser Referers fails from Node.js with `INSUFFICIENT_PERMISSIONS` ("invalid Referer
  header"): use a key without a domain whitelist on a server.

A server route, one agent per session:

```ts
import { createAgentUIStreamResponse } from 'ai';

TomTomConfig.instance.put({ apiKey: process.env.TOMTOM_API_KEY }); // every service tool needs it

// One agent = one state shared by every conversation it serves: one agent per user session keeps them apart.
// Under Node, model-written code (analyseDatasets, deriveDatasets, createEventRule, clusterIncidents) runs in this process
// with its privileges and keys — no browser isolation — so a multi-user server turns those tools off. Off a browser,
// `{ myLocation: true }` has no browser geolocation (pass deviceLocation: { locate } or false), and addCustomSource fetches a model-named URL from the server's network,
// where the built-in policy can't spot an internal host behind a public name: turn it off, or pass a
// custom.validateSourceUrl that resolves the host and refuses private addresses. setMapLocale writes the language and
// geopolitical view to TomTomConfig.instance, which every session in the process shares: turn it off and set the
// locale once with TomTomConfig.instance.put.
const agents = new Map<string, ReturnType<typeof createMapAgent>>();
const agentFor = (sessionId: string) => {
    let agent = agents.get(sessionId);
    if (!agent) {
        agent = createMapAgent(undefined, {
            model: openai('gpt-5.5'),
            tools: {
                analyseDatasets: false,
                deriveDatasets: false,
                createEventRule: false,
                clusterIncidents: false,
                addCustomSource: false,
                setMapLocale: false,
            },
            deviceLocation: false,
        });
        agents.set(sessionId, agent);
    }
    return agent;
};

export const POST = async (request: Request) => {
    const { messages, sessionId } = await request.json();
    return createAgentUIStreamResponse({ agent: agentFor(sessionId), uiMessages: messages, abortSignal: request.signal });
};
```

Call `agent.destroy()` when a session ends.

## How a turn runs

1. **Intent classification** (step 0 of each user message) — a pre-pass (a second LLM call when the first answer fails
   validation) picks the subset of tools for the turn from each tool's `classificationPrompt`. For *scopable* tools (`analyseDatasets`, `deriveDatasets`, `createEventRule`, and `clusterIncidents`) it also emits
   `toolScopes[<name>]` naming the dataset kinds the turn touches; `prepareStep` rebuilds those tools' `description` +
   `inputSchema` for the turn. Detail: `agent-toolkit/prompt-and-classifier.md`, `agent-toolkit/data-tools.md`.
2. **Tool loop** — the model calls tools until it answers, capped at `maxSteps` (default 10). `maxRetries` (default 2)
   and `timeout` (default none) go to the AI SDK as they are, the default classifier's call included. A number
   `timeout` is one deadline for the whole turn, tool runs included, and `{ stepMs }`, `{ chunkMs }` or `{ toolMs }`
   limits each step, the wait between streamed chunks or each tool run.
   Tools return compact summaries; full data lives in `agent.state`. The calls in one step run at the same time; a
   built-in tool naming a dataset that doesn't exist yet waits for the calls that started before it in that step, then
   looks again, so a search and an analysis of its results can share a step.

Results are stored as datasets with stable ids (`places-3`, `routes-1`) that the model re-reads with `recallState` —
*"add a stop after the first one"* works across turns.

---

## Compacting a long conversation

Every step resends the whole history. For an agent woken by events (monitoring, a game's AI player, any long-running
headless agent), history grows without bound: fold older turns into a running summary every few turns with
`compactMessages`, one model call per compaction. Stateless — the caller keeps `summary` and `messages`.

```ts
import { COMPACT_MESSAGES_INSTRUCTIONS, compactMessages } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

const compacted = await compactMessages({
    model: openai('gpt-4o-mini'),
    messages,                 // ModelMessage[] since the last compaction
    summary,                  // previous result's summary; omit the first time
    keepTurns: 2,             // latest turns kept verbatim; 0 folds everything
    maxWords: 150,            // default 150
    instructions: `${COMPACT_MESSAGES_INSTRUCTIONS} Keep every alert the user dismissed.`, // replace or extend
});
summary = compacted.summary;     // send it with the next turn, e.g. in the user message
messages = compacted.messages;   // the kept turns
if (compacted.usage) tokens += compacted.usage.totalTokens;
```

- A turn starts at a user message: the cut never separates an assistant's tool calls from their tool results.
- Folded turns reach the model as text: string and content-array messages alike, each tool call as name + input and
  each tool result, with every input and result cut to 200 characters.
- No call (and no `usage`) when there are no more than `keepTurns` turns; it returns the previous summary and every
  message.
- Throws an `Error` when the model replies with no text (a content filter, a reasoning-only reply): catch it and keep
  the old `summary` and `messages`, as nothing was folded.
- Default `COMPACT_MESSAGES_INSTRUCTIONS`: keep commitments, decisions and facts later turns can't recover; drop what
  fresh context carries again. Override with your agent's point of view and domain.
- `keepTurns` must be a whole number ≥ 0, otherwise it throws a `RangeError`.
- When no summary of the dropped content is needed, the AI SDK's `pruneMessages({ messages, reasoning, toolCalls, emptyMessages })` is cheaper: it drops reasoning and tool call/result parts from older messages with no model call.
- Guide: `guides/plugins/agent-toolkit/how-it-works.mdx#compacting-a-long-conversation`.

`createAgentMemory` keeps that state for you and compacts every `compactEvery` turns (default 6). Prefer it over
calling `compactMessages` in a loop:

```ts
import { createAgentMemory } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

const memory = createAgentMemory({ model: openai('gpt-4o-mini'), keepTurns: 2, compactEvery: 6 }); // + instructions, maxWords

const onEvent = async (event: string) => {
    const remembered = memory.summary ? `What you remember: ${memory.summary}\n\n` : '';
    const result = await agent.generate({ messages: [...memory.messages, { role: 'user', content: remembered + event }] });
    memory.record([{ role: 'user', content: event }, ...result.responseMessages]); // one turn: user message first
    const usage = await memory.compact(); // model call only when due; undefined otherwise
    if (usage) tokens += usage.totalTokens;
};
```

- `memory.summary` (string, `''` until the first fold), `memory.messages` (unfolded turns), `memory.compactionDue`.
- `compact({ force: true })` compacts before `compactEvery` turns.
- A concurrent `compact()` waits for the running compaction and resolves to `undefined`, so its usage is counted once.
  Turns recorded during a compaction stay after the kept ones.
- On the empty-reply `Error`, `compact()` rejects and the memory is unchanged; the next call retries.
- `clear()` forgets everything; a compaction running meanwhile is discarded, and the next `compact()` starts its own.
- `compactEvery` must be a whole number ≥ 1 and `keepTurns` ≥ 0, otherwise `createAgentMemory` throws a `RangeError`.

---

## Sharing a model between agents

`createTurnQueue` caps how many turns run at once across agents that share a model's rate limit (a team of
specialists, several standing agents). Run every agent's turn through the same queue:

```ts
import { createTurnQueue } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

const turns = createTurnQueue({ maxConcurrent: 2 }); // default 1; Infinity for no cap
const reply = await turns.run(() => monitor.generate({ messages }));                          // FIFO
const answer = await turns.run(() => assistant.generate({ messages }), { urgent: true });     // ahead of non-urgent waiters
const cancellable = turns.run(() => agent.generate({ messages, abortSignal: signal }), { signal });
```

- Urgent turns start before non-urgent waiting ones, in the order they were queued among themselves.
- `signal` removes a waiting turn (rejects with `signal.reason`); a started turn keeps running unless the same signal
  goes to `generate`.
- `run` resolves or rejects as the task does; a rejection frees the place.
- `turns.running`, `turns.waiting` for a busy indicator.
- `turns.maxConcurrent = n` changes the cap live (e.g. a user-facing "agents at once" control, or backing off after a
  rate limit): a higher cap starts waiting turns at once; a lower one stops no running turn and starts none until
  fewer than `n` run.
- `maxConcurrent` must be a whole number ≥ 1 or `Infinity`, otherwise the option or the setter throws a `RangeError`.
- Guide: `guides/plugins/agent-toolkit/how-it-works.mdx#sharing-a-model-between-agents`.

---

## `MapAgentOptions`

```ts
const agent = createMapAgent(map, {
    model: openai('gpt-4o'),                        // REQUIRED — throws when missing

    // System prompt — prefix / suffix / section overrides compose; a full string replaces everything
    systemPromptPrefix: 'You work for Acme Logistics.',   // preamble, no heading
    systemPromptSuffix: 'Always respond in Spanish.',     // under "ADDITIONAL INSTRUCTIONS:"
    // systemPrompt: { identity: '…' },                   // override named sections
    // systemPrompt: `${BASE_SYSTEM_PROMPT}\n\n…`,        // full replacement, ignores prefix/suffix
    // systemPrompt: () => ({ identity: persona() }),     // either form from a function, read every turn

    // Tools — merged over DEFAULT_TOOLS
    tools: {
        getFleetVehicle,                 // add
        setMapLocale: false,             // remove
        // setMapLocale: createSetMapLocaleTool({ geopoliticalView: false }),  // keep, with one input off
        locatePlace: myCustomLocate,     // replace (ToolEntry or ToolEntryBuilder)
    },
    includeDefaultTools: true,           // false → only what `tools` lists

    // Per dataset kind, keyed by DatasetKind: places / routes / incidents /
    // trafficAreaAnalytics / custom / ranges
    datasets: {
        routes: { datasetMode: 'single' },
        custom: { enabled: false },      // drops custom from the data tools + its TOOLS_BY_DATASET_KIND tools
    },

    custom: {
        validateSourceUrl: (url) =>
            url.origin === 'https://data.example.com' ? { valid: true } : { valid: false, reason: 'Host not allowed' },
    },
    // Where `{ myLocation: true }` ("near me") reads the user: { fullPrecision }, { locate } from your app, or false
    deviceLocation: { locate: async () => fleetApi.getDriverPosition() },
    services: {
        // Turns the traffic history tools on: { apiKey }, { getKey }, or { addedByBackEnd: true }. Unset, they don't register
        trafficAreaAnalytics: { getKey: () => fetch('/move-key').then((response) => response.text()) },
    },
    codeExecution: {
        timeoutMs: 10_000,               // browser sandbox only; default 10 s
        allowMainThreadFallback: false,  // default; true runs code in the page, NOT isolated, if the iframe can't start, and does not retry it
    },

    // Classifier
    classifier: createDefaultClassifier({ model: openai('gpt-4o-mini'), temperature: 0 }), // or a Classifier function, or false
    onClassify: (result) => console.log(result?.activeToolNames, result?.toolScopes),

    // Observability and loop control
    onToolExecute: ({ toolName, durationMs, isError, errorMessage, rejected }) => {}, // rejected: refused before it ran
    maxSteps: 10,
    maxRetries: 2,                       // retries of a failed model call, the classifier's included
    timeout: { stepMs: 30_000 },         // or a number: one deadline for the whole turn, tool runs included
    outputSchemas: true,                 // false for providers without structured tool outputs
    prepareStep: async (info) => ({}),   // its activeTools are intersected with the classifier's. An
                                         // instructions or messages override persists: build instructions
                                         // from info.initialInstructions, and messages from
                                         // [...info.initialMessages, ...info.responseMessages]
    providerOptions: { openai: { reasoningEffort: 'low' } },
    stepProviderOptions: ({ activeTools, stepNumber }) => undefined, // merged over providerOptions per step

    state: { fleet: new FleetState() },  // custom slices only; built-ins are created for you
});
```

- `custom.validateSourceUrl` (a `CustomSourceUrlValidator`) returns `{ valid: true } | { valid: false; reason: string }` (sync or async) and replaces the default policy, which loads only public `https:` URLs — `agent-toolkit/custom-datasets.md`.
- `services.trafficAreaAnalytics` (a `TrafficAreaAnalyticsKeySource`: `{ apiKey: string } | { getKey(): string | Promise<string> } | { addedByBackEnd: true }`)
  turns Traffic Area Analytics on, with the [MOVE Portal](https://move.tomtom.com) key it sends, not the Maps key.
  `getKey` runs on each request. `{ addedByBackEnd: true }` adds none, for a back end that adds the key to the
  requests `commonBaseURL` routes through it; they still carry `TomTomConfig`'s Maps key, so pair it with
  proxy-credentials mode (no `apiKey`) or a back end that replaces that key. A key in a browser bundle is public, so
  keep `{ apiKey }` for a demo.
  - **Set**: the agent has `getTrafficAreaAnalytics`, `compareTraffic` and `getTrafficIncidents` `withUsual`. With
    `datasets: { custom: { enabled: false } }` it keeps `getTrafficAreaAnalytics` alone, which then draws its hexgrid
    and writes no history dataset.
  - **Unset**: none of those tools registers, even re-added from `DEFAULT_TOOLS`, and `getTrafficIncidents` takes no
    `withUsual`. A tool of your own under one of those names stays. `agent.unavailableTools` (`UnavailableTool[]`,
    `{ name, reason }`, the reason naming this option) lists them, and the system prompt tells the model the app
    offers no traffic history, so it tells the user instead of guessing from live incidents. Nothing goes to the
    console. `datasets: { trafficAreaAnalytics: { enabled: false } }` leaves them out silently: an empty list, no model
    notice. Detail: `agent-toolkit/tools.md` (Traffic tools).
- `featureFlags` exists but defines no flags.
- `agent.getCodeExecutionMode()` says where data-tool code runs, and the page CSP the browser sandbox needs is in
  `agent-toolkit/data-tools.md`.

### Type-safe custom state

```ts
interface MyState extends ToolState {
    fleet: FleetState;
}

const agent = createMapAgent<MyState>(map, {
    model,
    state: { fleet: new FleetState() },
});
agent.state.fleet;   // FleetState
agent.state.routing; // built-in slice
```

Slice catalog and the custom-slice contract: `agent-toolkit/state.md`.

---

## Cleanup

```ts
agent.destroy();             // resets every slice that implements reset()
map.mapLibreMap?.remove();   // tear down MapLibre when unmounting
```

---

## Privacy

- Sent to the model provider: every message + system prompt; the classifier's copy (default classifier: up to 8 earlier messages × 300 chars, tunable via `createDefaultClassifier({ maxHistoryMessages, maxHistoryMessageLength })`; a custom classifier sends what it sends; `classifier: false` turns it off); tool results (places, addresses, coords, reverse-geocoded addresses, viewport, device location, `analyseDatasets` / `deriveDatasets` output over custom datasets, ≤200 event rule events per event rule, more when querying all event rules).
- The provider is the integrator's processor: DPA, EEA region where offered.
- `agent.state` is in-memory only; `resetState` or `agent.destroy()` clears all of it. `single` dataset mode and dataset removal can drop data sooner, but don't count on that for erasure. No browser storage. Chat history is the integrator's: erasure = clear it + `agent.destroy()`.
- Send less: remove tools, `classifier: false`, replace a tool with one returning less, fold older turns with
  `compactMessages` or `createAgentMemory` (each compaction sends the folded turns once more, to the model you pass it).
- Guide: `guides/plugins/agent-toolkit/what-the-agent-sends.mdx`.

---

## Gotchas

- **Coordinates are `[lng, lat]`** everywhere.
- **Tools return summaries, not GeoJSON.** Custom tools should do the same: small JSON to the model, data to a state slice.
- **Modules are per dataset.** Each slice keeps lazy modules per dataset, reached through it: `getDatasetModule(id)` on every
  dataset slice (places take a `markerType`), plus `getDatasetGeometriesModule(id)` on `places` / `ranges` and
  `getDatasetPlacesModule(id)` on `ranges`. Prefer the slice writers (`addDataset({ label, data, … })`, or
  `upsertDataset({ id, label, data })` to keep one dataset in step with a live feed) plus `showDataset(id)` or the display tools.
- **Stateful custom tools need a recall path.** Store results on a `StateSlice` the model can re-read — it won't remember them.
- **`classifier: false` disables scoping.** Every tool is offered every turn and scopable tools keep their unscoped surface.
- **One run at a time per agent.** Scoping mutates the shared tool objects each turn (only `prepareStep` itself is
  serialized), and state is per agent. Create one agent per concurrent session.
- **`agent.tools` keeps the full surface.** A turn's scope reaches only that run, so
  `validateUIMessages({ messages, tools: agent.tools })` passes on a history whose calls used kinds the last turn left out.
