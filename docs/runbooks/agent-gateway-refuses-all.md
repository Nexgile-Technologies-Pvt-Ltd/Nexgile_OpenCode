---
owner: CNS-5
last_reviewed: 2026-12-25
alerts: [AgentGatewayRefusesAll]
---
# The gateway refuses everything

Alert: `AgentGatewayRefusesAll` (page), in `infra/observability/alerts/agents.yaml`. The checks of the gateway and their
codes are in [docs/agents/gateway.md](../agents/gateway.md#the-twelve-checks).

## What it means

In one area, at least five reads or actions of agents were refused in half an hour, and not a single one was let
through. The runs of this area fail, or an agent gives up and hands over to a person. Refusing is the safe side: nothing
wrong happened in a business system.

A stop that a person has set (`stopped`) and the no of an approver (`approval_refused`) do not count, because both are
meant. It also does not mean that the Runtime is down: it works, and says no.

## Dashboard

"Nexgile: agents", the panel "Refused, by code". In Explore:

- `sum by (nexgile_code, gen_ai_tool_name) (increase(nexgile_tool_refusals_total{nexgile_area="<area>"}[1h]))`: which
  code, and for which tool. This is the question that decides everything else.
- Logs: `{service_name="nexgile-agent-runtime"} | area="<area>"`, first of all `gateway_check_failed`.

## First 5 minutes

1. Read the code. One code for all tools is one cause:

   | Code | The likely cause |
   | --- | --- |
   | `unavailable` | A check could not be made. The log line `gateway_check_failed` names it |
   | `not_allowed` | The policies of the package allow nothing, or one of them has an error |
   | `not_valid` | The release was taken back, or the agent or its person has no right any more |
   | `not_approved`, `outdated` | Entries of the business map are not approved, or their dates have ended |
   | `over_limit` | The limit of the day, the week or the month is used up |
   | `content` | The check of the content refuses it: a change of its rules, or the service behind it is away |
   | `tool_changed`, `no_tool` | A connected system has changed its tools ([mcp.md](../agents/mcp.md#when-a-tool-changes)) |
   | `sign_in_needed`, `http_401`, `http_403` | The business system does not take the key of the connection any more |
   | `bad_input`, `not_named` | The model asks for something wrong. Was the model changed? |

2. What changed just before the first refusal: a release, the settings, the end of a month? The record of the area says
   who activated which release, and when.
3. Is it one area or all of them? All of them at once are the Runtime, its database or its network.

## Mitigations

- **A new release brought it:** step back to the release before. New runs start with it at once.
- **A limit is used up:** this is what the limit is for. Its owner decides whether it is raised, in a new release.
- **An entry is `outdated`, or a tool has changed:** its owner confirms it. For a tool they do it in the Console under
  "Changed tools".
- **A key is refused:** put the new one at the place that the settings name for the secret of this connection
  ([runtime.md](../agents/runtime.md)).
- **`unavailable`:** ask `/health/ready` of the Runtime, and repair the part that it names.
- Do not loosen a policy to get rid of the alert. A person who may do so changes it in the package, with its tests.

The runs that failed meanwhile are in the list of the Console. Where a step can be tried again, an operator does it
there.

## When to escalate

- Many areas at once, or `unavailable` for more than 15 minutes: treat it as an incident
  ([incident-response.md](incident-response.md)).
- `not_valid` after a key for releases was revoked: somebody did this on purpose. Ask them before you change anything
  ([security-incident.md](security-incident.md)).
- `not_allowed` and nobody has changed the package: tell the owner of the package, with the policy that the record names.
