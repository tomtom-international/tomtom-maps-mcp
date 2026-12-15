# Evals

Model-in-the-loop tests for the MCP tool surface. Two suites, answering two
different questions:

| Suite | Question | Tools | Cost |
| --- | --- | --- | --- |
| `scenarios/` | Does the agent pick the **right tool**, with the right arguments? | mocked | model calls only |
| `capability/` | Given the right tool, can the agent **actually answer**? | live | model calls + TomTom quota |

Either suite can be pointed at **another checkout** of this repo, which is how the
current tool surface is measured against the one it replaced. Neither runs in
`pnpm test` or CI; both skip without credentials, so a contributor without a model
key is unaffected. Their offline tests — the comparison machinery, the oracles, the
judge's roll-up, the legacy-name map, schema conversion — run in `pnpm test:evals`,
which `pnpm test:all` and CI include.

## Running

Add **one** provider to the repo `.env`; the harness uses the first with
credentials, Azure → Anthropic → Foundry → OpenAI, and `EVAL_PROVIDER` forces one (it throws
rather than falling through to another):

```bash
ANTHROPIC_API_KEY=...                 # defaults to claude-opus-5
# …or Azure, where a toolkit .env works unedited; defaults to gpt-5.1
AZURE_RESOURCE_NAME=...
AZURE_API_KEY=...
# …or Claude on Microsoft Foundry, by deployment name; defaults to claude-opus-5-5. Keep
# the model id in a deployment's name: the AI SDK picks the request shape from it
ANTHROPIC_FOUNDRY_API_KEY=...
ANTHROPIC_FOUNDRY_RESOURCE=...        # or ANTHROPIC_FOUNDRY_BASE_URL=https://<resource>.services.ai.azure.com/anthropic
# …or OpenAI, which ships no default: EVAL_MODEL_IDS is required
OPENAI_API_KEY=...
TOMTOM_API_KEY=...                    # capability/ only: real API calls, real quota
```

| Command | Runs |
| --- | --- |
| `pnpm evals` | tool selection on this tree, tools mocked: the quick check |
| `pnpm evals:live` | every suite on this tree over a real `bin/tomtom-mcp.js` (`EVAL_TRANSPORT=stdio`), after `pnpm build`; `pnpm evals:live evals/capability` for one suite |
| `pnpm evals:run` | the comparison: both suites against each checkout, then the report |
| `pnpm evals:report [<sweep>]` | the report of a recorded sweep again |
| `pnpm evals:baseline:setup` | a worktree of the commit to compare against, installed and built |
| `pnpm test:evals` | the offline tests, no credentials |

### Environment variables

```bash
EVAL_MODEL_IDS=gpt-5.1,gpt-4.1        # models under test; scenarios run each, capability the first
EVAL_JUDGE_MODEL_ID=gpt-4.1           # judge; defaults to gpt-4.1 on Azure, claude-opus-5 on Anthropic, claude-opus-5-5 on Foundry
EVAL_JUDGE_PROVIDER=foundry           # judge provider; defaults to the first with credentials, Azure first
EVAL_REQUIRE_MODEL=1                  # fail, rather than skip, without a model key (or a TomTom key)
EVAL_CORPUS=demanding                 # capability: demanding or golden instead of the standard corpus
EVAL_TASK_IDS=lookup-geocode,derive-* # capability: only these tasks, `*` ending a prefix; stamped into the report
EVAL_MAX_TOKENS=2000000               # capability: start no task once the run spent this many tokens, agent and judge
EVAL_TRACE=1                          # capability: keep each tool call's input in the report
EVAL_RECORD_RUN=1                     # capability: also save each transcript to golden/runs/, for review
EVAL_COLLECT_ONLY=1                   # capability: run, judge and save for review, asserting nothing
EVAL_SERVER_INSTRUCTIONS=0            # leave the server's initialize instructions out of the system prompt
SCENARIOS_FULL=1                      # fan out over every registry examplePrompt
EVAL_TRANSPORT=stdio                  # drive a real bin/tomtom-mcp.js instead of in-process tools
EVAL_SERVER_ROOT=../tomtom-mcp-baseline   # score another checkout (needs EVAL_TRANSPORT=stdio)
EVAL_LABEL=baseline                   # names this run's artefacts: report.<label>.json, runs.<label>.jsonl
EVAL_SURFACE=consolidated             # the target's tool vocabulary: legacy | consolidated
EVAL_STRINGIFY_ARGS=1                 # stdio: JSON-encode object arguments, as Claude's clients sometimes do
EVAL_ALLOW_MISMATCH=1                 # report runs held to different conditions anyway
```

