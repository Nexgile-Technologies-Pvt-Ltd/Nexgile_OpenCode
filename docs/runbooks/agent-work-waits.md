---
owner: OBS-4
last_reviewed: 2026-12-28
alerts: [AgentApprovalWaits, AgentQueueLong]
---
# Work of agents waits

Alerts: `AgentApprovalWaits` and `AgentQueueLong` (both tickets), in `infra/observability/alerts/agents.yaml`. The alerts
`approval_waits` and `queue_long` of the Runtime itself say the same with the same numbers
([docs/agents/alerts.md](../agents/alerts.md)).

## What it means

Nothing is broken, and work stands still:

- `AgentApprovalWaits`: a run needs the yes or no of a person, and has been waiting for it for more than a day. An approval
  has an end. When nobody decides until then, that is never a yes: the step ends as the package says.
- `AgentQueueLong`: 100 runs or more have been waiting for their turn for 15 minutes. More come than the Runtime works on at
  the same time.

## Dashboard

"Nexgile: agents", the row "How things stand". In Explore:

- `max by (nexgile_area) (nexgile_approvals_waiting)`: how many wait, and in which area.
- `sum by (nexgile_state) (nexgile_runs_open{nexgile_area="<area>"})`: many `queued` and few `running` is something else
  than many of both.

## First 5 minutes

1. An approval: open the area in the Console. The list of runs has a filter for those that wait for a person, and each one
   names the group that has to decide.
2. Is somebody of this group there? An administrator sees under **People and keys** who has the role. An empty group is the
   most common cause, after a holiday or when somebody has left.
3. Many approvals of the same group at once: does a new release ask where the old one did not?

## Mitigations

- **Nobody of the group is there:** an administrator gives the role to somebody else for these days. When the package
  names somebody who stands in, an approver gives it to them in the inbox.
- **They did not get an email:** look under **Problems** for one that could not be sent.
- Never decide in place of the group because it is urgent. Who decides is a rule of the package.

### Many runs wait for their turn

1. Do any work? `running` at 0 means that the engine stands still. Ask `/health/ready` of each program of the Runtime, and
   read [engine.md](../agents/engine.md).
2. Runs work, and slowly: does a model or a business system take long? The runs of the last hour in the Console say which
   step takes the time.
3. Everything works as it should, and more comes than before: start another program of the Runtime
   ([sizing.md](../agents/sizing.md)). It takes its part of the queue at once.
4. A program that sends the same event again and again fills the queue: take its key away, and cancel its runs together.

## When to escalate

- The end of an approval is near and nobody of the group can be reached: tell the owner of the package.
- The queue grows for an hour although two programs work: open an issue with the numbers of `running` and `queued`.
