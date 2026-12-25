---
owner: CNS-5
last_reviewed: 2026-12-25
alerts: [AgentWatchStopped, AgentScheduleLate]
---
# The watch of the agent runtime stands still

Alerts: `AgentWatchStopped` and `AgentScheduleLate` (both tickets), in `infra/observability/alerts/agents.yaml`.

## What it means

The Runtime does some things by the clock, without anybody asking. One of them did not happen:

- `AgentWatchStopped`: once an hour the Runtime looks whether the tools of the connected systems are still those that
  their owners approved ([mcp.md](../agents/mcp.md#when-a-tool-changes)). For three hours nobody looked. A tool that is
  called is compared before the call all the same, so a changed tool is still refused. But nobody hears of the change
  early, and nobody can confirm it early.
- `AgentScheduleLate`: a run that should start at a set time did not start for more than 15 minutes.

A system that does not answer at the look is something else: that is the problem `tools.no_look` in its area, and the log
line `tools_not_looked_at`. This alert says that the look itself was not made.

## Dashboard

"Nexgile: agents", the panel "The watch". In Explore:

- `max by (nexgile_area) (nexgile_watch_last_look_age_seconds)`: goes up to an hour and back to 0, again and again. A
  line that only goes up is a watch that stands still.
- `max by (nexgile_area) (nexgile_schedules_late_seconds)`: 0 when all is well.
- Logs: `{service_name="nexgile-agent-runtime"} |= "part"`: `part_is_down` and `part_failed_to_start` name what does not run.

## First 5 minutes

1. Ask `/health/ready` of each program of the Runtime. It names a part that is `down`.
2. Every program of the Runtime can do this work, and one of them does it. So one that has ended is not the reason. Read
   the lines `part_started` of the last start: does the part that is missing stand there?
3. Both alerts at once, or runs that stand in `queued`: the work of the engine stands still
   ([engine.md](../agents/engine.md)). One alert alone: only this part.
4. One area or all of them? One area alone can be a connection that its settings name no longer.

## Mitigations

- **A part is down, or did not start:** start the program again. Runs go on where they were. What is late begins at once,
  and only once, however often it was missed. A package can say that it never starts late (`when_missed: never`).
- **A connection was taken away and a package still needs it:** give it back in the settings, or retire the release.

### A schedule is late

Look first whether the run is there and only waits, in the list of runs of the Console. If it is not, do the steps above.
When the time that was missed matters, such as the end of a day in a business system, ask the owner of the package
whether the run may still start: it reads the data of now.

## When to escalate

- The programs run, no part is down, and the number still goes up: open an issue with the log since the last look.
- A schedule with a legal or a bank deadline was missed: tell the owner of the package at once, and do the work by hand.
