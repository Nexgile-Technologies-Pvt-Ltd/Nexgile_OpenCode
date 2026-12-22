---
owner: SPC-09
last_reviewed: 2026-12-19
alerts: [SpecsLinkChecksFailing]
---
# Code link checks failing

Status: Proposed with SPC-09 (#505). Alert: `SpecsLinkChecksFailing` (ticket), in `infra/observability/alerts/specs.yaml`.

## What it means

The links of a spec or project document that point into the repository (code links, such as
`[invoice](../../src/billing/invoice.ts#L10-L20)`) are checked against the repository's default branch. The code is
`apps/platform-api/src/specs/design-docs/` (`link-check.ts`, `jobs.ts`); how it works for people is in
[docs/specs/design-documents.md](../specs/design-documents.md).

- **When.** A new revision whose links changed and hold a code link queues a `specs.links.check` job for the end of the
  current minute (one check per document per minute). "Check again" on a document queues one now. A GitHub push to a
  connected repository's default branch queues one `specs.links.recheck` per connected project and commit (BRN-3.1),
  which queues a check now of each document whose code links point into that repository: after a busy push many
  checks run at once, and they share one tree read per head commit.
- **Moved and deleted files** (BRN-3.2). When a check finds links `missing` that were `ok` at an earlier commit, it
  first asks GitHub's compare between the two commits (one call per earlier commit) and, as the spec agent, suggests
  the new path of a renamed file or folder and comments on a deleted one (`moved-links.ts`). A compare that fails is
  logged (`specs.links.follow_failed`) and does not fail the check: the statuses are written and the follow-up is not
  tried again.
- **What it reads.** With PLT-05's `spec_link_check` installation token (contents and metadata read, narrowed to the one
  repository), the job reads the default branch head, the recursive tree once per head commit (kept 10 minutes per
  instance), and each file a line anchor points at once per blob (only its line count is kept).
- **What it records.** Each of the first 500 code links gets `ok`, `missing` or `unchecked`, with the commit it was
  read at; the document's row of `spec_document_link_checks` keeps the last success, the last try, and the error of a
  failed try (`github_unavailable`, `rate_limited`, `installation_suspended`, `installation_removed`,
  `repository_removed`, `no_repository`) with GitHub's status code. Links that name another connected repository
  (`#[[file:owner/name//path]]`, RPO-1) are checked in the same job, one repository after another; each has the same
  facts in its own row of `spec_document_link_repository_checks`, so one unreadable repository does not hide the others.
- **Links found in another repository.** The Design page's "Check links that are missing here in the other
  repositories" is a request, not a job: it reads the connected repositories' trees (the same cache) and writes
  suggestions. Its log lines are `specs.links.elsewhere` (counts) and `specs.links.elsewhere_failed` (a repository that
  could not be read).
- **Retries.** An error or timeout is retried with the worker's backoff, 5 attempts, then the job is dead
  (`jobs_dead_total{kind="specs.links.check"}`). A rate limit waits for GitHub's reset. A suspended or removed
  installation and a removed repository are not retried: the next revision or "Check again" tries again. A retry reads
  every repository of the document again (the trees read before are cached).

The alert fires when more than 20 % of checks fail for 15 minutes (and more than 10 checks ran in the last 30).

What people feel: link statuses do not move. A file added on the default branch still shows "Not on main", a deleted
one still shows as found, and the document says when its links were last checked and, for an installation problem,
"GitHub App suspended" or "removed". Nothing is lost and nothing is written to the repository: the checks only read.
The path picker reads the same tree, so it may answer 503 at the same time.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Checks by result: `sum by (result) (rate(specs_link_check_duration_seconds_count[5m]))`; failure share:
  `sum(rate(specs_link_check_duration_seconds_count{result="failed"}[30m])) / sum(rate(specs_link_check_duration_seconds_count[30m]))`.
- GitHub calls by result: `sum by (result) (rate(specs_link_check_github_calls_total[5m]))` (`ok`, `error`,
  `rate_limited`); tree cache: `sum by (result) (rate(specs_link_tree_cache_total[5m]))`.
