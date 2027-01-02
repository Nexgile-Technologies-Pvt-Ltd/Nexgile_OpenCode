# Usage, plans and quotas

PLT-11 measures what each organisation uses, gives every organisation a plan with limits, and enforces those limits
where work is created or started. The code is `apps/platform-api/src/modules/usage/`; the tables are migration
`0021_usage.sql`; the routes are `packages/platform-client/src/schemas/usage.ts`. Billing (PLT-16) reads the same
meters; nothing here charges anyone. What an organisation and its people may spend in money, whoever pays the model, is in
[budgets in money](budgets.md); what one person used of it, for themself, is
[there too](budgets.md#what-a-person-used). What came of it (pull requests of agents beside those of people) is on the page
[Benefit](benefit.md).

## Meters

Every quantity is a whole number in the meter's unit. A **counter** adds up, and a period's use is the sum of its days.
A **gauge** is measured once a day, and a period's use is its latest day, never a sum.

The AI meters hold every request an agent makes to a model: the turns of a chat, and the requests beside them, such as a
chat's title, `call_llm` or a prompt hook. Those often go to the connection's small model and are counted under it. The summary that
takes the place of the older part of a long chat counts with the turn that goes on with it.

| Meter | Unit | Kind | Rolled up by | Recorded by | Most per event |
| --- | --- | --- | --- | --- | --- |
| `runner.seconds` | seconds | counter | `resourceClass`, `workspaceId`, `threadMachineId` | `usage.runner_seconds`, hourly | 3600 |
| `ai.tokens.input`, `.output`, `.cache_read`, `.cache_creation` | tokens | counter | `model`, `connectionKind`, `workspaceId`, `userId` | PLT-15's `usage.ai_tokens` runner events | 1,000,000,000 (an event is a whole turn, with every request in it) |
| `ai.cost_estimate_microusd` | millionths of a US dollar | counter | as the tokens | the same events' `costUsd`; nothing for a model without a price, and `usage.summary` names those in `withoutPrice` | 1,000,000,000 |
| `specs.agent_jobs` | jobs | counter | `projectId`, `userId` | SAG-01 | 1000 |
| `specs.agent_chat_turns` | turns | counter | `projectId`, `userId` | SAG-09 | 1000 |
| `studio.assistant_answers` | turns | counter | `projectId`, `userId` | STU-3 | 1000 |
| `storage.bytes` | bytes | gauge | `class` | PLT-17's daily `storage.usage` (counted classes only) | 10^15 |
| `members` | people | gauge | none | `usage.members`, daily | 1,000,000 |

### Recording

`usage.recorder.record(tx, input)` stores one measured fact in the producer's organisation transaction:

- **Idempotency.** It runs `insert … on conflict (org_id, idempotency_key) do nothing`. A retried producer counts
  once: a runner event sent twice, a job run again for the same hour, or the members gauge measured twice in a day.
  The keys are `runner-event:<event id>:<meter>`, `runner:<instance>:<hour>`, `storage:<day>:<class>` and
  `members:<day>`.
- **Rollups.** Only a new row adds its quantity to `usage_daily`, in the same transaction. It is added under the total
  (`dimension_key = ''`) and under `<name>=<value>` for each rollup dimension the event has. A value is kept as
  well-formed text: runs of control characters become one space and it is cut to 200 code points. Commas, quotes,
  `=`, RTL text and emoji stay.
- **Slots.** Each insert adds to one of 16 slots of the key, chosen at random, so that concurrent writers of one
  organisation rarely wait for the same row. Readers sum the slots.
- **Refusals.** A value over the meter's cap, a fraction, a negative number or an unknown meter is refused. Nothing is
  stored, the `warn` line `usage_event_rejected` is logged and `usage_events_rejected_total{meter,reason}` counts it.
  A bug in a producer must not stop an organisation's work.
- **Organisation.** It is always the transaction's. For a runner, that is the organisation and workspace of its
  credential (PLT-15), never ids in the event's body.

Measured on PostgreSQL 16 in Docker: 1,000 events a second for one organisation for 60 s, with 8 writers, gave p50
4.9 ms and p95 9.4 ms per record (`test/usage-record.integration.ts`).

### Runner seconds

Every hour, `usage.runner_seconds` counts the last 6 closed UTC hours of every runner instance, so a worker that was
down catches up. An instance counts from `started_at` to `stopped_at`. When its heartbeat is more than 3 minutes old,
it counts to the last heartbeat plus 60 s instead. One event per instance and hour holds the seconds inside that hour.
`usage_runner_seconds_last_hour_timestamp` is the start of the newest hour counted.

For quotas, the open part also counts: the current hour, plus the previous one if the job has not counted it yet. A
workspace running now cannot slip past a monthly limit while it waits for the job.

### The machines of threads

The time of a thread's machine ([MCH-1](workspaces-and-runners.md#a-machine-for-a-thread)) is recorded as time of its workspace, so totals, the plan's limit,
the invoice and the split by workspace have it, and once more under `threadMachineId=<machine>`. `usage.threads` answers with the 100 machines that ran
longest in the period: workspace, who started it, size, seconds up to now and cost, how many `more` there are, and the `total` of all of them. It says
nothing about what a thread is for: that is told in its workspace, to the people of the workspace. The cost is the seconds at the price of
`RUNNER_HOUR_PRICES_USD`, and `null` without one; it is not a line of the invoice.

### Docker in workspaces

[Docker in a workspace](docker-in-a-workspace.md) runs on the workspace's own machine and in its time, so it costs nothing beside that and is no meter. For
people who want to know what takes a workspace's memory and disk, `usage.containers` answers with the 100 workspaces whose Docker ran longest in the period:
for how long, the most memory and disk that it took at once, and how many system packages were added with what they take. The runners tell it
(`containers.used`), at least every 10 minutes while Docker runs; `workspace_container_days` keeps it by the day (UTC). The machines of a workspace's threads
count to the workspace.

### Reconciliation and retention

- **`usage.reconcile`** (daily) recomputes the `usage_daily` rows of the last 3 days from `usage_events`, one query
  over each event's `rollup_keys`. It corrects every difference: a changed total, a missing row, a row no event
  explains. Each correction is counted in `usage_rollup_drift_total{meter}` and logged at `warn` as
  `usage_rollup_drift`, with the organisation, meter, day and both values.
- **`usage.retention`** (daily) deletes, in batches of 5000:
  - `usage_events` after 400 days;
  - `usage_daily` and `workspace_container_days` after 25 months;
  - `quota_notices` after 13 months.

## Plans

A plan is a row of the global `plans` table: an id (`^[a-z0-9-]{1,40}$`), a name, `limits` and `features`. The app role
can only read it; `scripts/plans.ts` writes it through the system role. An organisation's plan and its overrides are its
`org_plans` row. Organisations without a row are on `default`, and the row is created the first time a limit is
checked.

| Limit key | Counts | `default` |
| --- | --- | --- |
| `members.max` | members plus open, unexpired invitations (PLT-04) | `PLATFORM_DEFAULT_MAX_MEMBERS` (50) |
| `guests.max` | guests, plus addresses with an open invitation as one (SGN-2, [../specs/guests.md](../specs/guests.md)); they are not counted as members | 100 |
| `workspaces.max` | workspaces not deleted, those of the projects' agents included | `PLATFORM_DEFAULT_MAX_WORKSPACES` (20) |
| `runners.running.max` | workspaces desired running | `PLATFORM_DEFAULT_MAX_RUNNING` (3) |
| `runner.resource_classes` | allowed classes (`["small", "medium"]`); null: all | null |
| `runner.seconds.monthly` | `runner.seconds` this period, the open part included | null |
| `ai.cost_estimate_microusd.monthly` | `ai.cost_estimate_microusd` with `connectionKind=platform` (bring-your-own-key use is never limited) | null |
| `specs.agent_jobs.daily` | `specs.agent_jobs` today (UTC) | null |
| `storage.bytes.max` | bytes of counted objects (PLT-17) | `PLATFORM_DEFAULT_STORAGE_BYTES_MAX` (10 GiB) |
| `api_tokens.service.max` | active service tokens (PLT-14) | 50 |
| `code_index.repositories.max` | repositories whose code index lies on the platform (WIS-1, [code-index-on-the-platform.md](code-index-on-the-platform.md)); null: every connected one | null |
| `quota.grace_percent` | how far past 100% a monthly limit may go before running workspaces stop | 10 |

- **Effective limits.** These are the plan's limits with the organisation's overrides on top; null means no limit. On
  `default`, the four deployment settings in the table win over the seeded row, so an operator keeps changing them as
  before.
- **Periods.** A period runs monthly from `period_anchor_day` (1 to 28, UTC). Billing (PLT-16) sets it from the
  subscription's period start (days 29 to 31 become 28).
- **Plans changed by billing.** With a billing provider (PLT-16, [billing.md](billing.md)), a paid subscription puts
  the organisation on the plan whose `features.billing.priceRef` is its price, with `assigned_by = 'billing:<provider>'`
  and its overrides kept. A cancelled subscription, or a failed payment past its grace, moves it back to `default`, but
  only while it is still on that plan: a plan an operator assigned since stays. Either way it is audited
  `plan.assigned`, like an operator's change.
- **Lower limits.** A limit below what is already used deletes nothing and stops nothing. It refuses what comes next.

## Enforcement

`quotas.check(tx, limitKey, { adding })` returns `{ allowed, limit, used, remaining, resetsAt }`. It locks the
organisation's `org_plans` row (`for update`), so two requests cannot both take the last unit, and it reads current use
in the same transaction.

| Where | Limits |
| --- | --- |
| Workspace create (PLT-07) | `workspaces.max`, then the start's limits (a new workspace starts right away) |
| Workspace start and every wake (PLT-07, PLT-08) | `runners.running.max` (the workspace itself not counted), `runner.resource_classes`, `runner.seconds.monthly` below 100% |
| Invite, resend and accept (PLT-04's seats hook) | `members.max` |
| Inviting a guest, and sending an invitation again (SGN-2) | `guests.max` |
| Upload before signing (PLT-17's `StorageQuotaPolicy`) | `storage.bytes.max`, adding the declared size |
| Service token create (PLT-14) | `api_tokens.service.max`, wired when PLT-14 lands |
| Which repositories have a code index on the platform (WIS-1) | `code_index.repositories.max`: nothing is refused, the others say that the plan has no room for them |
| Agent job dispatch (SAG-01) | `specs.agent_jobs.daily`, `ai.cost_estimate_microusd.monthly`, wired by SAG-01 |

A refusal is 402 `quota_exceeded` with `details: { limitKey, limit, used, resetsAt }`. `resetsAt` is the end of the
period for a monthly or daily limit, otherwise null.

The one exception is the seat refusal. PLT-04 answers it with its own `details.limit: 'members'`, which the web's
invite page reads.

Every refusal does the following:
- adds to `quota_refusals_total{limit}`;
- logs `quota_refused` at `info`, with the organisation, `limit_name`, `used` and `limit`;
- writes the audit row `quota.exceeded` (`limit_name`, `limit`, `used`), at most once per organisation, limit and
  clock hour. The row is written outside the refused request's transaction, so the rollback does not take it.

## Warnings and stops

After every platform AI-cost event and every 5 minutes (`usage.quota_check`), the monthly limits of each organisation
that has one are compared with use:

- **80% and 100%.** The `quota.warning` notification (PLT-12, category billing) goes to owners and admins once per
  period, limit and threshold. A `quota_notices` row makes sure two instances crossing at once send one. Use that
  passes several at once, after a limit was lowered, is told once, with the last of them. From 100%, no workspace
  starts or wakes.
- **100% plus `quota.grace_percent`.** A final notice, in the app and by email, says when running workspaces will stop: 10 minutes later, so a
  running turn can finish. When the 10 minutes are over, `usage.quota_check` checks again and stops every running
  workspace of the organisation with reason `quota` (PLT-07). Each stop logs `quota_stop` (organisation,
  `limit_name`, workspace ids) and adds to `quota_stops_total`.
- **Calling a stop off.** A limit raised in the meantime, or use falling back under the grace, calls the stop off.
  When use passes the grace again later, also after a stop that was carried out, the notice comes again and the stop
  follows 10 minutes later.
- **Nothing is deleted** because of a quota.

**`PLATFORM_QUOTA_STOPS=off`** keeps the warnings and the start refusals but never stops a running workspace. A due
stop then logs `quota_stop_skipped`. Use it when a metering bug stops people's work. It applies at the next process
start; no deploy is needed.

## Routes

| Route | Who | Answer |
| --- | --- | --- |
| `GET /api/v1/orgs/:orgId/usage/summary?period=current\|previous` | owners and admins (`usage.read`); token scope `usage:read` | `{ period: { start, end }, plan: { id, name }, meters: [{ meter, unit, used, limitKey, limit, percent }] }` |
| `GET /api/v1/orgs/:orgId/usage/daily?meter&from&to&groupBy` | `usage.read` | `{ series: [{ key, points: [{ day, quantity }] }] }`; `key` is `total` or the dimension's value |
| `GET /api/v1/orgs/:orgId/usage/threads?period=current\|previous` | `usage.read` | `{ items: [{ machineId, workspaceId, workspaceName, startedBy, resourceClass, seconds, costMicroUsd, … }], more, total }` ([the machines of threads](#the-machines-of-threads)) |
| `GET /api/v1/orgs/:orgId/usage/export?from&to` | `usage.read` | CSV `day,meter,dimension,quantity`; with `&separator=semicolon` for a spreadsheet of a region that writes 4,5 |
| `GET /api/v1/orgs/:orgId/plan` | every member (`org.read`), so people understand a refusal | `{ plan: { id, name }, limits, periodEnd }` |

- **Ranges.** `from` and `to` are UTC days, both included, at most 400 days apart. A longer range, `to` before `from`,
  a datetime or an unknown field answers 400 `validation_failed`.
- **`groupBy`.** It takes `workspace`, `user`, `resourceClass`, `model`, `connectionKind`, `class` or `project`.
  Breakdowns per person are visible only through `usage.read`.
  **Settings, Usage and plan** offers the splits that the chosen meter is recorded by: runner time by workspace and
  size, the AI meters by workspace, member and model, the agent's jobs and chat turns by member and project.
  The answer holds only what was recorded with that detail. **Settings, Usage and plan** also shows what is in the day's
  total and in no group ("Nobody by name" for tokens of an answer in Specs, of an automation or of other automatic
  work), so the rows add up, and it names the workspace of a project's agent with its project. Runner time, storage and
  members are never counted for one person, so no split by member is offered for them. A workspace or project that was
  deleted and a member who left read "Deleted workspace", "Deleted project" and "Former member", with the end of their id.
- **`used` and `percent`.** A counter's `used` is the period's recorded sum, and its `percent` counts as `quotas.check`
  does. The runner time of the current period has the part that is not recorded yet in both. A gauge's `used` is its value now in the current period (the same
  count its limit uses), and the period's latest recorded day for `previous`. `percent` is for the current period only.
- **Reads.** The summary reads `usage_daily` only. With 2 million events for one organisation, it answered at p50
  about 11 ms and p95 about 20 ms (`test/usage-api.integration.ts`).
- **Export.** The export streams pages of 5000 rows, and its cells go through `csvCell`. With `separator`, which the page takes from the
  language of the browser, it is a file [for a spreadsheet](../specs/work-item-views.md#a-table-in-your-spreadsheet) of that region. It is audited
  `usage.exported` (`from`, `to`).
- **Rate limits:**
  - summary and plan: 60 a minute per person;
  - daily: 30 a minute per person;
  - export: 10 an hour per organisation, shared by its people.

## Operator scripts

Run them from `apps/platform-api`. Against the local stack, put `--env-file=../../infra/.env.local` before the script
path. Both exit 0 when done, 1 when something refused it, and 2 for a usage mistake.

```bash
bun scripts/plans.ts list
```

```bash
bun scripts/plans.ts upsert --file test/fixtures/plans/dev-plans.json
```

```bash
bun scripts/plans.ts assign --org acme-dev --plan team-test --override workspaces.max=5 --operator manual
```

```bash
bun scripts/usage.ts runner-seconds --hour 2026-11-30T10:00:00Z
```

```bash
bun scripts/usage.ts reconcile --days 3
```

- **`upsert`** inserts or updates by id and never deletes. A plans file is a JSON array of
  `{ id, name, limits, features }`. Every feature is a boolean except `billing` (PLT-16):
  `{ priceRef, displayPrice?: { amountMinor, currency, interval: 'month' | 'year' }, meteredMeters? }`. These stop the
  command and name the problem, and nothing is written (exit 1):
  - an unknown limit key, a value of the wrong type or an unknown resource class;
  - a duplicate id, or one `priceRef` on two plans;
  - a non-boolean feature, or an unknown field in `billing`.
  After a rollback to a release before PLT-16, do not run its older `plans.ts upsert` with a file that has `billing`.
- **`assign`** puts the organisation on the plan with these overrides. Values are JSON: `5`, `null`, `["small"]`, and
  overrides not given are removed. It is audited `plan.assigned`, or `plan.overrides_changed` when only overrides
  change, with the operator's name. An identical assignment writes nothing.
- **`test/fixtures/plans/dev-plans.json`** holds `team-test`, with the fake provider's price `fake_price_team_test`
  shown as 20.00 USD a month, and `sso-test` (PLT-18): `team-test`'s limits with `"features": { "sso": true }` and no
  price, for single sign-on ([single-sign-on.md](single-sign-on.md)). Its values are for tests, not prices or a product
  decision.
- **`runner-seconds`** takes a closed, whole UTC hour.
- **`reconcile`** takes 1 to 400 days.

## Operations

**Jobs:**
- `usage.runner_seconds`: hourly;
- `usage.members`, `usage.reconcile` and `usage.retention`: daily;
- `usage.quota_check`: every 5 minutes.

They work across organisations through the system tasks `usage.meter` (and `retention.sweep` for retention), listed in
`apps/platform-api/src/SYSTEM_DB_USES.md`.

**Metrics:**
- `usage_events_recorded_total{meter,source}`;
- `usage_events_duplicate_total{meter}`;
- `usage_events_rejected_total{meter,reason}`;
- `quota_refusals_total{limit}`;
- `quota_stops_total`;
- `usage_rollup_drift_total{meter}`;
- `usage_runner_seconds_last_hour_timestamp`.

**Suggested alerts (OPS-04):**
- `usage_runner_seconds_last_hour_timestamp` more than 2 hours behind: ticket;
- `usage_rollup_drift_total` increasing on two days in a row: ticket;
- `quota_stops_total` above 5 in an hour across all organisations: page. This is likely a metering bug; set
  `PLATFORM_QUOTA_STOPS=off` first.

**"Why was my workspace stopped?"** Look for the organisation's `quota.exceeded` audit row and its `quota_stop` log
line, then check `GET …/usage/summary`. The workspace's `desired_reason` is `quota`.