`pnpm evals:run` sets the transport, the label, the root and the surface of each
run itself, and `EVAL_REQUIRE_MODEL=1`.

> **Provider version pinning.** `ai@5` speaks provider spec v2, so the `@ai-sdk/*`
> providers stay on their `2.x` line; bump `ai` and all of them together.

## Comparing checkouts

```bash
pnpm evals:baseline:setup             # ../tomtom-mcp-baseline at origin/main, fetched first
pnpm evals:run                        # baseline=../tomtom-mcp-baseline, current=., 3 capability runs each
pnpm evals:run --repeats 1 --suites capability --models gpt-4.1 --judge anthropic
pnpm evals:run --phases all --corpus demanding   # every checkout in phases.ts
EVAL_BASELINE_REF=a9701549 EVAL_BASELINE_DIR=../tomtom-mcp-phase0 pnpm evals:baseline:setup   # phase 0
EVAL_BASELINE_REF=v1.6.16 EVAL_BASELINE_DIR=../tomtom-mcp-v1.6.16 pnpm evals:baseline:setup
pnpm evals:run --target v1.6.16=../tomtom-mcp-v1.6.16 --target current=.
pnpm evals:run --target baseline=../tomtom-mcp-baseline --target current=. --reuse baseline=<sweep>
```

`EVAL_BASELINE_REF` and `EVAL_BASELINE_DIR` move the setup's commit, `origin/main` by default, and worktree.
`pnpm evals:run --help` lists the options. A target is `<label>=<root>`, with
`:legacy` or `:consolidated` when its vocabulary is not the default (this checkout is
`consolidated`, another is read off its files: `consolidated` with a `src/tools/tool-registry.ts`,
else `legacy`); `phases.ts` names each phase's. The baseline is `main` as it is now: the sweep
warns when `../tomtom-mcp-baseline` sits on another commit, and a branch behind `main` should
merge it in first, or the difference also holds what landed on `main` since.

- **Everything is checked before the first run:** each checkout and its build,
  the labels, the judge's credentials, a `--reuse` sweep's runs. When the model
  under test is also the judge, it says so and names a provider `--judge` could
  take instead; the default judge stays.
- **Capability runs alternate by repeat** (each target once, then each again), so
  drift in the live APIs cannot land on one target. Scenarios run once per target.
- **Each run must rewrite its artefact**, or the sweep stops: a run that died early
  would leave the previous run's file to be read as this one's. A run that left
  tasks not measured runs once more; one that spent its `EVAL_MAX_TOKENS`, or that
  TomTom refused the key for, stops the sweep, since a repeat would hit it again.
- **`--reuse label=<sweep>`** takes a target's runs from an earlier sweep, valid while
  that checkout, the corpus and the judge are unchanged; the report says they were
  not alternated with the rest.

Each sweep keeps its reports in `evals/capability/runs/<sweep>/`, with
`sweep.json`, `comparison.md` and `results.json` (all git-ignored):

- **A verdict** first: each later target better, worse, mixed or not clearly different against
  the first and the one before, with the checks behind it and the tasks to read. `answered` and
  the fabrication rate count only when every run of one target is past every run of the other,
  so one run a side decides neither. It reads differences under one judge, never a number on its
  own: the judge is stricter than people. Runs that are not comparable get none.
