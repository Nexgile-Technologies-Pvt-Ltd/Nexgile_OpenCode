---
owner: HND-02
last_reviewed: 2026-12-03
alerts: [HandoffCloudRunsFailing, HandoffRunnerUnavailable]
---
# Cloud runs of work items failing

Status: Proposed with HND-02 (#411). Alerts: `HandoffCloudRunsFailing` and `HandoffRunnerUnavailable` (both ticket), in
`infra/observability/alerts/handoff.yaml`.

## What it means

"Run in cloud" on a work item (and a cloud automation, SAG-04, through `startCloudTask`) creates a cloud run
(`work_item_runs`): a thread in one of the person's cloud workspaces, on one repository of that workspace, that opens a
pull request titled `<KEY>: …`. An automation's run may have no item (a cloud task: its prompt is the thread's task, its
`task_title` the prompt's first line, its item key null); such a run changes no item and comments nowhere, and its
audit rows have no target. How it works for people: [run-in-cloud.md](../specs/run-in-cloud.md). `POST /api/v1/orgs/<org>/work-items/<key>/cloud-runs` checks the item, the workspace, the repository and the
organisation's limits, assigns the item to the person and answers 202 with the run `queued`. PLT-02's worker dispatches
it (`handoff.dispatch`): it wakes the workspace's runner when it is stopped and calls `threads:startWorkItemThread`
(PLT-15, service `handoff`). The runner's `work_item_thread.changed` events then move the run (`running`, `needs_you`,
`finished`, `failed`, `stopped`) and the item (In progress, Blocked, In review with the pull request linked). The runner
reports Finished first and the branch's pull request a few seconds later, so a run that finished without one waits a
minute for it before the item says "The cloud run finished without a pull request: …" (`handoff.resync` with `noPr`).
A pull request of the run's branch that the Git host reported by then, and the runner did not, is the run's too, and the
item says nothing.
The item reaches Done only when a person merges the pull request (SPC-12).

A run stays `running` while its AI model does not answer: its thread asks again by itself, for about a day when the
provider takes no more requests (`error_code` `ai_limit`) or does not answer at all (`ai_failed`), for three days when
the provider refuses the key or the account (`ai_failed`), and three times within some minutes after any other failure
(`ai_failed`). When a budget in money is used up (`ai_budget`, [budgets](../cloud/budgets.md)) it waits for the next day,
week or month of it, or until somebody raises it, and its workspace may sleep meanwhile. The code and the provider's words
(`error_message`, secrets masked) stand on the run only until it goes on. The run's page says it, and "Agents at work" lists the run as waiting. After the last try the run ends `failed` with
`thread_failed` and the same words; **Try again** on its page opens the dialog for a new run of the item.

A run that builds has six steps in each of its rounds (CWK-2, `work_item_run_steps`; the switch `specs.run_steps`): plan,
build, a second agent checks, tests, tries it out, pull request. The runner's `work_item_thread.steps` events say how they stand;
platform-api believes them only where it cannot look itself: the step "Pull request" is done only when the run's pull request is known.
**Ask for a change** (`POST /api/v1/orgs/<org>/cloud-runs/<id>/changes`) gives a run that ended another round: the same run is `queued`
again, and its thread gets the words.

