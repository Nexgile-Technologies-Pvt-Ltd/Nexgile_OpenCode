---
owner: CNS-5
last_reviewed: 2026-12-25
alerts: [AgentTelemetryWaiting]
---
# A system does not take what the agent runtime sends

Alert: `AgentTelemetryWaiting` (ticket), in `infra/observability/alerts/agents.yaml`. What is sent to whom is in
[docs/agents/telemetry.md](../agents/telemetry.md).

## What it means

The agent runtime sends the record of its runs to a system of the security team, and traces and numbers to a collector.
One of these receivers has not taken anything for more than 15 minutes. The events wait in the database of the Runtime.

Agents go on as before, and nothing is lost: the record waits for as long as it takes, and traces for a week. Until then
the security team does not see what agents do.

When the collector itself is away, this alert cannot come, because the numbers go the same way. Then
[AgentRuntimeSilent](agent-runtime-silent.md) comes.

## Dashboard

"Nexgile: agents", the row "Your own systems". In Explore:

- `max by (nexgile_receiver) (nexgile_telemetry_waiting)`: how many events wait. `record` is the stream of the record,
  `traces` the traces.
- Logs: `{service_name="nexgile-agent-runtime"} |= "receiver"`: `receiver_away` has the `code`, once at the start and then
  once an hour.

## First 5 minutes

1. Read the `code` of `receiver_away`. The table in
   [telemetry.md](../agents/telemetry.md#when-a-receiver-is-away) says what each one means.
2. No `receiver_away`, but the number goes up: the receiver takes too little at a time. Compare
   `nexgile_telemetry_waiting` over an hour: does it go down?
3. Is the disk of the Runtime's database large enough for what waits? A run with 100 events needs some hundred kilobytes.

## Mitigations

- **`connection`, `timeout`, `http_503`:** the receiver has to come back. The Runtime tries at least once a minute and
  then sends all that waits, in order.
- **`certificate`, `handshake`, `http_401`:** renew the certificate or the key at the place that the settings name, and
  start the Runtime again.
- **`file_enospc`, `file_eacces`:** make room on the disk of the file, or give the program the right to write there.
- **The receiver is gone for good:** take it out of the settings. What waited for it is then deleted. The record in the
  Runtime itself stays complete, and can be exported for each run.

An event can come twice after a break. The receiver knows it by its `digest`.

## When to escalate

- The record does not arrive for more than a day: tell the security team. They may have a duty to look at it in time.
- The database fills up: treat it as an incident ([incident-response.md](incident-response.md)).
