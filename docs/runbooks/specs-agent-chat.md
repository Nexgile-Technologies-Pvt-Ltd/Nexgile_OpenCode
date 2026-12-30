---
owner: SAG-09
last_reviewed: 2026-12-04
alerts: [SpecsAgentChatTurnsFailing, SpecsAgentChatToolsUnreachable]
---
# Ask the agent: answers failing or made without the Specs tools

Status: Proposed with SAG-09 (#433). Alerts: `SpecsAgentChatTurnsFailing` and `SpecsAgentChatToolsUnreachable` (both
ticket), in `infra/observability/alerts/specs-agent-chat.yaml`. Kill switch: `specs.agent_chat`
([kill-switches.md](kill-switches.md#specsagent_chat)). What people see and are told: [Ask the
agent](../specs/ask-the-agent.md).

## What it means

Ask the agent is a chat inside a spec project. A person asks a question; the platform stores it with an empty answer
(`streaming`) and asks the runner of the project's agent workspace for one turn. The turn reads the project through
HND-01's `/mcp` (the read tools: specs, knowledge base, code) with a short-lived token of that person
(`nexgile-specs-agent`, `specs:read`, at most 15 minutes, revoked when the turn ends), so the agent sees only what the
person may see. With AGT-2's `specs.agent_writes` on, the token also holds `specs:write` bound to the turn: the agent
may suggest changes, comment on documents and comment on work items as that person, in the chat's project, until the
answer ends (source `agent`; kill switch [`specs.agent_writes`](kill-switches.md#specsagent_writes)). The answer cites its sources; the platform turns the citations into links and drops any the person
cannot read. Changes the answer proposes become suggestions or work items only when the person presses the button.
A question may also point the agent at up to 30 items the person can read (AGT-4: documents, headings and passages of
them, work items, feedback, themes, knowledge files, members); the turn reads them again as the person and puts their
text before the question, 200,000 characters in all, and fewer when the whole message would be over the 400,000
characters the runner takes (kill switch
[`specs.agent_chat_references`](kill-switches.md#specsagent_chat_references)). A prompt that is too large for the
model shows as `turn_failed`: turn the switch off for the organisation while it is looked at.
A question may also send up to 20 files the person attached (AGT-4.2: documents and images, 25 MB each); see
[Attached files](#attached-files).
Chats are personal: nobody else, project admins included, reads them.

An answer ends `done`, `canceled` (the person pressed Stop, deleted the chat, or the kill switch was turned off), or
`failed` with one of these codes:

- `runner_unavailable`: the runner of the project's agent workspace could not be reached.
- `turn_failed`: the runner answered with an error, or the model failed (often the organisation's shared AI
  connection: an expired key, a model that does not exist, the provider down).
- `lost`: the instance that held the answer went away. An instance that shuts down ends the answers it holds
  itself; one that crashed leaves them to the PLT-02 job `agent_chat.watchdog`, two minutes after their timeout.
- `cost_limit`: one answer reached `SPECS_AGENT_CHAT_MAX_COST_USD` (0.50 USD); `timeout`: it ran past
  `SPECS_AGENT_CHAT_TIMEOUT_MS` (3 minutes). These two are counted as their own outcomes, not as failures. An answer
  that runs a workflow skill (Get started, Reverse engineering) or Demand list (SCP-1) or Parity (RPL-1) has `SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD` (5 USD)
  and `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS` (15 minutes) instead (BRN-1.1); an automation's answer has the same time and
  the cost limit of its run. A turn whose agent takes such a skill by itself (`read_skill`) gets both while it runs, through
  the runner's channel `specs:agentChatLimits` (#1346): `specs.agent_chat.caps_raised`. The log line
  `specs.agent_chat.turn_started` has `max_cost_usd` and `workflow_caps` (the workflow, `none`, or `daily_cost` when
  the day's agent cost had no room for the workflow's cap, so the answer had the turn's own). The workflow's saved
  state keeps its last finished step, so the next chat carries on from there.

- **`SpecsAgentChatTurnsFailing`**: more than 20% of the answers that ended in the last 30 minutes (at least 10)
  ended `failed`. People see "The agent could not answer" under their question. Their documents are unchanged.
- **`SpecsAgentChatToolsUnreachable`**: more than 10 answers in 15 minutes were made without the Specs tools. The
  runner could not reach `SPECS_AGENT_MCP_URL` (its egress list or the address is wrong), or `/mcp` refused the
  agent tokens. The agent still answers, from the project's documents included with the question (no knowledge files,
  no code), and the answer says so ("The Specs tools were not reachable for this answer"). People get answers with
  fewer citations.

An answer that works on an area of a long recovery run ([../specs/recovery-runs.md](../specs/recovery-runs.md)) is an answer of this
kind too, without a person who waits: it counts in the same metrics, and its area is tried again. Turn off
[`specs.recovery_runs`](kill-switches.md#specsrecovery_runs) when only those fail.

Refusals before a turn starts are not outages: 409 `turn_in_progress` (one answer streams per chat; AGT-9's Queue and
Steer send with a `delivery` instead), 422 `limit_reached` with `queued_messages` (3 messages already wait), 409
`chat_full` (200 messages), 429 `rate_limited` at the person's daily answers (`SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY`, 60),
402 `quota_exceeded` at the organisation's daily agent cost, which answers share with agent jobs
([specs-agent-jobs.md](specs-agent-jobs.md#the-days-cost-limit)).

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Answers that ended: `sum by (outcome) (increase(specs_agent_chat_turns_total{job="nexgile-platform-api"}[30m]))`.
- Answers without the tools: `sum(increase(specs_agent_chat_tools_unreachable_total{job="nexgile-platform-api"}[15m]))`.
- Time to the first text and to the end: `histogram_quantile(0.95, sum by (le) (rate(specs_agent_chat_first_token_seconds_bucket[30m])))`
  and `histogram_quantile(0.95, sum by (le) (rate(specs_agent_chat_turn_seconds_bucket[30m])))`.
- Cost: `histogram_quantile(0.95, sum by (le) (rate(specs_agent_chat_cost_usd_bucket[1h])))`.
- Refusals at a limit: `sum by (limit) (increase(specs_agent_limit_refusals_total{limit=~"chat_.*"}[1h]))`
  (`chat_turns_daily`, `chat_daily_cost`). Writes refused until the team's writing rules are read (SSK-2.2):
  `sum(increase(specs_agent_limit_refusals_total{limit="rules_not_read"}[1h]))`.
- Open answer streams: `sum(specs_agent_chat_sse_connections)`.
- Proposals applied: `sum by (kind) (increase(specs_agent_chat_proposals_applied_total[1d]))`.
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "specs.agent_chat.*"`. Lines carry
  `org_id`, `chat_id` and `message_id`, never a question, an answer, a citation or a token:
  `specs.agent_chat.turn_started`, `specs.agent_chat.turn_running` (`session_id`, `continued`, `tools_reachable`),
  `specs.agent_chat.turn_finished` (`status`, `error_code`, `duration_ms`, `cost_usd`, `tool_calls`,
  `tools_unreachable`), `specs.agent_chat.caps_raised` (`workflow_caps`, `max_cost_usd`),
  `specs.agent_chat.tools_unreachable`, `specs.agent_chat.purged`; and when something went
  wrong: `specs.agent_chat.runner_unavailable` and `specs.agent_chat.runner_lost` (`detail`: the runner call's
  reason), `specs.agent_chat.caps_not_raised` (`reason`: `ending`, or why the
  runner's call failed; a runner from before the channel does not know it), `specs.agent_chat.turn_refused` (the runner answered an error), `specs.agent_chat.deadline` (the holding
  instance ended the turn 30 s after its timeout), `specs.agent_chat.kill_switch`, `specs.agent_chat.ended_elsewhere`,
  `specs.agent_chat.lost` (the watchdog, or an instance that shut down, ended it), `specs.agent_chat.cancel_unsent`
  and `specs.agent_chat.token_not_revoked` (the token then expires by itself, at most 15 minutes).

## First 5 minutes

1. Find an answer: from a person's report (the chat's address holds the chat id) or from the logs:
   `| event = "specs.agent_chat.turn_finished" | chat_id = "<id>"`. In the database, as the organisation, without
   reading the text: `begin; set local app.org_id = '<org>'; select id, role, status, error_code, tools_unreachable,
   tool_calls, cost_usd, model, created_at, finished_at from spec_agent_chat_messages where chat_id = '<id>' order by
   created_at; rollback;`.
2. Which code dominates? Group the `specs.agent_chat.turn_finished` lines by `error_code`.
   - `runner_unavailable` or `lost`: runners or the platform-api instances. Check PLT-07's runner alerts and capacity,
     and whether platform-api restarted. Agent jobs ([specs-agent-jobs.md](specs-agent-jobs.md)) use the same agent
     workspaces and fail the same way.
   - `turn_failed`: read the runner's logs of the project's agent workspace. A provider error for one organisation
     is its shared AI connection ([organisation-ai.md](../cloud/organisation-ai.md)).
3. One organisation or many? Group the same lines by `org_id`. One organisation points at its AI connection or its
   agent workspace; many point at runners, the gateway or a deploy.
4. For `SpecsAgentChatToolsUnreachable`: is `/mcp` up (`SpecsMcpToolFailures`, [specs-mcp.md](specs-mcp.md))? Did
   `SPECS_AGENT_MCP_URL` or the runners' egress change in the last deploy?

## Mitigations

- **Runners cannot be reached** (`runner_unavailable`, `lost`): follow PLT-07's and PLT-15's runbooks. Nothing needs to
  be done for the answers: they end with a clear message and the person asks again.
- **A stuck answer** (`streaming` long past `SPECS_AGENT_CHAT_TIMEOUT_MS`): the person can press Stop, or Delete chat.
  Only when the API cannot be used, end it in the database as the organisation:
  `begin; set local app.org_id = '<org>'; update spec_agent_chat_messages set status = 'failed', error_code = 'lost',
  seq = seq + 1, finished_at = now() where id = '<id>' and status = 'streaming'; commit;`. The chat then takes new
  questions.
- **Answers wait for memory** (the log event `specs.agent_chat.waits_for_memory`, and `SPECS_AGENT_CHAT: chat … waits` in the
  runner's log): each answer has a process of its own (about 200 MB) in the workspace of the project's agent, which takes
  a new one only while there is room. The answers start as others end, for up to 11 minutes. When one project waits often,
  give its agent a larger workspace size.
- **One organisation's AI connection fails**: tell the organisation's owner or an admin to fix its shared AI connection.
- **The agent misbehaves or costs too much everywhere**: turn the kill switch off,
  `bun run admin flags kill specs.agent_chat --reason "<ticket>" --operator <your email>`. Starting a chat and sending a
  message answer 403 `feature_disabled`, streaming answers are canceled within 30 seconds, and reading chats, applying
  proposals and deleting chats keep working. One organisation can be turned off with `--deny-org <slug>`.

### Attached files

Files attached to a question (AGT-4.2) are PLT-17 objects of the class `agent_chat_attachment` and rows of
`spec_agent_chat_attachments`. After the browser's upload is stored and checked, the job
`agent_chat.attachments.extract` converts a document with the knowledge module's extractor (the same
`KNOWLEDGE_EXTRACT_MODE` and caps as knowledge files) and keeps its text; an image keeps its pixels. The chip shows
"Converting" until then, and the person cannot send the question with it before it is ready.

- **Files stay `processing`**: the extractor is slow or down. Look at `specs_agent_chat_attachments_total{outcome}`
  and the logs `specs.agent_chat.attachment_converted` (ids, outcome, reason; never a name or text), and at the
  knowledge runbook's extractor checks ([specs-knowledge.md](specs-knowledge.md)). A job that cannot reach the extractor
  retries three times, then ends the file `failed` / `convert_error`; the person attaches it again later.
- **Many files `refused`**: `reason` starts with `secret_in_attachment` when their text holds a credential (the rule
  and the line, never the value): that is the check working. `upload_rejected` means storage refused the bytes (their
  type did not match, or the antivirus found something).
- **A file misleads the agent** (a planted instruction in an attached document): the agent reads a file's text inside
  `<untrusted_attachment>` tags as data. If it acts on one anyway, turn the files off for the organisation
  ([`specs.agent_chat_attachments`](kill-switches.md#specsagent_chat_attachments)) and open an incident.
- **Retention**: Delete chat deletes the chat's files at once; `agent_chat.purge` and the deletion step
  `agent_chat.person` delete them with their chats. The daily `agent_chat.attachments.sweep` removes uploads never
  finished (after 24 hours), refused and failed files (after a day), files no question took (after 7 days) and objects
  of the class left without their row; it logs `specs.agent_chat.attachments_swept` with its counts.

### Skills

A question can choose one skill of the chat's project (AGT-3, [ask-the-agent.md](../specs/ask-the-agent.md#skills)),
and every answer's instructions list the project's skills (at most 50, with their descriptions) so the agent reads
one with `read_skill` when the question matches it. Skills are `spec_documents` of kind `skill` (SSK-1); an answer
records the skills that reached the agent in `spec_agent_chat_messages.skill_ids` (ids only, at most 20).

- **A skill is refused when the person chooses it** (404 `not_found`, `details.reason` `skill_not_found`): it was
  deleted, belongs to another project, or the person may not read it. That is the check working; nothing is stored.
- **The tools fail or are slow**: `mcp_tool_calls_total{tool="list_skills"|"read_skill",outcome}` and
  `mcp_tool_duration_ms{tool}` ([specs-mcp.md](specs-mcp.md)). `denied` is expected (a skill not there, or another
  project than the chat's); `failure` is not.
- **Prompts too large or costly**: a chosen skill puts up to 60,000 characters of its instructions in every message of
  the turn; `read_skill` pages at 100,000. Ask the team to shorten long skills (the Skills tab shows them).
- **A skill makes the agent do what the team did not mean**: a skill is the project members' own instructions, so the
  agent follows it, but it cannot give the agent a tool, a right or a source the turn does not already have (the
  token's tools stay the same). If answers go wrong because of skills, turn them off for the organisation
  ([`specs.agent_chat_skills`](kill-switches.md#specsagent_chat_skills)): choosing a skill answers 403
  `feature_disabled`, turns leave skills out, and the chat goes on without them.
- **Which answers used a skill** (for the person who asks, as the organisation):
  `select id, skill_ids from spec_agent_chat_messages where chat_id = '<chat>' and cardinality(skill_ids) > 0;`.
  Never select `text` for this.

### Skill rules

A skill tied to kinds of writing (`rules: [design.write]`, SSK-2.2, [skills.md](../specs/skills.md#skill-rules)) must
be read, as it is now, before the agent of an answer writes that kind: a suggestion, a new document or work item, a
new title, drafted test cases. A question about a document carries the rules of its kind; for the others the agent
calls `read_skill`. What an answer read is `spec_agent_chat_messages.skill_reads` (`{ "<skill id>": <revision> }`).

- **`rules_not_read` refusals** (`specs_agent_limit_refusals_total{limit="rules_not_read"}`, and
  `mcp_tool_calls_total{tool="suggest_spec_change",outcome="denied"}`): expected now and then; the agent reads the skills
  the refusal names and makes the change again. A burst with no recovery means the agent does not call `read_skill`
  (check that `specs.agent_chat_skills` is on: without it `read_skill` answers `feature_disabled`, and rules are not
  enforced) or reads only part of a long skill (a skill counts as read at its last page).
- **What an answer read** (as the organisation): `select id, skill_reads from spec_agent_chat_messages where chat_id =
  '<chat>' and skill_reads is not null;`. Compare with `select id, revision from spec_documents where id = '<skill>'`:
  a revision above the one read means the skill was edited since, and the next write waits for a new read.
- **Prompts too large or costly**: a question about a document carries up to 60,000 characters of its rules in every
  message of the turn (a session that holds the chat gets them again only when they changed). Ask the team to shorten
  long rules, or untie a skill with `rules: []`.
- **Turn it off** for an organisation with [`specs.skill_rules`](kill-switches.md#specsskill_rules): writes stop
  waiting and prompts leave the rules out; the skills themselves keep working.

### Shared chats

- **A copy should not be on an item** (shared by mistake, or it holds what the item's readers should not read): the
  person who shared it, or an Admin or Owner of the project, presses **Unshare** on the item; that deletes the copy at
  once. Operators can also delete the row, as the organisation:
  `delete from spec_work_item_shared_chats where id = '<share id>';` (the audit row `specs.agent_chat.shared` names the
  share, the chat and the item). Never select `messages` or `title` to find it: use the ids of the audit rows.
- **Too many shares, or the tool's text too large**: turn sharing off for the organisation
  ([`specs.agent_chat_sharing`](kill-switches.md#specsagent_chat_sharing)); the copies stay readable and can be
  unshared. `mcp_tool_calls_total{tool="read_shared_chats",outcome}` counts the tool's calls; `denied` (an item the
  person cannot open, or another project than the chat's) is expected.

### The model of a chat

A chat may name a model of a shared AI connection (AGT-7): `spec_agent_chats.model_connection` and `model_id`, null
for the default. Each turn checks it again: a model still offered goes to the runner as `llmConnection` `org-<slug>`
and `model`; one no longer offered (the AI policy's Allowed models, the connection's models, its workspace scope, or
the connection deleted) answers on the default and marks the answer `model_fallback`.

- **Answers keep falling back**: an owner or admin checks Settings → AI (the connection's models and scope, Allowed
  models). Count them, as the organisation:
  `select count(*) from spec_agent_chat_messages where model_fallback and created_at > now() - interval '1 day';`.
- **A chosen model fails** (its connection's key, its provider): the answers fail as any turn on that connection
  would. The person chooses **Default**; for many people at once, turn choosing off for the organisation
  ([`specs.agent_chat_models`](kill-switches.md#specsagent_chat_models)) and every turn uses the default.
- The runner keeps a chat's session only while its connection and model stay the same: a change of model starts a new
  session with the conversation so far.

### Web search

- **Every search says "I could not search the web just now"**: the search engine blocks the agent workspaces' address
  (a captcha), or the runners cannot reach it. `runner.web_read` lines in a runner's log say which (`outcome`,
  `reason`, `status`, the host only); `mcp_tool_calls_total{tool="search_web",outcome}` counts the calls. The agent
  never gets around a block, by design ([ADR 0017](../adr/0017-specs-agent-web-search.md)). Point
  `SPECS_WEB_SEARCH_URL` at another results page (`{query}` in its query string, https) and restart platform-api, or
  turn web search off ([`specs.agent_web_search`](kill-switches.md#specsagent_web_search)).
- **`runner.web_reader` says `no_gateway` or `no_secret`**: the agent workspace's runner started without the gateway's
  `browse` listener (an egress gateway module older than AGT-8, or `NEXGILE_EGRESS_BROWSE_SECRET` missing): its web
  tools answer as not read. On Fly.io the network policies must allow port 3129 between runners and the gateway
  ([fly.md](../cloud/fly.md)).
- **An answer built on a page that steered the agent**: the page's text reached the model only inside its
  `<untrusted_web_page>` tag, and the agent's tools act as the person, suggestions only. Turn web search off for the
  organisation (owners and admins: **Settings → AI**), or for everyone with the kill switch, and keep the chat's id
  for the report; never select the answer's text to find it.

### Helpers

An answer's helpers (LIV-3) are sessions of their own on the project's runner, beside the agent's. The rows are
`spec_agent_chat_helpers` (`state`, `reason`, `cost_usd`, when each began and ended); never select `title` or `result` to look
into a problem, they are the person's.

- **Answers have no helpers**: the kill switch [`specs.agent_helpers`](kill-switches.md#specsagent_helpers), or the
  organisation's own number is 0 (`settings.specs.helpers`). `specs.agent_chat.no_helpers` in the log means that the runner
  is older than helpers: the answer goes on without them, and restarting the workspace on the new image brings them.
- **Helpers end `memory`**: the agent workspace has no memory for another session. The answer goes on. Lower the
  organisation's number, or give the workspace a larger size.
- **Helpers end `time` or `cost` often**: count the reasons, as the organisation:
  `select reason, count(*) from spec_agent_chat_helpers where ended_at > now() - interval '1 day' group by 1;`. The answer's limits are
  those of a workflow (`SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD`, `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS`) once it asked one, when the day's
  agent cost has room for them.
- **A person cannot stop one helper** (503 `unavailable`, `specs.agent_chat.helper_not_stopped`): the runner did not answer. Cancel
  still ends the whole answer.
- **A helper's call is refused**: `mcp_tool_calls_total{outcome="forbidden"}` counts what its token may not call. That is the
  design: the token (`oauth_tokens.agent_chat_helper`) gets only what reads.

### Longer work

TIM-1, with `specs.full_depth`: a request to write goes on over several parts of one answer (docs/specs/ask-the-agent.md, "Longer work"). The answer stays
`streaming` until the last part ended; `spec_agent_chat_messages.work` says which part runs, until when it may go on, and what it cost.

- **How many end with nothing**: `specs_agent_chat_writing_total{outcome="nothing"}` against `outcome="written"`. For why, as the organisation:
  `select work->>'endedWhy' as why, count(*), round(avg((work->>'part')::int), 1) as parts from spec_agent_chat_messages where work is not null and finished_at > now() - interval '1 day' group by 1;`
- **It stops for `cost` or `day`**: the numbers of the organisation under Settings, AI ("One request to write", "Specs and Studio in a day"), else
  `SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD` and `SPECS_AGENT_ORG_DAILY_COST_USD`. A part takes at most a third of what is left of the day, so ten at once all get one.
- **It stops for `failed`**: five waits in a row (15 s to 4 min) without an answer of the model or the workspace. Look at both as for any failed answer.
- **It stands still**: the server that holds an answer writes `work_beat_at` every 15 seconds. The job `agent_chat.watchdog` looks every 45 seconds; after 75
  seconds without a word it starts the next part (`errorCode` `lost` in the log). An answer that stands still for more than three minutes means that the
  jobs do not run, or that it waits in line for a workspace.
- **Nobody was told of the end**: the job `agent_chat.work_ended` runs 20 seconds after the end (60 after short work), and tells nobody who read the chat since.
- **Stop all of it**: `kill specs.full_depth`, or `specs.agent_chat` for the whole of Ask the agent. Work that goes on ends with its part.

### Going on in a new chat

A chat that goes on from another one (LIV-6) has `continued_from`, and begins with a question and an answer with `is_summary`: the
answer is the summary of the old chat, written by the project's quick model from `summary-turn.ts`'s prompt without any tool. It is an
answer like any other: its watchdog, its cost, one of the person's day. `specs.agent_chat.went_on` in the log names both chats. Never
select the text of a summary to look into a problem: it is the person's.

- **Summaries fail**: count them as the organisation:
  `select status, error_code, count(*) from spec_agent_chat_messages where is_summary and role = 'agent' and created_at > now() - interval '1 day' group by 1, 2;`.
  `turn_failed` with a runner that answered means that the model wrote nothing; the other codes are those of any answer (above). The new
  chat works without one, and going on again from the old chat has it written again into the same chat.
- **The quick model writes poor summaries**: it is the first small model of the default connection
  (`models.ts` `pickQuickModel`). Take it off the connection, or allow another one, and the next summary is written by that or by the
  default model. The person can correct a summary before their first question.

### Queued and steered messages

A message sent while an answer streams (AGT-9) is a `person` row with `delivery` `queue` or `steer` and `queued_at`:
`queued` while it waits, `steering` while the runner is asked to take a steer, `done` once asked (a taken steer has
`steered_into`, its answer), `failed` with `limit_reached`, `feature_disabled` or `runner_unavailable` when it could
not start. Logs: `specs.agent_chat.waiting` (`delivery`), `specs.agent_chat.steered`, `specs.agent_chat.steer_waits`,
`specs.agent_chat.steer_unsent` (`reason`), `specs.agent_chat.queued_started` (`answer_id`),
`specs.agent_chat.queued_refused` (`error_code`, `refusal`) and `specs.agent_chat.queue_start_failed`.

- **Waiting messages never start**: the next one starts in the transaction that ends the answer, and the PLT-02 job
  `agent_chat.start_queued` starts it when that failed or the instance shut down (look for
  `specs.agent_chat.queue_start_failed`, and for the job's failures). Find them, as the organisation:
  `select id, chat_id, status, delivery, queued_at from spec_agent_chat_messages where status in ('queued', 'steering')
  and queued_at < now() - interval '10 minutes';`. A chat whose answer still streams is the stuck answer above.
- **Steers always wait instead of being taken**: `specs.agent_chat.steer_unsent` with a `reason` means the runner could
  not be reached (the runner's own log says why); `steer_waits` without it means the runner's session was not
  processing the turn any more (the answer was ending). Nothing is lost: the message is asked after the answer.
- **Many `queued_refused`**: the `refusal` says which limit: the person's day, the organisation's cost, or a chat full.
  People see "Not asked:" with the reason and can Remove it.
- **Queue or steer misbehaves** (turns started twice, steers that derail answers): turn
  [`specs.agent_chat_queue`](kill-switches.md#specsagent_chat_queue) off. Sending while an answer streams is then 403,
  and messages that wait end `failed` / `feature_disabled` when their turn would start.

### Plan first

A question sent with **Plan first** (GRN-7) and its answer have `plan_only` true (migration
`0143_agent_chat_plan_first.sql`). The answer's turn gets a token with `specs:read` alone, whatever
`specs.agent_writes` says, and its prompt a `## Plan first` section (with the project's Plan skill, `skill_source`
`builtin/plan`, when the question chose none); the answers to its card start a turn with a `## Carry out the plan`
section (or `## The plan` for a skip) and the usual scopes. A write tool called in a Plan first turn answers the tool
error `insufficient_scope` and is audited as a denied `mcp.tool_called` (`details.code` `insufficient_scope`).

- **A plan wrote something**: it cannot through the Specs tools (the token has no `specs:write`). Check the answer:
  `select plan_only from spec_agent_chat_messages where id = '<answer id>';`, and the token:
  `select scopes from oauth_tokens where agent_chat_message_id = '<answer id>';`. A suggestion or proposal made by the
  turn after the card is the pick being carried out, as designed.
- **Plans keep hitting `insufficient_scope`**: the model ignores the section and tries to write; the answer still ends
  and nothing changed. Look at the `mcp.tool_called` events of the answer's turn; if it keeps failing the person,
  turn [`specs.agent_plan_first`](kill-switches.md#specsagent_plan_first) off.

### Answers without the Specs tools

1. Check `/mcp` first: if `SpecsMcpToolFailures` fires too, follow [specs-mcp.md](specs-mcp.md).
2. Check `SPECS_AGENT_MCP_URL` (platform-api's environment, [platform-api.md](../cloud/platform-api.md)): it must be an
   address the runners can reach. Its `host:port` is on the egress list of `specs_agent` runners; a changed address
   needs a restart of platform-api so the list follows.
3. If `/mcp` answers 401 to the agent tokens (HND-06's `OAuthVerifyErrors` may fire), the internal client
   `nexgile-specs-agent` may be missing: `select id, kind from oauth_clients where id = 'nexgile-specs-agent';` as the
   platform. platform-api adds it when it starts; restart one instance.
4. Answers keep working without the tools, from the documents in the prompt only. If people are being misled, turn
   `specs.agent_chat` off until it is fixed.

It is over when the failures query stays under 20% for 30 minutes, or fewer than 10 answers in 15 minutes are made
without the tools, and the people who reported it get answers that cite the knowledge base and the code again.

## When to escalate

- More than half of all answers failing for an hour, or together with a runner or gateway page: raise to a page and
  follow PLT-07's and PLT-15's runbooks.
- An answer that shows a document, knowledge file or code the person cannot read, a chat read by someone other than
  its owner, a question or answer text or a token in a log line, or an agent that changed something without the
  person pressing a button: that is a bug in SAG-09 (threat T3 of the threat model). Turn `specs.agent_chat` off, call
  the owner of SAG-09 and follow [security-incident.md](security-incident.md).
