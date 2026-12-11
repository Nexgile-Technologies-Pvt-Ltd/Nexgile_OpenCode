---
owner: OPS-13
last_reviewed: 2026-11-30
alerts: [RunnersNearCapacity]
---
# Runner capacity

Status: Draft (OPS-13, #464). Alert: `RunnersNearCapacity` (ticket), in `infra/observability/alerts/capacity.yaml`. How
the cap works and the value of each environment: [capacity-and-cost.md](../cloud/capacity-and-cost.md).

`PLATFORM_MAX_RUNNING_RUNNERS` is the most runners the whole environment runs at once. At the cap, every create,
start and wake answers 503 `capacity_full` with `Retry-After: 60`, people see "Nexgile Cloud is at capacity. Try again
in a minute.", the gateway closes a connection to a stopped workspace with 4102 `workspace_capacity`, and scheduled
wakes wait 5 minutes.

## What it means

- **`RunnersNearCapacity`**: for 15 minutes, at least 80 percent of the cap has been in use. Nothing is refused yet;
  it is the warning before people are. Running workspaces keep running: the cap only refuses new ones.
- It does not mean a runner host is full or unhealthy: the cap is a number platform-api counts, not a reading of the
  hosts. Hosts can be full below the cap (then starts end failed with `runner_failed` log lines, see
  [runner-hosting.md](../cloud/runner-hosting.md)), and the cap can be reached with hosts to spare.
- Each organisation is also held to its own limit (`PLATFORM_DEFAULT_MAX_RUNNING`, 402 `quota_exceeded`); that one is
  not this alert.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Running against the cap: `max(capacity_running_runners{job="nexgile-platform-api"})` and
  `max(capacity_max_running_runners{job="nexgile-platform-api"})`.
- Refusals: `sum(increase(capacity_rejected_total{job="nexgile-platform-api"}[10m]))`.
- What is running, by class: `sum by (resource_class) (runners_running{job="nexgile-platform-api"})`.
- Wakes and starts: `sum(rate(http_requests_total{job="nexgile-platform-api",status="503"}[5m]))`, and Loki
  `{service_name="nexgile-platform-api"} | event = "runner_capacity_recount"` (the count every minute) or
  `| event = "gateway_workspace_unavailable" | reason = "capacity"`.

Which organisations hold the runners (run with the operator role, as in [kill-switches.md](kill-switches.md)):

```sql
select org_id, count(*) from workspaces
where runner_capacity_holds(desired_state, state) = 1
group by org_id order by count(*) desc limit 20;
```

## First 5 minutes

1. Is the load real? Compare `capacity_running_runners` with an hour and a day ago. A slow climb with the working day
   is demand; a jump is one organisation or one cause.
2. Run the query above. One organisation far ahead of the others (an automation that wakes many workspaces, or a
   suspected abuse case) is a different problem from many organisations each running a few.
3. Check that runners stop: `runners_running` should fall at night and the idle stop should log `workspace_idle_stop`
   lines. If nothing stops, the idle stop or the reconciler is stuck (see [api-availability.md](api-availability.md)
   for the worker role), and the count only grows.
4. Check that the count is right: `runner_capacity_recount` logs the recounted value every minute; a recount far from
   the alert's value means a count was changed by hand and is now repaired.

## Mitigations

- **Real demand, hosts to spare:** raise `PLATFORM_MAX_RUNNING_RUNNERS` in the environment's settings (OPS-02's
  `api.max_running_runners`) and deploy. Raise it only as far as the host pool's `max_hosts` runs (OPS-08's rule: a
  host's vCPUs less one, in small runners; 7 on an 8-vCPU host and 15 on a 16-vCPU host, capacity-and-cost.md), and
  raise `max_hosts` and the budget in the same change when needed.
- **Real demand, no hosts to spare:** leave the cap. People are told to try again in a minute and scheduled wakes
  wait; that is the cap doing its job. Open a capacity request with the numbers from the dashboard.
- **One organisation:** if it breaks the terms (mining, a flood of wakes), suspend it as OPS-13's suspension runbook
  says once that lands; until then turn the organisation's runner wakes off with
  `bun run admin flags set cloud.runner.wake --deny-org <slug> --reason "<incident>" --operator <your email>`
  ([kill-switches.md](kill-switches.md)).
- **Runners that never stop:** fix the idle stop or the reconciler first; raising the cap only hides it.

## When to escalate

- Refusals (`capacity_rejected_total`) rise while running runners stay at the cap for more than an hour in the working
  day: raise the severity and tell the product owner, since people cannot start workspaces.
- The count and the hosts disagree (the cap reached, hosts mostly empty, or the reverse): call the owner of OPS-13.
- A suspected abuse case: follow [security-incident.md](security-incident.md).
