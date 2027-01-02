---
owner: SAG-01
last_reviewed: 2026-12-02
alerts: [SpecsAgentJobsFailing, SpecsAgentDailyCostReached]
---
# Agent jobs failing or at their cost limit

Status: Proposed with SAG-01 (#393). Alerts: `SpecsAgentJobsFailing` and `SpecsAgentDailyCostReached` (both ticket),
in `infra/observability/alerts/specs-agents.yaml`.

## What it means

"Draft with agent" and "Ask agent" on a spec document create an agent job (`agent_jobs`). PLT-02's worker dispatches it
(`specs.agent_job.dispatch`): it makes or finds the spec project's agent workspace, calls the runner
(`specs:runAgentJob`, PLT-15, service `specs-agent`), and waits for `specs:agentJobFinished`. The runner runs one
read-only turn on the organisation's default shared AI connection (WEB-17: the agent workspace has no connection of
its own, since nobody can open it); the answer becomes suggestions (SPC-04) that a person accepts or
rejects. Nothing is applied by the agent.

- **`SpecsAgentJobsFailing`**: more than 20% of the jobs that ended in the last 30 minutes (at least 10) ended `failed`
  with `runner_unavailable` (the runner could not be reached after 4 attempts with backoff), `turn_failed` (the runner
  answered with an error, or the model failed) or `lost` (no answer within the job's timeout plus 60 s, or the
  connection to the runner dropped a fourth time while waiting). The first three times a job goes back to the queue for a
  second and joins the same turn, which went on in the runner: its answer is paid once. Each time leaves the line
  `specs.agent_job.line_cut` in the log; many of them at once say that the platform or the runner is too busy to answer.
  People see "The agent could not be reached. Try again in a few minutes." or "The agent stopped with an error". Their
  documents are unchanged.
- **`SpecsAgentDailyCostReached`**: one instance refused more than 3 organisations at the day's agent cost limit
  (`SPECS_AGENT_ORG_DAILY_COST_USD`, default 25 USD per organisation and UTC day, counting what finished jobs cost plus
  the cap of each job still running) in the last hour. Those people get 402 `quota_exceeded`
  (`details.limitKey: 'specs.agent.daily_cost'`) until midnight UTC.

Other failures are not outages: `no_document` (the model answered without a document), `cost_limit` (one job reached
`SPECS_AGENT_JOB_MAX_COST_USD`), `timeout`, `too_many_pending` (500 suggestions wait in the document), `target_gone` and
`project_read_only` (the system of the project was switched off while the job waited or ran; `refused` or `canceled`).

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Jobs that ended: `sum by (kind, status) (increase(specs_agent_jobs_total{job="nexgile-platform-api"}[30m]))`.
- Failures by code: `sum by (error_code) (increase(specs_agent_job_failures_total{job="nexgile-platform-api"}[30m]))`.
- Refusals at a limit: `sum by (limit) (increase(specs_agent_limit_refusals_total[1h]))` (`person_rate`, `daily_cost`,
  `jobs_daily`) and `specs_agent_daily_cost_orgs` per instance.
- Duration and cost: `histogram_quantile(0.95, sum by (le) (rate(specs_agent_job_duration_seconds_bucket[30m])))` and
  `histogram_quantile(0.95, sum by (le) (rate(specs_agent_job_cost_usd_bucket[1h])))`.
