# Agent Toolkit — sharing datasets between agents

Several `MapAgent`s on one page, each with its own `state`, share datasets on a **dataset board**. Each agent publishes
what it chooses, reads what it names, and wakes only for a write addressed to it or for one of its own event rules.
See [state.md](./state.md) for the `custom` slice the reads land in, [data-tools.md](./data-tools.md) for monitored analyses
and derived datasets that re-run over them, [tools.md](./tools.md) for `createEventRule` / `deriveDatasets` as functions.

Guide: `guides/plugins/agent-toolkit/sharing-datasets.mdx`.

---

## API

```ts
import { createDatasetBoard, joinDatasetBoard, type WakeReason } from '@tomtom-org/maps-sdk-plugin-agent-toolkit';

const board = createDatasetBoard(); // DatasetBoard: in memory, latest version per publication
board.publications;                 // readonly Publication[]
board.get(id);                      // Publication | undefined
board.publish({ id, label, owner, data, description?, chart?, audience?, notify?, timestamp? }); // → Publication; throws for another owner's id
board.remove(id, owner);            // → false for an unknown id; throws for another owner's id
board.events.on('publication', (publication) => …);           // every write
board.events.on('publication-removed', ({ id, owner }) => …);

const member = joinDatasetBoard(board, agent.state, {         // BoardMemberOptions
    id: 'judge',
    reads: ['findings_*', 'shortlist'],                        // exact id, or a prefix ending in a single '*'
    publishes: [{ id: 'scorecard', from: 'ranked' }, { id: 'verdict', audience: ['redTeam'] }, { id: 'note_*' }],
    onWake: (reasons: readonly WakeReason[]) => …,
    batchMs: 100,                                              // default
});
await member.ready;                       // the publications on the board at join are mirrored
member.publish('verdict', data, { notify: ['redTeam'], label: 'Verdict', description: '…' }); // → Publication
member.follow('scorecard', datasetId, { label?, description? }); // bind a declared publication to a dataset named later
member.publish('note_site_4', data);      // any id a declared prefix covers
member.remove('note_site_4');             // → boolean; also stops following
member.canRead(publication);
member.stop();                            // publish / follow / remove throw afterwards
```

`Publication = { id, label, description?, owner, audience: 'all' | readonly string[], version, updatedAt, data, chart?, notify }`,
frozen (the board copies `audience` and `notify`; `data` is shared by reference).
`BoardPublicationSpec = { id, label?, description?, audience?, from? }`; `id` may be a prefix ending in `*` (no `label`,
`description` or `from`). `BoardMemberPublishOptions = { notify?, timestamp?, label?, description? }`. Default
`audience` is `'all'`, default `notify` is `[]`.

## Reading

- A member reads a publication when another member owns it, the audience is `'all'` or names the member, and one of
  its `reads` matches.
- It lands in the member's `state.custom` under the publication's id, with `timestamp: updatedAt` and
  `producedFrom: { kind: 'board', owner, description? }` (the latest version's), by reference (no copy). `recallState`
  shows that `source` to the model: who publishes it, what it holds, and that it updates on its own. Every tool, event
  rule, monitored analysis and monitored derived dataset over it re-runs on each version, with
  no model call.
- Losing access (audience change) or the owner's `remove` removes the member's copy.
- A member that already has a `custom` dataset with that id keeps its own and warns once; it doesn't read it.
- The copy keeps the label of the first version it read (`upsertDataset` keeps labels on replace).
- A copy the member's state drops (`resetState`, a removal) comes back from the board at once.
- A member whose `custom` slice is in `single` dataset mode reads nothing, removes the copies it holds, and warns once.
  Switching back to `multiple` reads the board again.

## Publishing

- `from: datasetId` — the publication follows a dataset in any dataset slice. Each change publishes a version; an
  unchanged write (same JSON) publishes nothing, so chains settle. A missing dataset removes the publication. An id
  another owner already publishes warns once and publishes nothing, rather than throwing into the member's own write.
- Derive into a fixed id with the `deriveDatasets` function's `datasetId` plus `persist: 'monitor'`, and name that id in
  `from`. For a dataset the model derived (runtime id such as `custom-3`), declare the spec without `from` and call
  `member.follow(publicationId, datasetId)`, e.g. from a custom tool. Re-following replaces the previous dataset.
- `member.publish(id, data, { notify?, timestamp?, label?, description? })` — one-off writes, for publications without
  `from`. `label` and `description` beat the spec's; the label defaults to the id.
- Ids chosen at runtime (a name the model picks): declare a prefix, `publishes: [{ id: 'route_*' }]`, or `'*'` for any
  id. `publish` / `follow` / `remove` then take any id it matches; an exact spec wins over a prefix, the first prefix
  over later ones. A prefix carries `audience` only; labels and descriptions come from `publish` / `follow`, a followed label otherwise
  from its dataset. An id another
  owner publishes stays theirs (`publish` / `remove` throw). No id with a `*` is ever published.
- `member.remove(id)` — stop following and take the publication off the board.
- `description` — what each feature and property means, for the readers' models: from the spec, overridden per
  `publish` / `follow` call. Each version carries its own; one published without it has none. A re-`follow` without
  options drops the label and description the last `follow` named.
- Throws: an undeclared id, `publish` on a followed id, a duplicate spec id, an empty read or publication id, a `*`
  not at the end, or a prefix spec with `label` / `description` / `from` (`RangeError`).

## Waking

`WakeReason` is one of two:

- `{ kind: 'notified', publication }` — a write naming the member in `notify`, from a publication it holds a copy of
  (not one it refused, e.g. in `single` mode).
- `{ kind: 'rule', event }` — one of the member's own event rules opened (`event.kind === 'opened'`; `resolved` doesn't
  wake).

Every other write updates the copy silently, and followed publications notify no one. To wake on a condition over a
publication, create an event rule over it (`createEventRule` with `customDatasetIDs: [publicationId]`). Reasons within
`batchMs` of the first reach `onWake` in one call (a fixed window, not a debounce). `onWake` doesn't queue turns: run them through a shared `createTurnQueue`
(`onWake: (reasons) => turns.run(() => wake(reasons))`), see `agent-toolkit.md` § Sharing a model between agents.

## Analyses

- A monitored analysis (`persist: 'monitor'`) over a read publication re-runs on each version, deterministically.
- The member's own event rule over a kept analysis's dataset (`customDatasetIDs: [name]`) wakes it when the rule opens.
- A kept analysis is a custom dataset of rows, so its owner publishes it like any other dataset, with a `publishes`
  spec's `from: name`. The publication carries the chart kept beside it as `chart`, and each reader's copy keeps it.

## Gotchas

- Keep chains acyclic: a chain whose data keeps changing republishes forever.
- One owner per publication id; the board has no history and no persistence.
- `stop()` unsubscribes, drops pending wake reasons and makes `publish` / `follow` / `remove` throw, but leaves the member's
  mirrored datasets in its state and its publications on the board.
