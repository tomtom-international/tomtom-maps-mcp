# 13. A replaced tool is deprecated before it is retired

- Status: accepted
- Date: 2026-12-09
- Amends: [0010](0010-retired-tool-names-answer.md), [0011](0011-previous-contract-answers.md), [0012](0012-tools-shaped-around-tasks.md)

## Context

Release 1.7.0 replaced nine tools in the release that added their replacements ([ADR 0012](0012-tools-shaped-around-tasks.md)): `tomtom-fuzzy-search`, `tomtom-poi-search`, `tomtom-nearby`, `tomtom-area-search`, `tomtom-ev-search`, `tomtom-search-along-route`, `tomtom-geocode`, `tomtom-routing` and `tomtom-traffic`. The old names went straight to `RETIRED_TOOLS` ([ADR 0010](0010-retired-tool-names-answer.md)), so every call to them got an error from the day 1.7.0 shipped.

The hosted server moves every caller to a new release at once. A caller that names a tool, such as a script, an agent configuration or a client that saved the tool list, had no release in which both the old and the new tools worked. It broke the day the release went out.

Listing the old tools next to their replacements would keep them working, but at a cost. Their schemas add about 37 KB to every `tools/list`, and a model sees two tools for each task and may pick the old one.

## Decision

A tool that another tool replaces goes through three stages before its name stops working:

1. **Deprecated.** The tool stays registered and listed. Its registry row has `deprecated: { replacedBy }`, and its description starts with `deprecationNotice(replacedBy)`: "Deprecated: use `<tool>` instead."
2. **Hidden.** The row adds `hidden: true`. `leaveHiddenToolsUnlisted` (`src/tools/hiddenTools.ts`) leaves the tool out of `tools/list`, so a model no longer sees it. A call that names it still runs it, with its own inputs and result.
3. **Retired**, in a later major release. The row and the tool's code go, and its name moves to `RETIRED_TOOLS` ([ADR 0010](0010-retired-tool-names-answer.md)).

A tool can skip the deprecated stage and start hidden, when listing it would cost more than it saves. The nine tools 1.7.0 replaced start hidden, with their 1.6.16 code frozen under `src/{tools,services,schemas}/deprecated/`, so retiring them deletes those folders whole. `tomtom-reverse-geocode`, which `tomtom-locate-place` replaced after 1.7.1, joins them with its 1.7.1 code.

A tool that can no longer run, because the API behind it is gone or refuses the key, has nothing to keep callable. It goes straight to `RETIRED_TOOLS`.

A deprecated tool keeps its `CONTRACT_CHANGES` entry ([ADR 0011](0011-previous-contract-answers.md)). `answerRetiredTools` reads the full tool list, before `leaveHiddenToolsUnlisted` filters it, so a hidden tool counts as offered and its previous contract is still answered. The answer ends with the tool's deprecation notice.

## Consequences

- **Callers:** a name keeps working after its replacement ships, until a major release retires it.
- **Model context cost:** a deprecated tool costs its schema in every `tools/list`, and a hidden one costs nothing.
- **Tool selection:** a hidden tool doesn't compete with its replacement. The evals measure the listed tools only (`DEFAULT_TOOLS`).
- **MCP apps:** a host finds a tool's app in `tools/list`, so it probably shows a hidden tool's result as text, without the app.
- **Contributors:** replacing a tool adds a `deprecated` field to its row in place of a `RETIRED_TOOLS` entry. Tests that check every registered tool read `tools/list` with the filter turned off, so the hidden tools stay covered.
- **SDK coupling:** `leaveHiddenToolsUnlisted` wraps the SDK's `tools/list` handler, which it reads from the same private handler map as `answerRetiredTools`.
