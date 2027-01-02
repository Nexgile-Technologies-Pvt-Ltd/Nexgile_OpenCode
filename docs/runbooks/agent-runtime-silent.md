---
owner: CNS-5
last_reviewed: 2026-12-25
alerts: [AgentRuntimeSilent]
---
# The agent runtime is silent

Alert: `AgentRuntimeSilent` (page), in `infra/observability/alerts/agents.yaml`. It fires ten minutes after the last
number of the agent runtime came, and gives up a day later.

## What it means

The Runtime sends its numbers once a minute ([telemetry.md](../agents/telemetry.md#numbers)). None come any more. Either
no agent works, or they work and nobody sees them. **While it lasts, no other alert about agents can fire.**

Of several programs one sends, and when it ends another goes on within a minute. So the end of one program is not the
reason: it is all of them, or the way to the collector.

## Dashboard

"Nexgile: agents" ends where the numbers end, and this time is the most important thing to know. In Explore:

- `count(last_over_time(nexgile_runs_open[1d]))`: there were numbers in the last day.
- `up` and `otelcol_receiver_accepted_metric_points_total`: does the collector get anything from others?
- Logs: `{service_name="nexgile-agent-runtime"}`: the last lines before the silence. When these have stopped at the same
  moment, look at the standard output of the program, which has all of them.

## First 5 minutes

1. Ask `/health/ready` of the Runtime.
   - No answer: it does not run. Go on with "The program does not run".
   - 503: it names the part that is `down`, mostly the database.
   - 200: agents work. Only the way to the collector is broken, so nothing is urgent for the customers.
2. Look for `receiver_away` in the standard output of the program. Its `code` says why nothing arrives
   ([telemetry.md](../agents/telemetry.md#when-a-receiver-is-away)).
3. Do the numbers of other services still come? If not, the collector is away for all of them:
   [collector-dropping-data.md](collector-dropping-data.md).

## Mitigations

- **The program does not run:** read its last lines. `start_failed` has the reason. An error in the settings names the
  field. Start it again: runs go on where they were, and nothing is done twice.
- **The database does not answer** (`database_does_not_answer`): repair the database first. The program waits for it.
- **`certificate`, `handshake`, `http_401`:** a certificate or a key for the collector has ended. Put the new one at the
  place that the settings name, and start the program again.
- **Somebody took `telemetry.openTelemetry` out of the settings, or closed the last area:** then this is right. Silence
  the alert for a day, or put the setting back.

Nothing is lost for the numbers: what happened is counted from the record, so the counts are right again with the next
ones. Traces wait for up to a week.

## When to escalate

- The Runtime does not start and the reason is not in its log: treat it as an incident
  ([incident-response.md](incident-response.md)). Tell the owners of the areas that their agents stand still.
- It starts and ends again and again: stop trying, keep the log, and go back to the version before.
- Whoever you ask for help needs the log and [the report of `report`](../agents/report.md). The report also works when the
  Runtime does not start, and holds no name and no secret of yours.
