---
owner: PLT-05
last_reviewed: 2026-12-03
alerts: []
---
# GitHub is down or degraded

Status: Draft (OPS-09, #407), from PLT-05's [github-app.md](../cloud/github-app.md#rate-limits-and-github-being-down).
Started by people: GitHub's status page (`https://www.githubstatus.com`) reports an incident, or many customers report
that pushes, pull requests or repository lists fail at once. Nothing on our side can fix GitHub: this runbook is about
knowing what still works, telling customers, and checking that everything catches up afterwards.

## When to use it

- `github_api_requests_total{status=~"5.."}` rises for every installation at once, or
  `github_webhooks_total{outcome="accepted"}` drops to 0 while installations exist.
- GitHub's status page shows an incident on Git operations, API requests, webhooks or pull requests.
- Not for one organisation's problem (a suspended installation, a removed repository): that is
  [github-app.md](github-app.md).

## What still works and what does not

| Works | Does not, until GitHub is back |
|---|---|
| Opening a workspace, its chats and threads, its files on the runner's volume | Cloning a repository for a new workspace, `git fetch`, `git push` and pull requests from a runner (RUN-03) |
| The repository list (answered from the database) | The branch list (503 with `retryAfterSeconds: 30`), installing the App, **Refresh list** |
| Specs documents, comments, work items | Links between work items and pull requests (SPC-12), which catch up afterwards |
| The agent's work that does not touch GitHub | A push or a new pull request: the agent reports GitHub's error in its thread |

An interactive request that needs GitHub answers 503 `unavailable` with `details.reason: 'github_unavailable'` and a
`Retry-After`; jobs that call GitHub (repository syncs, webhook jobs, PR sync reads) retry with backoff, and a rate
limit waits for its reset.

## Steps

1. **Confirm it is GitHub.** GitHub's status page, and Loki `{service_name="nexgile-platform-api"} | event =
   "github_api_error"` grouped by `status`: 5xx and timeouts from many installations are GitHub. 401 or 403 for every
   installation is our App's key ([github-app.md](github-app.md)), not an outage.
2. **Tell customers** when it lasts more than 15 minutes or customers report it: post on the status page with
   [comms-templates.md](comms-templates.md), "Incident start", naming GitHub as the cause and listing what does not work
   from the table above. Update it at least every hour, and when GitHub posts an update.
3. **Do nothing to the jobs.** Do not mark jobs done or delete deliveries: every job is safe to run again and reads
   GitHub's state as it is when it runs.
4. **When GitHub is back:**
   - Check that webhooks arrive again (`github_webhooks_total{outcome="accepted"}` grows) and that the dead and failed
     jobs drain: `select kind, status, count(*) from jobs where kind like 'github.%' or kind like 'specs.pr_sync.%'
     group by 1, 2`.
   - Deliveries that GitHub sent and that did not arrive are asked for again by the job `github.deliveries.lost`, every 15
     minutes ([github-app.md](github-app.md), "A delivery that seems lost"): `github_webhooks_total{outcome="asked_again"}`
     grows. What GitHub never made a delivery of (an incident on its webhooks) is in no list: the 6-hourly repository sync and
     SPC-12's 6-hourly reconciliation repair it by themselves.
   - Threads whose push or pull request failed: nothing retries a push by itself. Their people ask the agent to try
     again (or resume the thread) once GitHub is back; the status page's "Resolved" text says so.
5. **Close the notice** with "Resolved" from [comms-templates.md](comms-templates.md), once the jobs have drained.

## When to escalate

- It is not GitHub (GitHub's status is green, other services reach GitHub): page the PLT-05 owner; treat it as ours.
- Dead `github.webhook` jobs keep growing an hour after GitHub recovered: page the PLT-05 owner.
- The outage lasts more than 4 hours during the working day: tell the support lead, so support answers incoming tickets
  with the status page's link ([support-escalation.md](support-escalation.md)).
