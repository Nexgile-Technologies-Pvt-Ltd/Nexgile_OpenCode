---
owner: CNS-5
last_reviewed: 2026-12-25
alerts: [AgentActionUnknown]
---
# An action with an unknown result

Alert: `AgentActionUnknown` (ticket), in `infra/observability/alerts/agents.yaml`. How the gateway works is in
[docs/agents/gateway.md](../agents/gateway.md#the-same-work-is-done-once).

## What it means

An agent sent an action to a business system, such as a refund, and got no clear answer. The gateway looked whether it
happened and could not tell either. This has lasted for more than ten minutes.

The gateway never sends such an action again by itself, because it could happen twice. So the run waits, and with it a
customer. Nothing else is blocked: other runs go on.

It does not mean that the action failed. In most cases it happened and only the answer was lost.

## Dashboard

"Nexgile: agents", the row "How things stand". In Explore:

- `max by (nexgile_area) (nexgile_actions_unknown)`: how many, and in which area.
- `sum by (gen_ai_tool_name, nexgile_result) (increase(nexgile_tool_calls_total{nexgile_area="<area>"}[1h]))`: is it one
  action, or every action to the same system?
- Logs: `{service_name="nexgile-agent-runtime"} | area="<area>"` around the start of the alert, first of all
  `actions_not_looked_after` and `connector_failed`.

## First 5 minutes

1. Open the area in the Console. The run stands at the step of the action, and its record has the event `action.unknown`
   with a code. `no_answer` and `connection_lost` say that the answer was lost, `not_shown` that the system said yes and
   does not show it.
2. One action or many? Many at the same moment are a business system that is slow or away, or the network to it.
3. Look in the business system itself for the case: is the refund, the order or the letter there?

## Mitigations

- **The business system was away and is back:** wait for the next look of the gateway. It comes 15 minutes after the
  first one, then after 1, 4, 16 and 64 hours, and ends the state by itself when the system shows what happened.
- **You know what happened:** a person with the right to do so answers the unknown result in the inbox of the Console,
  with a sentence that says where they saw it. The run goes on with this answer. When a later look says something else,
  the operators get a problem, and the answer stays.
- **It becomes more and more:** stop the action or the connection ([stops.md](../agents/stops.md)) until the business
  system answers again. Runs wait at the stop and go on after it.
- **Never do the action by hand** before you have looked: when it did happen, it is then there twice.

## When to escalate

- Nobody can see in the business system whether it happened: ask the owner of that system, with the time, the key of the
  case and the receipt of the attempt.
- The same action is unknown each time: the package cannot find its own work again. Its owner has to change the `check`
  of the action ([package-format.md](../agents/package-format.md)).
- Money went out twice: treat it as an incident ([incident-response.md](incident-response.md)).
