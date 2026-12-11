---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [TaskStartRunningP95, TaskStartStoppedP95, TaskQueueAge]
---
# Task start and task queue age

Status: Draft (OPS-04 M2, #463). Alerts: `TaskStartRunningP95`, `TaskStartStoppedP95` and `TaskQueueAge` (page), in
`infra/observability/alerts/slo-tasks.yaml`.

## What it means

People press "Start task" (or send a message in a session or the project chat) and wait too long for anything to
happen. The gateway times each `sessions:sendMessage` it forwards until the session's first `session:event` comes back to
that browser, and each project chat message (`threads:sendMessage`) until the first event of the project's coordinator
session (`gateway_task_start_seconds{runner_was}`): p95 over 5 s with the runner running, or over 40 s when the connection had
to wake the runner first (counted from the upgrade). `TaskQueueAge` is a task that has waited more than 2 minutes and
still has no event (`gateway_task_start_pending_oldest_seconds`): the runner accepted the message and is not starting
it.

It does not mean the model is slow to answer: the first event is the runner's, before the model's first token.

## Dashboard

The SLO overview and the runners dashboard. In Explore:

- p95 by runner state: `histogram_quantile(0.95, sum by (le, runner_was) (rate(gateway_task_start_seconds_bucket{job="nexgile-platform-api"}[10m])))`.
- The oldest wait per instance: `gateway_task_start_pending_oldest_seconds`.
- Runner side: `runner_sessions_processing`, `runner_event_loop_lag_seconds` and `runner_turns_total` by `instance`.
- Wakes: `histogram_quantile(0.95, sum by (le) (rate(gateway_wake_seconds_bucket[30m])))` ([runner-start.md](runner-start.md)).

## First 5 minutes

1. Only `runner_was="stopped"` slow? Then it is the wake: follow [runner-start.md](runner-start.md).
2. Running runners slow too: is one runner's event loop lagging (`runner_event_loop_lag_seconds` above 1) or busy
   (`runner_sessions_processing`)? Group the slow ones by `instance`.
3. Is the kill switch `cloud.tasks.start` off for some organisations (the runner's `runner_tasks_start_off`)? Refused
   sends answer at once and are not counted; a switch flipping often is.
4. `TaskQueueAge`: find the waiting connection's workspace in the gateway's lines (`gateway_connection_opened` of that
   instance) and read that runner's `sessions:sendMessage` or `threads:sendMessage` handling in its logs
   (`workspace_id`). The gateway's lines carry the connection's `trace_id`: open the trace from there.
5. A runner image or platform-api deploy in the last hour?

## Mitigations

- **One runner stuck**: stop and start its workspace; the turn ledger counts the cut turn, and the person sends again.
- **Many runners slow after a runner image deploy**: roll the runner image back (OPS-03's `cloud-rollback.yml`).
- **Runner hosts overloaded**: stop new starts with `cloud.tasks.start` ([kill-switches.md](kill-switches.md)) until
  capacity is back; say so on the status page.

## When to escalate

- p95 with the runner running over 30 s, or tasks not starting at all: SEV2, page the second person.
- Every organisation affected for 15 minutes: SEV1.
- The cause is in the runner's session handling: call the owner of RUN-08.
