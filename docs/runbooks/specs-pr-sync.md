---
owner: SPC-12
last_reviewed: 2026-12-27
alerts: [SpecsPrSyncDeliveriesLost, SpecsPrSyncGraphqlErrors, SpecsPrSyncJobsDead]
---
# Pull requests not following their work items

Status: Proposed with SPC-12 (#421). Alerts: `SpecsPrSyncDeliveriesLost`, `SpecsPrSyncGraphqlErrors` and
`SpecsPrSyncJobsDead` (tickets), in `infra/observability/alerts/specs.yaml`.

## What it means

A pull request whose title, description or head branch names a work item key (`NEX-12`) is linked to that item, and
the item's status follows the pull request: a draft moves it to In progress, an open pull request to In review, the
merge to Done. GitLab's merge requests and the pull requests of Azure DevOps and Bitbucket do the same. The code is `apps/platform-api/src/specs/github/`; how it works for people is in
[docs/specs/pull-requests.md](../specs/pull-requests.md).

- **Deliveries.** PLT-05 takes GitHub's webhook deliveries (`webhook_deliveries`, the `github.webhook` job) and
  publishes them on the Git event bus. The subscriber `specs.pr-sync` records each one in `spec_github_deliveries`
  (a delivery seen twice is skipped) and queues one `specs.pr_sync.read` job per pull request for the end of the
  5-second window it arrived in. `specs_pr_sync_deliveries_total{result}` counts them: `applied`, `duplicate`,
  `not_connected` (no project uses the repository), `disabled` (the kill switch is off).
  The deliveries of the other hosts (`gitlab.webhook` and its like) come the same way.
- **Reads.** The read job asks GitHub's GraphQL API for the pull request with an installation token of the
  `spec_pr_sync` set and applies what it answers, under a lock per pull request, so the order of deliveries never
  matters. `specs_pr_sync_graphql_calls_total{status}` counts the reads (`ok`, `not_found`, `rate_limited`, `error`).
  A timeout or a 5xx is retried three times (20 s, 40 s, 80 s); then the job is dead. A rate limit waits for its reset.
  A pull request of GitLab, Azure DevOps or Bitbucket is read with the token of its connection, and counted in
  `specs_pr_sync_host_reads_total{provider,status}` (`ok`, `not_found`, `rate_limited`, `refused`, `error`). `refused` is
  a token that was revoked, expired or may not read pull requests: the links say "Not reachable" until a new one is
  entered.
- **What the other hosts do not send.** No event tells that a build ended: while the checks of an open pull request are
  pending, the read queues the next one (after 1, 3, 5, 10, 20, 40, 60 and 60 minutes). And a repository may have no
  webhook: `specs.pr_sync.look_sweep` runs every hour and queues `specs.pr_sync.look` for each repository no webhook told
  of in the last day, in a project somebody used in the last 14 days.
- **Reconciliation.** Every 6 hours `specs.pr_sync.reconcile` reads every linked pull request that is open, a draft or
  never read, updated in the last 30 days. Each link or status it has to fix is counted in
  `specs_pr_sync_reconcile_corrections_total`: a change whose delivery never arrived.
- **Backfill and the PR comment.** Connecting a repository to a project queues `specs.pr_sync.backfill` (the open pull
  requests and those merged in the last 30 days). A project with the PR comment on gets `specs.pr_sync.comment` after
  each read that changed its links.

What people feel: an item that stays In review after its pull request was merged, a link showing old checks or review,
or no link at all for a pull request that names the key. Nothing is lost: each read applies GitHub's state as it is
now, so the next read or reconciliation corrects every link and status, once.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Deliveries by result: `sum by (result) (increase(specs_pr_sync_deliveries_total[1h]))`, and PLT-05's side:
  `sum by (event, outcome) (increase(github_webhooks_total[1h]))`.
- Reads by status: `sum by (status) (rate(specs_pr_sync_graphql_calls_total[5m]))`; error share:
  `sum(rate(specs_pr_sync_graphql_calls_total{status=~"error|rate_limited"}[5m])) / sum(rate(specs_pr_sync_graphql_calls_total[5m]))`.
- Reads of the other hosts: `sum by (provider, status) (rate(specs_pr_sync_host_reads_total[5m]))`.
- Delivery to item updated: `histogram_quantile(0.95, sum by (le) (rate(specs_pr_sync_latency_seconds_bucket[15m])))`
  (it includes the 5-second window; above 10 s means the worker is behind).
- Corrections: `sum(increase(specs_pr_sync_reconcile_corrections_total[6h]))`.
- Dead and failed jobs: `sum by (kind) (increase(jobs_dead_total{kind=~"specs\\.pr_sync\\..+|specs\\.activity\\.pr_sync\\..+"}[1h]))`
  and `jobs_failed_total` with the same kinds.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.pr_sync.applied"` (repository id, pull request
  number, item keys, status changes), `| event = "specs.pr_sync.read_failed"` (GitHub status, attempt, whether it is
  retried), `| event = "specs.pr_sync.stale"` (installation id), `| event = "specs.pr_sync.disabled"` and
  `| event = "specs.pr_sync.comment_skipped"`. For repositories without a webhook: `| event = "specs.pr_sync.look_sweep"`
  (how many looks were queued) and `| event = "specs.pr_sync.looked"` (what one found).

