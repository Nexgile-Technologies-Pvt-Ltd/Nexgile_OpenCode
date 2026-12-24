# Workflows

A workflow is a `task.yaml` in the workspace's `tasks/<id>/` folder: a graph of steps the
Conductor runs as child sessions. The same file is a task on the Board; the **Workflows** view
(sidebar → More → Workflows) lists every workflow and its runs, shows a run's step tree and has
**Pause**, **Resume** and **Stop**, **Approve** / **Reject** for approval steps, and the bundled
recipes ("Use recipe").

Start a run from any chat (or an automation prompt):

```
/workflow-run <workflow-id> key="value" other='two words' count=3
```

Params are checked against the workflow's `params`: unknown names, missing params without a
`default`, and values that do not fit the declared `type` (`number`, `boolean`, `enum`, `json`)
are reported back and nothing starts. The "Use workflows" switch (Settings → Workspace) turns
the view, the command and starting runs off.

## task.yaml

```yaml
id: review-and-fix            # lowercase slug = folder name
title: Review and fix
goal: One line on what the workflow is for.
params:
  - name: files
    description: paths, separated by commas   # shown at the field of the run form
    type: text                # string | number | boolean | enum | json | text
  - name: focus
    default: correctness
max_parallel: 4               # sessions at once (default 4)
nodes:
  - id: review
    title: Review each file
    kind: map
    for_each: ${params.files}
    prompt: Review ${item} for ${params.focus}.
  - id: report
    kind: aggregate
    aggregate: synthesize
    depends_on: [review]
```

References: `${params.<name>}`, `${nodes.<id>.output}` (a step's reply) and
`${nodes.<id>.output.<field>}` (structured fields: route `chosen`, map/aggregate `items`, loop
`iterations` / `exhausted`). A reference also makes the step wait for that node. Replies of
`depends_on` steps that the prompt does not reference are prepended to the prompt.

## Step kinds and control flow

| Field / kind | What the Conductor does |
|---|---|
| `kind: session` (default) | One child session with `prompt`. |
| `when: <expr>` | Guard on any step: false → the step is `skipped`. |
| `trigger:` | `all_success` (default; a skipped dependency skips the step), `none_failed_min_one_success` (use for a join after a route), `one_success`, `all_done`. A failed dependency keeps an `all_success` step from running and the run fails. |
| `kind: route` + `routes: [{when, to}]`, `default` | No session. The first branch whose `when` holds picks its `to` step(s), else `default`; every other target is skipped (and what depends only on it). |
| `loop: {until, max, carry?, else?}` | Re-runs the step in a fresh session per iteration until `until` is true for the reply (`output`, `iteration`) or `max` (≤ 50) ran. `carry` is prepended to the next prompt with `${previous}` and `${iteration}`. Out of iterations: with `else: <step>` that step runs and the other dependents are skipped; without, the step fails. |
| `kind: approval` (or `approval: true` on a session step) | The run waits (step `waiting`) until someone clicks Approve or Reject in the Workflows view. Reject fails the step (`on_reject: skip` skips it). Survives an app restart. |
| `kind: map` + `for_each` | One session per item (`${item}`, `${index}` in the prompt), at most `max_parallel` at once. `for_each` is an array param, a JSON array, or text with one item per line (or comma-separated on one line). Output: every item reply; a failed item fails the step. |
| `timeout: <seconds>` | On a session step (map: per item; loop: per iteration): one attempt may run this long. Past it the step's turn is stopped and the step fails with "timed out: still running after …", or runs again within `retry: {limit: N}`. If it was waiting for someone to answer a permission prompt, the reason says so. Without `timeout` the stall check below applies. |
| `kind: aggregate` + `aggregate:` | Combines its dependencies' replies (a map contributes each item): `concat`, `vote` (most common `ANSWER: x` line or reply), `majority` (more than half must agree, else fail), `filter` (keeps inputs where `keep: <expr>` over `output` is true; default non-empty), `synthesize` (a session merges them). |

## Expressions

`when`, `routes[].when`, `loop.until` and `keep` are Filtrex expressions: `==`, `!=`, `<`, `>`,
`and`, `or`, `not`, `~=` (regex), `if … then … else …`, `true`/`false`. `${…}` references become
values (replies are trimmed; numeric text is a number); inside a `"…"` string they are spliced as
text. Variables: `output`, `iteration`, `item`, `index`, `params.<name>`. Functions:
`contains(text, part)` and `matches(text, regex)` (case-insensitive), `startsWith`, `endsWith`,
`lower`, `upper`, `trim`, `len`, `number`, `lines`.

Quote expressions that contain `: ` in YAML: `until: 'contains(output, "TESTS: PASS")'`.

## Runs

Each run writes `tasks/<id>/runs/<runId>/run-log.jsonl` (append-only events: steps scheduled,
finished, skipped, routed, approvals, map items, loop iterations, pause/resume/stop) and the step
replies under `nodes/`. Pause stops new steps from starting (running ones finish); Resume
continues, also after a restart. A run checks its result with the workflow's orchestrator session
only when the spec has `acceptance_criteria`.

A step without a `timeout` whose session shows no progress at all (no text, thinking, tool call or
status) for 15 minutes is treated as stalled: its turn is stopped and the step fails with "stalled:
no progress for 15 min" (or, when it sat on an unanswered permission prompt, "stalled: waited 15 min
for someone to answer a permission prompt"), or runs again when it has a `retry` budget. Terminal commands are stopped well before
that (Settings → AI → Terminal commands, at most 10 minutes). A step you stopped yourself to steer
it is never timed out. Spec tasks (**Run Task** / **Run all Tasks**) run the same way: a stalled
task goes back to "to do" and the spec page says which task failed and why.
