---
owner: SAG-06
last_reviewed: 2026-12-03
alerts: [SpecsDriftChecksCouldNotRun, SpecsDriftGitHubErrors]
---
# Drift checks not running or not reaching GitHub

Status: Proposed with SAG-06 (#381). Alerts: `SpecsDriftChecksCouldNotRun` and `SpecsDriftGitHubErrors` (both ticket),
in `infra/observability/alerts/specs-drift.yaml`. What people see and the settings: [docs/specs/drift-checks.md](../specs/drift-checks.md).

## What it means

When a pull request on a connected repository names a project's work items, platform-api creates the GitHub check
run "Nexgile drift check" on its head commit, an agent job of the kind `drift_check` (SAG-01's agent jobs, SAG-08's
checkout of `refs/pull/<n>/head`) compares the pull request with the items and their spec, and the check run completes
with a summary; proposed spec changes become suggestions a person decides. The pieces:

- the webhook subscriber (`apps/platform-api/src/drift/webhooks.ts`, worker role) enqueues the PLT-02 job
  `drift.pull_request` per delivery; that job applies the skip rules and makes the `drift_checks` row;
- the agent job (`drift-check-kind.ts`) reads the pull request's title and body from GitHub, runs on the project's
  agent workspace, and writes the verdict;
- `drift.github_write` jobs (4 attempts) create and update the check run and the optional comment
  (`github-writes.ts`, `comment.ts`), with the installation token of the `drift_check` permission set.

- **`SpecsDriftChecksCouldNotRun`**: more than 10% of the checks that completed in the last hour (at least 10) ended
  `neutral` with "The drift check could not run" (`drift_checks_total{outcome="could_not_run"}`): the agent job
  failed (`could_not_run:<code>`) or agent drafting is turned off (`feature_disabled`). The pull requests got no
  verdict; nothing else is affected. Checks skipped at a limit (`limited`), turned off (`off`) or cancelled by a newer
  commit do not count.
- **`SpecsDriftGitHubErrors`**: more than 20% of the drift checks' GitHub calls (at least 10) answered 5xx in the last
  30 minutes. Writes are tried 4 times (a rate limit waits for its reset); after the last one the row is `stale` with
  `github_unavailable` and GitHub keeps showing the check as it last was (often "queued"). A 401, 403 or 404 is not
  this alert: the row is `stale` with `github_access_lost` at once.

Dead `drift.pull_request` and `drift.github_write` jobs are ticketed by OPS-04's "Dead jobs" rule.

A check also writes down the [differences](../specs/drift-checks.md#what-a-pull-request-brings) that its change would bring
(`apps/platform-api/src/drift/differences/pull-request.ts`). They wait for a person from the merge on: the job
`drift.differences.pull_request` reads the pull request from its host after a webhook says that it ended and after every check, and
`drift.differences.pull_requests_look` reads the open ones once a day.

Each difference that waits has [a comment on its documents](../specs/drift-checks.md#the-mark-on-a-document). The job `drift.differences.marks`
(`apps/platform-api/src/drift/differences/marks.ts`) writes and resolves it after each change of a difference. It reads the difference as it is
then, so it can run any number of times.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Checks by outcome: `sum by (outcome, conclusion) (increase(drift_checks_total{job="nexgile-platform-api"}[1h]))`.
- Time from queued to completed: `histogram_quantile(0.95, sum by (le) (rate(drift_check_seconds_bucket[1h])))`.
- GitHub calls: `sum by (op, status) (increase(drift_github_requests_total{job="nexgile-platform-api"}[30m]))`
  (`create`, `update`, `comment_create`, `comment_update`, `read_pull`).
- The agent part: `sum by (status) (increase(specs_agent_jobs_total{kind="drift_check"}[1h]))` and
  `sum by (error_code) (increase(specs_agent_job_failures_total{kind="drift_check"}[1h]))`
  ([specs-agent-jobs.md](specs-agent-jobs.md)).
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "drift.*"`. Lines carry `org_id`,
  `drift_check_id` and codes, never a pull request's text, a path, evidence or a token:
  - `drift.check_completed` (`conclusion`, `duration_ms`), `drift.github_write_failed` (`op`, `status`, `attempt`),
    `drift.pull_request_skipped` (the skip rule), `specs.agent_job.prepare_failed` (the pull request read failed on
    the last attempt);
  - `drift.differences.checked` (what a check found, `refused` when its quote or its extract is not in the file),
    `drift.differences.pull_request` (what the end of a pull request changed), `drift.differences.host_silent` (the pull request could
    not be read), `drift.differences.marked` (how many comments on documents were `written`, `renewed`, `resolved` and `reopened`),
    `drift.differences.mark_left_out` (a document that took none, with its `error_code`: `limit_reached` when it is full of comments);
  - the agent job's `specs.agent_job.finished` lines (`kind="drift_check"`, `error_code`, `error_detail`).

## First 5 minutes

1. Find a check: from a pull request (the check run's "Details in Nexgile" link opens the project's Drift checks tab)
   or from the logs. In the database, as the organisation: `begin; set local app.org_id = '<org>'; select id, status,
   stale_from, github_error, conclusion, reason, job_id, check_run_id, repository_private, created_at, completed_at
   from drift_checks where repository_id = '<repo>' and pr_number = <n> order by created_at desc; rollback;`.
2. `SpecsDriftChecksCouldNotRun`: which code dominates (`reason` of the rows, or the agent job failures by code)?
   - `could_not_run:runner_unavailable`, `could_not_run:turn_failed`, `lost` or `timeout`: the agent part. Follow
     [specs-agent-jobs.md](specs-agent-jobs.md); the drift checks recover when agent jobs do.
   - `could_not_run:target_gone`: the agent job's `error_detail` says why. `pull_request_closed` and `head_moved` are
     normal (the pull request closed, or a newer commit is checked). `github_access_lost`, `github_app_missing` or
     many `pull_request_gone`: the pull request could not be read with the `drift_check` token; check the installation
     (organisation settings, Git) and PLT-05's token errors.
   - `could_not_run:no_verdict`: the model answered without a verdict the parser accepts. A few are normal; many after a
     model change mean the prompt (`buildDriftCheckPrompt`, `packages/spec-model/src/agent-jobs-drift.ts`) and the
     model disagree.
   - `feature_disabled`: someone turned `specs.agent_drafting` off ([kill-switches.md](kill-switches.md)); expected
     while it is off.
3. `SpecsDriftGitHubErrors`: GitHub's status page, then the `status` and `op` of `drift.github_write_failed`. Rows
   pile up as `stale`: `select count(*) from drift_checks where status = 'stale' and github_error =
   'github_unavailable' and updated_at > now() - interval '1 hour'` (as each organisation, or as the operator role).

## Mitigations

### GitHub failing

GitHub answering 5xx is GitHub's outage: the writes retry on their own, and rows that ran out of attempts stay
`stale`. Once GitHub is back, a project Admin uses **Retry** in the project's Drift checks tab, or the operator
re-enqueues every stale row of the last day (it sends the check run's last state again, and the comment):
`POST /api/v1/orgs/<org>/drift-checks/<id>/retry` as an Admin of the project, one per row. A row `stale` with
`github_access_lost` needs the installation fixed first (organisation settings, Git: reinstall or grant the
repository), then Retry.

A GitLab merge request's check (SYNC-6) uses the same reasons for GitLab: `github_access_lost` there means GitLab
refused the connection's token (revoked, expired, or without the `api` scope) or the merge request is gone; a new
token on the connection, then Retry. Its writes are counted under the ops `gitlab_status`, `gitlab_note_create` and
`gitlab_note_update` of `drift_github_requests_total`.

An Azure DevOps pull request's check (RPO-3.2) uses them for Azure DevOps: `github_access_lost` there means that the sign-in was
refused, the application was taken out of the organisation or lost **Contribute to pull requests**, or the pull request is gone. Its
writes are the ops `azure_devops_status`, `azure_devops_comment_create` and `azure_devops_comment_update`. A status is not set for
an older commit when a newer one was pushed.

A Bitbucket pull request's check (RPO-4) uses them for Bitbucket: `github_access_lost` there means that the connection's token was
revoked, has ended or may not read pull requests, or that the pull request is gone; a new token on the connection, then Retry. Its
writes are the ops `bitbucket_status`, `bitbucket_comment_create` and `bitbucket_comment_update`.

### The agent part fails

Drift checks share the agent jobs' runners and limits; mitigate as [specs-agent-jobs.md](specs-agent-jobs.md) says.
To stop drift checks while doing so, turn off `specs.drift_checks` for the organisation, or for everyone
([kill-switches.md](kill-switches.md#specsdrift_checks)): queued checks complete `neutral` with "Drift checks are
turned off for now", and nothing new reaches GitHub. Turning only `specs.agent_drafting` off stops every agent job,
not just drift checks.

### Differences do not wait after a merge

The webhook did not arrive, or the host refused the read (`drift.differences.host_silent`). Repair the access as above; the daily look
settles them, or run the check of the pull request again, which reads it at once. To stop writing differences down without stopping
the checks, turn off `specs.drift_differences` ([kill-switches.md](kill-switches.md)): the checks then compare as they did before.

### One repository floods

A repository that pushes many commits gets at most `DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR` checks an hour (20); the
rest are `skipped` with `hourly_limit` and cost nothing. Lower it for everyone with the environment variable, or turn
the project's **Check linked pull requests** off.

### Wrong or harmful text on GitHub

What a check run and a comment say is the agent's evidence on a private repository (masked for secrets, at most 300
characters, as code) and counts only on a public one. If something must come off GitHub at once: turn
`specs.drift_checks` off, then delete the comment on GitHub (the App's comment starts with `<!-- nexgile-drift-check
-->`); a check run cannot be deleted, but a re-run replaces its output. Treat a secret that reached GitHub as an
incident ([security-incident.md](security-incident.md)).

## When to escalate

- `SpecsDriftChecksCouldNotRun` together with `SpecsAgentJobsFailing`: escalate as the agent jobs runbook says; the
  drift checks follow.
- GitHub errors for more than 2 hours while GitHub's status page is green: SAG-06's owner, with the `op` and `status`
  counts and a few `drift_check_id`s.
- Any sign that a check run or comment showed spec text, an item's title, or anything but counts on a public
  repository, or an unmasked secret: SEV2 through [security-incident.md](security-incident.md), and turn
  `specs.drift_checks` off first.
