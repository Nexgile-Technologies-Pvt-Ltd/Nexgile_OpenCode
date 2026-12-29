---
owner: OBS-4
last_reviewed: 2026-12-28
alerts: [AgentRunsFail]
---
# Runs of agents fail

Alert: `AgentRunsFail` (ticket), in `infra/observability/alerts/agents.yaml`. An alert of the Runtime itself that asks for
`runs_failed` says the same with the same numbers ([docs/agents/alerts.md](../agents/alerts.md)).

## What it means

Of the runs of one area that ended within the last hour, more than 5 % failed or came too late, and at least three of
them. A run that a person canceled does not count, and a test run does not either. The work of these runs is not done:
a customer waits, or a person has to do it.

Runs that failed are not lost. Where the step can be tried again, an operator does it in the Console, and the run goes on
from there.

## Dashboard

"Nexgile: agents", the panel "Runs by result". In Explore:

- `sum by (nexgile_package, nexgile_workflow) (increase(nexgile_runs_finished_total{nexgile_area="<area>",nexgile_result=~"failed|overdue"}[1h]))`:
  is it one workflow, or all of them?
- `sum by (gen_ai_request_model, error_type) (increase(nexgile_model_calls_total{nexgile_area="<area>",error_type!=""}[1h]))`:
  does a model not answer?
- In the Console: the page **Problems** of the area names each cause once, with the runs that it has stopped.

## First 5 minutes

1. Open the area in the Console, then **Runs**, only those that failed. Read the reason of the newest three. The same one
   three times is one cause.
2. One workflow or all? One workflow alone is its package, or the business system that only it uses. All of them are the
   model, the gateway or the network.
3. What changed in the hour before the first one: a release, a setting, a tool of a business system? The record of the
   area says who did it, and when.
4. Look whether `AgentGatewayRefusesAll` is there too. Then begin with
   [agent-gateway-refuses-all.md](agent-gateway-refuses-all.md).

## Mitigations

- **A new release brought it:** step back to the release before. New runs start with it at once.
- **A business system is away:** nothing to do in the Runtime. When it is back, let the runs go on, all together, under
  **Problems**.
- **The model does not answer:** put a second one behind it in the settings of the area.
- **Every run makes it worse**, for example because customers get wrong letters: stop the workflow in the Console, with a
  reason. Runs that work are kept where they are.

## When to escalate

- The cause is not found within an hour, and new runs still fail: tell the owner of the package, with three runs.
- Several areas at once: treat it as an incident ([incident-response.md](incident-response.md)).