## First 5 minutes

1. Is the kill switch off? `bun run admin flags list` and `bun run admin flags history specs.pr_sync`
   ([kill-switches.md](kill-switches.md)). While it is off, `result="disabled"` grows and nothing moves, by design.
2. For lost deliveries, start from PLT-05's delivery log: are GitHub's deliveries arriving and being handled?
   `select event, status, count(*) from webhook_deliveries where provider = 'github' and received_at > now() - interval '6 hours' group by 1, 2 order by 1, 2`.
   `failed` or `dead` rows, or no rows at all for an hour of normal work, point at PLT-05 (the webhook route, the
   secret, GitHub's App settings) rather than at this sync.
3. For read errors, group the `read_failed` lines by `github_status`: 5xx and timeouts are GitHub; 401 or 403 is the
   App's key or the installation's permissions (pull requests, checks, statuses, contents read); a `rate_limited` share is the
   installation's GraphQL budget.
4. Which organisations and repositories? Group `applied` and `read_failed` lines by `org_id` and `repository_id`. One
   repository is that repository (removed from the installation, archived, or renamed with a dead `git.repositories.renamed`,
   see [Jobs dead](#jobs-dead)); many are the platform.
5. Did a deploy happen in the last hour (platform-api, `@nexgile/shared`'s `pr-watch`, or PLT-05)?

## Mitigations

### Deliveries lost

Fix the delivery path first (PLT-05's webhook route and GitHub's delivery settings, `github_webhooks_total`). The
reconciliation already corrected what it found; to apply GitHub's state now rather than in up to 6 hours, run the
reconciliation's job once by making its scheduled row due:
`update jobs set run_at = now() where kind = 'specs.pr_sync.reconcile' and status = 'queued'`.
It reads only open, draft or never-read links updated in the last 30 days, and those that are Not reachable for at most 90 days;
older links keep their state.

### GraphQL errors

- GitHub degraded (5xx, timeouts): nothing to do but wait; reads are retried and the reconciliation catches up. If the
  retries add load during an incident, switch the sync off (`bun run admin flags kill specs.pr_sync`) and back on
  afterwards; the next delivery of each pull request, or the next reconciliation, applies the current state once.
- 401 or 403 for every installation: the App's private key or registration changed (PLT-05,
  [docs/cloud/github-app.md](../cloud/github-app.md)). For one installation: its permissions were reduced on GitHub;
  the organisation's admin accepts the App's requested permissions again.
- Rate limited: reads wait for the reset by themselves. A repository with thousands of check events an hour is debounced
  to one read per pull request per 5 seconds; if one organisation exhausts its budget, tell its admin.

### Another host refuses or does not answer

- `refused` for one organisation: the token of its connection. Its administrator sees the same under organisation
  settings, Git, and enters a new one; the next look or re-scan reads the pull requests again.
- `error` for one host and many organisations: that host. Reads are retried, and the looks and the reconciliation catch
  up.
- `rate_limited`: reads wait for the time that the host names. A connection with hundreds of repositories and no webhook
  is asked once an hour for each: tell its administrator to add the webhook.

### Jobs dead

A dead job does not run again by itself.

- `specs.pr_sync.read`: its links keep their last state; the next reconciliation reads them (or make it due as above).
- `specs.pr_sync.backfill`: the repository's pull requests are not linked yet. Once the cause is fixed, a project admin
  disconnects and connects the repository again on the project's settings, which queues the backfill again; it is safe
  to repeat (links are made once, statuses move only for open pull requests).
- `specs.pr_sync.look`: nothing to do, the next one is an hour away and looks back 26 hours.
- `specs.pr_sync.comment`: the PR comment is out of date until the pull request's next change.
- `specs.activity.pr_sync.*`: a link made by hand was not read (it fills on the pull request's next change or the next
  reconciliation), or a repository connection did not queue its backfill (connect it again).
- `git.repositories.renamed`: a repository has another name, and its links have the earlier one still, so no merge and no check reaches
  their items, and the reconciliation does not find them either. Fix the cause and make the job due again
  (`update jobs set status = 'queued', attempts = 0, run_at = now(), last_error = null where kind = 'git.repositories.renamed' and status = 'dead'`): it
  takes the name that the repository has now, and it is safe to repeat. `event = "specs.renamed"` says how many links, addresses,
  watches and places in the code followed.

It is over when no job of these kinds has died for an hour, the error share is under 10 %, and the next reconciliation
fixes fewer than 20 links.

## When to escalate

- Items moved to a status their pull requests do not explain (for example Done without a merged pull request), the same
  status change recorded twice for one pull request, or a pull request of one organisation linked to another
  organisation's item: that is a bug in SPC-12, not an outage. Switch the sync off
  (`bun run admin flags kill specs.pr_sync`), keep the `specs.pr_sync.applied` lines and the item keys, and call
  SPC-12's owner.
- Deliveries lost for more than 6 hours across many organisations: raise with PLT-05's owner (the webhook route).
