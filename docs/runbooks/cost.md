---
owner: OPS-08
last_reviewed: 2026-12-10
alerts: [EnvironmentCostAnomaly]
---
# Environment cost

Status: Draft (OPS-08, #398). Alert: `EnvironmentCostAnomaly` (ticket), in `infra/observability/alerts/cost.yaml`. The
cost model and what bounds the cost: [capacity-and-cost.md](../cloud/capacity-and-cost.md).

`nexgile_environment_cost_daily_usd{env}` is an environment's cost of the last whole UTC day, from the provider's
billing export filtered by the `nexgile:env` tag. It sits next to OPS-02's budget alerts (`infra/tofu/modules/budgets`),
which the provider sends when actual or forecast spend passes a share of the monthly budget. This alert comes earlier:
one expensive day is enough, long before the month's total shows it.

## What it means

- **`EnvironmentCostAnomaly`**: yesterday's cost of the environment was more than 150 percent of its average over the
  7 days before. An environment with less than a week of history never raises it.
- It is a ticket, not a page: nothing is down. It asks someone to find what grew today, while one day of it is cheap.
- It does not say what grew. The usual causes are more runners or larger ones, runners that never stopped, a load
  test that left its generators or runners behind, snapshots or copies piling up (OPS-06), egress, or a new outside
  tool.

## Dashboard

Until OPS-04 M2's dashboards show cost, use Explore in Grafana:

- The day and the week: `nexgile_environment_cost_daily_usd{env="<env>"}` over 14 days.
- Runners, the usual cause: `max(runners_running{job="nexgile-platform-api"})` and
  `max(capacity_running_runners{job="nexgile-platform-api"})` over the same days.
- Load tests: the `load` annotations on any OPS-04 dashboard mark every OPS-08 run with its start and end.

In the provider's billing console, group yesterday's cost by service, then by the tags `nexgile:service`,
`nexgile:purpose`, `nexgile:org-id` and `nexgile:workspace-id`, and compare with the same day a week earlier.

## First 5 minutes

1. Was there a load test? A `load` annotation in the window, or resources tagged `nexgile:purpose=load`, explains a
   staging day. Check that `infra/load/run.ts` destroyed its generators (a tagged-resource listing in the staging
   account must be empty).
2. Group by service in the billing console. Compute (runner hosts) up with `runners_running` up is demand or runners
   that do not stop; storage up is volumes, snapshots or copies; network up is egress.
3. If runners: check that idle stops happen (`workspace_idle_stop` log lines) and that `runners_running` falls at
   night. Find the organisations that hold the most runners with the query in [capacity.md](capacity.md).
4. If one organisation or workspace tag stands out, look at its activity before acting: a customer's real use is not an
   incident.

## Mitigations

- **Load test left behind:** destroy what it left (`bun run load:run` destroys its generators at the end; anything still
  tagged `nexgile:purpose=load` after 15 minutes is a fault to report on OPS-08).
- **Runners that never stop:** fix the idle stop or the reconciler (see [capacity.md](capacity.md)); stop the
  workspaces by hand meanwhile.
- **Real demand:** nothing to stop. Record the new daily cost in the ticket so the 7-day average is understood, and
  check that `monthly_budget_usd` still covers the month.
- **Abuse:** follow [abuse.md](abuse.md).

## When to escalate

- The day's cost would take the month over `monthly_budget_usd`: tell the budget owner (Aryan) the same day.
- The cause is a resource without the `nexgile:env` or `nexgile:owner` tags (OPS-02 step 10): call the owner of OPS-02.
- Cost keeps rising for a second day with no cause found: raise it to a page for the infrastructure owner.