- **`HandoffCloudRunsFailing`**: more than 25% of the runs that ended in the last hour (at least 10) ended `failed`,
  or `refused` with any code other than `quota_exceeded` (the plan's quota refusing a wake is the organisation's limit,
  not an outage). People see the run end on the item with a comment ("The cloud run failed: …", "The cloud run was
  refused: …" or "The cloud run did not start: …").
- **`HandoffRunnerUnavailable`**: more than 5 runs ended `failed` / `runner_unavailable` in 15 minutes: the
  workspace's runner did not answer the start after 3 attempts with PLT-02's backoff, or the run was still `queued` or
  `starting` after `RUNNER_START_TIMEOUT_SECONDS` and a minute (the watchdog, `handoff.watchdog`). People see "The
  workspace did not start or answer in time." Their item keeps its status; nothing ran.

The codes a run ends with (`error_code`, shown on the run and in `handoff_cloud_runs_total{error_code}`):

| Code | Status | Meaning |
|---|---|---|
| `runner_unavailable` | failed | The runner did not start or answer in time. |
| `quota_exceeded` | refused | The plan's quota refused waking the workspace (`runners.running.max`, `runner.seconds.monthly`). |
| `feature_disabled` | refused | The kill switch was off when the run was about to start. |
| `workspace_unavailable` | refused | The workspace cannot run now: its owner left, it or the organisation is suspended, waking is off, or the person who asked is no longer its owner or editor. |
| `workspace_gone`, `requester_gone`, `repository_gone` | failed | The workspace, the person who asked, or the repository was removed before the run started; `workspace_gone` also ends an active run whose workspace was deleted, at its next re-read (within 10 minutes). |
| `repository_archived` | failed | The repository was archived on its Git host before the run started, so nothing could be pushed there. |
| `project_read_only` | stopped, refused | The system of the item's project was switched off, so the project can only be read. |
| `start_failed` | failed | The runner answered the start with an error (or a code platform-api does not know). |
| `threads_off`, `invalid_input`, `project_not_found`, `folder_missing`, `folder_not_trusted`, `paused`, `daily_cap`, `cost_limit`, `budget_invalid`, `disk_full` | refused | The runner refused the start with that code (M1's `WORK_ITEM_THREAD_REFUSALS`). |
| `thread_gone` | refused | A change was asked for, and the workspace no longer has the run's thread (its data was reset, or the thread was deleted). A new run works. |
| `thread_failed` | failed | The thread failed; its masked summary is the run's `errorMessage`. |
| `stopped_by_person`, `budget_reached`, `thread_stopped` | stopped | Stop was pressed, the thread reached the run's budget ("Stopped at its budget."), or it stopped for another reason. |
| `project_archived` | stopped | Its project was archived while it worked or waited, where nobody could stop it any more. |

A run that ended with its project (`project_archived`, `project_read_only`) changes nothing in the project's items any more, whatever
its thread still reports: no status, no comment, no link. The run itself says why it ended. Of a pull request that is merged meanwhile,
the item hears when the project is open again.

`startCloudTask` refuses before any run exists with `run_as_no_access` (403: the person the automation runs as is not
the owner or an editor of the workspace it named, or has no workspace that holds a repository of the project; the
automation's owner adds that person to a workspace or picks another person), `feature_disabled`, `budget_invalid`,
`quota_exceeded` and the work item's own refusals (`item_closed`, `run_active`, `assigned_to_other`, `waits_for_open`).

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Runs that ended: `sum by (outcome, error_code) (increase(handoff_cloud_runs_total{job="nexgile-platform-api"}[1h]))`.
- From the request to the thread running: `histogram_quantile(0.95, sum by (le) (rate(handoff_cloud_run_start_seconds_bucket[1h])))`.
- Thread changes applied and ignored: `sum by (result) (increase(handoff_sync_events_total[1h]))` (`applied`,
  `duplicate`, `unknown_run`, `wrong_workspace`, `resynced`).
- Steps applied and ignored: `sum by (result) (increase(handoff_step_events_total[1h]))` (`applied`, `duplicate`, also for an
  earlier round, `unknown_run`, `wrong_workspace`, `no_steps`).
- Changes that were tried out in the running application: `sum by (result) (increase(handoff_tries_total[1h]))` (`applied`, `duplicate`, also
  for an earlier round or a run that was stopped, `unknown_run`, `wrong_workspace`, `no_steps`).
- Requests refused at a limit: `sum by (limit) (increase(handoff_budget_refusals_total[1h]))` (`person_rate`,
  `active_runs`, `daily_budget`).
- Runners: PLT-07's workspace and runner dashboards (`RunnersNearCapacity`, runner starts and failures) and PLT-15's
  gateway, since every run starts on the workspace's runner.
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "handoff.*"`. Each line has `run_id` and
  `org_id` (and the item's key as `item`, workspace and thread ids where it has them), never the brief, the task or the
  thread's summary:
  - `handoff.run_requested` (`item`, `workspace_id`, `source`, `budget_usd`; a cloud task's has `item` null and
    `task` true), `handoff.run_started`
    (`thread_id`, `attempt`, `duration_ms` from the request), `handoff.run_finished` (`status`, `error_code`,
    `spent_usd`);
  - `handoff.start_retry` and `handoff.start_failed` (`attempt`, `error_code`, `detail`: PLT-15's reason),
    `handoff.start_refused` (`code`), `handoff.run_unavailable` (the watchdog), `handoff.run_refused` (`limit`);
  - `handoff.event_ignored` (`reason`: `wrong_workspace`, `unknown_run`, `duplicate`), `handoff.status_sync_off`,
    `handoff.item_change_refused` and `handoff.comment_refused` (`code`), `handoff.stop_unsent`,
    `handoff.late_thread_stopped`, `handoff.resynced`, `handoff.resync_failed`, `handoff.workspace_gone` (an active
    run whose workspace was deleted), `handoff.no_pr_checked` (`commented`:
    whether the item was told the run finished without a pull request);
  - CWK-2: `handoff.steps_ignored` (`reason`, as the metric's results), `handoff.change_requested` (`round`, `held_by`),
    `handoff.change_not_taken` (the workspace answered with another round: its image is older than rounds), `handoff.plan_refused`
    (`code`: the plan was not put on the item);
  - CWK-4: `handoff.try_ignored` (`reason`, as the metric's results), `handoff.try_recorded` (`test_run_id`, `cases`), `handoff.try_refused` (`code`:
    the rules of the tests did not take the results; they are not tried again), `handoff.try_not_told` (`why`: `not_found`, `closed`,
    `merged`, `another_branch` or what the Git host refused; the pull request stays as it is, also without what the checks of CWK-3 left). Never a
    line, a sentence, a finding or an address.
- Audit: `work_item.cloud_run_requested`, `_started`, `_finished`, `_stopped`, `_change_requested` and `_taken_over` on the item, with
  the run id, the key, the status, the codes and the amounts.

## First 5 minutes

1. Which code dominates (the runs-that-ended query)? `runner_unavailable`: see
   [Runner unavailable](#runner-unavailable). `start_failed` or one runner refusal code everywhere: a runner image or
   M1 problem; read the runner's logs of one such run. `thread_failed`: the threads themselves fail; read a few runs'
   `errorMessage` (masked) and the runner's thread logs, and check the organisations' AI connections (WEB-17).
2. One organisation or many? Group the `handoff.run_finished` lines by `org_id`. One organisation points at its
   workspaces, its plan or its AI connection; many point at runners, the gateway, a deploy or a model provider.
3. Find a run: from a person's report (the run id is on the item's run panel and in
   `GET /api/v1/orgs/<org>/cloud-runs/<id>`, or the item's runs in `GET /api/v1/orgs/<org>/work-items/<key>/cloud-runs`)
   or from the logs: `| event =~ "handoff.*" | run_id = "<id>"`. In the database, as the organisation:
   `begin; set local app.org_id = '<org>'; select status, error_code, error_message, workspace_id, thread_id,
   runner_project_id, branch, pr_url, spent_usd, thread_state, created_at, started_at, finished_at from
   work_item_runs where id = '<id>'; rollback;`.
4. Its jobs: `select kind, status, attempts, last_error, run_at from jobs where payload->>'runId' = '<id>'` (as the
   system role): `handoff.dispatch` (3 attempts), `handoff.watchdog`, and `handoff.resync` (every 10 minutes while the
   run is not final, for 7 days; with `"noPr": true`, the check a minute after it finished without a pull request).
5. Did a deploy of platform-api or of the runner image happen in the last hour?

## Mitigations

- **Stop one run**: the person who asked, the workspace's owner or a project Admin presses Stop on the run, or
  `POST /api/v1/orgs/<org>/cloud-runs/<id>/stop`. The run ends `stopped` / `stopped_by_person` at once and the runner
  is told to stop the thread (`threads:stopThread`); a runner that cannot be reached logs `handoff.stop_unsent`: stop
  the thread from the workspace's thread pane once the runner is back (a thread that starts after its run ended is
  stopped by the dispatch, `handoff.late_thread_stopped`). Only when the API cannot be
  used, end it in the database as the organisation: `begin; set local app.org_id = '<org>'; update work_item_runs set
  status = 'stopped', error_code = 'stopped_by_person', finished_at = now(), updated_at = now() where id = '<id>' and
  finished_at is null; commit;`, then stop the thread from the workspace's thread pane.
- **Runs misbehave or cost too much everywhere**: turn the kill switch off, `kill specs.run_in_cloud`
  ([kill-switches.md](kill-switches.md#specsagent_drafting-specsrun_in_cloud-specsautomations)). Run in cloud answers
  403 `feature_disabled`, queued runs end `refused` / `feature_disabled` without reaching a runner, and running threads
  keep running (they are people's work): stop them one by one as above. Their events still move the items.
- **A run's item stays where a person put it**: when a person changes the item's status during a run, the run turns
  status sync off (`handoff.status_sync_off`) and leaves the status alone; it still links the pull request and comments.
  That is the rule, not a fault.

### Runner unavailable

- The runner did not answer: follow PLT-07's and PLT-15's runbooks (runner starts, capacity, the gateway). Nothing needs
  to be done for the runs: they end with a comment on the item, the item keeps its status, and the person presses Run
  in cloud again. A retried start never makes a second thread (the runner answers the first thread of a run again).
- Many `start_retry` lines with `detail` `workspace_unavailable` for one organisation: its workspaces cannot wake
  (suspended, waking off); its owner or an admin fixes that.

### The steps stand still, or a change does nothing

- A run whose steps all say "waits" while its thread works: the workspace's runner is older than the steps (it takes the request and
  reports none). Nothing is wrong with the run; a workspace gets the new image when it starts again.
- `handoff.change_not_taken`: the same for **Ask for a change**. The run ends `failed` / `start_failed` ("The workspace did not take the
  change."), its pull request and branch stay. Restart the workspace, then ask again.
- Steps that say "done" and are not: turn the steps off, `kill specs.run_steps`
  ([kill-switches.md](kill-switches.md#specsrun_steps)); the runs themselves go on. The rules of what is believed are `believed` in
  `apps/platform-api/src/handoff/steps.ts`.
- "Tries it out" says that the workspace cannot do it: its image is older than that. It gets the new one when it starts again.

### "Second agent checks" says that nobody checked the change

- "The second agent gave no usable answer": the organisation's AI connection answered with an error, a limit or something else than the
  question asked for, twice in a round. The runner logs `[threads] thread <id>: not checked` with the reason; check the connection as for a thread that
  fails. The run went on, and the pull request says it in its first line. **Ask for a change** has the next round checked again.
- "What the checks may cost was used up": all checks of a run cost at most a quarter of its budget. A large change needs a larger budget.
- It finds too much that is no problem, or costs too much: `kill specs.run_check` ([kill-switches.md](kill-switches.md#specsrun_check)). Runs
  then go from the build to the tests.

### The pull request does not say how the change was tried out, or what is left

- The job `handoff.tried` writes both (`apps/platform-api/src/handoff/pull-request-text.ts`; nothing in the workspace does): how it was tried out once the
  step "Tries it out" ended, and what the second agent's checks left once the thread has reported, when the pull request is known. The page of the run lists what
  is left in any case (`work_item_run_steps.left_over` of the step `check`; `told_key` says what the pull request has). Look for a job of this kind that
  failed (`select status, attempts, last_error from jobs where kind = 'handoff.tried' order by created_at desc limit 20`), then for
  `handoff.try_not_told` with the run's id. `access` and `scope`: the connection may not write pull requests (GitHub: the app's
  permission "Pull requests: write").
- It is written once when the try is over, and again when its film arrived (the key in `work_item_run_tries.told_key` then ends in `:film`): until then the table has no
  times and there is no picture. A picture that does not show: its address answers 404 when the repository is public, when the project turned
  the picture off, or when the run is gone. The Git host fetches it from the platform's public address, so that has to be reachable for the host.
- A person who edits the description keeps their words: only what stands between `<!-- nexgile:tried-out -->` and
  `<!-- /nexgile:tried-out -->`, or between `<!-- nexgile-left-for-you -->` and `<!-- /nexgile-left-for-you -->`, is written again, and only when
  there is something new to say. A box that somebody ticked stays ticked. The line with `<!-- nexgile-not-checked -->` goes away once a later round was checked.

### A run has no video

- The page of the run says why. "The storage of the organisation is full": `work_item_run_films.no_room`; free storage or raise its limit, the next try has a
  video again. Its days are over: `spec_projects.settings.runVideos.days` (90 when the project says nothing); the pictures stay.
- It never came: `select id, created_at, arrived_at, upload_id is not null as uploading from work_item_run_films where run_id = '<run>'`. Without a row the
  workspace did not send it: look in its runner's log for `[run-films]`. Its image may be older than films; it gets the new one when it starts again.
- Videos are deleted by the daily job `handoff.films.sweep`. A video whose days are over is refused from that minute on, also before the job.

### The budget refusal

- A person's run is not refused at the organisation's limits: it is `queued` with `work_item_runs.held_by` set to
  `daily_budget` when the runs of the UTC day, counting what finished runs spent and the whole budget of each run that started
  and is not final, would pass `HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD` (default 200 USD), or to `active_runs` when
  `HND_CLOUD_RUNS_ACTIVE_PER_ORG` runs (default 20) are at work. The job `handoff.room` starts held runs when a run ends, and
  `handoff.waiting` looks at each every ten minutes. With 500 runs waiting, the next answers 402 `quota_exceeded` with
  `details.limitKey` `handoff.cloud_run.waiting_runs`.
- An automation's run is refused at the same limits: 402 `quota_exceeded` with `details.limitKey`
  `handoff.cloud_run.daily_budget` or `handoff.cloud_run.active_runs`. A person's 21st request in an hour answers 429
  `rate_limited` (`HND_CLOUD_RUNS_PER_PERSON_PER_HOUR`; stories handed over at once are one request). A run's own budget is at
  most `HND_CLOUD_RUN_MAX_BUDGET_USD` (422 `budget_invalid` above it); the runner stops the thread when it reaches it
  (`budget_reached`).
- Held runs that do not start although there is room: look for failed `handoff.room` and `handoff.waiting` jobs of the
  organisation.
- A few refusals on a busy day are expected: the limits protect the organisation. When the limit is too low for normal
  use, raise the variable (an environment variable of platform-api, [platform-api.md](../cloud/platform-api.md)) and
  restart; the day resets at midnight UTC either way. When one organisation's runs spend far more than others', look
  at its runs for a loop (the same item run again and again) before raising anything.

It is over when the runs-that-ended query shows failures and runner refusals under 25% for an hour and
`runner_unavailable` stays at 5 or fewer in 15 minutes, and the people who reported it can run their items.

## When to escalate

- More than half of all runs failing for an hour, or together with a runner or gateway page: raise to a page and follow
  PLT-07's and PLT-15's runbooks.
- A run that changed an item of another organisation or workspace, an item moved to Done by a run (only SPC-12 does
  that, on a merge), brief or summary text in a log line or an audit row, or a thread that kept running past its budget:
  that is a bug in HND-02; turn `specs.run_in_cloud` off, call the owner of HND-02 and follow
  [security-incident.md](security-incident.md).