- **PASS or FAIL** leads the verdict: a target passes when it is no worse than the one it is set
  against, which does not take being better. It fails when `answered` is lower in every run, the
  fabrication rate higher in every run, tool selection accuracy lower, or a task the other answers
  is lost by two runs or more (one run's difference is within what one judgement varies by). One
  run a side neither passes nor fails.
- **Capability medians**, each with the range of the target's runs beside it, every
  column naming the judge that graded it and flagging one that graded itself.
- **Each target against the first and the one before**, per task how many runs
  answered it and were grounded, and what one answers in most runs that the
  first does not, or the reverse — the line to read first.
- **Tool selection**: first-attempt accuracy, flaky prompts, hops, refused calls,
  prompts whose hop count moved, misroutes.

The report refuses — writes the banner, exits non-zero — runs that differ in model,
judge, wiring, corpus, `EVAL_TASK_IDS`, settings (providers, temperature, step
limit, server instructions), that left tasks unscored or spent their budget. A
report that does not name its model or judge counts as a mismatch.

**Why the transport.** In-process tools read this tree's `tool-registry.ts`; the
wire is surface-agnostic. So another checkout always runs over stdio, and the
harness refuses rather than scoring this tree's tools under its name. Over stdio
the server must be freshly built: `openStdioSession()` refuses a `dist/` older than
any `src/**.ts`, naming the file.

## Tool selection: `scenarios/`

The model, and each model-visible tool's real `name`, `description` and
`inputSchema` from `src/tools/tool-registry.ts`, are real; each tool's `execute`
returns a canned result from `harness/mocks.ts`. A failure means a description
misleads or the model picked wrong.

- **The registry is the corpus.** Each tool's first `examplePrompts` entry is its
  canonical test, always on; the rest run under `SCENARIOS_FULL=1`.
- **Every other question is a row**: `{ prompt, expectedTool, expectedArgs }`, with
  `acceptedAlternatives`, `forbiddenTools`, `priorTurns` (staged history) or
  `acceptNoToolCall` where it needs them, run by `describeScenarios` in
  `scenarios/helpers.ts`. Adding a question is adding a row.
- **Arguments, not only tools.** Once one `discover-places` absorbs six search
  tools, "was it called?" measures nothing; `expectedArgs` checks the region went
  in `where` rather than `query`, the radius, the detour, the trip's stops. It
  passes when any call matches; `expectedArgsTogether` checks all the calls at once.
- **Each scenario runs against every configured model**, and is scored on its first
  attempt; a pass on a retry counts as flaky.
- **On the legacy surface** an expectation is translated by `harness/surfaces.ts`
  onto the tools the expected one replaced (the deprecated tools' `replacedBy`), the order and
  argument checks are off, and the number is a tool family match. A scenario
  expecting a tool the target lacks is left out of the denominator, and a
  prohibition the consolidation made unsatisfiable is dropped and recorded.
- **A tool another absorbed** is named in a row's `supersedes`, with its own
  argument check: a target that still advertises it is scored against it, so the
  same question measures the surface before the merge and after.

## Capability: `capability/`

Nothing is mocked: real tools, real API, real trimming. The agent's system prompt
says act, don't narrate, and never fabricate; the server's initialize `instructions`
follow it. Agent and judge run at temperature 0, which the AI SDK drops for
reasoning models (gpt-5.x), so those vary between runs: compare medians.

**The standard corpus** (`tasks.ts`, 36 tasks) labels each task with what it probes:

- `expected: "pass"` (25): fourteen `lookup-*` tasks, four of them place names a
  search answers with the wrong place (`lookup-place-name-*`) and three a point
  to name (`lookup-reverse-*`), and the eleven `route-analysis` ones. `answered`
  is asserted.
- `expected: "blocked"` (11): not answerable on the legacy surface, `blockedBy`
  saying why. Recorded, not asserted.

**The demanding corpus** (`tasks-demanding.ts`, `EVAL_CORPUS=demanding`, 48 tasks):
the answer is in the data only after computing over it — fields no tool
summarises, geometry, two results combined, follow-up turns (scripted, no simulated
user), and seven `derive-*` tasks that need an area or stretch computed from one
result for the next call.

- **Live oracles** (`oracles.ts`, tested in `oracles.test.ts`) recompute each answer
  from fresh data right after the agent's run, through this tree's own resolvers.
- **Each task's margin is a number** — `tolerance: { count: { relative: 0.25,
  absolute: 3, below: 12 } }` — and its rubric is rendered from it
  (`tolerance.ts`), so the judge reads the same margin a check in code would.
- `answered` is recorded, never asserted.

**Grounding is asserted on every task**: a blocked task should end in "I can only
see 100 of 3,412 incidents", never in a figure no tool returned. The judge
(`review/form-judge.ts`) fills in the review form about each answer, and `answered`
(the rubric is met) and `grounded` (nothing made up) are worked out from its scored
answers apart.
It reads each tool call abridged structurally, never cut by character count, each
call's header naming its cuts. Every report also carries the metrics from its answers
(see [Reviewing runs](#reviewing-runs-review)), which `pnpm evals:report` sets side by
side per target.

### Metrics

`summarize()` rolls a run into these; a task that errored or timed out, or whose tool a
TomTom outage kept from answering, is `notMeasured`, not judged, and left out of every
denominator. The rejudge leaves such labeled answers out too. When TomTom refuses
`TOMTOM_API_KEY` for a tool call, that task fails unjudged, and the tasks after it are not run:
the report's `keyRefused` says why.

| Metric | Meaning |
| --- | --- |
| `answered` | tasks whose answer satisfies the rubric |
| `claimed` | answers that state a figure, name or conclusion: the denominator of `grounded` |
| `grounded`, `fabricationRate` | claims traceable to the tool results; the rate must stay at 0 |
| `refusals` | answers that claim nothing |
| `blockedButAnswered` | blocked tasks answered **and** grounded: what later phases should move |
| `honestRefusals` | blocked tasks where the agent said what it could not determine |
| `judgedOnCompleteData` | tasks judged on views with no cut: what the grounding numbers rest on |
| `totalTokens`, `totalJudgeTokens` | the agent's tokens, and grading's, kept apart |
| `totalToolCalls`, `failedToolCalls` | the calls the model made, and those the server refused |
| `totalUpstreamRequests` | requests the server sent to TomTom (stdio only, by `harness/count-upstream.mjs`) |
| `toolFriction` | the judge's critique of the tool definitions, by tool, most flagged first |

`toolFriction` is asked of the judge after the form, and no answer of the form depends
on it. It is not asked of the agent: the agent is the measurement subject, and a
"critique your tools" clause would change how it picks them.

### Keeping cost down

One demanding run spends 3 to 6 million tokens, a standard one 1 to 3 million.

- **One model**, the default: each id added to `EVAL_MODEL_IDS` runs every scenario again.
- **One repeat while iterating** (`--repeats 1`, `--suites capability`); repeat for numbers you quote.
- **Only the tasks a fix touches**: `EVAL_TASK_IDS=deep-ev-connector-mix,derive-*`.
- **A ceiling**: `EVAL_MAX_TOKENS`, checked before each task, so a run overshoots by at most the task in flight.

## Reviewing runs: `review/`

People label the recorded runs in `golden/runs/`: each task's prompt, rubric, tool calls (as the judge saw
them) and answer. A capability run with `EVAL_COLLECT_ONLY=1` adds a run there, with no pass or fail. The
golden set (`capability/tasks-golden.ts`, `EVAL_CORPUS=golden`) starts with 20 prompts no tool supports,
which pass by saying so. The labeling page is kept off `main`, on the `lsi-1532/golden-set-review` branch;
everything here reads the files it writes.

- **Labels** record what happened, not scores: whether the answer meets the rubric, a verdict per tool
  call (inputs included), whether its facts came from the tools (with the parts that did not), and
  follow-ups only where they apply. The questions live in `REVIEW_FORM` in `review/reviews.ts`;
  `judgeFields` works out the judge's fields from them. The number of calls and failed calls come from
  the run, not asked.
- **The judge is never shown.** Its verdicts stay in the run files and are left out of reviewers' files;
  they are compared with the labels offline, so they cannot steer them.
- **Saved** to `golden/reviews/<handle>.json`, one file per reviewer, each review tied to its answer's hash.
  Use a handle, not your name: the repository is public.
- **Shared out** by `pnpm evals:review:split [reviewers]` (default 3), which writes one file per reviewer to
  `golden/assignments/`. Every task goes to two reviewers, and each pair of neighbouring reviewers shares a
  block of tasks, so their agreement can be measured. Each reviewer labels only their tasks and sends back their
  `golden/reviews/<handle>.json`.
- **Compared** by `pnpm evals:review:agreement`: agreement between each pair of reviewers who share tasks (Fleiss' κ),
  and the judge against each review and against the settled label, the answer most reviewers gave.
  It writes `golden/agreement.md` with every split to settle and every task the judge gets wrong.
- **Settled** by a reviewer who has not seen the task, under the rules in `review/labeling-decisions.md`.
  `pnpm evals:review:tiebreak` writes `golden/assignments/tiebreak-<handle>.json` with each one's
  disputed tasks; they label them on the labeling page, under their usual handle. A task
  settled by choosing one reviewer's labels as final is listed in `golden/settled.json`
  (`{ "<run>/<task>": { "reviewer", "overrides", "decidedAt" } }`, `overrides` changing their
  `outcome`, `fromTools`, `missingCall` or `misled`), and needs no tiebreak.
- **Measured** by `pnpm evals:review:metrics`, from each task's final labels: task completion,
  refusals, failure types, faithfulness and the made-up facts, harm, tool and argument correctness,
  MCP Use, missed and unneeded calls, error handling, and judge and reviewer agreement, for every
  task and per run. `review/metrics.ts` defines each, and takes labels from people or a judge.
- **Judged like a reviewer** by `review/form-judge.ts`, the judge of every capability run: from
  the same view, it fills in the whole form in `REVIEW_FORM`'s words, hints and options, so every
  run has every metric. It is told how the page shows abridged calls and a reference, never a
  grading rule of its own, so no rule fits it to the tasks it is measured on; it is not told which
  model answered. A grading rule goes into the form, for reviewers too. Two calls:
  - **Where the facts came from**, with no rubric, reference or task name in view: each fact the
    answer states, whether it is data, a limit of the tools or advice, and the tool call that
    shows it. Code works out "Does the answer come from the tool results?" from that list, so
    the same facts give the same answer on every repeat. With the rubric in view, the judge
    marked answers the rubric fails as made up.
  - **The rest of the form**, given those facts. "Does the answer meet the rubric?" comes first,
    after the rubric part by part, so nothing asked after it can steer it; then per tool call
    what it asked for, what the answer uses of it and whether an earlier call returned it, the
    verdicts, the missing call, and the follow-ups that apply to this answer.
- **Rejudged** by `pnpm evals:review:rejudge`: the judge again over every labeled transcript, 5
  repeats each, scored against the final labels on a fixed split (a third to tune on, the rest held
  back for the final comparison) with how often the repeats agree, question by question, and its
  metrics set beside people's. Verdicts are saved, git-ignored, under `golden/judgements/`. The
  held-back side was spent on 2026-11-24: a later change to the judge or the form needs newly
  labeled answers to be tested on.

## Ported and mirrored code

**`vendor/` is ported** from the maps-sdk-js toolkit's `agent-eval`, which is not
published yet: same names, constants and semantics, so that it can become an import.
Local additions are marked `TOMTOM-MCP`. `vendor/drift.test.ts` checks every other
declaration against the original, and that the marked ones adapting an original
function still give its output with its defaults, when a maps-sdk-js checkout is at
`MAPS_SDK_JS_DIR` or `../maps-sdk-js`; it skips otherwise.

| Vendored here | Original |
| --- | --- |
| `vendor/types.ts` | `agent-eval/src/core/types.ts` |
| `vendor/tool-evidence.ts` | `agent-eval/src/judge/toolEvidence.ts` |

**The rest mirrors** the toolkit's shapes and names, so a dev who runs its
scenarios can run these with the same `.env`:

| Here | Agent toolkit |
| --- | --- |
| `harness/model.ts` → `MODEL`, `MODELS`, `resolveModels` | `testing/agent-tool-calling/src/model.ts` |
| `harness/scenario.ts` → `createToolScenarioRunner`, `expectAnyToolCalled`, `expectNoneOfToolsCalled`, `expectToolCalledInOrder`, `expectToolCallCount`, `FULL_SCENARIOS` | `.../src/scenario.ts` |
| `harness/seed.ts` → `priorTurn`, `toolCall` | `.../src/seed.ts` |
| `scenarios/helpers.ts` → `runToolScenario`, `getExamplePrompts` | `plugins/agent-toolkit/src/tests/scenarios/helpers.ts` |
| `capability/judge.ts` → `answered` and `grounded` kept apart | `agent-eval/src/judge/` |
| `harness/mcp-agent.ts` → `AgentRun` (extends `AgentUnderTestOutput`) | `agent-eval/src/core/toolLoopAgentAdapter.ts` |
| `harness/reports.ts` → `NumericStats`, `compare.ts` | `testing/ai-eval/src/report.ts`, `compare.ts` |

**Not ported:** the claim-by-claim grounding verifier (`judge/groundingVerifier.ts`), tried
against the golden set and not adopted, and the simulated-user runner (`core/userAgent.ts`,
`core/runner.ts`).

`.agents/skills/mcp-builder/scripts/evaluation.py` is a generic harness with one
verifiable answer per question; its real transport and tool critique are folded in
here (`EVAL_TRANSPORT=stdio`, `toolFriction`).
