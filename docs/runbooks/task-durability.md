---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [TaskDurabilityBudgetBurnFast, TaskDurabilityBudgetBurnSlow, TaskDurabilityBudgetBurnTicket]
---
# Task durability

Status: Draft (OPS-04 M2, #463). Alerts: `TaskDurabilityBudgetBurnFast`, `TaskDurabilityBudgetBurnSlow` (page) and
`TaskDurabilityBudgetBurnTicket` (ticket), in `infra/observability/alerts/slo-tasks.yaml`.

## What it means

Agent turns are being lost: a runner restarted (a crash, an out-of-memory kill, a host lost) while a turn ran, and no
later turn of that session finished within 24 hours. The runner's turn ledger (`<config>/cloud-turn-ledger.json` on the
workspace volume, `apps/cloud-runner/src/telemetry/turn-ledger.ts`) counts every started turn
(`runner_turns_started_total`) and every lost one (`runner_turns_lost_total`, a day after it was cut). The SLO allows 1%
lost over 30 days. People see a task that stopped halfway with no error and did not resume.

Because a loss is counted a day after the cut, the alert fires a day after the cause. A wave of cuts shows the same day
in `turn_ledger.cut` log lines.

## Dashboard

The SLO overview's task durability panel. In Explore:

- Lost share: `nexgile:task_lost:ratio_rate1h`.
- Cuts today (the losses of tomorrow): Loki `{service_name="nexgile-runner"} | event="turn_ledger.cut"` (field `count`).
- Restarts behind them: `sum(increase(runner_restarts_total{job="nexgile-platform-api"}[1h]))`, the `runner_crashed`
  lines of platform-api, and `runner_oom_kills_total` by `instance`.

## First 5 minutes

1. When were the turns cut? Look for `turn_ledger.cut` lines about 24 hours before the alert.
2. What restarted the runners then: crashes (`runner_crashed` with `exit_code`), memory (`runner_oom_kills_total`),
   a deploy of the runner image, or a runner host going away?
3. One workspace or many? Group the cut lines by `workspace_id`.
4. Is automatic resume working (`runner_auto_resume_total` by `result`)? A resumed session that finishes a later turn
   keeps its cut turn from counting as lost.

## Mitigations

- **A runner image that crashes**: roll it back (OPS-03's `cloud-rollback.yml`).
- **Out of memory**: see [runner-tickets.md](runner-tickets.md#out-of-memory); a larger resource class for the
  workspaces affected.
- **A host lost**: nothing to do for the turns already cut; check that the reconciler moved the workspaces.

## When to escalate

- The fast burn fires: SEV2 (work is being lost), page the second person.
- Losses continue after a rollback: call the owner of RUN-08 (durable work) and RUN-12 (crash reports).