- Check time: `histogram_quantile(0.95, sum by (le) (rate(specs_link_check_duration_seconds_bucket{result="ok"}[15m])))`.
- Statuses given: `sum by (status) (increase(specs_links_status_total[1h]))`.
- Dead and failed jobs: `sum(increase(jobs_dead_total{kind="specs.links.check"}[1h]))` and `jobs_failed_total` with the
  same kind.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.links.check_failed"` (`document_id`,
  `repository_id`, `error`, `github_status`) and `| event = "specs.links.checked"` (counts per status, the commit, `duration_ms`). Neither ever
  holds a path, a link or file text. Pushes: `| event = "specs.links.recheck_requested"` (a project's recheck queued,
  with the delivery id), `"specs.links.recheck_queued"` (how many documents it queued) and
  `"specs.links.recheck_skipped"` (the kill switch is off). Moved and deleted files: `| event = "specs.links.followed"`
  (moved, deleted, suggestions and comments written), `"specs.links.follow_skipped"` (`reason`: `no_person`,
  `agent_off`, `nothing_known`, `document_gone`, `not_supported`) and `"specs.links.follow_failed"` (`github_status`).

## First 5 minutes

1. Is the kill switch off? `bun run admin flags list` and `bun run admin flags history specs.repo_sync`
   ([kill-switches.md](kill-switches.md)). While it is off, queued checks do nothing and documents say "Link checks
   are paused", by design; that does not fail checks.
2. Group the `check_failed` lines by `error` and `github_status`. `github_unavailable` with 5xx or no status (timeouts)
   is GitHub; 401 or 403 is the App's key or the installation's permissions (contents and metadata read);
   `rate_limited` is the installation's REST budget; `installation_suspended` or `installation_removed` is PLT-05's
   installation state.
3. Which organisations and repositories? Join the failing documents to their check rows:
   `select org_id, repository_id, error, github_status, count(*) from spec_document_link_checks where attempted_at > now() - interval '1 hour' and error is not null group by 1, 2, 3, 4 order by 5 desc`.
   The same query on `spec_document_link_repository_checks` gives the repositories that links name.
   One repository is that repository (removed from the installation, renamed, its default branch deleted); many are
   GitHub, the App or the platform.
4. For an installation error, check its row: `select id, org_id, suspended_at, removed_at from git_installations where id = '<id>'`
   (PLT-05, [docs/cloud/github-app.md](../cloud/github-app.md)).
5. Did a deploy happen in the last hour (platform-api, or PLT-05's token code)?

## Mitigations

- GitHub degraded (5xx, timeouts): nothing to do but wait; checks are retried with backoff, and a dead check is tried
  again on the document's next revision or "Check again". If the retries add load during an incident, switch the
  checks off (`bun run admin flags kill specs.repo_sync`, which also pauses SPC-13's repository sync) and back on
  afterwards.
- 401 or 403 for every installation: the App's private key or registration changed (PLT-05). For one installation: its
  permissions were reduced on GitHub; the organisation's admin accepts the App's requested permissions again.
- Rate limited: checks wait for the reset by themselves. One organisation with many documents edited at once uses its
  installation's budget; each document is checked at most once a minute and a tree is read once per head commit, so
  the budget recovers within the hour. Tell the organisation's admin if it does not.
- Suspended or removed installation: the organisation's admin unsuspends or reinstalls the App; then "Check again"
  on a document, or its next revision with a changed link, checks its links. Checks are not run on a timer, so a
  document nobody opens keeps its last status until then; that is expected.
- Repository removed: the project's admin reconnects it or connects the moved repository; system design documents
  keep their own repository and may need it set again.

It is over when the failure share is under 20 % for 30 minutes and `jobs_dead_total{kind="specs.links.check"}` stops
growing.

## When to escalate

- A link shown `ok` for a path that is not on the default branch, a check of one organisation reading another
  organisation's repository, or file text, a path or a link in a log line: that is a bug in SPC-09, not an outage.
  Switch the checks off (`bun run admin flags kill specs.repo_sync`), keep the `specs.links.checked` lines and the
  document ids, and call SPC-09's owner.
- Token errors for every organisation for more than 30 minutes: raise with PLT-05's owner (installation tokens).