- Runners: PLT-07's workspace and runner dashboards (`RunnersNearCapacity`, runner starts and failures), since every job
  runs in the project's agent workspace.
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "specs.agent_job.*"`. Each line has
  `job_id` and `org_id`, never a prompt, instruction, document or answer:
  - `specs.agent_job.finished`: `status`, `error_code`, `error_detail` (the runner's short code), `duration_ms`,
    `cost_usd`, `suggestion_count`, `skipped_count`;
  - `specs.agent_job.dispatched` (`attempt`), `specs.agent_job.runner_unavailable` (`attempt`, `detail`),
    `specs.agent_job.lost`, `specs.agent_job.refused` (`limit`), `specs.agent_job.cancel_unsent`,
    `specs.agent_job.result_failed`, `specs.agent_job.late_suggestions`.
- Logs (runner): the runner of the agent workspace logs `SPECS_AGENT_JOB: job <id> started in session <session>` and
  `SPECS_AGENT_JOB: job <id> ended <error> (<detail>) after <n> s, cost <usd> USD`.

## First 5 minutes

1. Find a job: from a person's report (the job id is in the panel and in `GET /api/v1/orgs/<org>/agent-jobs/<id>`) or
   from the logs: `| event = "specs.agent_job.finished" | job_id = "<id>"`. In the database, as the organisation:
   `begin; set local app.org_id = '<org>'; select status, error_code, error_detail, workspace_id, runner_session_id,
   model, cost_usd, created_at, started_at, finished_at from agent_jobs where id = '<id>'; rollback;`.
2. Which code dominates (the failures-by-code query)?
   - `runner_unavailable`: the runner could not be reached. `error_detail` is PLT-15's reason (`workspace_unavailable`,
     `timeout`, `disconnected`, `workspace:<code>` when the agent workspace could not be made). Check PLT-07's runner
     alerts and capacity first.
   - `turn_failed`: `error_detail` is the runner's code: `runner_error:…` (the runner refused the call, for example
     `Workspace not found`), `turn_error`, `turn_stalled`, `turn_timeout`, `turn_stopped`, `reply_too_large`. Read the
     runner's `SPECS_AGENT_JOB` lines for that job id: a provider error (the organisation's shared AI connection: an expired
     key, a model that does not exist, the provider down) shows up there; a runner with no connection at all ends
     the turn the same way. WEB-17's `ai.connections.list` and `ai.policy.get` show the organisation's shared connections,
     their scope and the default ([organisation-ai.md](../cloud/organisation-ai.md)).
   - `lost`: `error_detail` is the status the watchdog found (`dispatched`, `running`) or `subscription_closed` and
     PLT-15's reason. Many at once point at a platform-api restart or the runner connections (PLT-15's gateway).
3. One organisation or many? Group the `specs.agent_job.finished` lines by `org_id`. One organisation points at its
   shared AI connection or its agent workspace; many point at runners, the gateway or a deploy.
4. Did a deploy of platform-api or of the runner image happen in the last hour?
5. For `SpecsAgentDailyCostReached`: which organisations (`| event = "specs.agent_job.refused" | limit = "daily_cost"`)
   and what their jobs cost today (`sum(cost_usd)` of `agent_jobs` finished since midnight UTC, per organisation).

## Mitigations

- **Runners cannot be reached** (`runner_unavailable`, `lost`): follow PLT-07's and PLT-15's runbooks. Nothing needs to
  be done for the jobs: they end with a clear message, documents are unchanged, and people press Draft again.
- **A stuck job** (`dispatched` or `running` past `SPECS_AGENT_JOB_TIMEOUT_MS`): the watchdog ends it `lost` 60 s after
  its timeout. A check of depth (`check_depth`) may take 20 minutes more: the time in which its questions wait for the memory of the runner
  does not count (`did not start: the memory is taken by the turns that work now` in the runner's log). To end one sooner, a project Admin cancels it (`POST /api/v1/orgs/<org>/agent-jobs/<id>/cancel`); the
  runner is told to stop its turn. Only when the API cannot be used, end it in the database as the organisation:
  `begin; set local app.org_id = '<org>'; update agent_jobs set status = 'canceled', error_code = 'canceled',
  instruction = null, selection = null, sources = null, finished_at = now() where id = '<id>' and finished_at is null;
  commit;` (a final row may not keep a picked passage's text, GRN-6.1; `sources = null` also drops the sources' names,
  which the API's own cancel keeps).
- **One organisation's AI connection fails** (`turn_failed` with a provider error for one organisation): tell the
  organisation's owner or an admin to fix its shared AI connection (one for every workspace, the default one;
  [organisation-ai.md](../cloud/organisation-ai.md)); the runner logs never contain the key.
- **The agent misbehaves or costs too much everywhere**: turn the kill switch off, `kill specs.agent_drafting`
  ([kill-switches.md](kill-switches.md#specsagent_drafting-specsrun_in_cloud-specsautomations)). New jobs answer
  `feature_disabled`, queued ones end `refused`, running ones are stopped within 10 seconds. Suggestions already made
  stay for people to decide.
- **Drafts read too much through the Specs tools, or a tool misbehaves** (KB-1.2: many `mcp.request` lines of the
  client `nexgile-specs-agent` during jobs, or jobs reaching their cost cap after long reads): turn off only the tools,
  `kill specs.agent_job_tools` (per organisation with a rule). The next jobs run with the five passages only, as
  before; a running job keeps its token until it ends (at most 15 minutes). The log line `specs.agent_job.dispatched`
  says `specs_tools: unreachable` when the runner could not reach `SPECS_AGENT_MCP_URL` (its egress or `/mcp` is down):
  those jobs ran without the tools.
- **The sources people pick misbehave** (GRN-6.1: drafts with `sources` failing or costing much more than others, or a
  source that should not reach the agent): `kill specs.agent_job_sources` (per organisation with a rule). New requests
  with sources answer 403 `feature_disabled`; jobs dispatched while it is off run without their sources, as before
  GRN-6; drafts without sources are not affected.
- **The guesses' comments misbehave** (GRN-6.2: comments by "<name>'s agent" on the wrong passages, too many, or the log
  line `specs.agent_job.guesses_stopped` often): `kill specs.agent_job_guesses` (per organisation with a rule). The
  next jobs are not asked for guesses and an answer's guesses are ignored; suggestions are not affected. A job's
  comments are the `spec_comment_threads` whose first comment (`spec_comments`) has `source = 'agent'` and
  `source_ref->>'agentRunId'` the job's id; people resolve or delete them as any comment.

### The day's cost limit

- A few organisations at the limit on a busy day is expected: the limit protects them. Look at what their jobs cost:
  jobs near `SPECS_AGENT_JOB_MAX_COST_USD` each point at large documents or an expensive model on the owner's
  connection.
- One organisation needs more: its owners and admins raise its own limit under Settings > AI
  ([what agents may spend](../cloud/organisation-ai.md#what-agents-may-spend)), up to `AGENT_LIMITS_MAX_SPECS_DAY_USD`. No restart.
- When the limit is too low for normal use everywhere, raise `SPECS_AGENT_ORG_DAILY_COST_USD` (an environment variable of
  platform-api, [platform-api.md](../cloud/platform-api.md)) and restart; the refusals stop at once. The day resets at
  midnight UTC either way.
- When one organisation's jobs cost far more than others', check its jobs for a loop (the same document drafted again
  and again) before raising anything.

It is over when the failures query stays under 20% for 30 minutes, or `specs_agent_daily_cost_orgs` is back to 3 or
fewer, and the people who reported it can run their jobs.

## When to escalate

- More than half of all jobs failing for an hour, or together with a runner or gateway page: raise to a page and follow
  PLT-07's and PLT-15's runbooks.
- A document changed by an agent without a person accepting it, an agent that approved a phase, instruction or document
  text in a log line, or a job that kept running past its cap: that is a bug in SAG-01 (and threat T3 of the threat
  model); turn `specs.agent_drafting` off, call the owner of SAG-01 and follow
  [security-incident.md](security-incident.md).
