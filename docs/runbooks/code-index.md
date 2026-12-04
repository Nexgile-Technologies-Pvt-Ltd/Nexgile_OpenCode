---
owner: SAG-07
last_reviewed: 2026-12-02
alerts: [CodeIndexSearchesFailing]
---
# Code searches failing

Status: Proposed with SAG-07 (#397). Alert: `CodeIndexSearchesFailing` (ticket), in
`infra/observability/alerts/code-index.yaml`. How the code index works: [docs/cloud/code-index.md](../cloud/code-index.md).

## What it means

Each cloud workspace's runner keeps a search index of the default branch of its repositories. platform-api searches it
(`searchCode`, service `code-index`, PLT-15) for agent design drafts (SAG-01), and moves it to each pushed commit
(`code_index.refresh` jobs from the `push` webhook).

- **`CodeIndexSearchesFailing`**: more than 10% of the code searches of the last hour (at least 50) ended `error`: the
  runner did not answer within 35 seconds, the connection dropped, or the runner refused the call. People do not see an
  error: agent design drafts go on without code snippets, and are less specific.

It does not mean searches of a stopped workspace (`asleep`) or of an index still building (`indexing`): both are normal,
and are not errors. It does not cover pushes: a refresh job that could not reach the runner leaves the push pending
(the runner catches up at its next start), and a dead `code_index.refresh` job is ticketed by the "Dead jobs" rule.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Searches by result: `sum by (result) (increase(code_index_search_total{job="nexgile-platform-api"}[1h]))`.
- Search time: `histogram_quantile(0.95, sum by (le) (rate(code_index_search_seconds_bucket[1h])))`.
- Refresh jobs by result: `sum by (result) (increase(code_index_refresh_jobs_total{job="nexgile-platform-api"}[1h]))`
  (`refreshed`, `deferred` for a stopped workspace, `refused`, `timeout`, `unreachable`, `retry`, `disabled`, `gone`).
- Runners: `runner_code_index_errors_total` by `code` and `runner_code_index_refresh_seconds` on the runners'
  telemetry, and PLT-07's runner dashboards.
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "code_index.*"`. Lines carry `org_id`,
  `workspace_id`, `repository_id`, a 12-character `commit`, `result` and the runner's `reason` or `code`; never a path,
  a query or code:
  - `code_index.search` (`result`, `hits`, `duration_ms`, `reason`, `code`);
  - `code_index.refresh_requested`, `code_index.refresh_deferred`, `code_index.refresh_skipped` (switch off),
    `code_index.refresh_job` (`result`, `code`, `reason`), `code_index.status_cached`, `code_index.rebuild_requested`.
- Logs (runner): `code_index.refresh` lines (repository, short commit, `mode`, `result`, `code`, `files`, `seconds`).

## First 5 minutes

1. Which reason dominates? `| event = "code_index.search" | result = "error"`, grouped by `reason`:
   - `timeout`: the runner took more than 35 s. Its index may be rebuilding (a force push, more than 1,000 changed
     files, a Rebuild index) on a busy or small runner.
   - `disconnected`: connections to runners dropped. Check PLT-15's gateway and a recent deploy.
   - `runner_error` with `code`: the runner refused (`unknown_repository`: its checkouts do not have the repository yet,
     `invalid_argument`) or failed.
2. One organisation or workspace, or many? Group the same lines by `org_id` and `workspace_id`. One workspace points
   at its runner (memory, disk, a stuck checkout); many point at runners, the gateway or a deploy.
3. Read one workspace's status as someone who can see it: `GET /api/v1/orgs/<org>/workspaces/<workspace>/code-index`.
   `lastError.code` is the runner's last failure (`fetch_failed`, `commit_not_found`, `checkout_failed`,
   `index_failed`, `worktree_failed`, `no_checkout`).
4. Did a deploy of platform-api or of the runner image happen in the last hour?

## Mitigations

- **One workspace's index is stuck or broken**: its owner (or an organisation admin) presses **Rebuild index** in
  **Settings > Workspaces > Code index**, or calls `POST /api/v1/orgs/<org>/workspaces/<workspace>/code-index/rebuild` with
  `{ "repositoryId": "<id>" }` while the workspace runs. Restarting the workspace also moves every index to the default
  branch.
- **Runners cannot be reached**: follow PLT-07's and PLT-15's runbooks. Searches answer nothing meanwhile and jobs go
  on without code; no action is needed for them.
- **The index itself misbehaves** (wrong hits, runners overloaded by refreshes): turn the switch off,
  `kill specs.code_index` ([kill-switches.md](kill-switches.md#specscode_index)). No push enqueues a refresh, Rebuild
  index answers 403, searches answer nothing; runners keep their index. Turn it back on with
  `set specs.code_index --enabled true`; runners catch up at their next start or the next push.

## When to escalate

- Errors above 50% for an hour, or searches of many organisations failing after a deploy: raise to the owner of SAG-07
  and consider rolling the deploy back.
- A search hit or a stored status holding a file path, a secret or code in a log line: treat it as a data incident
  ([data-breach.md](data-breach.md)) and turn the switch off first.
