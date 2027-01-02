---
owner: OPS-16
last_reviewed: 2026-12-03
alerts: [KillSwitchChanged, FlagRulesUnreadable]
---
# Kill switches

Status: Draft (OPS-16, #494). Alerts: `KillSwitchChanged` and `FlagRulesUnreadable` (ticket), in
`infra/observability/alerts/flags.yaml`, evaluated by Grafana Cloud and posted to the on-call channel through Grafana
IRM (decision D10) once that account exists. How flags work and how a feature adds one: [feature-flags.md](../cloud/feature-flags.md).

A kill switch turns one Cloud or Specs feature off for everyone, or for some organisations, within seconds and
without a deploy. Every change is made with `bun run admin flags …`, needs a reason, and is kept with who made it
(`feature_flag_changes`, a year) and in the audit log (`admin.flag_changed`).

## What it means

- **`KillSwitchChanged`**: someone changed the rules of a kill switch in the last 5 minutes (the `flag` label). It is
  a ticket, not a page: the change is usually an operator's deliberate move during an incident. Check that it was
  meant (below) and that the incident it belongs to is tracked.
- **`FlagRulesUnreadable`**: platform-api instances could not read the flag rules from the database for more than 5
  minutes. Each instance keeps the rules it last read, so nothing switches on or off by itself, but a change made now
  does not apply until the reads work again. A platform-api started while the rules cannot be read uses each flag's
  default: every kill switch on, `cloud.beta_allowlist` off.

A kill switch that is off shows people "This feature is turned off for now." (`web.flags.disabled`, and the error code
`feature_disabled` or the gateway's `FEATURE_DISABLED`). It does not mean the feature is broken; it may have been
turned off on purpose.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Which switches changed: `max by (flag) (increase(flags_kill_switch_changes_total{job="nexgile-platform-api"}[1h]))`.
- What is refused because of a flag: `sum by (key) (rate(flags_evaluations_total{job="nexgile-platform-api",result="off"}[5m]))`,
  and the gateway's `sum(rate(gateway_refused_channels_total{code="FEATURE_DISABLED"}[5m]))`.
- Failed reads of the rules: `sum(increase(flags_refresh_failures_total{job="nexgile-platform-api"}[10m]))`.
- The change itself: Loki `{service_name="nexgile-platform-api"} | event = "flags.changed"` (the command's line, with the
  flag, the reason and the rules before and after) and `| event = "flags_kill_switch_seen"` (each instance applying it).

Who changed it and why (the email is in the change row and the audit event, never in a log line):

```bash
bun run admin flags history <key>          # newest first: time, key, operator, before -> after, reason, change id
bun run admin flags list                   # every flag and what its rules mean now
```

## First 5 minutes

1. `KillSwitchChanged`: run `bun run admin flags history <flag>`. Is the change tied to an open incident or a planned
   operation (its reason says)? If yes, link the ticket to it and close it. If nobody knows the change, treat it as a
   security incident (an operator account was used without a reason anyone recognises): follow
   [security-incident.md](security-incident.md), and turn the switch back if the change hurts customers.
2. `FlagRulesUnreadable`: check the database first (`/readyz` `checks.database`, `db_pool_waiting`), as in
   [api-availability.md](api-availability.md). Look for `flags_refresh_failed` lines: `had_values: false` means an
   instance started without ever reading the rules and runs on the defaults.
3. Deciding to turn a feature off: find the switch in the table below. Prefer `--deny-org <slug>` when one organisation
   causes or suffers the problem; `kill` is for everyone.

## Mitigations

Commands run from the repository root locally, or as a one-off task of the platform-api image in staging and
production (`bun run admin <args>` from its `WORKDIR apps/platform-api`, with the service's environment and the OPS-02
operator role). Every change needs `--reason "<text>"` and `--operator <your email>`.

```bash
bun run admin flags kill <key> --reason "<incident or ticket>" --operator <your email>               # off for everyone
bun run admin flags set <key> --deny-org <slug> --reason "<text>" --operator <your email>             # off for one organisation
bun run admin flags set <key> --enabled true --reason "<text>" --operator <your email>                # back on
bun run admin flags set <key> --remove-deny-org <slug> --reason "<text>" --operator <your email>      # the organisation back
```

The change reaches every platform-api instance at once (the `feature_flags` notification) and at the latest within 30
s (each instance reads the rules every 10 s); runners get the switches that apply inside them with their next heartbeat
(30 s). `enabled false` wins over every other rule, so `set --enabled true` after a `kill` keeps any `--deny-org` rules.

### cloud.signup

- **When**: a wave of fake or abusive sign-ups, or account creation is broken and makes bad accounts.
- **Command**: `bun run admin flags kill cloud.signup …`
- **What people see**: a first sign-in by someone without an account ends at the sign-in page with "New accounts cannot
  be created right now." (`/sign-in?error=signup_closed`).
- **What keeps working**: everyone who has an account signs in and works as before.
- **Back on**: `bun run admin flags set cloud.signup --enabled true …`

### cloud.beta_allowlist

Not a kill switch: the beta gate (off by default, so development and tests sign anyone in). During the beta it is on in
staging and production: `bun run admin flags set cloud.beta_allowlist --percent 100 …`. While on, a first sign-in makes
an account only for an email or a domain on the allow-list, or someone with an open invitation into an organisation on
it; everyone else sees the waitlist form (`/sign-in?error=not_in_beta`).

```bash
bun run admin beta add --domain <domain> --note "<who and why>" --operator <your email>
bun run admin beta add --email <address> | --org <slug> --note "<text>" --operator <your email>
bun run admin beta waitlist --pending                                 # who is waiting
bun run admin beta invite --waitlist <id> --operator <your email>     # allow-lists the address, prints the sign-up link to send
bun run admin beta list
bun run admin beta remove --id <entry id> --operator <your email>
```

The flag expires on 2027-05-29: the launch (OPS-10) removes it and this section.

### cloud.ai

- **When**: nothing of an organisation may go to a language model any more and its owners cannot say so themselves, or a provider of
  models leaks what it is sent.
- **Command**: `bun run admin flags set cloud.ai --deny-org <slug> …` for one organisation, `kill` for everyone.
- **What people see**: every flag with `needsAi` in the registry is off with it: Ask the agent, drafts and checks, automations, cloud
  runs, Cowork, Studio and the MCP server. The web app leaves them out and says that the organisation uses no AI. Agent jobs that run
  are cancelled within 10 seconds.
- **What keeps working**: everything that people do themselves. Search by meaning, text recognition and transcripts of recordings stay:
  their models run on our own servers.
- **An organisation that uses no AI** says so itself under Settings > AI ([organisation-ai.md](../cloud/organisation-ai.md#an-organisation-that-uses-no-ai)).
  That is no rule of this flag, `flags list` does not show it, and `--allow-org` does not undo it.
- **Back on**: `bun run admin flags set cloud.ai --remove-deny-org <slug> …`

### cloud.workspace.create

- **When**: workspace creation is abused (mass creation) or broken (bad image, provider errors on create).
- **Command**: `bun run admin flags kill cloud.workspace.create …`, or `--deny-org <slug>` for one organisation.
- **What people see**: creating a workspace answers 403 `feature_disabled`; the web app shows "This feature is turned
  off for now." instead of the new-workspace page.
- **What keeps working**: existing workspaces start, stop, run and are deleted as usual.
- **Back on**: `bun run admin flags set cloud.workspace.create --enabled true …`

### cloud.runner.wake

- **When**: the runner provider or its capacity is in trouble and every start makes it worse; a runner image that
  crashes at start.
- **Command**: `bun run admin flags kill cloud.runner.wake …` (the manual check in staging: `--deny-org
  nexgile-synthetic`, see the synthetic wake check fail, other organisations unaffected, then remove the rule).
- **What people see**: starting or opening a stopped workspace answers 403 `feature_disabled`; scheduled and GitHub
  wakes are put off by 5 minutes and tried again.
- **What keeps working**: running runners keep running; stopping and deleting work.
- **Back on**: `bun run admin flags set cloud.runner.wake --enabled true …`

### cloud.tasks.start

- **When**: agent runs misbehave (a model provider loop, runaway costs, a bad engine release).
- **Command**: `bun run admin flags kill cloud.tasks.start …`
- **What people see**: a new session or message (`sessions:create`, `sessions:sendMessage`, `threads:sendMessage`) is
  answered `FEATURE_DISABLED` by the gateway; the runner pauses scheduled runs and automatic resumes.
- **What keeps working**: a turn that is running finishes; reading sessions, files and the rest of the workspace.
- **Back on**: `bun run admin flags set cloud.tasks.start --enabled true …`; scheduled runs resume with the next heartbeat.

### cloud.start_outside

Work in Cowork that starts outside the app: the API, other AI tools, chat programs, comments on pull requests and the terminal
(DOR-1, [threads-from-outside.md](../cloud/threads-from-outside.md)). Off by default.

- **When**: a door starts work that nobody asked for, or starts too much of it. When all agent runs are the trouble, turn
  `cloud.tasks.start` off instead.
- **What people see**: a start or a message from outside answers 403 `feature_disabled`, and nothing is kept. A thread that waited for
  a place ends with that code. The page [Security](../cloud/security-findings.md) of Cowork has no button to let an agent repair.
- **What keeps working**: threads that work go on, can be read and stopped from outside, and tell the address of their caller. To end the
  calls to an address too, an owner or admin removes its host under **Settings**, **API tokens**. In the app nothing changes.
- **Command and back on**: `kill cloud.start_outside` (or `set cloud.start_outside --deny-org <slug>` for one organisation), then
  `set cloud.start_outside --enabled true --allow-org <slug>`.

### cloud.comment_commands

- **For one organisation**: `set cloud.comment_commands --enabled true --allow-org <slug>`. It needs `cloud.start_outside` too, and is off as well
  where `cloud.ai` is.
- **When to take it away**: comments on pull requests start work that nobody wants, or our answers fill the pull requests. For one repository it is
  enough that an owner or admin of the organisation switches the commands off ([Commands in pull requests](../cloud/pull-request-commands.md)).
- **Command**: `bun run admin flags set cloud.comment_commands --remove-allow-org <slug> …`, or `bun run admin flags kill cloud.comment_commands …` for all.
- **What people see**: a comment that begins with `/nexgile` gets no mark and no answer. **Settings**, **Git** does not show the commands.
- **What keeps working**: `/nexgile fix` under a finding of the automatic review and `/nexgile drift` on GitHub, as before. Threads that work go on, and
  our answers follow them; to end those, stop the threads.
- **Back on**: `bun run admin flags set cloud.comment_commands --enabled true --allow-org <slug> …`. Comments that were written in between start nothing.

### cloud.terminal_program

- **For one organisation**: `set cloud.terminal_program --enabled true --allow-org <slug>`. Its people see **Account**, **Terminal**, with the download of
  the terminal program, and can sign in with it ([Sign in with a code](../cloud/oauth.md#sign-in-with-a-code)).
- **When to take it away**: somebody uses the sign-in with a code to trick people into allowing a program that is not theirs, or the download is wrong.
- **Command**: `bun run admin flags set cloud.terminal_program --remove-allow-org <slug> …`, or `bun run admin flags kill cloud.terminal_program …` for all.
- **What people see**: the page is gone, and a code is refused. Once nobody has the switch, the program hears that this address offers no sign-in with a code.
- **What keeps working**: the program itself on each computer, and who is signed in. To end a sign-in, the person revokes the app under **Account**,
  **Connected apps**; for all people see [OAuth](oauth.md).
- **Back on**: `bun run admin flags set cloud.terminal_program --enabled true --allow-org <slug> …`.

### cloud.task_starts

- **For one organisation**: `set cloud.task_starts --enabled true --allow-org <slug>`. It is off as well where `cloud.ai` is.
- **When to take it away**: messages from outside start tasks that nobody wants, or the queue of messages harms the service. For one
  task it is enough that the owner of the workspace switches it off, or makes its address new.
- **Command**: `bun run admin flags set cloud.task_starts --remove-allow-org <slug> …`, or `bun run admin flags kill cloud.task_starts …` for all.
- **What people see**: the page of a task is as it was before, without an address and without the list of what came in. Whoever sends a
  message to an address is answered 403 `feature_disabled`.
- **What keeps working**: schedules, "Run now", and runs that a message started. Messages that wait for their workspace wait on, a day
  at most.
- **Back on**: `bun run admin flags set cloud.task_starts --enabled true --allow-org <slug> …`; the same addresses work again.

### cloud.ticket_agents

- **For one organisation**: `set cloud.ticket_agents --enabled true --allow-org <slug>`. It needs `cloud.start_outside` too, and is
  off as well where `cloud.ai`, `specs.trackers`, `specs.tracker_sync` or `specs.tracker_sending` is.
- **When to take it away**: agents write into tickets what nobody wants there, tickets start more work than they should, or a tracker
  is harmed by the comments. For one project it is enough that an owner or admin of the organisation switches **Assigned** and
  **Mentioned** off ([Agents in tickets](../cloud/agents-in-tickets.md)).
- **Command**: `bun run admin flags set cloud.ticket_agents --remove-allow-org <slug> …`, or `bun run admin flags kill cloud.ticket_agents …` for all.
- **What people see**: the page Automations of the organisation has no part "Starts from a ticket". Nothing answers a ticket that is
  assigned to the agent, and nobody is told so there.
- **Linear** cannot be connected as a tracker while it is off, and the pages do not offer it. A connection that is there goes on: its tickets
  are read and changed as before ([Tickets from Linear](../specs/linear.md)).
- **What keeps working**: the label "build-it"; agents that work on a ticket go on, stop when it is closed or taken away, and write
  their report. To stop those too, stop their threads, or use `cloud.tasks.start`.
- **Back on**: `bun run admin flags set cloud.ticket_agents --enabled true --allow-org <slug> …`; the settings are as they were.

### cloud.chat_programs

- **For one organisation**: `set cloud.chat_programs --enabled true --allow-org <slug>`. It needs `cloud.start_outside` too, and is
  off as well where `cloud.ai` is.
- **When to take it away**: the bot writes into chats what nobody wants there or what not everybody there may read, messages start
  more work than they should, or a chat program complains about the bot. For one program it is enough that an owner or admin of the
  organisation presses **Pause** on its card, and for one channel that they change what it shows ([Chat programs](../cloud/chat-programs.md)).
- **Command**: `bun run admin flags set cloud.chat_programs --remove-allow-org <slug> …`, or `bun run admin flags kill cloud.chat_programs …` for all.
- **What people see**: the settings have no page "Chat programs". The bot is silent in every chat: what is written to it is not
  kept, its buttons do nothing, and nobody is told so there. The chat program itself hears 404 and may show the bot as broken; an app in
  Slack that gets more than 1,000 events an hour is switched off there after an hour of such answers, and then "Event Subscriptions" has
  to be switched on again on its page. A line that the platform opened itself is closed within 15 seconds, and opened again when the switch is back on.
- **What keeps working**: threads that began in a chat go on in the app, with their questions, their report and their pull request. To
  stop those too, stop them in the app, or use `cloud.tasks.start`.
- **Back on**: `bun run admin flags set cloud.chat_programs --enabled true --allow-org <slug> …`; programs, channels and linked accounts
  are as they were. What was said meanwhile of threads that are still under way is written then, as it is by then; what somebody wrote to
  the bot meanwhile is lost.

### cloud.browser_tool

- **When**: the agent's browser is used for abuse, or Chromium in the runner is crashing or leaking.
- **Command**: `bun run admin flags kill cloud.browser_tool …`
- **What people see**: browser tool calls fail with "The browser is switched off for this workspace right now."; open
  pages close and Chromium stops (RUN-06).
- **What keeps working**: everything else the agent does.
- **Back on**: `bun run admin flags set cloud.browser_tool --enabled true …`; the next browser call starts Chromium again.

### cloud.terminal

- **When**: terminals are used for abuse (mining, scanning) or the terminal service is broken.
- **Command**: `bun run admin flags kill cloud.terminal …`, or `--deny-org <slug>` for the abusing organisation.
- **What people see**: opening, typing into, resizing and restarting a terminal is answered `FEATURE_DISABLED`.
- **What keeps working**: listing, reading output, closing and stopping terminals; the rest of the workspace.
- **Back on**: `bun run admin flags set cloud.terminal --enabled true …`

### cloud.platform_code_index

Not a kill switch but one that is off until the owner opens it (WIS-1, [code-index-on-the-platform.md](../cloud/code-index-on-the-platform.md)): for everybody with
`set cloud.platform_code_index --enabled true --percent 100`, for one organisation with `--enabled true --allow-org <slug>`. It is turned off as a kill switch is.

- **When**: the machines that read the repositories take places that people need, their pushes ask a Git host too often (`hosted_code_builds_total`, `hosted_code.failed`
  lines), the files fill the storage, or an answer shows code that somebody may not see.
- **Command**: `bun run admin flags set cloud.platform_code_index --enabled false …`, or `--deny-org <slug>` for one organisation.
- **What people see**: with the next flag read (10 seconds) the part "Index of your code" of Settings, Git goes, and its addresses answer 403 `feature_disabled`. Nothing is
  built, and the machines of the index are deleted within a minute. The chat without a workspace reads no code any more: the line **Looks in** goes with the next load of the page, an answer
  that is on its way is still finished, which takes a few minutes at most, and questions about code go to the workspaces, as before.
- **What keeps working**: everything else. The files that were made stay, so that nothing has to be read again when the switch goes on; with a repository that is removed
  its files go also while it is off.
- **Back on**: `bun run admin flags set cloud.platform_code_index --enabled true …`. A push that came meanwhile is not known: **Build now**, or the next push, brings an index
  up to date.

### cloud.code_graph

- **When**: graph builds slow runners down or fill their volumes (`runner_code_graph_build_seconds`,
  `runner_code_graph_errors_total{code="memory"|"disk_full"}`, `code_graph.build` lines), or the graph gives wrong answers.
- **Command**: `bun run admin flags kill cloud.code_graph …`, or `--deny-org <slug>` for one organisation.
- **What people see**: the agent no longer has the `nxgraph_*` tools; a call in a chat that is running answers that code
  graphs are switched off. A build that runs is stopped and the graphs on the volume are deleted. The **Uses** page of a
  project and **Uses** beside a rule are gone; their routes answer 403 `feature_disabled`.
- **What keeps working**: everything else; the agent searches and reads files instead.
- **Back on**: `bun run admin flags set cloud.code_graph --enabled true …`; each graph is built again (minutes).

### cloud.code_history

- **When**: the agent's questions about the history of lines slow runners or a Git host down (`code_history.answer` lines:
  `seconds`, `fetched_kb`), or their answers are wrong.
- **Command**: `bun run admin flags kill cloud.code_history …`, or `--deny-org <slug>` for one organisation.
- **What people see**: the agent no longer has the `code_history` tool; a call in a chat that is running answers that it is
  turned off. Asked why code is as it is, the agent reads `git log` itself, which
  takes longer and knows less well when lines moved.
- **What keeps working**: everything else. Nothing is stored for the tool, so nothing is deleted.
- **Back on**: `bun run admin flags set cloud.code_history --enabled true …`; at once.

### cloud.signin

- **When**: the Claude, ChatGPT or Copilot sign-in in the runner is broken or abused (RUN-11).
- **Command**: `bun run admin flags kill cloud.signin …`
- **What people see**: starting or finishing one of those sign-ins is answered `FEATURE_DISABLED` (the runner, from
  its next heartbeat, answers `NOT_OFFERED_IN_CLOUD` and reports no sign-in in `cloud-workspace:get-provider-policy`).
- **What keeps working**: connections already signed in, their status, signing out.
- **Back on**: `bun run admin flags set cloud.signin --enabled true …`

### cloud.azure_devops

- **When**: Azure DevOps connections (RPO-3) go wrong: Azure DevOps or Microsoft slows us down or blocks us
  (`specs_link_check_azure_devops_calls_total{result}`, the runners' `azure_devops.request` lines), its events start work that
  nobody expects (`git_webhooks_total{provider="azure_devops"}`), or a credential may have leaked. GitHub and GitLab are not concerned.
- **Command**: `bun run admin flags kill cloud.azure_devops …`, or `--deny-org <slug>` for one organisation.
- **What people see**: connecting, a new credential, branches, exports, imports and the path search of these repositories
  answer 403 `feature_disabled`; the page **Git connections** offers no new one; link checks and the coverage say that they
  are paused; a push or pull request there starts nothing; a workspace that starts, or whose token ends (within the hour),
  says "Azure DevOps is turned off for now." on these repositories.
- **What keeps working**: the list of connections, removing one, the repositories in projects, the files that a workspace
  already has, and every repository of another host. Events that come are answered and end `ignored`.
- **Back on**: `bun run admin flags set cloud.azure_devops --enabled true …`. The next look (15 minutes) finds what was
  pushed to the default branches meanwhile, as one push each; workspaces get their token at their next question. Pushes to
  other branches and pull requests of that time are not made up for.

### cloud.bitbucket

- **When**: connections to Bitbucket Cloud or to a Bitbucket Data Center server (RPO-4) go wrong: Bitbucket slows us down or blocks us
  (`specs_link_check_bitbucket_calls_total{result}`, the runners' `bitbucket.request` lines), its events start work that nobody
  expects (`git_webhooks_total{provider="bitbucket"}`), or an access token may have leaked. The other hosts are not concerned.
- **Command**: `bun run admin flags kill cloud.bitbucket …`, or `--deny-org <slug>` for one organisation.
- **What people see**: connecting, a new token, branches, exports, imports and the path search of these repositories answer
  403 `feature_disabled`; the page **Git connections** offers no new one; link checks, the coverage and drift checks say that
  they are paused; a push or pull request there starts nothing; a workspace that starts says "Bitbucket is turned off for
  now." on these repositories.
- **What a running workspace keeps**: it has Bitbucket's own access token, which works until its last day whatever Nexgile
  does. If a token has leaked, a person must revoke it at Bitbucket as well.
- **What keeps working**: the list of connections, removing one, the repositories in projects, the files that a workspace
  already has, and every repository of another host. Events that come are answered and end `ignored`.
- **Back on**: `bun run admin flags set cloud.bitbucket --enabled true …`. The next look (15 minutes) finds what was pushed to
  the default branches meanwhile, as one push each. Pushes to other branches and pull requests of that time are not made up for.

### cloud.git_relay

Not a kill switch: the rollout of Git servers behind a relay (RPO-9, [ADR 0032](../adr/0032-git-through-the-relay.md)), off by default. While it is on
for an organisation, its Owners and Admins connect a Git server that their relay names ([the guide](../cloud/git-relay.md)). Do not turn it on for a
customer before the steps for RPO-9 in [#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104) are done.

- **To offer it**: to one organisation, `bun run admin flags set cloud.git_relay --allow-org <slug> …`. It needs `specs.knowledge_relay` and
  `specs.knowledge_connections` too.
- **When to take it away**: a workspace reached something in a customer's network that it should not, or clones through relays slow the service down
  (`relay_orders_total{kind=~"git.*"}`). `bun run admin flags kill cloud.git_relay …`, or `--remove-allow-org <slug>` for one organisation. To stop one relay
  only, its Owner or Admin removes the connection, or whoever looks after it stops the program.
- **What people see**: connecting such a server, exports, imports and the path search of its repositories answer 403 `feature_disabled` or say "Git
  through a relay is turned off for this organisation."; Git in a workspace prints the same for a clone, a fetch and a push. An answer that is on its way
  is not cut. A relay is told `feature_disabled` for a webhook, which the Git server's own page of deliveries shows.
- **What keeps working**: the documents that the relay reads (`specs.knowledge_relay` stops those), the list of connections, removing one, and the files
  that a workspace already has.
- **Back on**: `--allow-org <slug>` again. The next look (15 minutes) finds what was pushed to the default branches meanwhile.

### cloud.signed_commits

Not a kill switch: the rollout of signed commits (PRQ-7, [signed-commits.md](../cloud/signed-commits.md)), off by default. While it is on for an
organisation, its Owners and Admins make a signing key under Settings, Git, or bring one, and every commit made in its workspaces is signed.

- **To offer it**: to one organisation, `bun run admin flags set cloud.signed_commits --allow-org <slug> …`.
- **When to take it away**: commits fail because their signature cannot be made, or they carry a wrong committer. `bun run admin flags kill cloud.signed_commits …`,
  or `--remove-allow-org <slug>` for one organisation. Workspaces hear of it with their next heartbeat (15 seconds), and commits are made without a signature
  from then on, as before.
- **What people see**: the card "Signed commits" under Settings, Git, the column "Signed" of the last commits and the own keys under Account, Git accounts are not there.
- **What keeps working**: every commit and push. Commits that were signed stay verified at the Git server. An organisation whose server takes only signed
  commits cannot push meanwhile, which its people see as the server's own words.
- **If a private key may have leaked**: it is encrypted in our database only and is in no workspace, log or answer. The organisation presses **Change the key**, with
  the new one from now on, and takes the old public half away at the Git server; at GitLab it presses **Revoke**, which makes what the old key signed unverified.

### cloud.repository_rights

Not a kill switch: the rollout of "Which repositories does a person see?" (CTL-5, [repository-rights.md](../cloud/repository-rights.md)), off by default. While it is
on for an organisation, its Owners and Admins choose under Settings, Git whether everybody sees the repositories of the list, or each person what they may read at
the Git host.

- **To offer it**: to one organisation, `bun run admin flags set cloud.repository_rights --allow-org <slug> …`.
- **When to take it away**: people who may read a repository at its host do not see it here, or the questions slow the pages down. `bun run admin flags kill
  cloud.repository_rights …`, or `--remove-allow-org <slug>` for one organisation. It counts at the next flag read (10 seconds).
- **Turning it off opens what was closed.** The list holds for everybody again, as before: an organisation that chose the rights at the host shows its members every
  connected repository, and within a minute each closed workspace is open again for the people of its access list. So tell its Owners before, and prefer the setting:
  an Owner can choose the list under Settings, Git, for their own organisation.
- **What people see**: the card is not there, no repository and no workspace is left out, and nobody is asked for an account.
- **What keeps working**: everything else. What the organisation chose is kept, and counts again when it is back on: then each person is asked for anew.
- **Where to look**: `repository_rights.swept` and `repository_rights.sweep_failed` in the log, and `workspace.access_held` in the organisation's audit log.

### cloud.person_commits

Not a kill switch: the rollout of commits and pull requests in the person's name (PRQ-6, [person-git-tokens.md](../security/person-git-tokens.md)), off by
default. While it is on for an organisation, its Owners and Admins choose under Settings, Git whose name stands on what agents commit, and people link their
accounts under Account, Git accounts.

- **To offer it**: to one organisation, `bun run admin flags set cloud.person_commits --allow-org <slug> …`.
- **When to take it away**: an access of a person was used where it should not, or commits carry a wrong name. `bun run admin flags kill cloud.person_commits …`,
  or `--remove-allow-org <slug>` for one organisation. It counts at the next flag read (10 seconds): the platform's Git address for people answers 403, and
  workspaces go on with our bot from their next turn.
- **What people see**: the choice under Settings, Git, the sign-in at other Git servers and the accounts of their organisations are not there. Whoever had them
  linked keeps them, and so do the applications.
- **What keeps working**: every commit and pull request of our bot, and the GitHub account that somebody linked for what agents read.
- **If an access may have leaked**: `delete from person_git_accounts` for the organisation ends what is kept here, and an Owner of the GitHub organisation, or
  the person under "Authorized GitHub Apps", ends it at GitHub. At another server, whoever manages the application there deletes it or makes a new
  secret: every access and renewal of it is then of no use.

### cloud.dictation_languages

Not a kill switch: the rollout of dictation in the person's language (EVR-3, [the guide](../cloud/dictation.md)), off by default. While it is on for an
organisation, people choose the language, words appear while they speak, every long field has the microphone, and a person can have speech turned into text
in the browser.

- **To offer it**: to one organisation, `bun run admin flags set cloud.dictation_languages --allow-org <slug> …`.
- **When to take it away**: the microphone stops people from writing, or speech goes to a provider where it should not.
  `bun run admin flags kill cloud.dictation_languages …`. It counts at the next flag read (10 seconds) for the routes, and in an open page when it asks for
  its flags again.
- **What people see**: the microphone of the chat as before, in English. Comments, Specs and the quick chat have none. **Settings, AI** has no section
  Dictation.
- **What keeps working**: the choice of an organisation where speech may go. Its workspaces keep to it, so that a rollback sends no speech to a provider
  that somebody ruled out.
- **To stop all speech to providers at once**: `update org_ai_policies set dictation = '{"kind":"browser"}', dictation_version = dictation_version + 1` for
  the organisation, and raise `org_ai_settings.version`, or have an Owner choose **Only in the browser**.

### cloud.voice_talk

Not a kill switch: the rollout of talking with the agent (EVR-4, [the guide](../cloud/talk-with-the-agent.md)), off by default. While it is on for an
organisation, people who may make a workspace have the page **Talk**: they ask aloud what waits for them and what their agents do, and answer, tell or start one
after a clear yes.

- **To offer it**: to one organisation, `bun run admin flags set cloud.voice_talk --allow-org <slug> …`, together with `cloud.dictation_languages` (what
  is said becomes text), `cloud.handoff` (the list of all chats and threads) and `cloud.start_outside` (starting a thread). Without the last two the talk says
  what it cannot do.
- **When to take it away**: a talk does something that nobody said yes to, a deed that cannot be undone went without a tap, or a voice goes to a provider where
  it should not. `bun run admin flags kill cloud.voice_talk …`. It counts at the next flag read (10 seconds) for the routes and at the next sync of a runner
  for the messages that a workspace takes.
- **What people see**: no page and no button **Talk**; an open page says that it is off. Everything that a talk did stays in the chats and threads.
- **What keeps working**: the list of all chats and threads, dictation, threads that a talk started.
- **To stop voices at providers at once, and let the browser speak**: an Owner or Admin chooses **Only in the browser** under Settings, AI, Talk. What it costs is
  counted as **Talking with the agent** in the use of AI, and the budgets hold it.

### cloud.own_machines

Not a kill switch: the rollout of machines that an organisation connects itself (MCH-9, [the guide](../cloud/own-machines.md),
[ADR 0046](../adr/0046-workspaces-on-a-customers-machine.md)), off by default. While it is on for an organisation, its Owners and Admins pair machines
in their own network, and a new workspace can run on one. Do not turn it on for a customer before the steps for MCH-9 in
[#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294) are done.

- **To offer it**: to one organisation, `bun run admin flags set cloud.own_machines --allow-org <slug> …`.
- **When to take it away**: a program or a workspace on such a machine reaches something of the platform that it should not, or the connections slow
  the service down (`own_machines_connected`, `own_machine_calls_total{result="failed"}`). `bun run admin flags kill cloud.own_machines …`, or
  `--remove-allow-org <slug>` for one organisation. To stop one machine only, its Owner or Admin pauses or removes it.
- **What people see**: Settings, Machines is gone, and **New workspace** offers our cloud only; the routes answer 403 `feature_disabled`. The connection
  of each program ends within 10 seconds, and its log says that the switch is off. A workspace that is on such a machine says that its machine is away.
- **What keeps working**: every workspace in our cloud. On the machines nothing is stopped or deleted: the programs ask again every 5 minutes.
- **Back on**: the programs connect by themselves, and their workspaces go on.

### cloud.gpu_size

Not a kill switch: the rollout of the size with a graphics card in our own cloud (MCH-10, [the sizes](../cloud/workspaces-and-runners.md#resource-classes-and-limits)), off
by default. It costs many times what the other sizes do, so an organisation needs this switch **and** a plan whose `runner.resource_classes` names `gpu`;
a plan without a list has every size but this one. The installation needs nodes with a card
([runner-hosting.md](../cloud/runner-hosting.md#nodes-with-a-graphics-card)).

- **To offer it**: to one organisation, `bun run admin flags set cloud.gpu_size --allow-org <slug> …`, and the size in its plan.
- **When to take it away**: the nodes cost more than they should, or a workspace reaches more of its node than its card. `bun run admin flags kill
  cloud.gpu_size …`, or `--remove-allow-org <slug>` for one organisation.
- **What people see**: the size is not offered any more. A workspace in our cloud that has it says at its next start that it needs another size.
- **What keeps working**: a workspace that runs, until it stops, and the cards of an organisation's own machines, which are not ours.

### cloud.auto_review

Not a kill switch: the rollout of the automatic review of pull requests with its rules, limits and numbers (PRQ-1, PRQ-2, [the guide](../cloud/automatic-review.md)), off by default. While it is on
for an organisation, its Owners and Admins choose the repositories in Settings, Git; nothing is reviewed before that.

- **To offer it**: to one organisation, `bun run admin flags set cloud.auto_review --allow-org <slug> …`. The organisation needs an AI connection.
- **When to take it away**: reviews cost much more than expected, write nonsense or twice on pull requests, or hold up other agents.
  `bun run admin flags kill cloud.auto_review …`, or `--remove-allow-org <slug>` for one organisation. To stop it for one repository only, an Owner or Admin
  switches that repository off in Settings, Git.
- **What people see**: a review that runs is stopped within seconds, and its check on GitHub ends as cancelled. New commits get no review. The switches in
  Settings and the findings on the cards of pull requests are gone. Comments that stand on GitHub stay there.
- **What keeps working**: `/review` in a chat, the drift checks of Specs, and everything else of pull requests.
- **Back on**: `--allow-org <slug>` again. Pull requests are reviewed from their next commit on, or when somebody asks for it (Re-run on the check).

### cloud.auto_approve

Not a kill switch: the rollout of approving small pull requests by a rule (PRQ-9, [the guide](../cloud/approval-rules.md)), off by default. It does something only together with `cloud.auto_review`,
in an organisation whose Owner opened the lock "Agents never approve", for a rule that watched for 14 days.

- **To offer it**: to one organisation that has `cloud.auto_review`, `bun run admin flags set cloud.auto_approve --allow-org <slug> …`. Nothing is approved before the 14 days are over.
- **When to take it away**: a pull request was approved that should not have been, or a code host refuses in numbers.
  `bun run admin flags kill cloud.auto_approve …`, or `--remove-allow-org <slug>` for one organisation. An Owner or Admin stops it at once for their organisation in Settings, Automatic review,
  **Close the lock**.
- **What people see**: within ten minutes every approval that stands on a pull request that is open is taken back at the code host, with a line that says why. The rules, the lock and the record
  in Settings are gone. What was merged stays merged.
- **What keeps working**: the automatic review, and approvals by people.
- **Back on**: `--allow-org <slug>` again. The rules are as they were. A commit whose approval was taken back is not approved again.

### cloud.thread_machines

Not a kill switch: the rollout of the machines of threads (MCH-1, [ADR 0045](../adr/0045-a-thread-machine-is-a-hidden-workspace.md)), off by default. While it is
on for an organisation, a thread in a workspace can get a machine of its own ([the guide](../cloud/workspaces-and-runners.md#a-machine-for-a-thread)).

- **To offer it**: to one organisation, `bun run admin flags set cloud.thread_machines --allow-org <slug> …`. Its workspaces need the runner image of this
  version: one that runs since before says `runner_outdated` until it is restarted. Set `RUNNER_HOUR_PRICES_USD` first, so that people see what a thread costs.
- **When to take it away**: the hosts have no room for the machines of threads (`runner_provider_errors_total`), copies stop workspaces for long
  (`thread_copy_ready` with a high `held_ms`), or something of one machine reached another. `bun run admin flags kill cloud.thread_machines …`, or
  `--remove-allow-org <slug>` for one organisation.
- **What people see**: a start answers 403 `feature_disabled`, and the thread does not offer a machine.
- **What keeps working**: machines that are there work until they are stopped. They can be seen, stopped, kept and deleted, and go 6 hours after their thread is
  over. To stop those of a workspace at once, suspend the workspace, or stop them one by one with an API token (`POST …/thread-machines/:machineId/stop`).
- **Back on**: `--allow-org <slug>` again. A machine that sleeps starts with its disk.
- **Before an older version of the platform is deployed**: turn it off and end every machine first. A version from before MCH-1 does not know the kind `thread` and
  does not delete their disks.

### cloud.workstream_goal

Not a kill switch: the rollout of goals that are a number (AUT-7, [the guide](../cloud/workstream-goals.md)), off by default. While it is on for an
organisation, a workstream has the page **Goal**, and its workspace works for the goal each day or week.

- **To offer it**: to one organisation, `bun run admin flags set cloud.workstream_goal --enabled true --allow-org <slug> …`. Its workspaces need the
  runner image of this version. Rounds wake a sleeping workspace, so they cost machine time as a scheduled task does.
- **Turn it off when** rounds cost more than the week's money of their goals, begin work twice, or keep workspaces awake.
  `bun run admin flags kill cloud.workstream_goal …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: the page is gone, its calls answer `FEATURE_DISABLED`, and no workspace begins a round or starts work for a goal: from its next
  heartbeat on (30 seconds). A thread that works already goes on within the money of its week, and one that waits for the next week goes
  on when that begins. Goals and their values stay in the workspace.
- **[Workstreams that live in a channel](../cloud/workstreams-in-chat.md)** (AUT-8) need this switch and `cloud.chat_programs`. With one of them off they say
  nothing there, what people write in the channel goes where it goes in every channel, and the card in the settings is gone. Where they live is kept.
  A summary whose time passes meanwhile is not made up for. For one of them it is enough that an administrator presses **Take out** on that card.
- **How to see that it works**: `round <n> of its goal` in the runner's log for each round, and `workspace.workstream_goal_changed` in the audit log for
  what people did.

### cloud.memory_tidy

Not a kill switch: the rollout of the look through the notes of a memory (WIS-7, [the guide](../cloud/tidy-memory.md)), off by default. While it is on for an
organisation, the page of a memory has **Tidy the memory**, and a note that looks like an order does not go to the chats of its workspaces.

- **To offer it**: to one organisation, `bun run admin flags set cloud.memory_tidy --enabled true --allow-org <slug> …`. Its workspaces need the runner image of
  this version.
- **Turn it off when** it names good notes as gone or as an order, costs more than it helps, or a look keeps a workspace busy.
  `bun run admin flags kill cloud.memory_tidy …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: the part of the page is gone, its calls answer `FEATURE_DISABLED`, no weekly look begins, and every note goes to the chats again: from the next
  heartbeat on (30 seconds). Notes that were changed stay as they are; what could be taken back can be again when it is on, within its 30 days.
- **How to see that it works**: `memory tidy` in the runner's log for each look, with the number of notes and findings. What people changed stands on the page itself.

### cloud.folder_download

Not a kill switch: the rollout of a folder as one .zip file (LST, [the guide](../cloud/files-in-the-browser.md#large-files)), off by default. While it is on for
an organisation, **Download as .zip** stands in the menu of a folder in the Explorer and in the notice of a folder.

- **To offer it**: to one organisation, `bun run admin flags set cloud.folder_download --enabled true --allow-org <slug> …`. Its workspaces need the runner
  image of this version; an older one answers that it does not know the call.
- **Turn it off when** the downloads keep workspaces busy, or fill the object storage (each copy goes after a day).
  `bun run admin flags kill cloud.folder_download …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: the entry is gone within a minute, and its call answers `FEATURE_DISABLED` at once. Files are downloaded one by one, as before.
- **How to see that it works**: `runner.file_transfer` in the runner's log with `direction: export`, as for a file.

### cloud.look_back

Not a kill switch: the rollout of the look back at a chat (WIS-6, [the guide](../cloud/look-back.md)), off by default. While it is on for an organisation, a chat
and a thread have **Look back**, and a workstream shows what its chats propose for the next time. An admin can switch it off for the organisation under
Settings, AI.

- **To offer it**: to one organisation, `bun run admin flags set cloud.look_back --enabled true --allow-org <slug> …`. Its workspaces need the runner image of
  this version. Chats from before show their cost as one sum, because nothing was kept of their steps.
- **Turn it off when** its numbers differ from Usage, a look back costs more than 3 percent of its chat, or proposals are taken over that make the agents worse.
  `bun run admin flags kill cloud.look_back …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: **Look back** is gone, its calls answer `FEATURE_DISABLED`, no chat is looked back at by itself, and nothing is kept of a step: from the next
  heartbeat on (30 seconds). What people took over stays where it was written; it can be taken back when it is on again, within its 30 days.
- **How to see that it works**: `look back` in the runner's log for each look back with the state of its words and what it cost, and `workspace.look_back_changed`
  in the audit log for what people decided.

### cloud.stacked_prs

Not a kill switch: the rollout of stacks of pull requests (PRQ-10, [the guide](../cloud/stacked-pull-requests.md)), off by default. While it is on for an
organisation, the coordinator of a workstream can plan a large change in parts that stand on each other, and a person merges them from below.

- **To offer it**: to one organisation, `bun run admin flags set cloud.stacked_prs --enabled true --allow-org <slug> …`. Its workspaces need the runner image of
  this version.
- **Turn it off when** a pull request shows what is not its own change, a part loses a commit, a request goes into a wrong branch, or a Git host limits us
  because of it. `bun run admin flags kill cloud.stacked_prs …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: no stack is planned or started, and no branch is moved or brought up to date, from the next heartbeat on (30 seconds). **Merge stack from
  below** and the other buttons are gone, and their channel answers `FEATURE_DISABLED`. The threads, their branches and pull requests stay as they are and are
  worked on and merged like any other; by itself no part is merged before the one below it. A move that was cut off goes on when the switch is on again.
- **How to see that it works**: the chat of the workstream says each move in a line, and each part of the stack shows what it waits for.

### cloud.rule_sets

Not a kill switch: the rollout of named sets of rules (CTL-6, [the guide](../cloud/rule-sets.md)), off by default. While it is on for an organisation,
whoever may manage them gives sets of rules to repositories, groups, workspaces, scheduled tasks, automations and the doors for threads from outside.

- **To offer it**: to one organisation, `bun run admin flags set cloud.rule_sets --enabled true --allow-org <slug> …`.
- **Turn it off when** a set holds where it was not given, or work is refused that no set speaks of. What an organisation says for everybody goes on
  to hold; what only a set forbade is allowed again. `bun run admin flags kill cloud.rule_sets …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: 403 `feature_disabled` for the routes of the page, and no set holds: at once for what the platform decides, and in a running workspace
  with its next heartbeat (30 seconds). The sets and where they were given stay stored.
- **How to see that it works**: `runner_rules_refused` in the platform's log says that a machine did not take an answer, and why; the machine then goes on
  with the rules that it had.

### cloud.settings_api

Not a kill switch: the rollout of the settings through the API (CLI-10, [the guide](../cloud/settings-api.md)), off by default. While it is on for an
organisation, a token with the scopes of the settings reads and writes what Owners and Admins set on the pages, and the pages say what is kept in code.

- **To offer it**: to one organisation, `bun run admin flags set cloud.settings_api --enabled true --allow-org <slug> …`.
- **Turn it off when** a program changes settings that nobody asked for. Revoking its token is better, because the pages and other programs go on:
  the audit log names the token of each change. `bun run admin flags kill cloud.settings_api …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: 403 `feature_disabled` for every route below `/config`, at once, and the pages say nothing about code any more. What was set stays as it
  is, and people change it on the pages as before.
- **How to see that it works**: the rows of the audit log whose actor is an API token, and `settings.marked` for a setting that is kept in code.

### cloud.customer_keys

Not a kill switch: the rollout of an organisation's own key for its data (CTL-9, [customer-keys.md](../cloud/customer-keys.md)), off by default. While it is on for
an organisation, its Owners name a key of their own account at Amazon, Google or Microsoft under Settings, Sign-in and data, and put the organisation's data under it.

- **To offer it**: to one organisation, `bun run admin flags set cloud.customer_keys --allow-org <slug> …`. The platform's identity address
  (`PLATFORM_IDENTITY_ISSUER`) must be reached from the internet, because the customer's cloud reads our public keys there.
- **When to take it away**: a change-over does harm, or the watch locks organisations whose key works. `bun run admin flags kill cloud.customer_keys …`, or
  `--remove-allow-org <slug>` for one organisation. It counts at the next flag read (10 seconds).
- **What it does not do**: it gives nobody's data back to the platform's key. Whoever has a key in use keeps it, with the lock, the watch, **Check** and **Change back to the
  key of Nexgile**, and our public keys stay readable for their cloud. Otherwise turning the switch off would lock them out of their own data.
- **What people see**: the card is not there for whoever has no key. Whoever has one sees it without the way to name another one.
- **If organisations are locked that should not be**: [customer-keys.md](customer-keys.md), "Many at once".

### cloud.identity_tokens

Not a kill switch: the rollout of the sign-in to a cloud account without a saved key (MCH-13, [the guide](../cloud/cloud-sign-in.md)), off by default.
While it is on for an organisation, whoever may manage its secrets says for which repositories and sets of rules commands may sign in to Amazon, Google,
Azure or Vault with a token that lasts minutes.

- **To offer it**: to one organisation, `bun run admin flags set cloud.identity_tokens --enabled true --allow-org <slug> …`. The platform's address must be
  one that a cloud can read (`PLATFORM_PUBLIC_URL`, or `PLATFORM_IDENTITY_ISSUER`): it reads the keys at `/.well-known/openid-configuration`.
- **Turn it off when** a token says something wrong, or goes to a workspace that must not have it. Commands that need a cloud then fail, and nothing else.
  `bun run admin flags kill cloud.identity_tokens …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: 403 `feature_disabled` for the routes of the page, no new token, and a running workspace takes its tokens away with its next heartbeat
  (30 seconds). A token that was given stays good until its end, an hour at most. Off for everybody, the two public documents answer 404: clouds that keep
  the keys for a while still take an old token until then. What was allowed stays stored.
- **After a leak of the platform's key**: `bun scripts/keys.ts rotate-signing --identity --immediate` in the platform's machine. Every token that was given
  is then refused as soon as a cloud reads the keys again.

### cloud.personal_secrets

Not a kill switch: the rollout of secrets of one person (CTL-8, [the guide](../cloud/personal-secrets.md)), off by default. While it is on for an organisation, people
save passwords and keys for their own commands under Account, and an Owner or Admin says what is allowed.

- **To offer it**: to one organisation, `bun run admin flags set cloud.personal_secrets --enabled true --allow-org <slug> …`. A workspace whose runner is older than
  the feature gives nobody anything until its next start.
- **Turn it off when** a command shows a value of somebody else, or commands miss variables of the workspace. `bun run admin flags kill cloud.personal_secrets …`, or
  `--remove-allow-org <slug>` for one organisation.
- **What stops**: 403 `feature_disabled` for the routes of both pages, and a running workspace takes everything back with its next heartbeat (30 seconds): commands that
  start from then on have none, programs that run already keep what they began with. Nothing is deleted. If a value came to somebody else, its person has to change it where
  it is good.
- **How to see that it works**: `personal_secret.delivered` in the audit log says which names of whom a workspace got.

### cloud.languages

Not a kill switch: the rollout of the app in other languages (EVR-5, [the guide](../translations.md)), off by default. While it is on for an organisation, its
people choose the language of the app under Account, and an owner or admin the one it starts with. Specs and Studio stay in English.

- **To offer it**: to one organisation, `bun run admin flags set cloud.languages --enabled true --allow-org <slug> …`. The pages before the sign-in are in the
  browser's language only when it is on for everybody.
- **Turn it off when** a language says something wrong that people act on, or pages stay empty in it. `bun run admin flags kill cloud.languages …`, or
  `--remove-allow-org <slug>` for one organisation. One wrong text is better repaired by itself ([the guide](../translations.md)).
- **What stops**: every page, message and email is in English, for an open page after its next answer of `GET /api/v1/me`. What people chose stays stored.
- **How to see that it works**: `GET /api/v1/me` of a person has `languages`, and `<html lang>` of their page is the language they chose.

### cloud.message_rules

Not a kill switch: the rollout of the rules for messages (CTL-13, [the guide](../cloud/message-rules.md)), off by default. While it is on for an
organisation, whoever may manage its rules says what is looked for in messages, attachments, files and results before they go to a model, and what
happens then.

- **To offer it**: to one organisation, `bun run admin flags set cloud.message_rules --enabled true --allow-org <slug> …`.
- **Turn it off when** messages are refused or changed that no rule speaks of, or answers take much longer than before. A single rule is better
  switched off by the organisation itself. `bun run admin flags kill cloud.message_rules …`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: 403 `feature_disabled` for the routes of the page, and nothing is looked at any more: at once in the chat that needs no workspace, and in a
  running workspace with its next heartbeat (30 seconds). **From then on everything goes to the models as it was written**, so tell the organisation
  first. The rules and their record stay stored; a sign that stands in a chat stays there.
- **How to see that it works**: `message_rules_service_away` in the platform's log says that a checking service of an organisation did not answer (with
  the ids of the organisation and the rule, never an address or a text), `message_rules_no_model` that no model could be asked for a subject.

### cloud.plugin_rules

Not a kill switch: the rollout of the rules for plugins (CTL-14, [the guide](../cloud/plugin-rules.md)), off by default. While it is on for an organisation, whoever may
manage its rules says which plugins may be used in its work, gives plugins to everybody, and takes over new versions after reading what they change.

- **To offer it**: to one organisation, `bun run admin flags set cloud.plugin_rules --enabled true --allow-org <slug> …`. Nothing changes for anybody until somebody there
  says something: the rule is "all" and the list is empty.
- **Turn it off when** plugins that are allowed do not load, or workspaces fetch the same one again and again. `bun run admin flags kill cloud.plugin_rules …`, or
  `--remove-allow-org <slug>` for one organisation.
- **What stops**: 403 `feature_disabled` for the routes of the page and of the desktop app, and with its next heartbeat (30 seconds) a running workspace goes back to using
  every plugin as it lies, **also those that were forbidden**, and no longer has the ones that the organisation gave. So tell the organisation first. The list, its versions
  and their files stay stored.
- **How to see that it works**: `org_plugins.runner_bundle` in the platform's log says that a workspace fetched a plugin, `org_plugins.trouble` that one could not use it as
  it was taken over (with what was wrong), `org_plugins.due` how many places were looked at.

### cloud.org_sign_ins

Not a kill switch: the rollout of sign-ins of the browser that hold for the whole organisation (SHW-9, [the guide](../cloud/browser-sign-ins.md)), off by default.
While it is on for an organisation, its Owners and Admins share a sign-in at a test environment from the browser of a workspace, and every workspace whose approved
project file names the same environment at the same address opens it signed in.

- **To offer it**: to one organisation, `bun run admin flags set cloud.org_sign_ins --allow-org <slug> …`. Nothing changes until an Owner or Admin shares one.
- **When to take it away**: a workspace got a sign-in that is not for it, which must never happen; cookies or a password stood where they do not belong; or signing in
  again by itself locks accounts at a test environment. `bun run admin flags kill cloud.org_sign_ins …`, or `--remove-allow-org <slug>` for one organisation. To stop
  a single one, an Owner or Admin ends it under **Settings, Browser sign-ins**.
- **What people see**: the page and the button **For the whole organisation** are gone. Within a minute the browsers that opened an environment with a shared
  sign-in are signed out of it, and a workspace signs in for itself, as before.
- **What keeps working**: the browser, the test accounts of each workspace, and the sign-ins that a workspace keeps for itself.
- **Back on**: `--allow-org <slug>` again. What was shared is as it was, unless its days are over.

### cloud.own_roles

Not a kill switch: the rollout of roles that an organisation puts together itself (CTL-3, [the guide](../cloud/roles.md)), off by default. While it is
on for an organisation, Settings has the page **Roles**, and the rights of an own role count for whoever has it.

- **To offer it**: to one organisation, `bun run admin flags set cloud.own_roles --enabled true --allow-org <slug> …`. Do it when its workspaces have
  started with an image that knows the roles (built after 31 December 2026): in an older one an agent still merges for whoever may write to it.
- **When to take it away**: somebody can do more than their roles say, or people of an organisation with own roles are refused what they may do
  (`authz_denied_total` goes up there). `bun run admin flags kill cloud.own_roles …`, or `--remove-allow-org <slug>` for one organisation.
- **What people see**: the page Roles and "What may this person do?" are gone, and the routes answer 403 `feature_disabled`. Everybody has what their
  built-in role gives, from their next request on: somebody with the role Viewer and an own role is a Viewer again, also in the workspaces that they
  have open, within a minute.
- **What keeps working**: the built-in roles, "May approve in Studio" and "May read the audit log". The roles and who has them stay stored.
- **Back on**: the same command as for the offer. The roles count again, as they were.

### cloud.person_budgets

Not a kill switch: the rollout of budgets in money (CTL-1 and CTL-2, [the guide](../cloud/budgets.md)), off by default. While it is on for an
organisation, its Owners and Admins say what the organisation, each group and each person may spend, work that costs money stops at the end of a
budget, and whoever is at the end asks for more.

- **To offer it**: to one organisation, `bun run admin flags set cloud.person_budgets --enabled true --allow-org <slug> …`. The first use of a model, or
  the first look at the page, copies what the organisation used in the two months before.
- **When to take it away**: work stops although money is left, or the sums do not agree with the page of the use (`usage_budget_gaps_total` and
  `usage_budget_asks_total{state="ended"}` go up without a reason). `bun run admin flags kill cloud.person_budgets …`, or `--remove-allow-org <slug>`
  for one organisation.
- **What people see**: the card "Budgets" is not on Settings, Usage and plan, nor a person's own budget under Account, Usage; the routes answer 403
  `feature_disabled`. Work that waited at the end of a budget goes on: a workspace hears of it with its next heartbeat, within 30 s.
- **What keeps working**: the limits of the plan and the day limits of agents, and the page of the use.
- **Back on**: the same command as for the offer. What was used while it was off is not counted for a person or a group; the page of the use has it.
  A request that nobody answered waits still, unless its last day is over, and what was given on top holds until its day.
- **A yes does not help**: the answer says whose other budget is at its end. `budgets.raise_granted` in the audit log has the amount and until when; the
  person's workspace hears of it with its next heartbeat, within 30 s.

### cloud.private_network

Not a kill switch: the rollout of systems in a customer's network for the commands in its workspaces (MCH-12,
[ADR 0047](../adr/0047-systems-in-the-company-network.md)), off by default. While it is on for an organisation, its Owners and Admins see under
**Settings, Network access** what their relays offer, and open each system for workspaces or repositories
([the guide](../cloud/inner-systems.md)).

- **To offer it**: to one organisation, `bun run admin flags set cloud.private_network --allow-org <slug> …`. It needs `specs.knowledge_relay` and
  `specs.knowledge_connections` too. A relay that runs already says what its file offers at its next look, within five minutes, or as soon as it is
  started again.
- **When to take it away**: a workspace reached something in a customer's network that it should not, or the connections slow the service down
  (`relay_tunnels_open`, `relay_tunnel_bytes_total`). `bun run admin flags kill cloud.private_network …`, or `--remove-allow-org <slug>` for one
  organisation. To stop one relay only, whoever looks after it stops the program, or its Owner or Admin removes the connection. To stop one system,
  an Owner or Admin closes it.
- **What people see**: the card is gone from **Settings, Network access**. A command that asks for such a system prints "… cannot be reached: the way
  into your network is turned off for now." Connections that are open are ended within 20 seconds with the same sentence. A relay is told
  `feature_disabled` for its list, and tries again every five minutes.
- **What keeps working**: documents, Git servers and Jira through the same relay, and everything that a workspace reaches on the public internet.
- **Back on**: `--allow-org <slug>` again. What was opened for whom is as it was, and so is the record of who used what.

### cloud.ip_list

Not a kill switch: the rollout of organisations that are reached from their own addresses alone (CTL-4, [the guide](../cloud/allowed-addresses.md)), off by
default. While it is on for an organisation, its Owners and Admins say under **Settings**, **Sign-in and data** from which addresses.

- **To offer it**: to one organisation, `bun run admin flags set cloud.ip_list --allow-org <slug> …`. Nothing changes until an Owner or Admin saves a list and
  turns it on. Check first that this deployment sees the address of a caller: the page says **You are at …** with your own address, and not one of the proxy.
- **When to take it away**: people are refused who are in the list, or none of an organisation can come in and no Owner reads their email. Check who asks as for a
  lost account. `bun run admin flags set cloud.ip_list --deny-org <slug> …` for that organisation, or `bun run admin flags kill cloud.ip_list …` for all.
- **What people see**: the page in the settings is gone, and everybody comes in from everywhere, within seconds. That is less than the organisation chose: tell its Owners.
- **An organisation turned the part off itself** under **Settings**: its list goes on. Only the operator's switch, or **Off** on the page, ends it.
- **What keeps working**: sign-in, single sign-on, everything else. The audit log keeps what was written.
- **Back on**: `--allow-org <slug>` again. The list is as it was, and counts at once.

### cloud.personal_sign_ins

Not a kill switch: the rollout of sources that each person signs in to with their own account (CTL-7, [the guide](../cloud/personal-sign-ins.md),
[ADR 0049](../adr/0049-calls-with-a-persons-sign-in.md)), off by default. While it is on for an organisation, its Owners and Admins choose on the page of a
source whether one sign-in is for all, each person has their own, or both. For a person it is on in the organisations where it is on.

- **To offer it**: to one organisation, `bun run admin flags set cloud.personal_sign_ins --allow-org <slug> …`. Nothing changes until an Owner or Admin
  chooses for a source. For sources of Google, Microsoft and Slack the deployment needs its own clients (`GOOGLE_OAUTH_CLIENT_ID` and so on), as for the
  sign-in of a workspace.
- **When to take it away**: a call went out as somebody else, which must never happen; a token stood where it does not belong; or the calls slow the service
  down (`person_source_calls_total`, and the log line `person_sources.call` with its duration).
  `bun run admin flags kill cloud.personal_sign_ins …`, or `--remove-allow-org <slug>` for one organisation. To stop one source, an Owner or Admin signs
  everybody out on its page.
- **What people see**: the choice on the page of a source and the list under **Account**, **Connected apps** are gone. Within a minute each source has the
  one sign-in of its workspace again. Where each person had their own there is none, and somebody signs in for the workspace. An answer that is under way
  ends within 15 seconds.
- **What keeps working**: every source with one sign-in for all.
- **Back on**: `--allow-org <slug>` again. What was chosen and who is signed in is as it was.

### cloud.push

Not a kill switch: the rollout of messages on phones and computers while the web app is closed (EVR-1, [the guide](../cloud/on-the-phone.md)), off by
default. A device belongs to a person, so for a person it is on as soon as it is on for one of their organisations; only the messages of those
organisations are sent.

- **To offer it**: to one organisation, `bun run admin flags set cloud.push --allow-org <slug> …`. Nothing else has to be set up: the platform makes its
  own key at the first use. The server must reach the push services of the browsers over HTTPS ([the list](../cloud/on-the-phone.md#what-the-server-calls)).
- **When to take it away**: people get messages that they should not, or too many; the push services refuse most of them
  (`push_sends_total{result="refused"}`); or the jobs `push.*` hold up others.
- **What people see**: the page of the notifications has no column for phones and computers any more, and the browser takes the service worker away at
  the next visit. What waited to be sent is dropped. A message that is on a phone already stays there; an answer in it answers 403 `feature_disabled`,
  and the phone says to open the app.
- **What keeps working**: notifications in the app and by email, and ending a device.
- **Back on**: `--allow-org <slug>` again. The devices are still there; people who did not open the app meanwhile get messages at once.
- **A key that leaked** is another thing: `cd apps/platform-api && bun scripts/keys.ts rotate-push --leaked` ends every device, and people allow messages
  again the next time they open the app.

### specs.enabled

- **When**: the Specs product is broken in a way that damages data, or under attack.
- **Command**: `bun run admin flags kill specs.enabled …`
- **What people see**: every Specs route answers 403 `feature_disabled`; the Specs area of the web app shows "This
  feature is turned off for now."
- **What keeps working**: everything outside Specs (Cloud workspaces, organisations, accounts).
- **Back on**: `bun run admin flags set specs.enabled --enabled true …`

### specs.coediting

- **When**: co-editing loses or corrupts changes, or its socket overloads the service (SPC-02). Turn it off first, then
  restore the damaged documents from their versions (SPC-06).
- **Command**: `bun run admin flags kill specs.coediting …`, or `--deny-org <slug>` for one organisation.
- **What happens**: every collaboration ticket is `read`, and each room reads the flag every 10 s and turns its write
  connections read-only (reason `feature_disabled`), so open editors stop writing within 30 s (usually within 10 s:
  the change reaches every instance at once). An edit sent before the read-only message reached the browser is not
  stored; the browser keeps it as unsent text and loads the stored copy.
- **What people see**: documents open read-only; the editor gets the reason from the provider's `readOnlyReason()`
  (`feature_disabled`) and says "Editing is turned off for now, so this document is read-only."
  (`specs.editor.status.off`).
- **What keeps working**: reading documents, which stay live; suggestions and comments (SPC-04, SPC-05), which go
  through their own routes, not the socket; everything else in Specs.
- **Back on**: `bun run admin flags set specs.coediting --enabled true …`; open connections may write again within 30 s
  (each room checks the person's rights again first), and the next ticket is `write`.

### specs.mcp

- **When**: the MCP endpoint (HND-01) is abused or broken. Runbook: [specs-mcp.md](specs-mcp.md).
- **What people see**: the MCP endpoint answers 503 `mcp_disabled` with `Retry-After: 60`; the desktop app shows it as
  turned off for now. **Keeps working**: Specs in the web app.
- **Command and back on**: `kill specs.mcp`, then `set specs.mcp --enabled true`. The endpoint asks before it reads the
  token, so it knows no organisation and no person: a rule for one of them (`--deny-org`) leaves the endpoint on for
  that organisation's programs and turns off only the tools of Nexgile's own agent there.

### specs.oauth_registration

- **When**: a flood of OAuth client registrations (the `OAuthRegistrationsHigh` ticket of
  [oauth.md](oauth.md)), or a client ID metadata document host abused to make platform-api fetch documents.
- **What people see**: `POST /api/v1/oauth/register` answers 503 `temporarily_unavailable` ("Client registration is
  turned off for now"), so an MCP client that was never set up cannot sign in; a client ID metadata document that is
  not stored yet gets the error page `registration_disabled` ("New apps cannot sign in for now"). **Keeps working**:
  the desktop app (`nexgile-desktop-cloud`), every client already registered or stored, their grants, refreshes and
  token checks, so nobody is signed out.
- **Command and back on**: `kill specs.oauth_registration`, then `set specs.oauth_registration --enabled true`. To end
  one client's access instead, `bun run admin oauth revoke-client` ([oauth.md](oauth.md#revoke-a-clients-grants)).

### specs.agent_drafting, specs.run_in_cloud, specs.automations

- **When**: agent drafting and checks (SAG-01), "Run in cloud" from a work item (HND-02) or cloud automation runs
  (SAG-04) misbehave or cost too much.
- **What people see**: the action answers `feature_disabled`; automations skip new runs and cancel running ones.
  For `specs.agent_drafting`: "Draft with agent" and "Ask agent" answer 403 `feature_disabled`, a queued agent job
  ends `refused` without reaching a runner, a running one is stopped and ends `canceled` / `feature_disabled` within
  10 seconds, and agents' suggestions are refused. Suggestions already made stay for people to accept or reject.
  **Keeps working**: editing specs by hand, and suggestions from people.
  For `specs.run_in_cloud`: Run in cloud (`POST /api/v1/orgs/<org>/work-items/<key>/cloud-runs`) answers 403
  `feature_disabled`, `startCloudTask` refuses with `feature_disabled` (SAG-04 skips that run), and a queued run ends
  `refused` / `feature_disabled` without reaching a runner. Running threads
  keep running (they are people's work) and their changes still move the items; a person stops them with Stop on the
  run ([handoff-cloud-runs.md](handoff-cloud-runs.md#mitigations)). **Keeps working**: reading runs, Stop, and work
  items by hand.
  For `specs.automations`: create, Add of a recommended automation, turn on, Run now and Test answer 403
  `feature_disabled`; every new run is skipped `feature_disabled`, and queued and running runs are canceled with
  their agent jobs canceled and cloud runs stopped within a minute; nothing missed is replayed when it is back on.
  `AUTOMATIONS_DISABLED=true` in platform-api's environment does the same without the database. **Keeps working**:
  reading automations and their runs, editing, turning off and deleting them
  ([specs-automations.md](specs-automations.md#the-switch)).
- **Command and back on**: `kill <key>`, then `set <key> --enabled true`.

### specs.agent_chat

- **When**: Ask the agent (SAG-09) misbehaves, answers with text it should not, or costs too much.
- **What people see**: starting a chat and sending a message answer 403 `feature_disabled` ("Ask the agent is turned
  off for now"); an answer still streaming ends `canceled` within 30 seconds. **Keeps working**: reading chats,
  Suggest this change and Create on answers already given (each checks the person's own permission), and Delete chat.
  `specs.mcp` off leaves the chat on, but its answers come from the documents in the prompt only ("tools were not
  reachable"); `specs.agent_drafting` off refuses Suggest this change, since those suggestions have source `agent`.
- **Command and back on**: `kill specs.agent_chat`, then `set specs.agent_chat --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md).

### specs.agent_writes

- **When**: Ask the agent (AGT-2) suggests or comments where it should not: a flood of suggestions or comments, changes
  nobody asked for, or text a document planted that it acted on.
- **What people see**: the chat keeps answering, read-only, as before AGT-2: a new turn's token holds `specs:read`
  only and its prompt says the agent cannot change anything (changes come as proposals under the answer). A turn
  already running stops writing at its next write after the flag service's refresh (10 seconds): its
  `suggest_spec_change`, `comment_on_document` and `add_comment` answer `forbidden` ("Changes by the agent are turned
  off for this organisation"). **Keeps working**: everything the agent already suggested or commented (people accept,
  reject, resolve and delete them as usual), and every other MCP client. `specs.agent_drafting` off also refuses the
  agent's suggestions (they have source `agent`), not its comments.
- **Command and back on**: `kill specs.agent_writes` (or `set specs.agent_writes --deny-org <slug>` for one organisation), then
  `set specs.agent_writes --enabled true`. Runbook: [specs-agent-chat.md](specs-agent-chat.md).

### specs.coding_agent_writes

- **When**: coding agents (Claude Code, Cursor, any MCP client) write where they should not through CAG-1's tools: a
  flood of work items, edits nobody asked for, knowledge notes or suggestions full of noise, feedback themes that
  regroup a project's feedback wrongly, or text a document planted that an agent acted on.
- **What people see**: `create_work_item`, `update_work_item`, `create_knowledge_note`, `suggest_knowledge_change`
  and `create_feedback_theme` answer `feature_disabled` with `details.flag` `specs.coding_agent_writes` ("ask a person
  to make the change in the web app") before they read or write anything, within the flag service's refresh (10
  seconds). **Keeps working**: every other MCP tool (reading, `update_work_item_status`, `link_pull_request`,
  comments, `suggest_spec_change`, `submit_feedback`), the same changes in the web app, and what the agents already
  wrote (items, notes and themes stay; people accept or reject the suggestions as usual). The Ask the agent chat never
  has these tools.
- **Command and back on**: `kill specs.coding_agent_writes` (or `set specs.coding_agent_writes --deny-org <slug>` for
  one organisation), then `set specs.coding_agent_writes --enabled true`. Runbook: [specs-mcp.md](specs-mcp.md);
  the tools are in [mcp.md](../specs/mcp.md#create_work_item).

### specs.agent_chat_references

- **When**: the references of Ask the agent questions (AGT-4: items picked with @, Add to chat) misbehave: a reference
  that lets someone read what they should not, prompts that grow too large or cost too much, or a planted text in a
  referenced item that the agent acts on.
- **What people see**: a question that points the agent at items answers 403 `feature_disabled` ("This feature is
  turned off for now"); a turn that starts leaves the items of its question out of the prompt, and a new session no
  longer names earlier ones. **Keeps working**: the chat itself, questions without references, AGT-1's context (the
  page or item the person is on), and the references already stored (they stay on their questions, and in the
  person's export).
- **Command and back on**: `kill specs.agent_chat_references` (or `set specs.agent_chat_references --deny-org <slug>`
  for one organisation), then `set specs.agent_chat_references --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md).

### specs.agent_questions

- **When**: Ask the agent's Questions card (GRN-2) misbehaves: the agent asks where it should answer, asks the same
  thing again and again, or a card does not show and leaves chats stuck on "needs input".
- **What people see**: a new turn is not told about the Specs tool `ask_questions`, so the agent asks its questions in
  the answer's text, as before GRN-2; the tool is not listed, and a call answers `forbidden` while the turn goes on.
  **Keeps working**: cards already asked (the person answers or skips them, and the agent reads the answers), and the
  rest of the chat.
- **Command and back on**: `kill specs.agent_questions` (or `set specs.agent_questions --deny-org <slug>` for one
  organisation), then `set specs.agent_questions --enabled true`. Runbook: [specs-agent-chat.md](specs-agent-chat.md).

### specs.agent_workflows

- **When**: the agent's guided workflows (GRN-1, Get started) misbehave: a chat resumes at the wrong step, saves
  progress over and over, or reads a saved note as instructions.
- **What people see**: the Ask the agent chat is not offered the Specs tools `get_workflow_state` and
  `set_workflow_state` (not listed; a call answers `feature_disabled`), so a chat neither reads nor saves a workflow's
  progress and starts it afresh. The project's home shows neither **Start with the agent** nor **Next steps for each
  area** (RPL-4). **Keeps working**: the chat itself, and the progress already saved (kept in `spec_workflow_runs`, with
  the steps people dismissed, for when the switch is on again).
- **Command and back on**: `kill specs.agent_workflows` (or `set specs.agent_workflows --deny-org <slug>` for one
  organisation), then `set specs.agent_workflows --enabled true`. Runbook: [specs-agent-chat.md](specs-agent-chat.md).

### specs.agent_test_cases

- **When**: the agent's drafting of test cases (TST-2) misbehaves: it proposes cases nobody asked for, cases that do
  not match their criteria, or a planted text in a requirement that it acts on.
- **What people see**: a new turn is not told about the Specs tool `propose_test_cases`, so the agent writes the cases
  in its answer's text; the tool is not listed, and a call answers `feature_disabled` (saying to put the cases in the answer) while the turn goes on. **Keeps
  working**: the rest of the chat and its other proposals, and **Create drafts** on cases proposed earlier (it needs
  `specs.tests` on). **Draft test cases** (a requirements document's toolbar) and **Draft from requirements** (the Test
  cases list) are hidden. To stop the Tests module itself, including Create drafts, use `specs.tests`.
- **Command and back on**: `kill specs.agent_test_cases` (or `set specs.agent_test_cases --deny-org <slug>` for one
  organisation), then `set specs.agent_test_cases --enabled true`. Runbook: [specs-agent-chat.md](specs-agent-chat.md).

### specs.agent_extract_work_items

- **When**: the agent's extraction of work items from a document (WI-1, the built-in skill **Extract work items**)
  misbehaves: it proposes items nobody asked for, links them to the wrong document, or acts on a planted text in a
  design.
- **What people see**: the Specs tool `propose_work_items` refuses a call that names a source document
  (`feature_disabled`, saying to list the items in the answer instead), so the skill ends with its list and nothing is
  proposed from it. **Keeps working**: the rest of the chat, work items proposed without a source, `list_work_items`
  (with `document` too), and **Create work items** on items proposed earlier.
- **Command and back on**: `kill specs.agent_extract_work_items` (or `set specs.agent_extract_work_items --deny-org
  <slug>` for one organisation), then `set specs.agent_extract_work_items --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md).

### specs.agent_work_item_changes

- **When**: the planning skills' work item changes (WI-2, the built-in skills **Phase planning** and **Duplicate
  check**) misbehave: the agent proposes phases or cancels nobody asked for, merges items that are not duplicates, or
  acts on a planted text in a work item.
- **What people see**: the Specs tool `propose_work_item_changes` is not offered to the agent, and a call by name is
  refused (`feature_disabled`, saying to list the changes in the answer instead), so the skills end with their plan or
  merges in the answer for someone to make by hand. **Keeps working**: the rest of the chat, `list_work_items` with each
  item's phase and dependencies, Review current phase's comments (`add_comment`, under `specs.agent_writes`), and
  **Apply changes** on proposals made earlier (the person checks each before pressing).
- **Command and back on**: `kill specs.agent_work_item_changes` (or `set specs.agent_work_item_changes --deny-org
  <slug>` for one organisation), then `set specs.agent_work_item_changes --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md).

### specs.agent_wireframes

- **When**: the agent's wireframes (UX-1, the built-in skill **Wireframe this requirement**) misbehave: the agent
  proposes wireframes nobody asked for, pages that try the network, or acts on a planted text in a requirement.
- **What people see**: the Specs tool `propose_wireframe` is not offered to the agent, and a call by name is refused
  (`feature_disabled`, saying to describe the screens in the answer instead). `read_wireframe` (UX-3: a wireframe's
  page, which the built-in skill **Design system** takes the look from) stays listed for every client but answers
  `feature_disabled`, saying to take the look from attached screens instead. **Keeps working**: the rest of the chat,
  the wireframes already in documents (they are prototypes: their embeds, versions and pages still show), accepting or
  rejecting the embeds proposed earlier, people's own prototypes (**Insert prototype or video**), and the **Design
  system** note (the skill still saves one from attached screens).
- **Command and back on**: `kill specs.agent_wireframes` (or `set specs.agent_wireframes --deny-org <slug>` for one
  organisation), then `set specs.agent_wireframes --enabled true`. Runbook: [specs-agent-chat.md](specs-agent-chat.md).

### specs.agent_chat_attachments

- **When**: files attached to Ask the agent questions (AGT-4.2) misbehave: the conversion overloads the extractor or
  the instances, files that should be refused get through, a planted text in an attached file that the agent acts on,
  or prompts that grow too large or cost too much.
- **What people see**: attaching a file, and a question that sends files, answer 403 `feature_disabled` ("This feature
  is turned off for now"); a turn that starts leaves the files of its question out of the prompt, and the agent's
  `read_chat_attachment` finds nothing. **Keeps working**: the chat itself, questions without files, references, and the
  files already attached (they can still be listed, opened and deleted; they stay on their questions and in the
  person's export, and go with their chat). Conversions already queued still run. To stop new uploads of every kind
  instead, use `cloud.uploads`, which also gates this route.
- **Command and back on**: `kill specs.agent_chat_attachments` (or `set specs.agent_chat_attachments --deny-org <slug>`
  for one organisation), then `set specs.agent_chat_attachments --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md#attached-files).

### specs.agent_chat_skills

- **When**: skills in Ask the agent (AGT-3) misbehave: a skill whose instructions make the agent do what the team did
  not mean, prompts that grow too large or cost too much with long skills, or the skill tools overloading the database.
- **What people see**: a question that chooses a skill answers 403 `feature_disabled` ("This feature is turned off for
  now"); a turn that starts leaves the chosen skill and the list of the project's skills out of the prompt (its answer
  records no skill), and the agent's `list_skills` and `read_skill` answer `feature_disabled`. The question box shows no
  "/" menu, no suggested skills and no hint once the page reads the switch again (within a minute); a skill chosen
  before stays on the box, and its send is refused until the person removes it with its ×. **Keeps working**: the chat itself and questions
  without a skill, the Skills tab (making, editing and deleting skills), and the skills already recorded on answers.
- **Command and back on**: `kill specs.agent_chat_skills` (or `set specs.agent_chat_skills --deny-org <slug>` for one
  organisation), then `set specs.agent_chat_skills --enabled true`. Runbook: [specs-agent-chat.md](specs-agent-chat.md#skills).

### specs.skill_rules

- **When**: skill rules (SSK-2.2) misbehave: the Specs agent's writes refused with `rules_not_read` when they should
  not be (a burst of `specs_agent_limit_refusals_total{limit="rules_not_read"}` with no answer that recovers), prompts
  that grow too large or cost too much with long writing rules, or a team's rules that make the agent write what the
  team did not mean.
- **What people see**: the Specs agent's writes no longer wait for the skills tied to their kind (no `rules_not_read`);
  a chat turn's prompt leaves out the list of the skills tied to each kind and the rules of the document asked about,
  and records nothing as read; a Draft or Refine job's prompt leaves out the team's writing rules. **Keeps working**:
  the skills themselves (the Skills tab, the Skill tab's Writing rules section, which still writes the `rules` line),
  `list_skills` and `read_skill`, a skill a question chooses, and the jobs and answers themselves.
- **Command and back on**: `kill specs.skill_rules` (or `set specs.skill_rules --deny-org <slug>` for one
  organisation), then `set specs.skill_rules --enabled true`. A turn that is running keeps the prompt it started with;
  its writes stop waiting at the next flag read. Runbook: [specs-agent-chat.md](specs-agent-chat.md#skill-rules).

### specs.agent_chat_sharing

- **When**: sharing Ask the agent chats on work items (AGT-6) misbehaves: copies shown to people who should not read
  them, a flood of shares, or `read_shared_chats` putting too much text in agents' prompts.
- **What people see**: **Share** in a chat answers 403 `feature_disabled` ("Sharing chats is turned off for now.") and
  the button goes once the page reads the switch again (within a minute); the agent's and coding agents'
  `read_shared_chats` answers `feature_disabled`. **Keeps working**: the chats themselves, the copies already shared
  (read on their items) and **Unshare** (in the chat's dialog and on the item), so a copy can still be taken down.
- **Command and back on**: `kill specs.agent_chat_sharing` (or `set specs.agent_chat_sharing --deny-org <slug>` for
  one organisation), then `set specs.agent_chat_sharing --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md#shared-chats).

### specs.agent_chat_models

- **When**: choosing the model of an Ask the agent chat (AGT-7) misbehaves: chats answered on a model the
  organisation did not mean to offer, a connection whose models fail, or the list of models too slow or wrong.
- **What people see**: the question box's **Model** goes once the page reads the switch again (within a minute); the
  list of models (`GET …/agent-models`), and starting or changing a chat with a model, answer 403 `feature_disabled`
  ("Choosing a model is turned off for now. The default answers."). Every answer is made on the organisation's default
  connection, whatever its chat names, without the fallback line. **Keeps working**: asking, and everything else of
  the chats; each chat keeps its choice and uses it again once the switch is back on.
- **Command and back on**: `kill specs.agent_chat_models` (or `set specs.agent_chat_models --deny-org <slug>` for one
  organisation), then `set specs.agent_chat_models --enabled true`. A turn that started keeps its model. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md#the-model-of-a-chat).

### specs.agent_web_search

- **When**: the Ask the agent chat's web search (AGT-8, [ADR 0017](../adr/0017-specs-agent-web-search.md)) misbehaves:
  answers built on a page that tries to steer the agent, the search engine blocking the platform's agent workspaces,
  a flood of searches, or the gateway's `browse` listener reaching what it should not.
- **What people see**: a turn that starts is told web search is turned off here, so the agent says it cannot search
  the web; `search_web` and `read_web_page` are no longer listed and a call answers `feature_disabled`. A turn that is
  running keeps its prompt, but its next call is refused. **Keeps working**: the chat, its other tools, and the web
  citations of answers already given (links to pages outside the platform). Owners and admins can also turn web
  search off for their own organisation (**Settings → AI → Web search for the agent**); the switch is for operators.
- **Command and back on**: `kill specs.agent_web_search` (or `set specs.agent_web_search --deny-org <slug>` for one
  organisation), then `set specs.agent_web_search --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md#web-search).

### specs.agent_helpers

- **When**: the helpers of Ask the agent answers (LIV-3) misbehave: answers that cost or take more than they should,
  agent workspaces that run out of memory, or helpers that come back with nothing.
- **What stops**: an answer that starts has no helpers. The agent is not offered `ask_helpers` and reads everything
  itself, so a question about many documents takes longer. An answer that is being written keeps the helpers it has; stop
  it, or wait for its end. **Keeps working**: the chat and all its other tools; the helpers of answers already given stay
  readable. Owners and admins can also set how many helpers work at the same time for their own organisation, 0 to 4
  (**Settings → AI → Helpers of the agent**); the switch is for operators.
- **Command and back on**: `kill specs.agent_helpers` (or `set specs.agent_helpers --deny-org <slug>` for one
  organisation), then `set specs.agent_helpers --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md#helpers).

### specs.open_repository

- **When**: opening repositories on demand (RPO-5, [code-index.md](../cloud/code-index.md#repositories-opened-on-demand))
  misbehaves: agent workspaces that run out of disk, a flood of clones that the Git host slows down, or an agent that
  opens repository after repository without need.
- **What people see**: a project's agent reads the five repositories it keeps open only (the first five connected, or the
  ones a project admin chose). The chat's list says of the others that opening more is turned off, a new question's prompt names
  them as not read, so the agent says it could not read one, and `open_repository` is not listed and answers
  `feature_disabled`. The workspaces give up the clones of the others at their next question or job. **Keeps working**:
  the chat, the main repositories, the links into the others that people opened before, and the setting per repository.
- **Command and back on**: `kill specs.open_repository` (or `set specs.open_repository --deny-org <slug>` for one
  organisation), then `set specs.open_repository --enabled true`. Nothing is lost: a repository is cloned again when it
  is needed.

### specs.search_all_code

- **When**: the search over all of a project's repositories (RPO-5.2,
  [code-index.md](../cloud/code-index.md#searching-all-repositories)) misbehaves: agent workspaces that are busy with reading
  repositories nobody asked for, or searches that slow the runner down.
- **What people see**: `search_code_all` is not listed and answers `feature_disabled`, and new questions' prompts do not name it. The
  agent opens the repository that most likely has the answer, and says which ones it did not read. **Keeps working**: opening
  repositories (`specs.open_repository`; while that is off, this is off as well).
- **Command and back on**: `kill specs.search_all_code` (or `set specs.search_all_code --deny-org <slug>` for one
  organisation), then `set specs.search_all_code --enabled true`. The kept indexes stay, so a search is as fast as before.

### specs.code_releases

- **When**: reading the code of releases (RPO-10, [code-index.md](../cloud/code-index.md#the-code-of-a-release)) misbehaves: agent
  workspaces that run out of disk or are busy with indexing releases, answers that mix up releases, or a Git host that is asked too often for
  the links of documents about releases.
- **What people see**: `open_code_release` and `compare_code_releases` are not listed and answer `feature_disabled`; a new question's prompt says
  that the agent reads the default branches only. **Ask about this release** and **Compare the code** are gone, and so is the choice of a release in the Links tab
  and in the code coverage. A document that is already about a release says "Link checks are paused" and keeps what was found; nothing is asked of the Git host
  for it. **Keeps working**: releases themselves, the chat, today's code, and the links and coverage of all other documents.
- **Command and back on**: `kill specs.code_releases` (or `set specs.code_releases --deny-org <slug>` for one organisation), then
  `set specs.code_releases --enabled true`. Nothing is lost: which document is about which release stays, and a release's code is checked out again
  when somebody asks. The links are checked again at the next edit, at the next push to the release's branch, or with **Check again**.

### specs.agent_chat_queue

- **When**: Ask the agent's Queue and Steer (AGT-9) misbehave: queued messages starting twice or out of order, steers
  that derail answers, or a runner that keeps refusing steers.
- **What people see**: while an answer is written, the question box shows **Ask**, turned off, as before AGT-9; a send
  with Queue or Steer answers 403 `feature_disabled` ("Queue and Steer are turned off for now."). Messages already
  waiting are not asked: when the answer ends they show "Not asked: Ask the agent, or Queue and Steer, were turned
  off." and can be removed. **Keeps working**: asking once the answer ended, the answer being written, Cancel, the
  chat's history and its steers already taken.
- **Command and back on**: `kill specs.agent_chat_queue` (or `set specs.agent_chat_queue --deny-org <slug>` for one
  organisation), then `set specs.agent_chat_queue --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md#queued-and-steered-messages).

### specs.agent_plan_first

- **When**: Ask the agent's **Plan first** (GRN-7) misbehaves: plans that write anyway, turns that keep failing on
  their read-only token, or answers that never offer the options card.
- **What people see**: the **Plan first** checkbox goes away from the question box; a question sent with `planOnly`
  answers 403 `feature_disabled` with `details.flag` `specs.agent_plan_first`. A Plan first question waiting for its
  turn is not asked ("Not asked: Ask the agent, Queue and Steer, or Plan first were turned off.") and can be removed.
  A Plan first answer being written finishes as one (its token reads only). **Keeps working**: asking, the cards
  (answering a plan's card still runs the turn that carries the pick out), skills, and the chat's history.
- **Command and back on**: `kill specs.agent_plan_first` (or `set specs.agent_plan_first --deny-org <slug>` for one
  organisation), then `set specs.agent_plan_first --enabled true`. Runbook:
  [specs-agent-chat.md](specs-agent-chat.md#plan-first).

### specs.pr_sync

- **When**: the pull request sync (SPC-12) hammers GitHub, moves work items wrongly, or writes wrong PR comments.
- **What people see**: GitHub deliveries are still recorded (`specs_pr_sync_deliveries_total{result="disabled"}`,
  logged `specs.pr_sync.disabled`) but read nothing; queued reads, backfills and PR comments do nothing; the
  reconciliation skips the organisation. Pull request links keep their last state and no work item moves.
  **Keeps working**: linking a pull request by hand (it stays unread until the switch is back on), and everything else
  in Specs.
- **Command and back on**: `kill specs.pr_sync`, then `set specs.pr_sync --enabled true`; the next delivery of each
  pull request, or the next reconciliation (every 6 hours), applies what GitHub shows then, once. Runbook:
  [specs-pr-sync.md](specs-pr-sync.md).

### specs.repo_sync

- **When**: the repository export, import and apply (SPC-13), or the code link checks and path picker (SPC-09), hammer
  GitHub or write wrong data.
- **What people see**: export, import and apply answer 403 `feature_disabled`, and an export already queued fails with
  `feature_disabled` before it calls GitHub. "Check again", the path search, the code coverage's **Show files** and the
  check of missing links in the other repositories (RPO-1; its note on the Design page is hidden) answer 403
  `feature_disabled`, the Design page says that code coverage is paused, a queued link check does nothing, and
  documents' links keep their last status with checks shown as paused. **Keeps working**:
  downloads (a document's Markdown and the spec and project zips), reading an import's preview, reading links and
  backlinks, and everything else in Specs.
- **Command and back on**: `kill specs.repo_sync`, then `set specs.repo_sync --enabled true`; the next change to a
  document, or "Check again", checks its links again. Runbook for link checks:
  [specs-link-checks.md](specs-link-checks.md).

### specs.code_index

- **When**: the hosted code index (SAG-07) misbehaves: refreshes overload runners, searches return wrong or unwanted
  code in agent prompts, or a leak is suspected.
- **What people see**: a push to a default branch no longer refreshes any workspace's index (logged
  `code_index.refresh_skipped`), a queued refresh does nothing, **Rebuild index** answers 403 `feature_disabled`, and
  agent design drafts go on without code snippets. **Keeps working**: the code index status (as last kept or as the
  runner has it), `#codebase` in cloud sessions (the session's own folder), and everything else in Specs. Runners
  keep their index and move it to the default branch at their next start.
- **Command and back on**: `kill specs.code_index`, then `set specs.code_index --enabled true`; the next push or start
  brings each index up to date. Runbook: [code-index.md](code-index.md).

### specs.rule_files

- **When**: the agent's tool `read_code_file_as_rules` (CIX-8, CIX-10, DBR-9) misbehaves: it answers with wrong rules, uses up a Git host's
  rate limit, or a file makes it slow.
- **What people see**: agents no longer have the tool, and one that calls it still is told `feature_disabled`; an agent then
  reads the XML of a process, a decision table, a load or a report itself. Of a notebook it is told to leave out the outputs, and an export of a platform it finds in the code
  search in words.
  **Keeps working**: the code index searches and shows these files in words, and evidence whose quote is a line in words is
  still checked and followed.
- **Command and back on**: `kill specs.rule_files`, then `set specs.rule_files --enabled true`; the next turn of a chat has the
  tool again. Per organisation with a rule. Guide:
  [code-index.md](../cloud/code-index.md#processes-and-decision-tables-in-words).

### specs.code_rules

- **When**: leaving copied libraries and generated files out (CIX-5) leaves out code that is a repository's own, in
  many projects at once, or its rules cost too much time. For one repository, the project's setting **Count this
  folder** is the way.
- **What people see**: committed libraries and generated files count again in the code coverage, the drift lists and the
  code index, as before; the setting says that leaving folders out is turned off for now, and a choice answers 403
  `feature_disabled`. **Keeps working**: the folders that were always left out (`node_modules`, `.git` …), the
  repository's `.nexgileignore` in the code index, and everything else in Specs. The choices are kept.
- **Command and back on**: `kill specs.code_rules`, then `set specs.code_rules --enabled true`. Coverage follows at its
  next read; a runner hears the switch with its heartbeat and goes through its code index again, one repository at a
  time.

### specs.code_areas

- **When**: the code index of large repositories (RPO-6) uses too much memory or disk in many workspaces, or reading the
  lists of large GitHub repositories folder by folder fills the job queue or uses up GitHub's rate limit.
- **What people see**: each index holds 20,000 files of a repository again, those nearest its root; the project's setting
  says that choosing folders is turned off for now, and a save answers 403 `feature_disabled`; the coverage of a GitHub
  repository of more than 100,000 files and folders (or a list over 7 MB) counts the part GitHub lists in one call, and
  says so. **Keeps working**: the search in what is indexed, reading every file by its path, and everything about smaller
  repositories. The folders that were chosen are kept.
- **Command and back on**: `kill specs.code_areas`, then `set specs.code_areas --enabled true`. A runner hears the switch
  with its heartbeat and goes through its code index again, one repository at a time, without reading unchanged files.

### specs.code_files

- **When**: reading source files of up to 4 MB, or working out older character sets (CIX-9), takes too much time or memory in
  many workspaces, or shows files as nonsense that were left out before.
- **What people see**: files over 512 KB are left out of the code index and the code coverage again, and a file that is not in
  UTF-8 is read as if it were, so its umlauts are missing; the project's setting **Mainframe files** says that it is turned off
  for now, and a save answers 403 `feature_disabled`. **Keeps working**: the search in everything else, reading every file
  by its path, and links to a line. The code pages that were chosen are kept.
- **Command and back on**: `kill specs.code_files`, then `set specs.code_files --enabled true`. A runner hears the switch
  with its heartbeat and goes through its code index again, one repository at a time.
### specs.recovery_runs

- **When**: long recovery runs (RPO-7) misbehave: a plan is wrong or fills the job queue, areas cost more than they should, or
  a run does not stop.
- **What stops**: nobody plans, starts, changes, pauses or stops a run or says what it may cost (403 `feature_disabled`), and a run
  whose areas are still being listed ends as failed, with the reason `paused`. A run that works is paused with the reason
  `agent_unavailable` within a minute, and the answers that work on its areas are stopped. Turning off `specs.agent_chat`,
  `specs.agent_writes` or `specs.mcp` pauses the runs too.
- **What stays**: runs, their plans and what they made can be read. In the chat the agent goes on recovering a project area by
  area with the person.
- **Command and back on**: `kill specs.recovery_runs`, then `set specs.recovery_runs --enabled true`. Paused runs do not go on by
  themselves: a person of the project has each one go on. Guide:
  [../specs/recovery-runs.md](../specs/recovery-runs.md).

### specs.feature_rechecks

- **When**: **What changed?** (RUL-7) misbehaves: looks fill the job queue or read too much from a Git host, features are
  sorted wrongly, or the agent's suggestions are wrong or cost more than they should.
- **What stops**: nobody looks, has features read, settles one or takes over lines (403 `feature_disabled`); the Features page has no
  link to it. A look that works ends as failed with the reason `paused`; a reading stops with `feature_disabled` after the features the agent works on.
- **What stays**: the newest result can be read at its address, and suggestions it made wait as any others. Evidence follows
  pushes as before ([`specs.rule_evidence`](#specsrule_evidence)). A confirmed rule that waits in somebody's queue is
  still answered there. Turning off `specs.agent_drafting` stops only the reading: a look goes on.
- **Command and back on**: `kill specs.feature_rechecks`, then `set specs.feature_rechecks --enabled true`. Nobody has to look
  again: each feature is still compared from the same commit. A stopped reading goes on when a person starts it. Guide:
  [../specs/feature-rechecks.md](../specs/feature-rechecks.md).

### specs.second_look

- **When**: **Second look** (RUL-6) misbehaves: the agent's second reading costs more than it should, rules are paired wrongly
  so that people take wrong suggestions over, or open points about confirmed rules are proposed that nobody needs.
- **What stops**: nobody has the code of a feature read again, takes a rule over or asks which one is right (403
  `feature_disabled`); the Rules tab has no link to the page. A look at work ends without a result, with the reason `feature_disabled`.
- **What stays**: the newest result can be read at its address. Suggestions and open points that were made wait as any
  others. Turning off `specs.agent_drafting` stops the reading only; turning off `specs.open_points` stops the questions only.
- **Command and back on**: `kill specs.second_look`, then `set specs.second_look --enabled true`. A look that ended has to be
  started again. Guide: [../specs/second-look.md](../specs/second-look.md).
### specs.compare_systems

- **When**: **Compare systems** (RPO-16) misbehaves: looks fill the job queue or keep the search service busy, the pairs or the
  agent's tables are wrong, or something of a project shows to a person who may not open it.
- **What stops**: nobody looks for features that are the same, says of two that they are or are not, takes one out, deletes a
  comparison or has the agent compare rules (403 `feature_disabled`); the Specs home and the Features page have no link to it.
  A look that works ends as failed with the reason `paused`. An agent job that works is ended: no turn is started for it any
  more, and what a running one answers is not used.
- **What stays**: the comparisons there are can be read at their addresses and downloaded as Markdown. For the case that somebody
  sees too much this switch is not enough, because reading goes on: take the person's role on the project away.
- **Command and back on**: `kill specs.compare_systems`, then `set specs.compare_systems --enabled true`. A look that failed is
  started again on the page. Guide: [../specs/compare-systems.md](../specs/compare-systems.md).

### specs.product_forks

- **When**: **Forks** (RPO-15) misbehaves: comparisons fill the job queue or use up the limits of a Git host, the table says
  wrong things of a customer's fork, or the agent's reading costs more than it said.
- **What stops**: nobody says which repositories are forks, compares them, has the agent read what is different, stops it, or has a
  difference suggested in a feature (403 `feature_disabled`); the Features page has no link to it. A comparison that works
  ends as failed with the reason `paused`. A reading stops before its next feature with `feature_disabled`, and what a running job
  answers is not used.
- **What stays**: the last table and its evidence can be read. Forks stay out of the code coverage, of the new code without a
  document and of long recovery runs. Suggestions that were made wait in their documents.
- **Command and back on**: `kill specs.product_forks` (or `set specs.product_forks --deny-org <slug>` for one organisation), then
  `set specs.product_forks --enabled true`. A comparison that failed is asked for again on the page, and a reading goes on where
  it stopped. Guide: [../specs/product-forks.md](../specs/product-forks.md).

### specs.code_owners

- **When**: code owners (RPO-12) go wrong: the areas of a long recovery run are divided badly by a CODEOWNERS file, the wrong
  people are proposed where rules are sent for checking or a review is asked for, or reading the file costs too much.
- **What people see**: a project's settings have no section **Code owners**; new runs are planned by folders and size alone; nobody
  is proposed for owning code. **Keeps working**: everything else of the runs, the checks of rules and the reviews.
- **What stays**: whom people chose for an owner, the file as it was read last, and the owners in the areas of runs that were planned
  before.
- **Command and back on**: `kill specs.code_owners`, then `set specs.code_owners --enabled true`. The files are read again with
  the next push, the next plan or once a day. Guide: [../specs/code-owners.md](../specs/code-owners.md).

### specs.expert_interviews

- **When**: questions to people who know the work (RUL-5) misbehave: the agent asks what it should not, writes down what nobody
  said, or people are asked too often.
- **What stops**: nobody asks, answers or confirms a sentence (403 `feature_disabled`), and the pages do not show it. An agent at
  work on questions or answers ends without a result, with the reason `feature_disabled`. A sentence whose suggestion is
  accepted meanwhile confirms no rule. Turning off `specs.rule_checks` stops all this too.
- **What stays**: the questions and answers, and every suggestion, open point and source that was made. Turning off
  `specs.agent_drafting` stops the agent only: people answer, and their answers are read later. Turning off
  `specs.requirement_sources` leaves out the source "Said by", and `specs.rule_evidence` the ID of a new rule.
- **Command and back on**: `kill specs.expert_interviews`, then `set specs.expert_interviews --enabled true`. People go on where they
  were. Questions that were being written have to be asked for again; answers that nobody read are read with **Read the
  answers now**, or with the next answer. Guide: [../specs/expert-interviews.md](../specs/expert-interviews.md).

### specs.rule_tests

- **When**: test cases for the rules of features (RUL-8) misbehave: a result on the old system marks the wrong rule or adds open
  points nobody can use, a script's file is read wrongly, or the agent cannot be started on a test system.
- **What stops**: no case says which limit of a rule it tests and no run gets a system (403 `feature_disabled`), a result says nothing of a rule
  and adds no open point, the Rules tab says nothing of tests, the routes for a script's files answer 403, and the agent proposes
  cases for specs only. **Run with agent** asks for no confirmation and does not look for a production environment: turn off
  `specs.tests_agent` too when the agent must not test. Turning off `specs.tests` stops all this too.
- **What stays**: every link, result, mark and open point. A result on the old system still does not count as passed for the new
  one, and a proof of parity still needs the right system on each side.
- **Command and back on**: `kill specs.rule_tests`, then `set specs.rule_tests --enabled true`. Results recorded meanwhile mark
  no rule: change the system of their run to another one and back, or run the cases again. Guide:
  [../specs/tests.md](../specs/tests.md#test-the-system-that-runs-today).

### specs.old_specs

- **When**: the comparison of all old specs (RUL-9) misbehaves: runs cost more than they should, the agent finds differences that are
  none, or its proposed points fill the list of open points.
- **What stops**: nobody sorts the files of a folder or source, starts a comparison or goes on with one (403 `feature_disabled`),
  and Knowledge and Open points have no link to it. A comparison that runs pauses with the reason `feature_disabled` before its next
  run, and what the run at work answers is not used: its files wait again.
- **What stays**: results can be read at their address, a comparison can be stopped and deleted, and the open points it made wait as
  any others. The skill Compare old specs in the chat goes on working. Turning off `specs.open_points`, `specs.agent_drafting`,
  `specs.agent_job_tools` or `specs.mcp` pauses the comparisons too: the agent cannot work without them.
- **Command and back on**: `kill specs.old_specs`, then `set specs.old_specs --enabled true`. A comparison that paused goes on, with
  the files that are left, when a person presses **Continue**. Guide: [../specs/old-specs.md](../specs/old-specs.md).

### specs.submodules

- **When**: submodules or large files (RPO-11) go wrong: a workspace's disk fills with their clones, a checkout or a thread
  waits long for them, a link into one gets a wrong status, or large files are fetched that nobody asked for.
- **What people see**: new checkouts and threads have empty folders where submodules are, and those that are there stay as
  they are; the Design page and the Code index dialog name no submodules; links into one say "not checked"; the agent
  cannot fetch a large file. **Keeps working**: the repositories themselves, their index, and the submodules' own
  repositories where they are connected.
- **Command and back on**: `kill specs.submodules`, then `set specs.submodules --enabled true`. A runner hears it with its
  next heartbeat (within a minute) and checks the submodules out again; the next change to a document, or "Check again",
  checks its links.

### specs.old_specs_from_code

- **When**: looking for the rules of the code in the old specs (OLD-4) misbehaves: the agents cost more than they should, or say "only in
  the code" of rules that a handbook has.
- **What stops**: a comparison of old specs ends once its files are compared, as it did before. What an agent at work answers then is not
  used, although it was paid for.
- **What stays**: the comparison itself, every difference that was found, also those that are only in the code, and what people decided
  about them. To stop the comparison too: `specs.old_specs`.
- **Command and back on**: `kill specs.old_specs_from_code`, then `set specs.old_specs_from_code --enabled true`. A comparison that is done
  offers "Continue" for the rules that nobody looked for. Guide: [../specs/old-specs.md](../specs/old-specs.md).

### specs.code_sorts

- **When**: sorting code into business and technical (OLD-2) misbehaves: the agents cost more than they should, they call rules
  technical, or reading the code loads a Git host with its calls.
- **What stops**: nobody has code cut into pieces, starts or goes on with the agents, or says what a piece is (403
  `feature_disabled`). A push is not followed. A sorting that runs pauses before its next agent job (`agent_unavailable`), and what an
  agent at work answers then is not used, although it was paid for.
- **What stays**: every sorting with its pieces and what people decided can be read, stopped and deleted.
- **Command and back on**: `kill specs.code_sorts`, then `set specs.code_sorts --enabled true`. A sorting that paused goes on when a
  person starts it again; that also reads what was pushed meanwhile. Guide:
  [../specs/business-or-technical.md](../specs/business-or-technical.md).

### specs.rule_verdicts

- **When**: checking rules against the code (OLD-3) misbehaves: the agents cost more than they should, call right rules wrong or wrong
  ones right, or write words that nobody wants.
- **What stops**: nobody starts a run that checks rules or says which words a rule keeps (403 `feature_disabled`). A long recovery run
  goes on and writes documents as it did before, without checking them. What an agent at work answers then is not used, although it was
  paid for. The rules in a document show no mark.
- **What stays**: what was found can be read on the page of the run. Suggestions and open points that came of it stay.
- **Command and back on**: `kill specs.rule_verdicts`, then `set specs.rule_verdicts --enabled true`. The rules that were left are
  checked by the next run. Guide: [../specs/rule-verdicts.md](../specs/rule-verdicts.md).

### specs.rule_samples

- **When**: the samples of rules that experts grade (OLD-5) misbehave: a figure that cannot be right, rules that nobody gets, or a draw that
  slows the database down.
- **What stops**: nobody draws a sample, grades a rule or reads a figure (403 `feature_disabled`). The step "Experts" of an old system shows the
  rules that were confirmed, as it did before. Turning off `specs.rule_checks` or `specs.rule_certainty` stops this too.
- **What stays**: every sample, its rules and all answers. What an answer did (a confirmed rule, a suggestion, an open point) stays.
- **Command and back on**: `kill specs.rule_samples`, then `set specs.rule_samples --enabled true`. Grading goes on where it was.
  Guide: [../specs/rule-checks.md](../specs/rule-checks.md#how-sure-can-we-be).

### specs.old_system_files

- **When**: publishing an old system (OLD-7) harms the service or gives out what it should not: its files take the worker's memory or time, or hold
  something that whoever asked may not read.
- **What stops**: nobody publishes (403 `feature_disabled`), and one that waits or is being made fails. **What stays**: what was published can be
  seen and downloaded until its 30 days are over. To stop that as well, delete the rows of `old_system_publication_files`.
- **Command and back on**: `kill specs.old_system_files`, then `set specs.old_system_files --enabled true`. Guide:
  [../specs/publish-old-system.md](../specs/publish-old-system.md).

### specs.word_changes

- **When**: a change of words (OLD-6) misbehaves: words that nobody asked for in documents, agents that cost more than was said, or a look at a
  large project that slows the database down.
- **What stops**: nobody looks at what a change would do, makes one, has it go on or writes it into the documents (403 `feature_disabled`). No agent
  starts, and what one at work answers then is not used. Writing that is under way ends after the document at hand.
- **What stays**: every change, with the old and the new words. Anybody who may edit can still stop one and take one back. Words that are in the
  documents stay there.
- **Command and back on**: `kill specs.word_changes`, then `set specs.word_changes --enabled true`. What was made goes on when somebody presses the
  button again. Guide: [../specs/terms.md](../specs/terms.md#change-a-word-everywhere).

### specs.full_depth

The plan "Specs in full depth" (#2219): **on for every organisation** since 1 January 2027 (WLK-5, #2287), with the old way behind it until the flag expires.
The change is commit `42519f284b`; its title speaks of the channels of workstreams by mistake. It is not listed as a kill
switch, because it goes away with the code of before, but it is turned off like one: for one organisation, or for all, in seconds and without a deploy.
Nothing that somebody wrote is lost by it, in either direction. While it is on:

- **Update from the code** on the map of a project's system gives parts the names that people use, says what goes over an arrow, joins parts of
  several repositories, and says which repositories the person may not open and which build files do not read
  ([../specs/design-documents.md](../specs/design-documents.md#in-full-depth)).
- **The templates** under Settings, Templates have tabs in the order of the work, and a feature's page has a template of its own
  ([../specs/templates.md](../specs/templates.md#the-page-of-a-feature)): a new feature starts with it, also one that the agent proposes or a run makes.
  Off, new features start with the sections of before and the page shows the list of before; a saved template is kept and counts again later.
- **The list of cases** that every requirement goes through is offered under Settings, Templates, and the agent writes by it
  ([../specs/templates.md](../specs/templates.md#the-cases)). Off, changing it, or saying that a case is not needed, is refused
  (403 `feature_disabled`), and the database goes on following the text, so nothing is missing when the switch is on again.
- **How complete each feature is** ([../specs/features.md](../specs/features.md#how-complete-a-page-is)): the page Features shows it, with what is open, the state
  of the work and filters. Off, that page is the tree of before and the numbers are refused (403 `feature_disabled`); they go on being kept beside each page.
- **How complete a page is**, over its text, in the panel **Depth**, in the tree, on the home of the project and before an approval
  ([../specs/features.md](../specs/features.md#on-the-page)), and the agent's tool `record_requirement_cases`. Off, none of it is shown, the tool is not listed and answers
  `feature_disabled`, and what people and the agent said of a case is kept.
- **The agent writes requirements in full depth**, however somebody asks for them: its writing rules have a part for it
  ([../specs/skills.md](../specs/skills.md#requirements-in-full-depth)), and Draft and Refine write a long document in parts, with its open questions as comments
  ([../specs/agent-jobs.md](../specs/agent-jobs.md#a-person-always-decides)). Off, the rules and the prompts are the ones of before, word for word. A job at work
  then still suggests its text, without the questions; the comments that are there stay. A draft in full depth takes longer and costs more, within the same limits.
- **The line for a workspace** ([../cloud/workspaces-and-runners.md](../cloud/workspaces-and-runners.md#the-line)): a question, a job or a run that finds all
  workspaces busy waits and begins by itself. Off, a start past the limit of the plan or of the environment is refused at once, as before. What waits at that
  moment keeps its place and still begins by itself; nothing new joins it.
- **The tree of the product** ([../specs/recovery-runs.md](../specs/recovery-runs.md#the-tree-of-the-product)): a long recovery run shows the whole
  product as one tree that a person changes and approves. Off, nobody changes or approves it (403 `feature_disabled`), and what the agent
  still answers to a change in words changes nothing; the tree can be read. A run that works goes on; [`specs.recovery_runs`](#specsrecovery_runs) pauses it.
- **A new long recovery run reads the whole product first** ([../specs/recovery-runs.md](../specs/recovery-runs.md#how-the-tree-is-made)): agents read the
  code and the documents by themselves, as soon as somebody plans a run, and one of them makes that tree. Off, a new run is cut by folders as before. A run
  that began to read goes on until its tree is there; stop it on its page, or pause all with [`specs.recovery_runs`](#specsrecovery_runs).
- **One page for each feature** ([../specs/features.md](../specs/features.md#one-page-for-each-feature)): Get started and New change write the requirements of a new
  feature into its page, the tree shows each name once with the changes below it, and work items, design and tests come from that page. A card offers to join
  features that have a second page of the same name (log lines `specs.one_page.*`). Off, new products get a feature and a spec again, the card is gone and joining is refused (403
  `feature_disabled`). What was joined stays joined and its old address goes on leading to the feature; it can be taken back while the switch is on, for 30 days.
- **Requirements in full depth** on the page of a feature: agents may propose a feature whose requirements have a story and numbered criteria
  ([../specs/features.md](../specs/features.md#a-requirement-in-full-depth)), people insert one from the page's menu, and numbers come by themselves
  (log line `specs.rule_numbers.given`). A finished spec suggests its requirements on its features word for word
  ([../specs/features.md](../specs/features.md#its-requirements-come-word-for-word), log line `specs.finished_requirements.suggested`); off, the agent
  writes them into the page as before, and what waits can still be accepted. **Bring this page to the new form** has the agent write the rules of an older
  page in that form, as suggestions ([../specs/features.md](../specs/features.md#bring-a-page-to-the-new-form)); off, the entry is gone and the job
  `requirement_form` is refused (403 `feature_disabled`); one that is at work still makes its suggestions, which a person decides. Off, such a proposal is refused as before, and nothing is inserted or numbered. A page that has
  the form is read as one with and without the switch, and keeps its numbers and what hangs on them.
- **Each automation is offered** on the project's home at the moment when it would have helped
  ([../specs/automations.md](../specs/automations.md#offered-at-the-right-moment)); the question about the comparison of code and documents then
  comes there with the others, at most one new offer a day for each person. Off, the offers from before the plan stand at their places again. An
  automation that was switched on from an offer stays on: it is an ordinary one, and **Pause all automations** stops it. The answers of a project
  (**Never here**, **Not now**) are kept.
- **A request to write** in Ask the agent takes the time it needs, up to an hour, in parts that follow each other, and what it wrote stays
  ([../specs/ask-the-agent.md](../specs/ask-the-agent.md#longer-work)). Off, a new request has one answer of 3 minutes, as before. Work that goes on at
  that moment ends with its part; what is on its cards stays and can be created.
- **A page that the agent proposed** is made with its text in one step, and the pages of a chat or a run are listed with their flags before
  ([../specs/ask-the-agent.md](../specs/ask-the-agent.md#take-over-what-the-agent-wrote)). Off, **Create** makes the page with its title, and its text
  arrives as suggestions, as before; the three lists are refused (403 `feature_disabled`). Pages that were made with their text stay as they are.
- **A long recovery run** reads Knowledge and the copied tickets beside the code, each criterion says where it comes from, and what no code does stands under
  "Only on paper" ([../specs/recovery-runs.md](../specs/recovery-runs.md#what-a-run-reads)). Off, a run that began with it reads the code alone from its next
  answer on, and its page shows nothing of what it read.
- **The work that is already done**: who edits the documents has the history of the code read into phases and finished items
  ([../specs/work-items.md](../specs/work-items.md#the-work-that-is-already-done)). Off, nobody starts it (403 `feature_disabled`), a reading that
  runs pauses before its next step (`agent_unavailable`), and what an agent at work answers then is not used; what was read can be read, stopped and
  deleted. Nothing of it is corrected or becomes a work item then (403 `feature_disabled`). Work items that were made of it stay, with their mark, and can be taken back.
- **Why the rules are as they are**: the tickets and change requests are compared with every rule of the project
  ([../specs/rule-evidence.md](../specs/rule-evidence.md#why-the-rules-are-as-they-are)). Off, nobody starts it and nobody keeps or refuses a reason (403
  `feature_disabled`), a comparison at work pauses before its next step (`agent_unavailable`), and none goes on by itself with what is new. What was found can be read, and
  a reason that somebody kept stays among the sources of its rule.
- A value, a name or a rule that changed in a page is noticed, and the panel **A value changed** lists every other place of the project that still
  has the old one ([../specs/value-changes.md](../specs/value-changes.md)). While it is off nothing is kept of a text before its change, the routes
  below `/value-changes` answer 403 `feature_disabled`, no agent job of the kind `same_value` starts, and writing that is under way ends after the
  page at hand. What was changed everywhere can still be taken back (`specs.valueChanges.back`). What changed while it was off is not looked at
  afterwards.

- **At the release that brings it**: look first with `get specs.full_depth`, because a rule with `enabled: false` keeps it off, then run
  `set specs.full_depth --enabled true --percent 100`. The servers of before and the new ones then agree while both run. Without it, a job that a server of
  before takes in these minutes ends with "not available", and **Try again** starts it again (measured with two servers for five minutes: nothing was lost).
- **When to turn it off**: what it adds is wrong, or costs more than it should, and the narrower switches (`specs.recovery_runs`, `specs.agent_chat`,
  [`specs.agent_writes`](#specsagent_writes), `specs.word_changes`) do not stop it.
- **For one organisation**: `set specs.full_depth --deny-org <slug>`. **For all**: `kill specs.full_depth`. It is off as well where `cloud.ai` is.
- **What people see**: pages, runs and the agent work as before the plan. **Keeps working**: what was written with it stays readable, and what is
  at work ends as each part above says. Pages of a press on **Accept all** that are left are named with the reason, and **Try again** makes them once it is on.
- **Back on**: `set specs.full_depth --remove-deny-org <slug>`, or `set specs.full_depth --enabled true` after `kill`. An `--allow-org` rule from the
  rollout changes nothing for the others any more; `--remove-allow-org <slug>` tidies it up.

### specs.gitlab_code

- **When**: reading the files of GitLab repositories (RPO-2.1) goes wrong: link checks give wrong statuses for them, their
  lists of files fill the job queue or the database, or a GitLab is loaded by the calls. GitHub repositories are not
  concerned.
- **What people see**: the links into GitLab repositories keep their last status, and the document says that links into
  the repository are not checked; the code coverage says that it is paused for these repositories, and the path search
  has no files of them. **Keeps working**: everything about GitHub repositories, and of GitLab ones the export, drift
  checks on merge requests, and workspaces.
- **Command and back on**: `kill specs.gitlab_code`, then `set specs.gitlab_code --enabled true`; the next change to a
  document, or "Check again", checks its links again. The lists of files that were read stay and are used again.

### specs.gitlab_pushes

- **When**: pushes to GitLab repositories (RPO-2.2) go wrong: a webhook or the look every 15 minutes starts index refreshes,
  link checks or automations that nobody expects or too many of them, or the look loads a GitLab with its calls. Pushes to
  GitHub repositories are not concerned.
- **Stops**: what a push to a GitLab repository starts (a refresh of the code index, a new check of the code links,
  automations with the trigger "Code push"), and the look (`git.pushes.sweep`, `git.pushes.look`, `git.pushes.found`).
  **Keeps working**: merge requests of the same webhooks (exports, drift checks), the index a workspace refreshes when it
  starts, "Check again", and automations started by hand or by a schedule.
- **Command and back on**: `kill specs.gitlab_pushes`, then `set specs.gitlab_pushes --enabled true`. The next look finds
  what was pushed to the default branches meanwhile and starts it as one push. Pushes to other branches while it was off
  are not made up for.

### specs.drift_checks

- **When**: drift checks on pull requests (SAG-06) misbehave: check runs pile up or say wrong things, GitHub writes
  fail in bulk, the agent part costs too much, or what reaches GitHub has to stop at once.
- **What people see**: a new pull request event creates no check run (no "Nexgile drift check" on GitHub), and a check
  already queued completes `neutral` with "Drift checks are turned off for now" without its agent job. **Keeps
  working**: the project's drift settings and its "Drift checks" list, suggestions already made (a person still
  accepts or rejects them), and SPC-12's pull request links. `specs.agent_drafting` off stops the agent part only:
  checks complete `neutral` with `feature_disabled`.
- **Command and back on**: `kill specs.drift_checks`, then `set specs.drift_checks --enabled true`; the next pull
  request event (or **Re-run** on GitHub) checks again. Runbook: [specs-drift-checks.md](specs-drift-checks.md).

### specs.code_drift

- **When**: drift on push (SYNC-1.2) misbehaves: the **Detect code drift** automations comment wrongly or too much, or
  their runs cost too much.
- **What people see**: the Recommended automation **Detect code drift** is not listed on the Automations page (Add and
  its update answer 404 or `not_offered`), Add starts no first run, and every run of an automation added from it is
  skipped `feature_disabled` (the run's page says the feature is turned off). **Keeps working**: the automations
  themselves (people can still edit, turn off or delete them), comments already made, other automations, and the pull
  request drift check (`specs.drift_checks`).
- **Command and back on**: `kill specs.code_drift` (or `set specs.code_drift --deny-org <slug>` for one organisation),
  then `set specs.code_drift --enabled true`; the next push runs again. Docs: [drift-checks.md](../specs/drift-checks.md#drift-on-push).

### specs.code_drift_offer

- **When**: the offer to turn Detect code drift on (RPO-13) misbehaves: it shows where a check is on already, its figures are
  wrong, or its **Turn on** makes automations it should not.
- **What people see**: no card under the answer that ends a Reverse engineering run and no line on the Design page, for
  everybody; a page that is open keeps it until it reads again. Turn on from such a page still works. **Keeps
  working**: Detect code drift itself (add it on the Automations page), the automations the offer turned on, and the
  report's section on it. To stop the check too, use `specs.code_drift`, which also hides the offer.
- **Command and back on**: `kill specs.code_drift_offer` (or `set specs.code_drift_offer --deny-org <slug>` for one
  organisation), then `set specs.code_drift_offer --enabled true`. Docs:
  [drift-checks.md](../specs/drift-checks.md#the-offer-to-turn-it-on).

### specs.design_in_step

- **When**: the **Requirements and design in step** automations (SYNC-2.2) misbehave: they comment wrongly or too
  much on designs, or their runs cost too much.
- **What people see**: the Recommended automation **Requirements and design in step** is not listed on the Automations
  page (Add and its update answer 404 or `not_offered`), and every run of an automation added from it is skipped
  `feature_disabled` (the run's page says the feature is turned off). **Keeps working**: the automations themselves
  (people can still edit, turn off or delete them), comments already made, other automations, the skill in a chat and
  the **Check design against requirements** button (`specs.agent_chat_skills` turns those off).
- **Command and back on**: `kill specs.design_in_step` (or `set specs.design_in_step --deny-org <slug>` for one
  organisation), then `set specs.design_in_step --enabled true`; the next edit runs again. Docs:
  [checks.md](../specs/checks.md#design-against-requirements).

### specs.design_references

- **When**: the **Check design references** automations (SYNC-3) misbehave: they comment wrongly or too much on the
  documents that depend on an edited design, or their runs cost too much.
- **What people see**: the Recommended automation **Check design references** is not listed on the Automations page
  (Add and its update answer 404 or `not_offered`), and every run of an automation added from it is skipped
  `feature_disabled` (the run's page says the feature is turned off). **Keeps working**: the automations themselves
  (people can still edit, turn off or delete them), comments already made, other automations, the skill in a chat
  (`specs.agent_chat_skills` turns that off) and the agent's read tools `get_document_changes` and `list_backlinks`.
- **Command and back on**: `kill specs.design_references` (or `set specs.design_references --deny-org <slug>` for one
  organisation), then `set specs.design_references --enabled true`; the next edit runs again. Docs:
  [automations.md](../specs/automations.md#check-design-references-sync-3).

### specs.suggestion_answers

- **When**: suggestions that answer a comment (SYNC-4) misbehave: accepting one resolves a thread it does not fix, or
  the notes it writes in threads are wrong.
- **What people see**: a suggestion that names a comment thread is refused `feature_disabled` (the **Fix design from
  drift** skill and other agents then suggest the change without it, so accepting it no longer resolves the drift
  comment), and accepting a suggestion that answers a thread leaves that thread open, with no note. **Keeps working**:
  every other suggestion, accepting and rejecting, comments and resolving them by hand, and the skill in a chat
  (`specs.agent_chat_skills` turns that off).
- **Command and back on**: `kill specs.suggestion_answers` (or `set specs.suggestion_answers --deny-org <slug>` for one
  organisation), then `set specs.suggestion_answers --enabled true`; suggestions made while it was off answer no thread.
  Docs: [drift-checks.md](../specs/drift-checks.md#fix-design-from-drift).

### specs.requirement_sources

- **When**: the sources of a requirement (TRC-1) misbehave: a source stands at the wrong criterion, a quote shows to
  somebody who may not read the file, or naming sources makes the agent's drafts slower or worse.
- **What people see**: the marks beside criteria and the **Sources** section of the side panel are gone, **Add source**
  is refused `feature_disabled`, and the agent is not asked where a requirement comes from. **Keeps working**: the
  documents, suggestions (one that named sources can still be accepted; its sources are kept with it), knowledge
  files, versions, and removing a source through the API. Sources that exist stay stored and follow their text.
- **Command and back on**: `kill specs.requirement_sources` (or `set specs.requirement_sources --deny-org <slug>` for
  one organisation), then `set specs.requirement_sources --enabled true`; everything stored shows again. Docs:
  [sources.md](../specs/sources.md).

### specs.open_points

- **When**: open points (REG-1) misbehave: a side shows to somebody who may not read its source, people are told of
  points too often, or decisions end up as the source of the wrong criterion.
- **What people see**: the **Open points** tab of a project is gone, an address of one says that open points are turned
  off, every route answers `feature_disabled`, the search leaves them out, agents have neither `list_open_points` nor
  `propose_open_point`, drafts are not asked where their sources contradict each other or what they had to assume, nobody
  is reminded of a due date, no approval waits for an open point or an assumption (nobody could settle one), a chat
  does not offer to keep its unanswered questions, and work items and their briefs do not say that they rest on an
  assumption. **Keeps working**: the documents and their sources; a criterion keeps naming its point or
  the decision it rests on.
- **Command and back on**: `kill specs.open_points` (or `set specs.open_points --deny-org <slug>` for one organisation),
  then `set specs.open_points --enabled true`; everything stored shows again, and a reminder that was missed is sent
  within the hour. Docs: [open-points.md](../specs/open-points.md).

### specs.rule_decisions

- **When**: decisions about rules that look wrong (RUL-4) misbehave: bugs are filed twice or for the wrong rule, marks in
  feature documents say something else than was decided, new words are suggested too early, or a decided rule is asked about again.
- **What people see**: **It looks wrong**, **Keep the rule**, **Fix the code**, **Not known yet**, **File the bug** and
  **Suggest the new wording** are gone, their routes answer `feature_disabled`, the marks and decisions beside the rules do not
  show, and the agent is told to comment instead of proposing such a point. An answer "The code does it wrong too" in the
  rule checks suggests the new words, as it did before. **Keeps working**: the points that are there are read, commented on and dismissed,
  their bugs go on, and every other open point. `specs.open_points` turns this off too; without `specs.tests` a decision files no bug.
- **Command and back on**: `kill specs.rule_decisions` (or `set specs.rule_decisions --deny-org <slug>` for one organisation),
  then `set specs.rule_decisions --enabled true`; every decision is as it was. Docs:
  [open-points.md](../specs/open-points.md#a-rule-that-looks-wrong).

### specs.oddities

- **When**: oddities that somebody relies on (IMP-7) misbehave: people who change the code are warned of the wrong files or
  of what was decided otherwise, an agent proposes the same ones again and again, or a test is asked for more than once.
- **What people see**: the page **Oddities** and its link are gone, **Keep it**, **Fix the code**, **Not known yet** and **Plan
  a test that holds it** are gone for them, their routes answer `feature_disabled`, and the agent is told that it can propose none. The impact report
  has no **Looks wrong, and somebody may rely on it** on top, and the brief and the page of a work item no longer say what is kept on purpose: **a coding agent is
  not warned while this is off**. Neither the map nor a drift check names a **Do not touch**, and pushes are not followed until it is on again. **Keeps working**: the points that are there are read, commented on and dismissed on
  the page **Open points**, their bugs and test items go on, and decisions about rules (`specs.rule_decisions`).
  `specs.open_points` turns this off too.
- **Command and back on**: `kill specs.oddities` (or `set specs.oddities --deny-org <slug>` for one organisation), then
  `set specs.oddities --enabled true`; every decision is as it was. A report of before shows the group again; one that
  was worked out meanwhile gets it when the spec is looked at again. Docs: [oddities.md](../specs/oddities.md).

### specs.approval_steps

- **When**: approval steps (SGN-1) misbehave: people are told that it is their turn when it is not, or reminders go to
  the wrong people.
- **What people see**: **Approval settings** and approval templates cannot save steps or a rule for a single phase
  ("This feature is turned off for now."), and nobody is reminded of an open step. **Keeps working**: specs that have
  steps keep counting by step (turning this off never lets a phase through with fewer approvals), new specs keep the
  steps of the template their project chose, approving, sending back, and policies and templates of one list and one
  number. An Owner or Admin of the project can take a spec's steps away by hand.
- **Command and back on**: `kill specs.approval_steps` (or `set specs.approval_steps --deny-org <slug>` for one
  organisation), then `set specs.approval_steps --enabled true`. Docs: [approvals.md](../specs/approvals.md#steps).

### specs.contracts

- **When**: API contracts (DSI-1) misbehave: a large OpenAPI file slows the service or the checks' threads
  (`specs.contracts.stopped` in the log, the `SpecsChecksStopped` alert), or a comparison calls harmless changes
  breaking.
- **What people see**: **+ API contract**, **Rename** and **Replace with a file** are gone from a spec, their routes answer
  `feature_disabled`, the agent neither drafts a contract nor takes one over from the repository, and a cloud run
  gets no contract files in its checkout. **Keeps
  working**: reading and editing the contracts that exist, their checks and comparisons, comments, versions, export,
  import, deleting one, and the approval of the Design phase with them.
- **Command and back on**: `kill specs.contracts` (or `set specs.contracts --deny-org <slug>` for one organisation),
  then `set specs.contracts --enabled true`. Docs: [api-contracts.md](../specs/api-contracts.md).

### specs.code_imports

- **When**: importing database exports as code (DBR-1.2) harms the service: reading an upload takes the worker's memory or time,
  an import holds what it should have hidden, or runners fetch what they should not.
- **What people see**: **Import an export** and **Compare again** answer "This feature is turned off for now."; an export that
  was waiting is shown as failed, and a workspace that starts gets no copy of the imports (it says so at the
  repository). **Keeps working**: reading and deleting the imports that exist, their last comparison, and the copies
  that running workspaces already have.
- **Command and back on**: `kill specs.code_imports` (or `set specs.code_imports --deny-org <slug>` for one organisation),
  then `set specs.code_imports --enabled true`. Docs: [database-export.md](../cloud/database-export.md).

### specs.code_uploads

- **When**: uploading code as an archive (RPO-17) harms the service: the parts of large files take its bandwidth, reading an
  archive takes the worker's memory or time, an archive gets past the checks, or runners fetch what they should not.
- **What people see**: **Upload code** and **Upload the next version** answer "This feature is turned off for now."; an upload
  that goes on stops at its next part, one that was waiting to be read is shown as failed, no upload is offered for a new
  workspace, and a workspace that starts gets no copy of uploaded code (it says so at the repository). **Keeps working**:
  reading, comparing and deleting the uploads that exist, their index, links and evidence, and the copies that running
  workspaces already have.
- **Command and back on**: `kill specs.code_uploads` (or `set specs.code_uploads --deny-org <slug>` for one organisation),
  then `set specs.code_uploads --enabled true`. Docs: [code-upload.md](../cloud/code-upload.md).

### specs.document_files

- **When**: Word files and PDFs (SGN-3) harm the service: making them takes the worker's memory or time, files come out broken or
  hold what they should not, or an uploaded template does.
- **What people see**: **Download as Word or PDF** and the upload of a Word template answer "This feature is turned off for
  now."; a file that was waiting is shown as failed. **Keeps working**: downloading a file that is made (until its seven
  days are over), taking the Word template away, and the Markdown and repository downloads.
- **Command and back on**: `kill specs.document_files` (or `set specs.document_files --deny-org <slug>` for one
  organisation), then `set specs.document_files --enabled true`. Docs: [word-and-pdf.md](../specs/word-and-pdf.md).

### specs.returned_files

- **When**: bringing comments back from a Word file (SGN-3.3) misbehaves: they land on the wrong words or twice, or reading the files
  takes the service's memory or time.
- **What people see**: **From a Word file** in the Comments panel answers "This feature is turned off for now." **Keeps
  working**: the comments and suggestions that were added, and making Word files (`specs.document_files`).
- **Command and back on**: `kill specs.returned_files` (or `set specs.returned_files --deny-org <slug>` for one
  organisation), then `set specs.returned_files --enabled true`. Docs: [word-and-pdf.md](../specs/word-and-pdf.md).

### specs.architecture_standards

- **When**: the **Architecture standards** automations (SYNC-5) misbehave: they comment wrongly or too much on edited
  designs, quote rules that are not in the team's standards file, or their runs cost too much.
- **What people see**: the Recommended automation **Architecture standards** is not listed on the Automations page
  (Add and its update answer 404 or `not_offered`), and every run of an automation added from it is skipped
  `feature_disabled` (the run's page says the feature is turned off). **Keeps working**: the automations themselves
  (people can still edit, turn off or delete them), comments already made, other automations, **Review design** in a
  chat (`specs.agent_chat_skills` turns that off), the knowledge files, and an automation of a team's own that names
  a knowledge file.
- **Command and back on**: `kill specs.architecture_standards` (or `set specs.architecture_standards --deny-org <slug>`
  for one organisation), then `set specs.architecture_standards --enabled true`; the next edit runs again. Docs:
  [automations.md](../specs/automations.md#architecture-standards-sync-5).

### specs.company_standards

- **When**: the checks of designs against the company's standards (DSI-2) misbehave: they report rules that a design
  keeps, write too many comments, cost too much, or a standards file is read wrongly.
- **What people see**: **Check now** and every change on the Standards page (settings, files, rules, owners) and in a
  project's Standards settings (kinds, asking for and deciding an exception) answer 403 `feature_disabled`; no design
  is checked by itself or for a review, and a changed standards file is not read again. **Keeps working**: the rules,
  the last results on each design, comments already made, exceptions (one that was approved counts until its last
  day), taking a file off the standards and taking an exception back. Approving a Design phase never waits for a check.
- **For one organisation**: an Owner or Admin of it can turn **Check designs** off on its Standards page instead.
- **Command and back on**: `kill specs.company_standards` (or `set specs.company_standards --deny-org <slug>` for one
  organisation), then `set specs.company_standards --enabled true`; the designs and files that changed meanwhile are
  taken up within a minute. Docs: [standards.md](../specs/standards.md).

### specs.knowledge_automations

- **When**: the knowledge automations (KB-5) misbehave: **Weekly decision log** or **Release notes each Friday**
  suggests wrong entries or sections, too many, or their runs cost too much.
- **What people see**: neither is listed under Recommended on the Automations page (Add and its update answer 404 or
  `not_offered`), and every run of an automation added from them is skipped `feature_disabled` (the run's page says
  the feature is turned off). **Keeps working**: the automations themselves (people can still edit, turn off or delete
  them), suggestions already made (a person still accepts or rejects them), the knowledge skills in a chat (KB-4) and
  other automations.
- **Command and back on**: `kill specs.knowledge_automations` (or `set specs.knowledge_automations --deny-org <slug>`
  for one organisation), then `set specs.knowledge_automations --enabled true`; the next Friday's run goes ahead. Docs:
  [automations.md](../specs/automations.md#knowledge-automations-kb-5).

### specs.knowledge

- **When**: project knowledge (SAG-02) misbehaves: the converter endangers the service, files show up in search that
  should not, or a leak of file text is suspected.
- **What people see**: adding a file or a note and Retry answer 403 `feature_disabled` ("This feature is turned off
  for now."); files waiting for conversion stay Processing (the ingest job looks again every 10 minutes and logs
  `knowledge.ingest_waiting`). **Keeps working**: the file lists, search over the files already ready, downloads,
  renaming, moving and deleting, so people can still remove a file; deleted files are still purged. Notes in the
  Specs editor (KB-3) still open and are written, commented on and versioned; what is typed meanwhile reaches the
  search once it is on again (`knowledge.document_index` waits, as the ingest job does).
- **Command and back on**: `kill specs.knowledge`, then `set specs.knowledge --enabled true`; waiting files are
  converted at the job's next look, within 10 minutes. Runbook: [specs-knowledge.md](specs-knowledge.md).

### specs.knowledge_images, specs.agent_job_tools

- **When**: agents' use of knowledge files misbehaves. `specs.knowledge_images` (KB-1): an image a model is shown
  should not be, or images cost too much. `specs.agent_job_tools` (KB-1.2): Draft and Refine jobs read too much through
  the Specs tools, or a tool answers jobs wrongly.
- **What people see**: with `specs.knowledge_images` off, `view_knowledge_image` answers an image's name, size and
  description without the image (`notShown: disabled`). With `specs.agent_job_tools` off, new Draft and Refine jobs run
  with the five knowledge passages and the documents in their prompt only, as before KB-1.2; a job already running
  keeps its tools until it ends (its token lives at most 15 minutes). **Keeps working**: uploading images and their
  search; drafting; chats and coding agents keep their tools (`specs.mcp` turns off the tools of every agent).
- **Command and back on**: `kill <key>`, then `set <key> --enabled true`. Runbooks:
  [specs-knowledge.md](specs-knowledge.md), [specs-agent-jobs.md](specs-agent-jobs.md).

### specs.knowledge_drawings

- **When**: the descriptions of pictures in knowledge files (DRD-8) misbehave: the agent proposes what is not in the
  pictures, its jobs cost too much, or pictures must not reach an AI provider for now.
- **What people see**: **Describe the drawings** is replaced by a sentence, and confirming, writing and taking away a
  description answer 403 "This feature is turned off for now.". A job that waits ends `feature_disabled`, and
  `view_knowledge_image` does not show a picture inside a file (`notShown: disabled`). **Keeps working**: the list of a
  file's pictures and what was confirmed before, which stays in the file's text and in search. To stop only the agent for
  one organisation, its owner can turn off the setting **The agent may look at pictures in files**.
- **Command and back on**: `kill specs.knowledge_drawings`, then `set specs.knowledge_drawings --enabled true`. Runbook:
  [specs-knowledge.md](specs-knowledge.md).

### specs.knowledge_old_files

- **When**: old Office files or saved emails (DRD-11) misbehave: LibreOffice endangers the extract service, or the files
  attached to emails fill projects with what nobody wants.
- **What people see**: a new `.doc`, `.xls`, `.ppt`, `.rtf`, `.odt`, `.ods`, `.odp`, `.msg` or `.eml` file is refused with
  "…can't be read here now…" (415 `unsupported_media_type`, `details.reason` `cannot_read_here`), in Knowledge and in a
  chat with the agent. A sync leaves such an original out as `unsupported_type`, and what is attached to an email that is
  here already does not become files. **Keeps working**: the files that are here, which stay in search, and every other
  type.
- **Command and back on**: `kill specs.knowledge_old_files`, then `set specs.knowledge_old_files --enabled true`; people
  upload again what was refused, and a sync looks at those originals when they change or with the next full listing.
  Runbook: [specs-knowledge.md](specs-knowledge.md#the-extract-service).

### specs.knowledge_mail

Not a kill switch: emails that people forward to a project (SRC-13, [ADR 0030](../adr/0030-incoming-mail.md)), off by default. While
it is on for an organisation, its projects can have an address, and an email that an Editor or above sends there becomes a file.
The same switch is for the address of a project's feedback (BTN-3): an email that a member forwards there becomes a message in
the inbox.

- **Before it is on for anybody**: the mail domain and the Worker are set up ([fly.md](../cloud/fly.md#emails-to-projects)),
  `PLATFORM_INBOUND_MAIL_DOMAIN` and its secret are set, Cloudflare is named to customers as a subprocessor for emails
  ([subprocessors.md](../privacy/subprocessors.md)), and the steps of SRC-13 in
  [#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104) were tried with real mail servers.
- **To offer it**: to one organisation, `set specs.knowledge_mail --allow-org <slug>`; to everyone,
  `set specs.knowledge_mail --enabled true --percent 100`, which is refused until every system behind it was tried with a real account. The page
  [Connections to other systems](../specs/connection-tries.md) leads through that try, and switches each system on by itself.
- **When to take it away**: emails come in that nobody meant to send, or a forged sender got through (then for everyone, at once).
  `kill specs.knowledge_mail`, or `--remove-allow-org <slug>` for one organisation.
- **What people see**: **Forwarded emails** is gone from the page of Knowledge, and **Email** from the page Connect of Feedback, after a reload, and every email is refused for good, so its sender
  is told. **Keeps working**: the files that came by email, and saved emails that people upload. The addresses are kept: back on,
  they work again.

### specs.knowledge_threads

Not a kill switch: threads that people send from Slack and Microsoft Teams with **Save to Specs** (SRC-13), off by default. While it is on
for an organisation, its Owners and Admins can connect a Slack workspace or Teams, and an Editor or above can send a thread to a project.

- **Before it is on for anybody**: the steps of SRC-13 in
  [#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104) were tried with a real workspace and a real tenant.
- **To offer it**: to one organisation, `set specs.knowledge_threads --allow-org <slug>`; to everyone,
  `set specs.knowledge_threads --enabled true --percent 100`, which is refused until every system behind it was tried with a real account. The page
  [Connections to other systems](../specs/connection-tries.md) leads through that try, and switches each system on by itself.
- **When to take it away**: threads arrive that nobody meant to send, or Slack or Microsoft asks us to stop. `kill specs.knowledge_threads`, or
  `--remove-allow-org <slug>` for one organisation.
- **What people see**: Slack and Microsoft Teams are gone from **Settings**, **Connections**, **Connect a system** after a reload, and
  who chooses **Save to Specs** reads that it is turned off. **Keeps working**: the connections that are there, and the threads that
  came, which are still kept as they are in the chat. To stop reading a chat too, pause its connection, or `kill specs.knowledge_connections` for every system.
  Runbook: [specs-knowledge.md](specs-knowledge.md#threads-from-slack-and-microsoft-teams).

### specs.arriving_meetings

Not a kill switch: meetings of Microsoft Teams, Zoom and Google Meet that arrive by themselves (KNW-6), off by default. While it is on for an
organisation, its Owners and Admins can connect such a place, and an Editor or above signs in there with their own account and chooses which of
their meetings come to a project.

- **Before it is on for anybody**: the steps of KNW-6 in
  [#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104) were tried with a real account at each of the three, and
  whoever runs the service has looked at what recording people means under the law of its customers.
- **To offer it**: to one organisation, `set specs.arriving_meetings --allow-org <slug>`; to everyone,
  `set specs.arriving_meetings --enabled true --percent 100`, which is refused until every system behind it was tried with a real account. The page
  [Connections to other systems](../specs/connection-tries.md) leads through that try, and switches each system on by itself.
- **When to take it away**: meetings arrive that nobody chose, the places are asked too often, or one of them asks us to stop.
  `kill specs.arriving_meetings`, or `--remove-allow-org <slug>` for one organisation.
- **What stops**: no meeting is looked for or taken, within a minute; no place is connected, nobody signs in there or chooses a meeting (403
  `feature_disabled`).
- **What people see**: **Meetings that arrive** says that it is turned off for now. Their choices are still there, and they can stop each and
  disconnect. **Keeps working**: the files that came. While it is off they do not follow their meeting: a later part does not come, and one that
  was deleted there stays. When it is on again, the meetings of the last 14 days come, and what was deleted there goes.
  Guide: [../specs/meetings-arrive.md](../specs/meetings-arrive.md).

### specs.knowledge_recordings

Not a kill switch: recorded meetings as knowledge (DRD-14, [ADR 0029](../adr/0029-recorded-meetings.md)), off by default. While
it is on for an organisation, its people can upload a recording after they said that everyone in it agreed; it is written
down on our own servers and then deleted.

- **Before it is on for anybody**: the extract service runs the image `knowledge-extract`, built with `SPEECH=parakeet`, with
  3 GB of memory for it (`GET <KNOWLEDGE_EXTRACT_URL>/healthz` says `"recordings":true`); whoever runs the service has looked at
  what recording people means under the law of its customers; and the steps of DRD-14 in
  [#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104) were tried with a real recording.
- **To offer it**: to one organisation, `set specs.knowledge_recordings --allow-org <slug>`; to everyone,
  `set specs.knowledge_recordings --enabled true --percent 100`, which is refused until every system behind it was tried with a real account. The page
  [Connections to other systems](../specs/connection-tries.md) leads through that try, and switches each system on by itself.
- **When to take it away**: recordings take too much of the service, their text is nonsense, or people upload recordings that
  they should not. `kill specs.knowledge_recordings`, or `--remove-allow-org <slug>` for one organisation.
- **What people see**: an `.mp3`, `.m4a`, `.wav` or `.mp4` file is refused like any type that is not read (415
  `unsupported_media_type`), and the setting **Keep recordings** is gone from the page after a reload. A recording that waits
  goes on waiting, and is deleted after 7 days. **Keeps working**: the texts that were written down, with the names of their
  speakers; recordings that are kept, which can be downloaded and deleted; and transcripts (`.vtt`, `.srt`), which need no
  switch.
- **Back on**: the same command as to offer it. What waits is written down within 10 minutes. Runbook:
  [specs-knowledge.md](specs-knowledge.md#recorded-meetings).

### specs.knowledge_passwords

- **When**: entering the password of a locked file (DRD-13) misbehaves: a password turns up where it must not, or files that
  were unlocked endanger the converter.
- **What people see**: a PDF or an Office file with a password still says that it needs one; **Enter the password**
  answers "…turned off for now…" (403 `feature_disabled`). **Keeps working**: the files that were read with their
  password, which stay in search, and every file without one. What is being read with a password now is read to its end.
- **Command and back on**: `kill specs.knowledge_passwords`, then `set specs.knowledge_passwords --enabled true`; the next
  password is taken again. Runbook: [specs-knowledge.md](specs-knowledge.md#files-with-a-password).

### specs.knowledge_long_files

- **When**: very long knowledge files (DRD-12) misbehave: large files take the memory or the time of the service, or a long
  file's text comes out wrong while short ones are fine.
- **What people see**: a file over 50 MB (`KNOWLEDGE_FILE_MAX_BYTES`) is refused with the limit it has then (413
  `payload_too_large`), a PDF and a Word file too. A long file that is being read, or is uploaded, is read as a whole
  within one time limit; one that is too long for it says "This file could not be read." with **Try again**. **Keeps
  working**: the files that are here, which stay in search and can be opened, and every file of a usual size.
- **Command and back on**: `kill specs.knowledge_long_files`, then `set specs.knowledge_long_files --enabled true`; people
  press **Try again** on the files that failed meanwhile. Runbook:
  [specs-knowledge.md](specs-knowledge.md#very-long-files).

### specs.knowledge_copies

- **When**: near-copies of knowledge files (REG-2) misbehave: files are listed together that have nothing in common, an agent
  misses a file that should count, or the comparison takes the database's time.
- **What people see**: the line about similar files and the words "Replaced by …" are gone, and every file is searched and
  quoted like every other, also those that a person said another one replaces. The groups answer 403 `feature_disabled`, and no file is
  compared. **Keeps working**: the files, their search, and everything else of Knowledge. What people decided stays stored.
- **Command and back on**: `kill specs.knowledge_copies`, then `set specs.knowledge_copies --enabled true`; the decisions hold again
  at once, and files that came meanwhile are compared. Runbook:
  [specs-knowledge.md](specs-knowledge.md#copies-that-say-nearly-the-same).

### specs.agent_job_sources

- **When**: the sources people pick for Draft and Refine (GRN-6.1, "Use these sources") misbehave: a job reads a
  source it should not, or the sources make prompts too large or too costly.
- **What people see**: a Draft or Refine that names sources answers 403 "This feature is turned off for now."; a job
  already queued is dispatched without its sources, with the spec's documents and the knowledge passages only, as
  before GRN-6.1. A job already running keeps what its prompt holds. **Keeps working**: Draft and Refine without
  sources, the Specs tools of jobs (`specs.agent_job_tools`), chats and their references (`specs.agent_chat_references`).
- **Command and back on**: `kill specs.agent_job_sources`, then `set specs.agent_job_sources --enabled true`; the
  next request takes sources again. Runbook: [specs-agent-jobs.md](specs-agent-jobs.md).

### specs.feature_updates

- **When**: the feature updates of finished specs (DOC-1.2), or those of the designs of features, parts and pieces (MAP-4), misbehave: the
  agent's suggestions on them are wrong or too many, or the jobs cost too much.
- **What people see**: a spec that is finished is still recorded as finished, and its features list it in their
  **Changes**, but no agent job starts for them: each says it was not updated automatically. **Keeps working**: feature
  documents, their links and their changes; Draft and Refine; a person can still start one feature's update (an agent
  job of kind `feature_update`) and let the agent write the design of a feature. `specs.agent_drafting` turns off every agent job, these included.
- **Command and back on**: `kill specs.feature_updates`, then `set specs.feature_updates --enabled true`; the next
  finish updates its features again (a finish while it was off is not run again). Runbook:
  [specs-agent-jobs.md](specs-agent-jobs.md).

### specs.agent_job_guesses

- **When**: the comments Draft and Refine leave where the agent had to guess (GRN-6.2) misbehave: they land on the
  wrong passages, flood documents with comments, or the guesses block makes answers fail.
- **What people see**: jobs dispatched while it is off are not asked for guesses, and an answer that arrives while it
  is off leaves none: the job's status line counts suggestions only, as before GRN-6.2. Comments already made stay.
  **Keeps working**: Draft and Refine with their suggestions and picked sources; comments people write; Ask the agent
  (its prompt still suggests a comment where it guessed, through its own `comment_on_document`).
- **Command and back on**: `kill specs.agent_job_guesses`, then `set specs.agent_job_guesses --enabled true`; the
  next job dispatched asks again. Runbook: [specs-agent-jobs.md](specs-agent-jobs.md).

### specs.rule_states

- **When**: the states of a feature's rules (IMP-3) misbehave: a wrong state on many rules, reading the rules after
  each revision or a finish loads the database, or the drafts' proposals are wrong or too many.
- **What people see**: the **Rules** tab of a feature and the **Rule changes** tab of a spec say that they are turned
  off, and no line of a feature carries a mark; the routes (`GET .../documents/:id/rules`, `.../specs/:id/rule-changes`)
  answer 403 `feature_disabled`. A draft proposes no rule changes, a feature update may change any rule of the feature,
  and coding agents are not told which rules are planned. **Keeps working**: feature documents, their **Changes** and
  their updates; Draft and Refine; every link people made is kept.
- **Command and back on**: `kill specs.rule_states`, then `set specs.rule_states --enabled true`; the rules are read
  from the text again at the next look. A spec finished or opened again while it was off is noticed at the next revision
  or finish of its feature, not at once. Per organisation with a rule.

### specs.rule_evidence

- **When**: the ids of rules or the evidence from code (RUL-1) misbehave: ids given twice or put on the wrong lines,
  correct evidence refused, or reading files uses up a Git host's rate limit.
- **What people see**: **Number the rules** is gone and its route (`POST .../documents/:id/rule-ids`) answers 403
  `feature_disabled`; a source of the kind `code` is refused. Agents are not asked for evidence, and what they name is
  left out, which their answer says. The update of a feature after a finished spec takes the agent's ids as they are.
  Pushes are not followed: lines of code that a push changes are not marked, **Still right** and the count of files with
  evidence are gone (`POST .../sources/:sourceId/confirm`, `GET .../documents/:id/code-files` answer 403), and Detect
  code drift finds documents by their links alone.
  **Keeps working**: every other source; ids and evidence that are there are shown, follow their rules and are exported.
- **Command and back on**: `kill specs.rule_evidence`, then `set specs.rule_evidence --enabled true`. Evidence that was
  waiting for a host when it was turned off stays not checked yet. Pushes that arrived while it was off are caught up
  with at the next push to the repository. Per organisation with a rule. Guide:
  [rule-evidence.md](../specs/rule-evidence.md).

### specs.test_evidence

- **When**: tests are taken for other code or the other way round (DBR-7): evidence is refused as a test that is switched off
  while it runs, or rules lose the state "read" for that reason.
- **What stops**: new lines of code are no longer looked at as a test's: none is refused as switched off, and none is marked.
- **What people see**: the marks that are there stay ("A test", "This test is switched off") until the lines are compared
  again. The Code coverage leaves tests out either way.
- **What keeps working**: all evidence, following pushes, open points with a test on one side.
- **Command and back on**: `kill specs.test_evidence`, then `set specs.test_evidence --enabled true`. Lines that were added
  while it was off get their mark with the next push that touches their file. Per organisation with a rule. Guide:
  [rule-evidence.md](../specs/rule-evidence.md#a-test-as-evidence).

### specs.rule_certainty

- **When**: the states of a feature's rules (RUL-2: read, concluded, confirmed, no evidence) are wrong or mislead people,
  confirming fails, or counting them makes feature documents or the project's home slow.
- **What people see**: no marks of a state in the text, no line with the numbers above it, none on the project's home;
  the Rules tab lists the rules without a state and without **Confirm** (`PUT` and `DELETE
  .../documents/:id/rules/:ruleId/confirmation` answer 403 `feature_disabled`). What agents say they concluded is left
  out, which their answer says, and drafting prompts call no rule uncertain. An import takes over no confirmation.
  **Keeps working**: the rules, their ids, evidence and pushes; confirmations and reasons that are stored stay, and an
  export still writes them.
- **Command and back on**: `kill specs.rule_certainty`, then `set specs.rule_certainty --enabled true`; the states are
  worked out from what is stored at the next look. Per organisation with a rule. Guide:
  [rule-evidence.md](../specs/rule-evidence.md#read-concluded-or-confirmed).

### specs.rule_why

- **When**: **Why?** beside a rule (DBR-3.2) misbehaves: it gives reasons that are not in the text they name, somebody
  reads of a repository they cannot open, or its questions use up a Git host's rate limit or the agent's budget.
- **What people see**: **Why?** is gone from the Rules tab, and its routes (`.../documents/:id/rules/:ruleId/why`) answer 403
  `feature_disabled`. A question at work ends without an answer (`feature_disabled`).
  **Keeps working**: the rules, their evidence and states; reasons that were kept as sources stay and are shown.
- **Command and back on**: `kill specs.rule_why`, then `set specs.rule_why --enabled true`: the stored answers are back
  at once. `specs.rule_evidence` turns this off too. Per organisation with a rule. Guide:
  [rule-evidence.md](../specs/rule-evidence.md#why-a-rule-is-as-it-is).

### specs.impact

- **When**: the impact report of a spec (IMP-1) misbehaves: it names what a reader may not see, its job
  `specs.impact.report` asks the runners too often or uses up the database, or machines are started that nobody asked for.
- **What people see**: the routes (`.../impact`) answer 403 `feature_disabled`, and the agent's `get_spec_impact` says that
  it is off. A report that is under way ends as failed; pushes are not compared with reports. The Impact tab and the line in
  the Approve dialog are gone, and the policy "Impact must be looked at" keeps nobody from approving; no report is kept with
  an approval given meanwhile.
  **Keeps working**: where a piece of code is used (`specs.code_uses`), the evidence of rules, and everything else on a
  spec's page. Reports that are done, their marks, and those kept with an approval stay.
- **Command and back on**: `kill specs.impact`, then `set specs.impact --enabled true`. The reports are back at once; one
  whose files changed meanwhile says so after the next push to its repository, or when somebody looks again. Per
  organisation with a rule. Guide: [../specs/impact.md](../specs/impact.md).

### specs.api_callers

- **When**: who calls an API (IMP-4) misbehaves: a caller is named that a reader may not see, an import takes a file with
  people in it, its job `specs.api_callers.look` asks the runners too often, or an approval asks for a plan that is there.
- **What people see**: the routes (`.../contracts/:documentId/callers`, `.../plan`, `.../impact/apis`) answer 403
  `feature_disabled`. The view Callers of a contract, the callers beside a breaking change, its plan and the part on APIs of the
  Impact tab are gone, and the agent is told nothing of callers. A look that is under way ends as failed. The policy "Breaking
  changes need a plan" keeps nobody from approving.
  **Keeps working**: a contract, its comparison with an earlier text and the reasons for breaking changes (`specs.contracts`),
  and the impact report. What was found, imported and written stays, also with an approval that was given with a plan.
- **Command and back on**: `kill specs.api_callers`, then `set specs.api_callers --enabled true`. Everything is back at once; a
  look that ended has to be asked for again. Per organisation with a rule. Guide:
  [../specs/api-callers.md](../specs/api-callers.md).

### specs.hold_behavior

- **When**: **Hold today's behaviour** (IMP-2) misbehaves: it makes the wrong or too many work items, or the check of a pull
  request warns of product files that are none.
- **What people see**: the route (`.../impact/holds`) answers 403 `feature_disabled`; the Impact tab still lists the rules
  without a test, without the button. The check of a pull request no longer says that a product file was changed or which
  tests must change with a rule, and an agent's brief says nothing of them.
  **Keeps working**: the impact report, and the work items, dependencies and test cases that were made: the spec's items still
  wait for them, and a person can take a dependency away.
- **Command and back on**: `kill specs.hold_behavior`, then `set specs.hold_behavior --enabled true`. The next check of a pull
  request looks again. `specs.impact` turns the button off too. Per organisation with a rule. Guide:
  [../specs/hold-behavior.md](../specs/hold-behavior.md).

### specs.overlaps

- **When**: the warning that two open specs change the same (IMP-6) misbehaves: authors get too many notices or the wrong
  ones, a spec is named to somebody who may not see it, or the job `specs.activity.overlaps` uses up the database.
- **What people see**: the line on top of specs and **We have agreed** are gone, the **Approve** dialog names no other
  spec, and the routes (`.../overlaps`) answer 403 `feature_disabled`. Nothing is compared and nobody is told.
  **Keeps working**: links to rules and features, and everything else on a spec's page. What was agreed stays.
- **Command and back on**: `kill specs.overlaps`, then `set specs.overlaps --enabled true`. The pairs found before are
  back at once; those of specs that changed meanwhile are found with the next change of one of them. Per organisation
  with a rule. Guide: [../specs/overlaps.md](../specs/overlaps.md).

### specs.meeting_points

- **When**: reading meetings for decisions (KNW-4) misbehaves: decisions land on the wrong pages, what was only talked about is
  called decided, or the readings cost too much.
- **What people see**: the panel **From this meeting** is gone, its routes answer 403 `feature_disabled`, a reading that is at work
  ends without a result, and no line about a meeting waits at home. **Keeps working**: files, their text and the players of
  recordings, asking about a file in a chat, and every suggestion, comment, page and work item that was made from a meeting. What
  was found stays stored.
- **Command and back on**: `kill specs.meeting_points` (or `set specs.meeting_points --deny-org <slug>` for one organisation), then
  `set specs.meeting_points --enabled true`: the cards are as they were, and a reading that stopped goes on when somebody presses.
  Guide: [knowledge.md](../specs/knowledge.md#what-a-meeting-decided).

### specs.rule_checks

- **When**: sending rules to the people who know them (RUL-3) misbehaves: answers confirm the wrong rule, corrections land
  on the wrong line, somebody gets too many notices, or the queue is slow.
- **What people see**: nothing can be sent, passed on or answered (403 `feature_disabled`), nobody is reminded, and a
  correction that is accepted while it is off confirms nothing. **Keeps working**: the rules and their states, **Confirm** in the
  Rules tab, suggestions that answers made, open points about answers that contradict each other. What was sent and
  answered stays stored. `specs.rule_certainty` turns this off too; without `specs.open_points` answers that contradict each
  other make no point, and the rule still is not confirmed.
- **Command and back on**: `kill specs.rule_checks` (or `set specs.rule_checks --deny-org <slug>` for one organisation), then
  `set specs.rule_checks --enabled true`: the queues are as they were, and an accepted correction confirms its rule at the next
  change of its document. Guide: [rule-checks.md](../specs/rule-checks.md).

### specs.new_code

- **When**: the list of new code without a document (RPO-8) misbehaves: it lists what is not new or needs no document,
  reads the Git hosts too much, or sends too many notices.
- **What people see**: **New code** is gone from the Design page and its notices from the project's settings, the
  agent's `get_code_coverage` has no `newCode`, and the routes that change the list answer 403 `feature_disabled`. No push
  is looked at and nobody is told. The Recommended automation **Document new code** is not offered, and the runs of one
  that was added are skipped. **Keeps working**: code coverage, the links and their checks, drift on push; the folders
  on the list and those left out are kept.
- **Command and back on**: `kill specs.new_code`, then `set specs.new_code --enabled true`. The next push to a repository
  brings in what came meanwhile. Per organisation with a rule. Guide: [../specs/new-code.md](../specs/new-code.md).

### specs.drift_differences

- **When**: differences between code and documents (DFT-1) misbehave: the same one is written down twice, right ones end or
  come back by themselves, people are told too often, or following pushes reads the Git hosts too much.
- **What people see**: the differences are gone from the pages, with **Looks after this** and the days of "When nobody answers"; their
  routes answer 403 `feature_disabled`, and nobody is told or asked too. The agent no longer has `report_difference` and comments on the documents instead, and the check of a pull request compares
  as before without naming differences. No document gets a new mark of a difference; the marks that are there stay until their
  difference ends. **Keeps working**: the checks of pull requests (`specs.drift_checks`) and the automation that
  looks for drift (`specs.code_drift`), with their comments; every difference, who looks after it and what was decided are kept.
- **Command and back on**: `kill specs.drift_differences`, then `set specs.drift_differences --enabled true`. The next push to
  a default branch brings what the code says up to date; changes of documents were followed all the time. Per organisation
  with a rule. Guide: [../specs/drift-checks.md](../specs/drift-checks.md).

### specs.release_fixes

- **When**: release branches (RPO-14) misbehave: pushes to them start too many runs, the list names changes that the default
  branch has, or the Git hosts are read too much.
- **What people see**: a push to a release branch starts no automation and nothing is compared. **Fixes on release branches**
  is gone from the Releases page, **Also check release branches** from the form of an automation that does not have it, the
  routes that change the list answer 403 `feature_disabled`, and nobody is told. **Keeps working**: pushes to the default
  branch and to the branches that an automation names itself, releases and their code; the settings, the fixes that were found
  and their work items are kept.
- **Command and back on**: `kill specs.release_fixes`, then `set specs.release_fixes --enabled true`. The next push to a watched
  branch brings in what came meanwhile on a branch that was looked at before; the next push to a default branch closes what it
  has by then. Per organisation with a rule. `specs.code_releases` off: only the patterns name release branches. Guide:
  [../specs/release-fixes.md](../specs/release-fixes.md).

### specs.urgent_fixes

- **When**: urgent fixes (IMP-5) misbehave: a label records too many or the wrong ones, the drafts are wrong or cost too
  much, or reminders go to the wrong people or too often.
- **What people see**: **Urgent fix** and the pages of urgent fixes are gone, and their routes (`.../urgent-fixes`)
  answer 403 `feature_disabled`. A label on a pull request means nothing, and its drift check compares it as any other.
  No draft is started, one that is being written is thrown away, and no reminder goes out. **Keeps working**: the bugs
  that were made, suggestions already on a feature, drift checks; every urgent fix is kept with its date.
- **Command and back on**: `kill specs.urgent_fixes`, then `set specs.urgent_fixes --enabled true`. Reminders whose day
  came meanwhile go out at the next hour. A pull request that was labelled while it was off is recorded at its next
  webhook (another label, a push, the merge). Per organisation with a rule. Guide:
  [../specs/urgent-fixes.md](../specs/urgent-fixes.md).

### specs.project_requests

- **When**: requests between projects (SGN-5) misbehave: notices go to the wrong people or too often, or a project is
  flooded with requests.
- **What people see**: **Requests**, **Ask another project** and the settings for requests are gone, and their routes
  (`.../requests`) answer 403 `feature_disabled`. Nobody hears that a request has no answer after five working days.
  **Keeps working**: a work item still waits for its open requests (its page, the board and a cloud run say so, and
  `tasks.md` keeps their keys), and a request still follows the status and the due date of the work item that answers it,
  with a notice.
- **Command and back on**: `kill specs.project_requests`, then `set specs.project_requests --enabled true`. Notices of
  requests without an answer go out at the next hour. To let a single work item go on meanwhile, start its run with
  **Start anyway**. Per organisation with a rule. Guide: [../specs/project-requests.md](../specs/project-requests.md).

### specs.handover

- **When**: passing on what somebody looks after (SGN-9) misbehaves: things go to the wrong person, a list shows somebody
  what they should not see, or removing a member fails because of it.
- **What people see**: **Pass on**, **Nobody looks after these** and the questions about connections are gone, and their
  routes (`.../handover`, `.../handover-requests`) answer 403 `feature_disabled`. **Remove** and **Leave** work as before
  SGN-9: the person goes, their work items, approvals and views keep or lose their name as each part always did, and
  nobody is told. **Keeps working**: what was passed on stays with its new person, and an automation still runs only once
  somebody took it over.
- **Command and back on**: `kill specs.handover`, then `set specs.handover --enabled true`. What was on the lists is there
  again. What people who left meanwhile looked after is on no list: look for it by their name in the project. Per
  organisation with a rule. Guide: [../specs/handover.md](../specs/handover.md).

### specs.deputies

- **When**: deputies (SGN-8) misbehave: somebody approves for a person they should not stand in for, or notices go to the
  wrong people.
- **What people see**: **Deputies** in the account settings, on the members' pages and in a project's settings is gone, and
  its routes (`.../spec-deputies`) answer 403 `feature_disabled`. A deputy approves nothing for anybody, hears of nothing
  asked of the person, and the pages stop saying "until 12 August". **Keeps working**: approvals given before count and show
  both names, and who may approve in their own name still does.
- **Command and back on**: `kill specs.deputies`, then `set specs.deputies --enabled true`. What was set is there again, and
  its days went on meanwhile. Per organisation with a rule. Guide: [../specs/deputies.md](../specs/deputies.md).

### specs.programmes

- **When**: programmes (SGN-4) misbehave: somebody reads more of a project than its name and what its people publish,
  projects show up in programmes they are not in, a release of a programme counts or freezes what it should not, or a
  weekly state says what nobody counted.
- **What people see**: the programmes on the Specs home, **Projects** in a programme with its releases and its weekly
  state, and **Programmes** in a project's settings are gone, and their routes (`.../programmes`,
  `.../programme-releases`) answer 403 `feature_disabled`. The agent's two tools for the weekly state are gone, and the
  runs of the automation **Weekly state of the programme** are skipped. **Keeps working**: a programme's own documents,
  members and settings, which its people open by a link and find by search like those of a project, and the releases of
  each project, also those that were frozen with a programme's. Which projects are in it, what they publish, its releases
  and its weekly pages stay as they are.
- **Command and back on**: `kill specs.programmes`, then `set specs.programmes --enabled true`. Per organisation with a
  rule. Guide: [../specs/programmes.md](../specs/programmes.md).

### specs.areas

- **When**: roles on a part of a project (SGN-7) misbehave: somebody with one sees something of the rest of the project, or lists of
  Specs are slow for everybody (compare the statements that name `area_open`).
- **What people see**: people with a part are answered as if they had no role on the project: it is in no list of theirs, its
  addresses say it does not exist, and the agent and coding tools find nothing of it. A document that one has open closes when its
  live connection next checks, within about a minute. **Give access to a part** answers 403 `feature_disabled`. **Keeps working**: the list
  of who has a part, taking one away, "What can this person see?", every role on a whole project, and shared documents.
  Guests who were given a part keep it: `specs.guests` turns those off.
- **Command and back on**: `kill specs.areas`, then `set specs.areas --enabled true`. Nobody lost what they were given. The
  policies of the database stay in force either way. Per organisation with a rule. Guide:
  [../specs/areas.md](../specs/areas.md).

### specs.guests

- **When**: guests (SGN-2) misbehave: somebody outside an organisation sees, or may do, what they should not, or
  invitations go out in numbers.
- **What people see**: **Invite a guest** answers 403 `feature_disabled`, an invitation link says it does not work, and a
  guest is answered like anyone who is not a member: their page and every document of it say they do not exist. A
  document a guest has open right now closes in the web app within about a minute, when the page reads it again; its live
  connection itself lasts until it breaks (a deploy, a laptop that sleeps). To close open documents and connections within
  seconds, turn guests off in the organisation's settings (**Settings > Guests**), or end the
  accesses there. **Keeps working**: the lists of guests, ending an access,
  withdrawing an invitation, the settings, and everything guests wrote or approved.
- **Command and back on**: `kill specs.guests`, then `set specs.guests --enabled true`. Nobody lost what they were given;
  an access whose last day came meanwhile has ended. Per organisation with a rule. Guide:
  [../specs/guests.md](../specs/guests.md).

### specs.project_guests

- **When**: guests with a role on a whole project (SGN-10) misbehave: one sees something of another project or of the organisation, or
  accesses end that should not.
- **What people see**: such a guest is answered like a stranger, in the app and with an API token or a connected tool; documents
  they were given one by one stay open to them. **A role in this project** is not offered in **Invite a guest**, and nobody can be
  given a **last day** as a member. A document they have open closes when its live connection next checks, within about a minute.
  **Keeps working**: the list of guests with **Extend**, **End access** and **Still needed**, and the job `guests.expire`: what is over
  ends, also the memberships whose last day has come. `specs.guests` turns these guests off too.
- **Command and back on**: `kill specs.project_guests`, then `set specs.project_guests --enabled true`. Nobody lost what they were
  given. Per organisation with a rule. Guide: [../specs/guests.md](../specs/guests.md#a-role-on-a-whole-project).

### specs.knowledge_states

- **When**: the states of knowledge files (REG-3) misbehave: files are shown as drafts that are none, a source's words are read
  wrongly, or the job that reads the files from before takes the database's time.
- **What people see**: no file is shown as a draft, valid or replaced, in the list, the search, a requirement's sources or the Approve
  dialog, and nobody can say it; **States** is gone from the connections. The requests answer 403 `feature_disabled`. Agents
  hear nothing of it and use drafts like any other file. **Keeps working**: the files, their search, and "Replaced by …"
  (`specs.knowledge_copies`). What people said stays stored.
- **Command and back on**: `kill specs.knowledge_states`, then `set specs.knowledge_states --enabled true`. What people said holds again at
  once, and files that came meanwhile are read. Runbook: [specs-knowledge.md](specs-knowledge.md#drafts-and-replaced-files).

### specs.knowledge_withdrawals

- **When**: withdrawn knowledge files (TRC-3) misbehave: files are said to be withdrawn whose original is still there, the search leaves
  out what it should find, or people are told of withdrawals by mistake.
- **What people see**: a file whose original is gone is shown and searched like before this release, "No longer at the source" without a
  date or a reason, for people and agents; **Mark as withdrawn** is gone (403 `feature_disabled`); nobody is asked or told whether what
  rests on such a file still holds, and none of it blocks an approval. **Keeps working**: the syncs, which go on marking and unmarking
  files, and the comparison of files that changed (`specs.source_changes`).
- **Command and back on**: `kill specs.knowledge_withdrawals`, then `set specs.knowledge_withdrawals --enabled true`. Everything that was withdrawn
  meanwhile counts as withdrawn at once, and the people concerned are told then. Runbook: [specs-knowledge.md](specs-knowledge.md#withdrawn-files).

### specs.knowledge_validity

- **When**: the days from and until which knowledge holds (TRC-4) misbehave: files are said to be over that are not, the search puts what holds
  today at the end, or people are told of an end by mistake.
- **What people see**: no days on files, sources and search hits, for people and agents; nobody can set them (403 `feature_disabled`), and
  **Columns with dates** is gone from the connections; nobody is asked or told whether what ends still holds, and none of it blocks an
  approval. The time zone of the organisation can still be chosen. **Keeps working**: the files, their search and the syncs,
  which go on storing the days of the columns.
- **Command and back on**: `kill specs.knowledge_validity`, then `set specs.knowledge_validity --enabled true`. Everything counts again at once, and people
  are told of what ends or ended within the hour. Runbook: [specs-knowledge.md](specs-knowledge.md#files-that-hold-for-a-time).

### specs.knowledge_trust

- **When**: the levels of sources (SRC-16) misbehave: the agent goes by the wrong file, files count as approved that are not, or a
  level cannot be set.
- **What people see**: no level on sources, files, search hits, a requirement's sources and suggestions, and no way to set one (403
  `feature_disabled`). Agents hear of no level: when two files differ, they say so and choose neither. **Keeps working**: the files,
  their search and the syncs, and the words that agents do not get (`specs.knowledge_left_out`). What people said stays stored.
- **Command and back on**: `kill specs.knowledge_trust`, then `set specs.knowledge_trust --enabled true`. What people said counts again at
  once; an approval of a text that changed meanwhile has ended. Runbook:
  [specs-knowledge.md](specs-knowledge.md#levels-and-words-the-agent-does-not-get).

### specs.knowledge_labels

- **When**: reading confidentiality labels (SRC-15) misbehaves: files get labels they do not have at their source, topics of a wiki count as
  labels, a source is slow or fails because its labels are read, or files are left out that should be copied.
- **What people see**: files that are read or synced from now on keep the labels they had, and get no new ones; nobody can add a label or give one
  to a file (403 `feature_disabled`), and the page says "Labels are turned off for now". **Keeps working, on purpose**: every rule
  that is in place, for the files that have the label. Owners and Admins can still change rules. Turning this off never hands
  a file to a model. **But a new file with a strict label comes in without it meanwhile**, and the agent gets it: tell the organisation, or
  stop the source.
- **Command and back on**: `kill specs.knowledge_labels`, then `set specs.knowledge_labels --enabled true`. The labels of connected sources arrive with
  their next full listing; the labels inside files that were read meanwhile with their next version. Runbook:
  [specs-knowledge.md](specs-knowledge.md#confidentiality-labels).

### specs.restricted_sources

- **When**: asking about restricted sources (TRC-9) misbehaves: agents wait for a person on texts that rest on nothing restricted, a draft
  does not appear although its person pressed **Send anyway**, or nobody can share or export a document any more.
- **What people see**: what an agent, a job or a connected program writes from a restricted or labelled file is shown to the project at once,
  as before TRC-9, and nobody is asked before a document leaves its project. **So an agent can then tell a project what a file says that
  not everybody may read**: tell the organisations that work with restricted sources. **Keeps working, on purpose**: who may read a file
  (SRC-6, SCP-2) and what a label keeps from a model (SRC-15); texts that wait already can be decided on, documents keep their
  marks, and an Admin can take one away.
- **Command and back on**: `kill specs.restricted_sources` (or `set specs.restricted_sources --deny-org <slug>` for one organisation), then
  `set specs.restricted_sources --enabled true`. Nobody is asked afterwards about what was written meanwhile, and it carries no mark, except
  where a requirement names the file as its source. Docs: [restricted-sources.md](../specs/restricted-sources.md).

### specs.knowledge_left_out

- **When**: leaving words out of files (SRC-16) misbehaves: ordinary sentences are left out of many files, or reading files got slow because of it.
- **What people see**: files that are read from now on, and attachments of a chat, keep all their words: agents get what speaks to an AI, and
  what nobody sees, marked as data like everything else. **Agents are then less protected** against orders hidden in a file; they still
  only propose. What was left out before stays out until the file is read again. **Keeps working**: everything else.
- **Command and back on**: `kill specs.knowledge_left_out`, then `set specs.knowledge_left_out --enabled true`. Files that were read meanwhile keep their
  words until they are read again: their next version, or `bun run admin knowledge reconvert` after the next release that raises the converter's
  version. Runbook: [specs-knowledge.md](specs-knowledge.md#levels-and-words-the-agent-does-not-get).

### specs.knowledge_owners

- **When**: who keeps a file (TRC-5) misbehaves: files get the wrong owner, a source is slow because its people are looked up, or
  questions and reminders reach the wrong person.
- **What people see**: no owner on files, and no filter for files without one; **Ask the owner**, **Use as source** and the page
  **Waiting for an answer** are gone, and their routes answer 403 `feature_disabled`; nobody is reminded. **Column with the owner** is gone from
  the connections. **Keeps working**: the questions that were asked are ordinary comments that people answer; sources that came from a
  reply stay; syncs copy files and ask nobody for their owner.
- **Command and back on**: `kill specs.knowledge_owners`, then `set specs.knowledge_owners --enabled true`. What was known is there again at once;
  the next run of each source looks up the rest. Runbook: [specs-knowledge.md](specs-knowledge.md#who-keeps-a-file).

### specs.knowledge_passages

- **When**: the text of knowledge files or the addresses of passages (TRC-6) misbehave: a wrong sentence is marked, the page of a
  long file is slow or takes the database's time, or a text shows what it should not.
- **What people see**: the citations of chats, the sources of requirements and the results of the search lead to the list of files, as before
  this release, and so does an address that was kept; **Read the text** is gone; `GET …/knowledge/:fileId/text` answers 403
  `feature_disabled`, and nothing new is kept of what answers cite. **Keeps working**: the files, their previews and downloads, the
  search, and the chips, with the name of the file and its section.
- **Command and back on**: `kill specs.knowledge_passages`, then `set specs.knowledge_passages --enabled true`. Chips of answers from
  meanwhile lead to the file only. Runbook: [specs-knowledge.md](specs-knowledge.md#the-text-of-a-file-and-its-passages).

### specs.knowledge_outline

- **When**: the map of long knowledge files (TRC-8) misbehaves: agents get wrong sections, a search takes long because it counts the
  passages it does not show, or an answer names chapters as not read that it read.
- **What people see**: agents have no `read_knowledge_outline` (not listed, a call answers `feature_disabled`) and their prompts say nothing
  of it, `search_knowledge` answers no `moreHits`, and new answers and suggestions do not say which chapters were not read. **Keeps
  working**: searching and reading, also by a section that was named already, and what older answers say.
- **Command and back on**: `kill specs.knowledge_outline`, then `set specs.knowledge_outline --enabled true`. Runbook:
  [specs-knowledge.md](specs-knowledge.md#the-map-of-a-long-file).

### specs.knowledge_chapters

- **When**: the sentences an agent writes of the chapters of long files (TRC-8, jobs of kind `describe_chapters`) misbehave: they say
  what is not in the chapter, or cost too much of the organisations' daily limit.
- **What people see**: no new sentences are written, a job that waits ends `feature_disabled`, and the sentences there are are not shown in the
  outline or in a file's **Contents**. **Keeps working**: the outline with its headings, and everything of `specs.knowledge_outline`.
- **Command and back on**: `kill specs.knowledge_chapters`, then `set specs.knowledge_chapters --enabled true`: the sentences there are are
  shown again. Runbook: [specs-knowledge.md](specs-knowledge.md#the-map-of-a-long-file).

### specs.source_changes

- **When**: comparing changed knowledge files with what requirements quote (TRC-2) misbehaves: requirements are said to rest on a
  changed passage that is the same, the job takes the database's time, people are told of changes by mistake, or automations start by mistake for changed files.
- **What people see**: nothing new is found when a file changes, and no automation starts with "A knowledge file has a new version".
  Files are not under **Sources to check** any more (lines of code are), nothing is said of them in the Sources tab, before an approval
  or in `read_spec_document`, and none of them blocks an approval; an earlier version cannot be compared with the one of now (403
  `feature_disabled`), and nobody is notified. **Keeps working**: the files, their versions, and the sources of requirements. What was found
  before stays, and is shown once it is on again.
- **Command and back on**: `kill specs.source_changes`, then `set specs.source_changes --enabled true`. Files that changed meanwhile are compared
  then; the texts of versions that were replaced in between are missing, so their sources are compared by the kept passage, or by the quote
  alone. Automations are not told of versions from that time. Runbook: [specs-knowledge.md](specs-knowledge.md#sources-of-a-changed-file).

### specs.source_coverage

- **When**: the requirements without a source (TRC-7) misbehave: requirements that have a source are listed, a project's home or an
  approval is slow because of the count, or warnings show where nobody asked for them.
- **What people see**: the number is gone from the project's home, and the page **Requirements without a source** says that this is
  switched off (403 `feature_disabled`). The Checks and Sources tabs, the Approve dialog and `read_spec_document` say nothing of
  requirements without a source, and the switch in the writing standard is hidden. **Keeps working**: sources, their marks and the
  Sources tab, and every other check.
- **Command and back on**: `kill specs.source_coverage`, then `set specs.source_coverage --enabled true`. Nothing is stored but the
  projects' choice, which stays: the numbers are right again at once.

### specs.knowledge_previews

- **When**: the inline previews on the Knowledge page (KB-1.3) misbehave: a file previews that should not, the preview
  route loads the service or object storage too much, or a flaw in the PDF or HTML preview is suspected.
- **What people see**: **Preview** still opens, and says "Previews are turned off for now. Download the file to open
  it." with the download link; the preview route (`GET .../knowledge/:fileId/versions/:version/preview`) answers 403
  `feature_disabled`. **Keeps working**: the file lists, uploads, search, downloads and the agents' reads.
- **Command and back on**: `kill specs.knowledge_previews`, then `set specs.knowledge_previews --enabled true`.
  Runbook: [specs-knowledge.md](specs-knowledge.md).

### specs.search_languages

- **When**: searching in each text's own language (LNG-2) misbehaves: Search in Specs or the knowledge search got slower
  or finds the wrong things in organisations that write in other languages than English, or the job `search.languages`,
  which reads passages from before LNG-2 again, loads the database.
- **What people see**: no message. Both searches answer as before LNG-2: every text is read with English rules, so
  "Rechnung" no longer finds "Rechnungen", and Chinese, Japanese and Thai words are found only where they stand alone.
  The job stops reading older passages. **Keeps working**: both searches, for English exactly as with the switch on; the
  languages of new and changed text are still told and stored, and a file's language can still be changed, so
  everything is there when the switch is back on.
- **Command and back on**: `kill specs.search_languages`, then `set specs.search_languages --enabled true`. The job goes
  on where it stopped within a minute. Runbook: [specs-search-slow.md](specs-search-slow.md).

### specs.knowledge_meaning

- **When**: computing the vectors of the search by meaning (LNG-1) takes too much: the job `knowledge.embed` keeps the
  processor or the memory of a worker busy, or its table grows faster than the database's disk allows. To make it
  slower instead of stopping it, lower `KNOWLEDGE_EMBED_FILL_PERCENT`. Also when the search of Knowledge is slow because
  of it, or finds passages that mislead people or agents.
- **What people see**: no message. The search of Knowledge, `search_knowledge` and the agent's passages are found by words
  alone, exactly as before LNG-1, and no hit says **Found by its meaning**. New files and those from before get no vectors.
  **Keeps working**: uploads, and the search by words, in which a new file is found as before; the vectors that are there
  stay, and are used again when the switch is back on.
- **Command and back on**: `kill specs.knowledge_meaning`, then `set specs.knowledge_meaning --enabled true`. A run that
  is going on stops before its next 16 passages; when it is back on, the job goes on with the files added meanwhile,
  newest first. Runbook: [specs-knowledge.md](specs-knowledge.md#vectors-for-the-search-by-meaning).

### specs.knowledge_folders

- **When**: knowledge folders (KB-2) misbehave: a folder change loads the database (every change takes the
  organisation's knowledge lock), folders end up in a wrong shape, or the agents' proposals to move knowledge do.
- **What people see**: the folders, the files in them and their paths still show, and a file can still be taken out
  of its folder. Making, renaming, moving and deleting a folder, and putting a file in one (by drag, by **Move…**, or
  by uploading into the chosen folder), say "Knowledge folders are turned off for now."; the four folder change routes,
  and a `folderId` on an upload, a note or `PATCH /knowledge/:fileId`, answer 403 `feature_disabled`. `propose_move`
  of a knowledge file or folder answers `feature_disabled`, and confirming one made before answers 403. **Keeps
  working**: the file lists, uploads and notes without a folder, search, downloads and the agents' reads (with
  `folderPath`, and `list_knowledge_folders`).
- **Command and back on**: `kill specs.knowledge_folders`, then `set specs.knowledge_folders --enabled true`.
  Runbook: [specs-knowledge.md](specs-knowledge.md).

### specs.knowledge_sources

- **When**: documents pushed by scripts (SRC-1) misbehave: a script floods a project or replaces files wrongly, pushes
  load the database (each takes the organisation's knowledge lock), or a full run marks files as withdrawn by mistake.
- **What people see**: a script's upload whose files have a `source`, and making, renaming and checking a source, answer
  403 `feature_disabled` (`details.flag`). **Keeps working**: the files that came from a source, with their address and
  state; search and the agents' reads; uploads and notes of people; deleting a file or a source.
- **To stop one script only**, revoke its API token instead (Settings, API tokens).
- **Command and back on**: `kill specs.knowledge_sources`, then `set specs.knowledge_sources --enabled true`. A script
  that runs every night catches up with its next run.
  Runbook: [specs-knowledge.md](specs-knowledge.md).

### specs.personal_data

- **When**: the check for personal data (DSI-6) misbehaves: it marks what is none and keeps files waiting that people
  need, hiding values damages files, or reading files for it slows the ingest down.
- **What people see**: files, notes, comments and questions are stored as they are, without a question. The settings
  section **Personal data** says that the check is turned off, and rules can still be changed. A file that waits already
  still waits: it can be decided about, and is deleted after 7 days. **Keeps working**: everything else about knowledge
  files, with the check for secrets.
- **Command and back on**: `kill specs.personal_data` (or `set specs.personal_data --deny-org <slug>` for one
  organisation), then `set specs.personal_data --enabled true`. What was stored meanwhile is looked at by the job
  `knowledge.personal_data_review` within the next runs (every 10 minutes) and listed for a decision, not taken away.
  Runbook: [specs-knowledge.md](specs-knowledge.md#personal-data).

### specs.knowledge_scans

- **When**: reading scanned pages and images (DRD-5) misbehaves: it takes the extract service's processor from uploads, or
  adds wrong text to files. Also when correcting a page does.
- **What people see**: a scan is **Ready** with the note that it has no text or very little, as before DRD-5, and an image is
  found by its name and description only. **Keeps working**: everything else about knowledge files; text that was
  read already stays in its file, with its corrections, and the preview shows it. A run ends with the page it is at. Saving a
  correction answers that this is turned off.
- **Command and back on**: `kill specs.knowledge_scans` (or `set specs.knowledge_scans --deny-org <slug>` for one
  organisation), then `set specs.knowledge_scans --enabled true`. The job `knowledge.recognise_due` queues the files whose
  pages wait within 10 minutes. Runbook: [specs-knowledge.md](specs-knowledge.md#scanned-pages).

### specs.knowledge_sync

- **When**: copying documents from connected systems (SRC-5) misbehaves: it loads the database, the converter or a
  customer's system, brings wrong files or marks files as withdrawn by mistake.
- **What people see**: **Sync now**, **Try the failed ones again**, and counting and starting a new source or other
  filters of one that is copied (SRC-4.2, SRC-3) answer 403 `feature_disabled` (`details.flag`), which the page says in words, and no source is synced on its schedule.
  A sync or a count that is running stops within one page or one file, waits, and looks at the switch again every 10
  minutes. **Keeps working**: the files that were copied, with their address and state; search and the agents' reads;
  how often a source is synced can still be changed, and the question before many files are marked as gone can be
  answered; files that scripts push (`specs.knowledge_sources`). Its sources do not count as late meanwhile.
- **To stop one source only**, pause or disconnect it.
- **Command and back on**: `kill specs.knowledge_sync`, then `set specs.knowledge_sync --enabled true`. A waiting sync
  goes on where it stopped within 10 minutes, and every other source with its next hour.
  Runbook: [knowledge-sync.md](knowledge-sync.md).

### specs.knowledge_text_only

- **When**: keeping only the text and a link of a source's files (SRC-11) misbehaves: files cannot be opened or read at their source, or
  their document system is asked too often.
- **What people see**: the choice **What is kept here** is gone from new sources, **Keep only the text** is gone from the sources that
  copy, and both answer 403 `feature_disabled` (`details.flag`). **Keeps working**: the sources that keep only the text go on as they are,
  because their files are nowhere else: search, the agents, **Open in** the document system, and reading an original for the agent. They
  can still go back to copies.
- **To stop reading originals at a document system**, use `specs.knowledge_sync`: then no source is synced, no new file is
  read, and the agent says of an image that its source does not answer.
- **Command and back on**: `kill specs.knowledge_text_only` (or `set specs.knowledge_text_only --deny-org <slug>` for one
  organisation), then `set specs.knowledge_text_only --enabled true`.
  Runbook: [specs-knowledge.md](specs-knowledge.md#files-that-stay-at-their-source).

### specs.knowledge_connection_care

- **When**: looking after connections (SRC-9) misbehaves: people are told too often or wrongly that a sign-in ends, or the
  daily checks trouble a document system.
- **What people see**: nobody is told before or after the sign-in of a connection ends, no connection is checked by itself, and who
  looks after one is not shown and cannot be changed (403 `feature_disabled`). **Files that are read by the people whom SharePoint, Google
  Drive or Confluence names close 24 hours after the sign-in ended, and not after 7 days**: those that are open longer than that close within minutes.
  **Keeps working**: checking by hand, replacing a sign-in, copying, and the warning on the card 30 days before the end.
- **Command and back on**: `kill specs.knowledge_connection_care` (or `set specs.knowledge_connection_care --deny-org <slug>` for one
  organisation), then `set specs.knowledge_connection_care --enabled true`. The next hour tells of what ends then; what was told already is
  not told again. Files that closed open again when the connection works.
  Runbook: [specs-knowledge.md](specs-knowledge.md#a-connection-whose-access-ends).

### specs.knowledge_company_readers

- **When**: what is open to a whole company at SharePoint, Google Drive or Confluence (SRC-7) lets the wrong people in here, or reading a company's
  list of people troubles its system.
- **What people see**: a link for people in the company, a group with the whole company in it, "Everyone except external users", "Everyone", "All Confluence users" and a
  Confluence space that is open without an account let nobody in any more. The people and groups that a file names stay its readers,
  and a file without any is closed: an Owner or Admin finds it under **Settings**, **Files nobody can read**. Files that were read
  before close when their source is asked again, for an answer after 60 minutes and everywhere within 24 hours.
  **Keeps working**: copying, people, groups, guests and links for certain people.
- **For one organisation that needs its files meanwhile**, an Owner or Admin chooses who reads a source (**Change** on its row).
- **Command and back on**: `kill specs.knowledge_company_readers` (or `set specs.knowledge_company_readers --deny-org <slug>` for one
  organisation), then `set specs.knowledge_company_readers --enabled true`. The files open with the next daily reading; the check of the
  connection (**Check**) starts one at once. Runbook: [specs-knowledge.md](specs-knowledge.md#who-may-read-a-copied-file).

### specs.knowledge_source_permissions

- **When**: asking SharePoint, Google Drive and Confluence who may read their files (SRC-6) misbehaves: the calls trouble a customer's system or
  use up what it allows us, the answers of people wait for it, or it lets somebody in who may not open the file there.
- **What people see**: no source is asked any more. **What was read before counts for 60 minutes. After that nobody can open the
  files of a source with the rule "The same people as in SharePoint" (or Google Drive, or Confluence)**: they are left out of every search, which says so,
  their pages answer 503 `unavailable` (`readers_not_checked`), and after 24 hours they are closed. New copies stay closed.
  **Keeps working**: copying, and the files of every source for which an Admin chose people or everyone, uploads and notes.
- **For one organisation that needs its files meanwhile**, an Owner or Admin chooses the people of a source by hand (**Change** on its row).
- **If somebody is let in who should not be**, this switch is the wrong one: it takes up to an hour. Remove the source's readers at
  once with the rule "Only people you choose", or disconnect it.
- **Command and back on**: `kill specs.knowledge_source_permissions` (or `set specs.knowledge_source_permissions --deny-org <slug>` for
  one organisation), then `set specs.knowledge_source_permissions --enabled true`. Within half an hour every source is asked for all
  its files, and an answer asks for its own at once.
  Runbook: [specs-knowledge.md](specs-knowledge.md#who-may-read-a-copied-file).

### specs.knowledge_connections

- **When**: connections to SharePoint, Google Drive, Notion and Confluence (SRC-2, SRC-12) misbehave: our calls trouble a customer's document system, a
  vendor asks us to stop, or a fault lets a call go where it should not.
- **What people see**: making, checking and resuming a connection, choosing its places, changing its credential, and
  finding or counting a space, page, library or folder through it (SRC-4.2, SRC-3), also a site by its address and with
  other filters, answer 403 `feature_disabled` (`details.flag`), and a sync cannot open its connection. Nothing calls a customer's document system. **Keeps working**: the list of connections;
  pausing and removing one, with or without its copies, so that an Admin can always take a credential away; removing one
  of its sources; starting one that was counted (its files wait); the files that were copied, search and the agents' reads.
- **To stop one connection only**, its Owner or Admin pauses it. To stop the copying of every source and keep the
  connections, use `specs.knowledge_sync`.
- **Command and back on**: `kill specs.knowledge_connections` (or `set specs.knowledge_connections --deny-org <slug>` for
  one organisation), then `set specs.knowledge_connections --enabled true`. Credentials stay stored, so every connection
  goes on as it was. Runbook: [specs-knowledge.md](specs-knowledge.md#a-connection-to-a-document-system-does-not-work).

### specs.knowledge_connected_sources

Not a kill switch: the rollout of **Connect a place** (SRC-4.2, SRC-3, SRC-14, SRC-12), off by default. While it is on for an organisation,
its Owners and Admins choose a space or page of a connected Confluence, or a library, folder or list or the pages of a site of a connected SharePoint, or a shared drive
or a folder of a connected Google Drive, or a page or a database of a connected Notion, see how many files would be copied, and start the copying; in SharePoint and Google
Drive they can change later what is left out. Who may open the original reads the copy, unless who connects it chooses
otherwise (SRC-6); of Google Drive we do not read that yet, so nobody reads such a copy, and Notion does not tell it, so who connects it has to choose. Do not turn it on for customers before the steps for
SRC-6 in [#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104) were tried with a real SharePoint and a real Confluence.

- **To offer it**: to one organisation, `set specs.knowledge_connected_sources --allow-org <slug>`; to everyone,
  `set specs.knowledge_connected_sources --enabled true --percent 100`, which is refused until every system behind it was tried with a real account. The page
  [Connections to other systems](../specs/connection-tries.md) leads through that try, and switches each system on by itself.
- **When to take it away**: people choose places they should not, or finding and counting places troubles a customer's
  document system. `kill specs.knowledge_connected_sources`, or `--remove-allow-org <slug>` for one organisation.
- **What people see**: the buttons **Connect a place** and **Change what is copied** are gone after a reload (at most a minute
  without one), and finding a place, counting and starting answer 403 `feature_disabled`. **Keeps working**: every source that
  was started goes on with the filters it has, and can be paused with its connection or removed. A count can be dropped, and
  one that nobody started is deleted after a day. To stop the
  copying too, use `specs.knowledge_sync`.
- **Back on**: `set specs.knowledge_connected_sources --enabled true` (with the earlier `--percent` or allow-list).

### specs.knowledge_shared_sources

- **When**: sources are shared with projects that should not have them (SRC-8), or changing it troubles the database.
- **What people see**: **Change** next to for whom a source is, and **Ask for documents** on a project's page, answer 403
  `feature_disabled` ("Sharing sources with projects is switched off for now. What is shared stays shared."). A new source of the
  organisation can only be started for everyone. **Keeps working**: what is shared stays shared with the same projects, and nobody
  else reads it. That is a rule of the database, which no switch turns off.
- **To take a project out while it is off**: turn the switch on for the one organisation, `set specs.knowledge_shared_sources --allow-org <slug>`,
  and let an Owner or Admin of it do it.
- **Command**: `kill specs.knowledge_shared_sources`, or `set specs.knowledge_shared_sources --deny-org <slug>` for one organisation.
- **Back on**: `set specs.knowledge_shared_sources --enabled true`.

### specs.knowledge_relay

Not a kill switch: the rollout of relays (SRC-10, [ADR 0031](../adr/0031-relay-inside-the-company-network.md)), off by default. While it is on for an
organisation, its Owners and Admins connect **Your own network (relay)**, pair the program that their IT runs on a server
([the guide](../specs/connect-relay.md)), copy what it reads there, connect a Jira Data Center that its file names, and publish approved specs to a space of Confluence that it names. Do not turn it on for a customer before the steps for SRC-10 in
[#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104) are done: the first release is published, somebody outside
tested its security, and it was tried with a real Confluence Data Center, SharePoint Server, Windows file server and Jira Data Center.

- **To offer it**: to one organisation, `set specs.knowledge_relay --allow-org <slug>`. The organisation needs `specs.knowledge_connected_sources` too.
- **When to take it away**: a relay does something that it should not, or a fault in how relays sign in is suspected.
  `kill specs.knowledge_relay`, or `--remove-allow-org <slug>` for one organisation. To stop one relay only, its Owner or Admin removes the connection: the
  relay's next request is refused.
- **What people see**: the kind is gone from **Connect**, and the page says "Relays are turned off for now, so nothing is read through one." Making a code
  and pairing answer 403 `feature_disabled`. A relay that is paired hears the same, waits and asks again, and no order is written. A sync that
  runs ends as failed, and the next one is due as usual. Tickets of a Jira behind a relay stay as they were, and changes to them wait. So do approved specs for a Confluence behind one: the place says that it does not answer, and is asked every hour for about three days. **Keeps working**: the copies; pausing and removing a connection. Copies with the readers of the source close after 24
  hours, because nobody can say any more who may open the originals.
- **Back on**: the same command as before. The relays go on by themselves within a minute; nobody pairs anything again.

### specs.knowledge_removals

- **When**: files are deleted that should have stayed (SRC-19): a source says that files are gone that are still there, or a rule
  deletes more than it should.
- **What people see**: a source's rule stands as it was set, with "Deleting is turned off for now, so the copies stay."; it can be taken
  away and not set. **Delete for legal reasons** is gone from the page after a reload and answers 403 `feature_disabled`, and so does
  setting a rule. **Keeps working**: **Delete** on a file's row, a deletion that began (its text and bytes go to the
  end), the list **Removed files**, and that an original that was deleted for legal reasons is not copied again. Files that are gone at
  their source are marked as before. To stop that too, use `specs.knowledge_sync`.
- **Command**: `kill specs.knowledge_removals`, or `set specs.knowledge_removals --deny-org <slug>` for one organisation.
- **Back on**: `set specs.knowledge_removals --enabled true`. Within ten minutes the rules go on, and delete what became due meanwhile:
  look at the sources first ([specs-knowledge.md](specs-knowledge.md#files-that-had-to-be-deleted)).

### specs.knowledge_documents

- **When**: notes in the Specs editor (KB-3) misbehave: opening a note written before KB-3 fails or makes wrong
  documents, or new notes should stop becoming documents while a fault is found.
- **What people see**: **Open** on a note that has no document yet says "Opening notes in the editor is turned off for
  now…"; the route (`POST .../knowledge/:fileId/document`) answers 403 `feature_disabled`. **New note**, and
  **Create** on a note the agent proposed (KB-4), save the note as before KB-3 (converted by `knowledge.ingest`, no
  document): the agent cannot suggest changes to such a note (the skill **Decision log** cannot append to it) until it
  is opened once with the switch back on. **Keeps working**: notes that have a document open,
  are edited, commented on and indexed as before (their text lives only in the document); the lists, search, previews
  and agents' reads.
- **Command and back on**: `kill specs.knowledge_documents`, then `set specs.knowledge_documents --enabled true`. Notes
  written meanwhile get their document on their first open. Runbook: [specs-knowledge.md](specs-knowledge.md).

### specs.done_work_items

- **When**: the Specs tool `list_done_work_items` (KB-4) loads the database (it reads the history of every item of a
  project changed since the range's start) or lists wrong items, and agents keep calling it for release notes.
- **What people see**: no client lists `list_done_work_items`; a call answers `feature_disabled`, which tells the agent
  to list Done items with `list_work_items` instead and to say that their dates are not known. The built-in skill
  **Release notes** then writes notes without dates and says so. **Keeps working**: every other tool, the work items
  and their pull requests, and the other knowledge skills.
- **Command and back on**: `kill specs.done_work_items` (or `set specs.done_work_items --deny-org <slug>` for one
  organisation), then `set specs.done_work_items --enabled true`. Nothing is stored, so nothing is lost meanwhile.

### specs.data_migration

- **When**: specs that move data (RPL-2) misbehave: a rehearsal is judged wrongly, entering one loads the database, or
  the Data migration template writes something it should not.
- **What people see**: the New spec dialog does not offer the Data migration template (a request for it answers 403
  `feature_disabled`), and rehearsals cannot be entered or deleted. **Keeps working**: every spec made from the
  template, the rehearsals entered before, the checks of the mapping in the Checks panel, and an approval policy that
  asks for a rehearsal: it still asks, so nobody approves a migration that no rehearsal proved. An owner or admin of
  the project turns the rule off in the spec's approval policy when a phase must be approved meanwhile.
- **Command and back on**: `kill specs.data_migration` (or `set specs.data_migration --deny-org <slug>` for one
  organisation), then `set specs.data_migration --enabled true`. Nothing is deleted. Runbook:
  [../specs/data-migration.md](../specs/data-migration.md).

### specs.feedback_form

- **When**: a public feedback form (SAG-05) draws a spam wave that rotating its link does not stop, the form routes
  misbehave, or every public form has to close at once.
- **What people see**: both public form routes (`GET` and `POST /api/v1/orgs/:orgId/feedback-forms/:token`) answer 403
  `feature_disabled`, and the form page says "This form is closed for now". **Keeps working**: feedback from members in
  the app, from the API (`feedback:write` tokens) and from MCP (`submit_feedback`), the inbox, triage, themes and the
  form settings (a form can still be turned off or its link rotated).
- **Command and back on**: `kill specs.feedback_form`, then `set specs.feedback_form --enabled true`; the forms that
  are on take posts again at once. Runbook: [specs-feedback.md](specs-feedback.md).

### specs.feedback_button

- **When**: messages from a customer's own application (BTN-1) come as a wave that changing the sender's key does not
  stop, their route misbehaves, or it has to close for everybody, or for one organisation, at once.
- **What people see**: `POST /api/v1/feedback/:key` and `PUT /api/v1/feedback/:key/files/:token` answer 403
  `feature_disabled`; the application's button says that feedback cannot be sent now, and the message stays in its
  window. **Keeps working**: the public form, feedback from members, the API and MCP, the inbox with every message that came
  before, and setting senders up (names, addresses, keys, on and off).
- **Command and back on**: `kill specs.feedback_button` (or `set specs.feedback_button --deny-org <slug>` for one
  organisation), then `set specs.feedback_button --enabled true`; senders that are on take messages again at once.
  Runbook: [specs-feedback.md](specs-feedback.md#messages-from-customers-applications).

### specs.feedback_alarms

- **When**: alarms of customers' monitoring (BTN-4) come as a wave that their own limits do not hold, are joined wrongly, or the reading of
  what was merged before them is in the way of a Git host.
- **What people see**: `POST /api/v1/feedback/alarms/:secret` answers 403 `feature_disabled` and stores nothing; the tools show a failed
  webhook, and most of them send again later. No repository is read for an alarm. **Keeps working**: the inbox with every alarm that
  came before, everything else of feedback, and making, switching and removing an address.
- **Command and back on**: `kill specs.feedback_alarms` (or `set specs.feedback_alarms --deny-org <slug>` for one
  organisation), then `set specs.feedback_alarms --enabled true`; the addresses take alarms again at once.
  Runbook: [specs-feedback.md](specs-feedback.md#alarms-from-customers-monitoring).

### specs.feedback_told

- **When**: messages to the people who wrote feedback (FDB-3) go to the wrong people, go out twice, say something wrong, or are used to
  send mail to people who never wrote.
- **What people see**: **Send** on a theme answers 403 `feature_disabled`; no message goes out by itself; emails that wait in the outbox stay
  there and are looked at again each hour (after seven days the outbox gives them up). **Keeps working**: a theme becomes live and comes back
  as before, and the link in an email that was sent still deletes the person's address.
- **Command and back on**: `kill specs.feedback_told` (or `set specs.feedback_told --deny-org <slug>` for one organisation), then
  `set specs.feedback_told --enabled true`; emails that waited go out within the hour. A message that should have gone out by itself meanwhile
  waits for a person.
  Runbook: [specs-feedback.md](specs-feedback.md#messages-to-the-people-who-wrote).

### specs.feedback_agent

- **When**: the project agent's feedback changes (FB-3) do harm: triage that puts items in the wrong themes at scale,
  merges that move too much, a prompt injection in feedback that gets through, or the Recommended automation **Triage
  feedback** runs too often or costs too much.
- **What people see**: no client lists `triage_feedback`, `update_feedback_theme` or `merge_feedback_themes`, and a
  call answers `feature_disabled`; Apply on a feedback proposal of an Ask the agent answer answers 403
  `feature_disabled`; a run's first message names none of the three; the Recommended automation **Triage feedback** is
  not listed, Add answers 404 and its update is not offered, and the runs of automations added from it are skipped
  `feature_disabled`. The agent is not asked what a theme is (FDB-1): asking for it answers 403 `feature_disabled` unless
  the dates decide it. **Keeps working**: what the dates and links say a theme is, reading feedback (`list_feedback_themes`, `get_feedback_item`,
  `get_feedback_theme`), the skills Triage feedback, Groom themes and Theme work item (they put their proposals in the
  answer instead), and people's own triage, themes and merges in the inbox.
- **Command and back on**: `kill specs.feedback_agent` (or `set specs.feedback_agent --deny-org <slug>` for one
  organisation), then `set specs.feedback_agent --enabled true`. Proposals made before stay, and apply once it is on
  again. A pending call of an automation run that is approved while the switch is off makes nothing: it is failed
  (`forbidden`, the tool is not the automation's any more) and cannot be approved again, so tell teams to leave such
  calls until the switch is back on, or reject them. Runbook: [specs-feedback.md](specs-feedback.md).

### specs.theme_cases

- **When**: the business cases of feedback themes (SCP-8) misbehave: a decision is stored or shown wrongly, the hourly job
  `specs.theme_cases.due` asks people again and again, or the agent's drafts do harm.
- **What people see**: a case and its decisions can be read and nothing in them changed (the writes answer 403
  `feature_disabled`); a theme without a case shows no Business case section; the agent's `update_feedback_theme` refuses
  `case`, and Apply on a drafted case answers 403. The job skips the organisation: a **Later** whose date came is shown as
  **To decide**, but nobody is told until the switch is back on. **Keeps working**: themes, triage, Create spec (without the
  case), and the Compare page.
- **Command and back on**: `kill specs.theme_cases` (or `set specs.theme_cases --deny-org <slug>` for one organisation),
  then `set specs.theme_cases --enabled true`. Nothing is deleted, and the job tells the people of the dates that came
  meanwhile within an hour. Guide: [../specs/feedback.md](../specs/feedback.md#business-cases).

### specs.skill_learning

- **When**: the nightly automation **Improve our skills** (LRN-4) proposes something harmful in many projects, costs more than it should, or its
  queries endanger the database.
- **What people see**: the automation is not listed under **Recommended**, and its runs are **Skipped** as turned off: nothing is read and
  nothing is proposed. **Keeps working**: the proposals that are there, which people read and decide as before, and every other automation.
- **Command and back on**: `kill specs.skill_learning` (or `set specs.skill_learning --deny-org <slug>` for one organisation), then
  `set specs.skill_learning --enabled true`. Nothing is deleted. Guide: [../specs/skills.md](../specs/skills.md#better-skills).

### specs.skills_library

- **When**: a library skill does harm in many organisations' agents at once, publishing is abused, or the library's
  code misbehaves. To take one skill away, an Admin deprecates it instead
  ([specs-skills-library.md](specs-skills-library.md)).
- **What people see**: publishing (from the desktop and from a cloud workspace) and installing answer 403
  `feature_disabled`; what desktop apps (`GET /api/v1/orgs/:orgId/me/library-skills`) and cloud runners
  (`GET /internal/v1/runner/library-skills`) load is an empty list with revision `disabled`, so each removes its library
  skills at its next sync (at most 6 hours, Sync now on a desktop, or a runner's restart). In spec projects (SSK-4),
  Publish to organisation, Add from library, Update from source and Merge with mine answer 403 `feature_disabled` and the
  Skills tab offers no newer library version; the projects' copies stay as they are. **Keeps working**: the library's
  pages, versions and scan reports, review, deprecation, For everyone, uninstalling, and Keep mine.
- **Command and back on**: `kill specs.skills_library`, then `set specs.skills_library --enabled true`; the next sync
  loads the library skills again. Runbook: [specs-skills-library.md](specs-skills-library.md).

### specs.releases

- **When**: releases (SCP-4) misbehave: a freeze locks a project's documents too long or writes wrong versions, a
  release shows what it should not, or the routes endanger the service or the database.
- **What people see**: the project's **Releases** page is hidden and every release route
  (`/api/v1/orgs/:orgId/spec-projects/:projectId/releases…`, `…/release-policy` and
  `/api/v1/orgs/:orgId/spec-releases/:releaseId…`) answers 403 `feature_disabled`: nothing can be planned, frozen, read,
  compared, downloaded or deleted, and `read_spec_document` of the MCP server refuses its argument `release` (a coding
  agent still reads every document as it is now). **Keeps working**: everything else in Specs, the version history of
  each document included. What frozen releases hold stays held while it is off: `specs.versions.prune` and
  `specs.purge` read the releases' rows, not the switch.
- **Command and back on**: `kill specs.releases` (or `set specs.releases --deny-org <slug>` for one organisation), then
  `set specs.releases --enabled true`; every release comes back as it was. Guide:
  [../specs/releases.md](../specs/releases.md).

### specs.tests

- **When**: the Tests module (TST-1, TST-3, TST-5) misbehaves: test case, test run or bug routes endanger the service
  or the database, case text, results or bugs show up where they should not, the agent files bugs it should not, or
  the module has to be taken away from every organisation at once.
- **What people see**: the project's **Tests** tab is hidden; every test case route (`/api/v1/orgs/:orgId/spec-projects/:projectId/test-cases…`,
  `…/test-criteria` and `/api/v1/orgs/:orgId/test-cases/:caseId…`), every test run route (`…/spec-projects/:projectId/test-runs`,
  `/api/v1/orgs/:orgId/test-runs/:runId…` and `/api/v1/orgs/:orgId/test-executions/:executionId…`) and every bug route
  (`…/spec-projects/:projectId/test-bugs` and `/api/v1/orgs/:orgId/test-bugs/:bugId…`) answers 403
  `feature_disabled`, and so does every test accounts route (`…/spec-projects/:projectId/test-accounts…`, #793), whose
  settings tab is hidden (a test run's turn then carries no test accounts, as no turn runs); the MCP tools `list_test_cases`, `get_test_case` and `file_bug` refuse with `feature_disabled`, Ask
  the agent is not offered `propose_test_cases` and **Create drafts** on a proposed set answers 403 `feature_disabled`;
  a file cannot be attached to a test case or a bug, nor evidence to an execution (a file already there still downloads
  by its link); the requirements page shows no test counts; a work item moved to Done meanwhile does not resolve the
  bugs planned in it (the resolution job skips the organisation; the item's next move to Done resolves them once it
  is on again). **Keeps working**: everything else in Specs, work items included. No test case, run, result or bug is
  deleted, nor a test accounts approval or value.
- **Command and back on**: `kill specs.tests`, then `set specs.tests --enabled true`; the tab, the routes and the
  tools come back at once with every case, run, result and bug as it was. Runbook:
  [../specs/tests.md](../specs/tests.md).

### specs.tests_agent

- **When**: Run with agent (TST-4) misbehaves: the test agent records results it should not, its turns cost too much, a
  test environment is hammered, or the agent's evidence shows something it should not.
- **What people see**: **Run with agent** is hidden on the run page and `POST /api/v1/orgs/:orgId/test-runs/:runId/agent-run`
  answers 403 `feature_disabled`; an agent run that runs stops its current turn within 10 seconds and starts no other
  execution (it ends `stopped` / `feature_disabled`, the executions it did not reach stay Untested), and the test
  agent's `record_test_result` and `file_bug` refuse with `forbidden`. **Keeps working**: the results the agent
  recorded and their evidence, Stop, the agent run's progress, and the whole Tests module (`specs.tests`). The agent does not go
  through [programs without source](#specslost_programs) either: a session that runs ends the same way, and people can still
  write down what they see.
- **Command and back on**: `kill specs.tests_agent`, then `set specs.tests_agent --enabled true`; **Run with agent**
  comes back, and a person starts the executions that stayed Untested again. Runbook:
  [../specs/tests.md](../specs/tests.md).

### specs.security_findings

- **When**: the agent reports what is no weakness again and again, or somebody sees a finding who should not (then also
  take them off its list, and look at `specs.finding.viewed` in the organisation's audit log).
- **What people see**: the Specs agent has no `report_security_finding` tool and is not told of it (a call answers
  `feature_disabled` and says to describe the weakness nowhere). A turn that runs keeps its instructions until it ends.
  **Keeps working**: the findings reported before, for the people on their lists, and the project settings' **Security
  contacts**.
- **Command and back on**: `kill specs.security_findings`, then `set specs.security_findings --enabled true`; the next
  answer has the tool again. While it is off, a weakness the agent comes across may end up in its answer, so keep it
  short. Guide: [../specs/security-findings.md](../specs/security-findings.md).

### specs.integration_sheets

- **When**: the sheets of outside systems (DSI-3) misbehave: the Design page or a component's page does not load because
  of them, their list is slow or loads the database, or a sheet shows text it should not.
- **What people see**: the Design page has no **Integrations** list, and the page of a sheet says that no document defines
  the name. **Keeps working**: the `integration` blocks and their cards in the documents, components and data models with
  their list and pages, links to a sheet that documents hold, exports and imports. No sheet is deleted: the service keeps
  storing them, so the list is complete once it is back. The skills still speak of sheets: a sheet the agent proposes is an
  ordinary design document.
- **Command and back on**: `kill specs.integration_sheets`, then `set specs.integration_sheets --enabled true`; a page
  shows the change when it is loaded again. Guide: [../specs/design-documents.md](../specs/design-documents.md#integrations).

### specs.past_versions

- **When**: taking over the history a document had before Nexgile (JSY-5) misbehaves: wrong or foreign entries are taken
  over, reading files costs too much, or a list of versions loads a customer's SharePoint or Confluence.
- **What people see**: the buttons to take history over are gone in a document's History tab and on the project's History
  page; a request answers 403 `feature_disabled`, and a job that waits to read a file ends `feature_disabled`.
  **Keeps working**: entries taken over stay readable in the History tab and in a release's download, an Admin can still
  remove them, and a file that proves one still cannot be deleted. Nothing is deleted.
- **Command and back on**: `kill specs.past_versions`, then `set specs.past_versions --enabled true`. What waited to be
  checked is there again. Guide: [../specs/past-versions.md](../specs/past-versions.md).

### specs.demands

- **When**: lists of demands (SCP-1) misbehave: reading a source loads the database, a new version of a source drops or
  changes the wrong demands, filling in Excel files loads the API, or somebody sees the text of a file they may not open
  (then also tell the security contact).
- **What stops**: nobody makes, renames or deletes a list, starts a new version of its source, reads a section, accepts,
  declines, adds or answers a demand, or links a requirement to one (403 `feature_disabled`). The tab Demands is not shown.
  The agent has none of `read_demand_section`, `propose_demands`, `list_demands` and `propose_demand_links` and is not told of
  them.
- **What stays**: every list, demand and answer can be read and exported at its address. Nothing that was found or decided is
  lost, and a source that was read halfway goes on at the next section once the switch is back. A demand still opens again
  when the requirement it rests on is deleted, and comes back with it.
- **Command and back on**: `kill specs.demands`, then `set specs.demands --enabled true`; a page shows the change when it is
  loaded again. Guide: [../specs/demands.md](../specs/demands.md).

### specs.contract_scope

- **When**: what a contract says and what is delivered (SCP-2) misbehaves: how far a clause is, or what stands outside the contract,
  is wrong or loads the database, or a project's home is slow. When somebody reads a list or a file that is for named people
  only, no switch helps: tell the security contact at once.
- **What stops**: nobody says who can open a list of demands, makes one for named people, says what a clause delivers, how
  it is accepted, whether a penalty stands on it or that the customer accepted it, and nobody marks what stands outside the
  contract (403 `feature_disabled`). No clause stands under **Waits for you** or **Needs attention** on its owner's home.
- **What stays**: **a list for named people and its files stay closed to everybody else**; the database keeps to it, whatever a switch
  says. Clauses, how far they are, what stands outside the contract and its marks can be read. Lists of demands work as before;
  the day a demand is due is part of every list, so the day of a clause can still be changed.
- **Command and back on**: `kill specs.contract_scope`, then `set specs.contract_scope --enabled true`; a page shows the change when it
  is loaded again. Guide: [../specs/demands.md](../specs/demands.md#contracts).

### specs.controls

- **When**: the controls of a regulation (SCP-7) misbehave: a control shows a state its requirements, tests and proofs do not
  give, working the states out loads the database, people get many notices about controls that went back, or somebody sees a
  project or a proof they may not open (then also tell the security contact).
- **What stops**: nobody adds, renews or deletes a proof or uploads its file, says that a changed control still holds, makes or
  deletes a list of the organisation, or begins or stops using one (403 `feature_disabled`). A release that is frozen meanwhile holds no controls, for good. The job
  `specs.controls.follow` looks at no list, so nobody is told. The list of demands works as for a tender: "met" and the other
  states can be typed again.
- **What stays**: every list, state, requirement and proof can be read, and the controls of a release that was frozen before,
  with their files for an auditor. A state that was typed meanwhile does not count once
  the switch is back. The first look after that tells about everything that went back meanwhile, one notice for a person and a
  list. While `specs.demands` is off, this is off too.
- **Command and back on**: `kill specs.controls` (or `set specs.controls --deny-org <slug>` for one organisation), then
  `set specs.controls --enabled true`; a page shows the change when it is loaded again. Guide:
  [../specs/controls.md](../specs/controls.md).

### specs.change_requests

- **When**: change requests (SCP-3) misbehave: people cannot reopen a phase they must reopen, the effect of a request loads the
  database or is wrong, or a decision is counted wrongly.
- **What stops**: nobody writes, changes, sends, takes back, decides, copies or deletes a request or changes the settings (403
  `feature_disabled`). The tab Changes is not shown. **Reopening an approved phase and accepting a suggestion on an
  approved document need no request**, also in projects that ask for one: switch it off when that check itself stands in the
  way, and tell those projects' Owners.
- **What stays**: every request, its effect and its decisions can be read and exported at their address. An accepted request whose
  phases are approved again is marked as done all the same.
- **Command and back on**: `kill specs.change_requests` (or `set specs.change_requests --deny-org <slug>` for one organisation),
  then `set specs.change_requests --enabled true`; requests that wait can be decided again. Guide:
  [../specs/change-requests.md](../specs/change-requests.md).

### specs.parity

- **When**: parity plans (RPL-1) misbehave: comparing the two sides loads the database, items or decisions are wrong after a
  document was edited, the agent proposes nonsense or too much, or somebody sees words of a project they may not read (then
  also tell the security contact).
- **What stops**: nobody starts, changes or deletes a plan, pairs features or rules, answers a proposal, decides, agrees to a
  drop, names a proof or takes a change back (403 `feature_disabled`), and the page offers none of it. The link on the
  Features page is gone. The agent has neither `read_parity_folder` nor `propose_parity` and is not told of them.
- **What stays**: plans can be read and exported, and the agent's `list_parity` goes on reading. Reading still brings a plan's
  items up to date with the documents. Nothing that was proposed or decided is lost, and a run of the agent goes on where it
  stopped once the switch is back.
- **Command and back on**: `kill specs.parity`, then `set specs.parity --enabled true`; a page shows the change when it is
  loaded again. Guide: [../specs/parity.md](../specs/parity.md).

### specs.cutover

- **When**: the plans for a switch-over (RPL-5) misbehave: times are wrong, a run shows people different states, or a button
  writes what it should not.
- **What stops**: nobody makes, changes or deletes a plan, starts a rehearsal or a run, or presses a button in one (403
  `feature_disabled`); the agent proposes no plan. **A run that is going on waits where it stands**, so tell its team first: they go on
  with the printed plan.
- **What stays**: plans, runs and records can be read, printed and downloaded. Parity plans and transition steps have their own
  switches.
- **Command and back on**: `kill specs.cutover`, then `set specs.cutover --enabled true`; a page shows the change when it is
  loaded again, a run's page within seconds. Guide: [../specs/switch-over.md](../specs/switch-over.md).

### specs.parity_runs

- **When**: the compared results of an old and a new system (RPL-6) misbehave: an upload loads the database or the service, differences are
  sorted under the wrong reason, or a file with personal data got in (then also delete that run, and read the last point).
- **What stops**: nobody uploads or deletes a run, decides on a kind of difference, or changes an expected difference or the goal
  (403 `feature_disabled`, also for a script with a token), and the agent loses `propose_difference_reasons`.
- **What stays**: the page can be read, the job that deletes rows after 90 days runs on, and parity plans have their own switch
  (`specs.parity`).
- **Command and back on**: `kill specs.parity_runs`, then `set specs.parity_runs --enabled true`; a page shows the change when
  it is loaded again. A script has to send the days it missed. A run can only be deleted while the switch is on. Guide:
  [../specs/parallel-runs.md](../specs/parallel-runs.md).

### specs.closing

- **When**: closing an old system (RPL-9) misbehaves: a change fails or loads the service, or its reminders go to the wrong people or come too often.
- **What stops**: nobody starts or changes a list, gives a proof or closes a system (403 `feature_disabled`), the agent loses `propose_closing`,
  and no reminder of a later date is sent.
- **What stays**: the lists can be read. A project that was closed **stays read-only**, and an owner or admin can still open it again:
  `POST …/parity/<plan>/closing/reopen` works while the switch is off.
- **Command and back on**: `kill specs.closing`, then `set specs.closing --enabled true`; a page shows the change when it is loaded again. The first
  run of the job `specs.closing.due` (every six hours) sends the reminders that waited. Guide:
  [../specs/close-old-system.md](../specs/close-old-system.md).

### specs.product_merge

- **When**: bringing products together (RPL-8) misbehaves: a change fails or loads the service, or features are made wrongly in a target.
- **What stops**: nobody starts, changes or deletes a merge, chooses for a row or makes the target's features (403 `feature_disabled`), and the
  agent loses `propose_merge`.
- **What stays**: the rows, the choices and the proposed tree can be read. Features that were made stay in the target, and the lists of the old
  products are ordinary parity plans, which `specs.parity` stops. While `specs.parity` is off, no merge is started and no features are made.
- **Command and back on**: `kill specs.product_merge`, then `set specs.product_merge --enabled true`; a page shows the change when it is loaded again.
  Guide: [../specs/merge-products.md](../specs/merge-products.md).

### specs.folders

- **When**: the folders of a specification (DOC-7) misbehave: a move loses the order or takes long, a structure makes wrong specs, or the
  contents of a project do not open.
- **What stops**: nobody makes, renames, moves or deletes a folder, puts a spec into one or applies a structure (403 `feature_disabled`). The Specs
  tab lists the specs as it did without folders. The agent is told nothing of folders: `read_spec_index` and `propose_structure` are not in its
  list, a new document it proposes goes into none, and **Create** on a structure proposed before answers 403.
- **What stays**: the folders and the order are kept. The contents can be read by their address, downloads and exports keep the order, and every
  spec opens, is written and approved as always, since a folder decides nothing about it.
- **Command and back on**: `kill specs.folders`, then `set specs.folders --enabled true`; a page shows the change when it is loaded again.
  Guide: [../specs/spec-folders.md](../specs/spec-folders.md).

### specs.places

- **When**: the page that says where each feature is live (RPL-7) misbehaves: an action changes cells nobody chose, an undo puts
  the wrong states back, or a name of a place is shown to somebody who should not see it. For names in an export or on the page the
  switch is not enough: roll back, because reading goes on.
- **What stops**: nobody adds, renames, groups or deletes a place, sets or takes back a state, or answers what a transition step
  proposes (403 `feature_disabled`), and no transition step can name places. The links to the page and **Show for…** on a feature are hidden.
- **What stays**: the page can be read and exported by its address, and the search, the agent and other clients still answer for a
  place (`list_live_features`). Transition steps keep the places they have.
- **Command and back on**: `kill specs.places`, then `set specs.places --enabled true`; a page shows the change when it is loaded
  again. Guide: [../specs/places.md](../specs/places.md).

### specs.transition

- **When**: the transition steps of parity plans (RPL-3) misbehave: the table is wrong or slow, or a date moves steps it
  should not.
- **What stops**: nobody adds, changes or deletes a step or a kind of record, and no spec is made from a step (403
  `feature_disabled`); the page offers none of it.
- **What stays**: the table can be read and printed, and the agent's `list_parity` goes on naming the steps. Parity plans have
  their own switch (`specs.parity`).
- **Command and back on**: `kill specs.transition`, then `set specs.transition --enabled true`; a page shows the change when it
  is loaded again. Guide: [../specs/transition.md](../specs/transition.md).

### specs.repository_templates

- **When**: new repositories from templates (SCP-9) misbehave: the page a person is sent to is wrong, the checks of a name
  load the Git host or use up its rate limit, or repositories are connected to the wrong project.
- **What stops**: nobody changes the organisation's templates or the rule for names, starts a repository from a template or
  connects one that was started (403 `feature_disabled`). The Git settings and the project's settings hide the parts, and
  the agent is not offered `list_repository_templates`.
- **What stays**: the templates, the rule and the repositories already connected. A repository somebody made meanwhile can
  be connected with **Connect a repository**. Deleting a template and giving up a started repository still work.
- **Command and back on**: `kill specs.repository_templates`, then `set specs.repository_templates --enabled true`.
  Runbook: [../specs/repository-templates.md](../specs/repository-templates.md).

### specs.terms

- **When**: a project's terms (DSI-4) misbehave: documents fill with wrong hints, the checks or the term routes load the
  service or the database, a term's text shows up where it should not, or the agent writes with words it should not.
- **What people see**: **Project settings > Terms** still shows the list and says that terms are turned off; adding,
  changing and deleting a term answer 403 `feature_disabled`. Documents have no hint for a term, the reading view no
  underlined terms, agent jobs and chats get no terms, the MCP tools `list_terms` and `propose_terms` are not listed and
  answer `feature_disabled`, a search of the code no longer looks for a term's name in the code (LNG-4), and an export
  writes no `glossary.md` (one it wrote before stays in the repository).
  **Keeps working**: every other check, suggestions already made, and documents' own Terminology sections. No term is
  deleted.
- **Command and back on**: `kill specs.terms`, then `set specs.terms --enabled true`. An open document reads the list
  again within 30 seconds of the next change. Runbook: [../specs/terms.md](../specs/terms.md).

### specs.trackers

- **When**: reading tickets from customers' Jira (JSY-1) or Azure DevOps Boards (JSY-4) misbehaves: it loads a customer's tracker
  or our database, copies tickets it should not, or fills the queue with jobs.
- **What stops**: nobody chooses, changes, pauses or reads a project of either (403 `feature_disabled`), no reading starts on its
  schedule, and an open one asks again every 10 minutes whether it may go on. **Project settings > Tickets** is gone. Repositories on
  Azure DevOps are not touched.
- **What stays**: the copied tickets, the last readings and the connection. A project can still be removed over the API,
  and a connection can still be paused and removed on the Connections page. `specs.knowledge_connections` stops the
  calls to Jira and Azure DevOps Boards too, and those to SharePoint and Confluence.
- **Command and back on**: `kill specs.trackers`, then `set specs.trackers --enabled true`. Readings go on where they were,
  within 10 minutes. Guides: [../specs/jira.md](../specs/jira.md), [../specs/azure-boards.md](../specs/azure-boards.md).

### specs.figma_frames

- **When**: reading frames from customers' Figma (DSI-5) misbehaves: it uses up what Figma answers to an account, marks
  requirements that show nothing new, or loads the database.
- **What stops**: Figma is not asked, no picture is fetched, and its messages change nothing. No file is added to a project or
  asked for by hand, and no frame becomes a source (403 `feature_disabled`). The tool `read_frames` is not listed.
- **What people see**: the frames that were read, with their pictures. None is shown as changed or gone, and none stands among the
  sources to check. **Project settings > Figma** says that reading is turned off. **Add source** has no frame.
- **What stays**: the files, frames and pictures, and every other kind of source. A file can still be taken off a project, and
  a connection to Figma can still be paused and removed.
- **Command and back on**: `kill specs.figma_frames`, then `set specs.figma_frames --enabled true`. Files that were due meanwhile are
  asked for within a minute, and what changed is shown then. Guide: [../specs/figma-frames.md](../specs/figma-frames.md).

### specs.connected_systems

- **When**: asking customers' own systems over MCP ([../specs/other-systems.md](../specs/other-systems.md)) misbehaves: an agent asks one too
  often, what it is told there leads it astray, or a fault in the calls to addresses that customers enter is suspected.
- **What stops**: no agent asks such a system, and the tool `read_connected_system` is not listed. No system is connected, checked, resumed,
  given another credential or switched on for a project, and nobody can sign in at one (403 `feature_disabled`).
- **What people see**: **Settings > Connections** says that these systems are turned off for now, and the kind is gone from **Connect**. The
  Knowledge page of a project and the start of a new spec do not offer them.
- **What stays**: the connections, their tools, and which projects may ask there. A connection can be paused and removed, and a system can be
  switched off for a project. People stay signed in there and can sign out. Files, copied sources and every other kind of connection are not touched.
- **Command and back on**: `kill specs.connected_systems` (or `set specs.connected_systems --deny-org <slug>` for one organisation), then
  `set specs.connected_systems --enabled true`. Agents ask there again with the next question.

### specs.outside_actions

A switch that is off by default. The owner decided on 1 January 2027: for two weeks it is on for our own organisation only
([how it is opened, and what to look at after the two weeks](../specs/outside-actions-decision.md#how-it-is-opened)).

- **When**: the list of what to do in other systems ([../specs/outside-actions.md](../specs/outside-actions.md)) misbehaves: something arrives there that nobody
  saw, or twice, an account of a person is suspected to be misused, or the agent that makes the lists costs more than it should.
- **What stops**: at once, nothing is written in another system, also when somebody said yes a second before, and nothing is put back there. No agent looks
  (no job of the kind `outside_actions` starts), the page, its routes (403 `feature_disabled`) and the tool `look_what_follows` are gone. One call that
  is under way at that second ends; whether it was done is looked for when the switch is on again.
- **What people see**: the page **Actions in other systems**, its entry in the menu and the buttons beside a meeting, on a run and on a decided point are gone. What
  was written over there stays, and so does an answer to a message in Feedback.
- **What stays**: the lists, what an organisation allows, and people's accounts. An entry that somebody said yes to waits again for a yes after 15 minutes.
- **Is it done?** `specs.outside_actions.approved`, `.done`, `.not_done` and `.taken_back` in the audit log say who, which kind and which connection, never the words.
- **Command and back on**: `kill specs.outside_actions` (or `set specs.outside_actions --remove-allow-org <slug>` for one organisation), then
  `set specs.outside_actions --enabled true --allow-org <slug>`.

### specs.several_answers

- **When**: **Ask several** ([../specs/ask-the-agent.md](../specs/ask-the-agent.md#ask-several)) misbehaves: questions cost more than was named before, they pile up in front
  of other agent work, or a model provider limits us because three models are asked at once.
- **What stops**: nobody is offered it, sending such a question and asking one again answer 403 `feature_disabled`, and one that is at work ends within 30 seconds. What was
  answered until then is kept, and nothing more is paid for.
- **What people see**: the button **Ask several** is gone. **Ask** works as before.
- **What stays**: the questions that were answered, with the page of each.
- **Command and back on**: `kill specs.several_answers` (or `set specs.several_answers --deny-org <slug>` for one organisation), then
  `set specs.several_answers --enabled true`.

### specs.publishing

- **When**: publishing approved specs to customers' Confluence or SharePoint (SRC-17) misbehaves: it writes pages it should not,
  writes too often, publishes something that was not approved, or loads the service.
- **What stops**: nothing is written there, no place to publish to is added, checked or given another credential, and no project
  or spec is set to publish (403 `feature_disabled`).
- **What people see**: a spec's page still says where it is published and in which version, and that publishing is turned off.
- **What stays**: the pages that are there; people read them on. An Owner or Admin can still remove a place, an Admin of a project
  can still stop publishing a spec on its page, and approvals are remembered. The project settings page is hidden meanwhile.
- **Command and back on**: `kill specs.publishing`, then `set specs.publishing --enabled true`. What was approved meanwhile is
  published within a minute. Guide: [../specs/publishing.md](../specs/publishing.md).

### specs.test_case_import

- **When**: the import of test cases (DBR-7) misbehaves: files load a machine, cases come out wrong, or an import stores what it must not.
- **What stops**: no file is read or imported, and the tools a project imported from are not listed (`specs.testCases.import` and
  `specs.testCases.importTools` answer 403 `feature_disabled`).
- **What people see**: **Import** is gone from the list of test cases. An import dialog that is open says that it is turned off.
- **What stays**: the imported cases with their old keys, folders and links, and the list's search by the old key. An import that went wrong is not
  taken back by the switch: its cases are drafts, and an Admin deletes them on the list.
- **Command and back on**: `kill specs.test_case_import`, then `set specs.test_case_import --enabled true`. The same file again updates
  what is there. Guide: [../specs/tests.md](../specs/tests.md#cases-from-another-tool).

### specs.test_case_rules

- **When**: the links between test cases and rules (DBR-7) misbehave: the agent proposes nonsense in great numbers, or the page or the
  search for rules loads the database.
- **What stops**: no link is proposed, decided, made, taken away or listed (every `specs.testCaseRules` route answers 403
  `feature_disabled`). The tool `propose_test_links` is not listed, and `get_test_case` names no rules. The agent drafts no cases for the
  rules of a feature, and the **Rules** tab of a feature says nothing of tests (RUL-8).
- **What people see**: the tab **Rules** and the section on a case's page are gone. An open page says that it is turned off.
- **What stays**: the links. Accepted ones still count in what a change touches, in features and in controls, so that no
  control loses its proof. Proposals wait.
- **Command and back on**: `kill specs.test_case_rules`, then `set specs.test_case_rules --enabled true`. Guide:
  [../specs/tests.md](../specs/tests.md#cases-and-rules).

### specs.one_page_summaries

- **When**: the one-page summaries for people who decide (PGE-7) misbehave: the agent writes pages that say wrong things in great number, or the
  comparison with their sources is slow.
- **What stops**: none is made or brought up to date (`propose_summary` is not listed, and **Create** on a card of one answers 403
  `feature_disabled`), nobody says that one is right, and no alert says that its sources changed.
- **What people see**: the summaries that are there, as ordinary pages without their bar. **One-page summary** is gone from the menus.
- **What stays**: every page, what it rests on, and who said that it is right.
- **Command and back on**: `kill specs.one_page_summaries`, then `set specs.one_page_summaries --enabled true`. Guide:
  [../specs/one-page-summary.md](../specs/one-page-summary.md).

### specs.drawings

- **When**: clickable designs and slides (KNW-5) misbehave: they are made in great numbers, or the page of one harms who opens it.
- **What stops**: none is made, changed, kept, renamed or deleted, and nobody comments on one (every such route answers 403
  `feature_disabled`). The agent's tools `propose_drawing` and `read_drawing` are not listed, and **Make a clickable design** and
  **Make slides** are gone from the menu of a document.
- **What people see**: the drawings that are there still open and can be pressed through, with the versions and comments they have. To
  keep the page of one from opening too, somebody of its project deletes it before the switch, or restores an earlier version.
- **What stays**: every drawing. What the agent drafted and nobody kept is still deleted after 7 days.
- **Command and back on**: `kill specs.drawings`, then `set specs.drawings --enabled true`. Guide:
  [../specs/clickable-designs.md](../specs/clickable-designs.md).

### specs.test_data

- **When**: test data (OLD-8) misbehaves: sets are made in great numbers, personal data comes through where it was made harmless, or the
  reading of uploaded files loads the service.
- **What stops**: no set is made, changed, kept or used by a test case (every such route answers 403 `feature_disabled`). An upload that
  waits for its check fails, and its files are deleted. The agent's tool `propose_test_data` is not listed.
- **What people see**: the page **Test data** says that it is turned off. What is there can still be read, downloaded and deleted.
- **What stays**: every kept set and the link to its test case. What is over is still deleted: real data on its last day, drafts after
  7 days, uploads after one day.
- **Command and back on**: `kill specs.test_data`, then `set specs.test_data --enabled true`. Guide:
  [../specs/test-data.md](../specs/test-data.md).

### specs.published_edits

- **When**: bringing back what people change in published pages of Confluence (SRC-18) misbehaves: it suggests what nobody changed, floods
  documents with suggestions or comments, holds publications back for no reason, or reads the customer's Confluence too often.
- **What stops**: nobody looks for changes there, and no spec waits for a decision. **The next publication writes over what people
  changed there**, as it did before SRC-18. The history of the page in Confluence keeps it. Publishing itself goes on.
- **What people see**: a spec that waited for a decision is published when the last change is decided, or its 14 days are over.
- **What stays**: the suggestions and comments that were made. People decide them like any others.
- **Command and back on**: `kill specs.published_edits`, then `set specs.published_edits --enabled true`. Changes that were not
  written over meanwhile are found within a day. Guide: [../specs/publishing.md](../specs/publishing.md#when-somebody-edits-a-page-in-confluence).

### specs.config_tables

- **When**: configuration tables (DBR-2), lists of feature flags (DBR-5) or plans of batch jobs (DBR-6; they have a switch of
  their own too, `specs.job_plans`) misbehave: an import marks rules that nothing changed for, a file that is read
  loads a machine, or a table holds what it must not.
- **What stops**: no table is listed, shown, imported or removed, and no code is searched for tables that look like settings (every
  `specs.configTables` route answers 403 `feature_disabled`). No cell becomes a source. The tool `read_config_tables` is
  not listed.
- **What people see**: the page **Configuration tables** says that it is turned off. A source that names a cell stays, with the
  value it rests on and its day; none is shown as changed, and none stands among the sources to check.
- **What stays**: the tables, their rows and the sources. To take a table's rows out of the database, turn it on and remove
  the table.
- **Command and back on**: `kill specs.config_tables`, then `set specs.config_tables --enabled true`. Changes that were
  known before are shown again at once. Guides: [../specs/config-tables.md](../specs/config-tables.md),
  [../specs/feature-flags.md](../specs/feature-flags.md).

### specs.unused_code

- **When**: the search for code that is probably never used (DBR-8) misbehaves: a run leaves out code that is used, a list that
  is read loads a machine, or a look loads the projects' agent machines.
- **What stops**: nobody looks for such code, and no list of calls is shown, imported or removed (every `specs.unusedCode` route
  answers 403 `feature_disabled`). The agent is told nothing of it.
- **What people see**: the page **Code that is probably never used** says that it is turned off. A recovery run that is planned from now on takes the
  files that it would leave out. A run that was planned before keeps its plan.
- **What stays**: the lists, the last look at each repository and what people put back.
- **Command and back on**: `kill specs.unused_code`, then `set specs.unused_code --enabled true`. Guide:
  [../specs/unused-code.md](../specs/unused-code.md).

### specs.job_plans

- **When**: plans of batch jobs (DBR-6) misbehave: an export is read wrongly, a map gets suggestions that nobody understands, the
  measurements get times that no plan has, or a large plan loads a machine.
- **What stops**: no plan is looked through or imported, and the order of its jobs, the plan beside the code, the map and the
  handing over of times answer 403 `feature_disabled`. The tool `read_config_tables` shows a plan as the rows of any other table.
  Other configuration tables work as before.
- **What people see**: the page of a plan says that plans are turned off for now, and shows its rows. **Import a plan of batch jobs** is
  not offered.
- **What stays**: the plans, the maps with their suggestions, and the measurements that were handed over. A plan can still be taken
  off the project.
- **Command and back on**: `kill specs.job_plans`, then `set specs.job_plans --enabled true`. Nothing was lost meanwhile. Guide:
  [../specs/batch-jobs.md](../specs/batch-jobs.md).

### specs.lost_programs

- **When**: programs without source (DBR-10) misbehave: the agent's browser goes where it must not, a session costs too much, or
  a program holds what it must not.
- **What stops**: nothing is added, changed, accepted, tried or uploaded, no document is written, and the agent does not start (the
  routes answer 403 `feature_disabled`). A session that runs ends within 10 seconds, `stopped` / `feature_disabled`, and its tools
  refuse. To stop only the agent, here and in test runs, use `specs.tests_agent`.
- **What people see**: the page **Programs without source** says that it is turned off for now, and shows what is there without the
  buttons to change it.
- **What stays**: the programs, their screens, pictures and tries, and the documents with their rules (`observed`). People can
  still read them, and delete a program, a screen, a try or a note.
- **Command and back on**: `kill specs.lost_programs`, then `set specs.lost_programs --enabled true`. A session that was ended is
  started again by a person. Guide: [../specs/lost-programs.md](../specs/lost-programs.md).

### specs.tracker_sync

- **When**: work items that follow their tickets in Jira (JSY-2) or Azure DevOps (JSY-4) get wrong values, or applying tickets loads the
  database. What is said of Jira here and in the next two counts for Azure DevOps too.
- **What stops**: no ticket changes a work item any more, whether Jira tells it or Nexgile asks, and no webhook is made in a Jira.
  Messages of webhooks are still answered and change nothing. A Jira project can be told not to set fields any more, and
  nothing else about it can be changed (403 `feature_disabled`).
- **What people see**: the settings of a Jira project say that it is turned off. The fields that Jira sets stay read-only in work
  items, so that nothing is typed that Jira would replace later.
- **What stays**: reading tickets (`specs.trackers`), the import, and what tickets changed before.
- **Command and back on**: `kill specs.tracker_sync`, then `set specs.tracker_sync --enabled true`. Each work item gets the values
  its ticket has then, once, with the next change or question of its project. Runbook:
  [specs-trackers.md](specs-trackers.md). Guide: [../specs/jira.md](../specs/jira.md#work-items-that-follow-their-tickets).

### specs.tracker_sending

- **When**: changes that Nexgile sends to Jira (JSY-2) are wrong, go round in circles, or are too many for somebody's Jira.
- **What stops**: from the next call on, nothing is changed in any Jira, whichever organisation it belongs to. No ticket is made
  of a work item, and the sending of a project cannot be started (403 `feature_disabled`). An Owner or Admin can still stop it
  and delete the token that may write.
- **What people see**: the settings of a Jira project say that sending is turned off and go on listing what waits. The page of a
  work item says that nothing is sent at the moment; it has no **Try again** and no **Make a ticket**.
- **What stays**: what Jira says is applied to work items as before (`specs.tracker_sync`), new tickets become work items where a
  project's rule says so, and tickets are read (`specs.trackers`). Turning `specs.tracker_sync` off stops the sending too.
- **Command and back on**: `kill specs.tracker_sending`, then `set specs.tracker_sending --enabled true`. Within a minute each ticket
  gets the values that its work item has by then, once. What was changed in Jira meanwhile in a field that Nexgile sets is put
  right, with a comment on the ticket: say so to the organisation when it was off for long. Runbook:
  [specs-trackers.md](specs-trackers.md#changes-that-are-not-sent). Guide: [../specs/jira.md](../specs/jira.md#changes-that-go-to-jira).

### specs.tracker_comments

- **When**: comments or attached files of tickets copied from Jira (JSY-3) are read that should not be, or reading them is too
  much for somebody's Jira or for the database.
- **What stops**: from the next page on, no run asks Jira for comments. Those that were read are not shown to anybody: the tool
  `read_tracker_item` is not listed and answers `feature_disabled`, and so does `read_ticket_file`. No ticket or comment can be
  named as a new source.
- **What people see**: the card of a Jira project has no **Comments**, and **Details** says that comments are not read at the
  moment. **Add source** has no **A ticket in Jira**. Sources that name one keep their words and their link, without a word on what
  became of them.
- **What stays**: the tickets with their texts, `list_tracker_items` and the import, and files that are in Knowledge already.
  Comments that were read before stay in the database. To delete them for one project: **Comments**, **No comments**, while the
  switch is on.
- **Command and back on**: `kill specs.tracker_comments`, then `set specs.tracker_comments --enabled true`. The next run of each
  project then reads every ticket again with its comments. Guide: [../specs/jira.md](../specs/jira.md#comments-and-attached-files).

### specs.agent_tracker_items

- **When**: importing tickets with the agent (JSY-1) misbehaves: the Specs tool `list_tracker_items` loads the database
  (it counts every ticket of a project of Jira or Azure DevOps in each call), or lists tickets or numbers that are wrong.
- **What people see**: no client lists `list_tracker_items`, `read_tracker_item` or `read_ticket_file`; a call of the first answers `feature_disabled`, which tells the agent to
  import from an attached export instead. **Project settings > Tickets** has no **Import with the agent**.
- **What stays**: reading tickets (`specs.trackers`), the copied tickets, what they become
  (**What the tickets become**), work items that were imported, and the import from a file.
- **Command and back on**: `kill specs.agent_tracker_items`, then `set specs.agent_tracker_items --enabled true`. Nothing is
  stored, so nothing is lost meanwhile. Guide: [../specs/jira.md](../specs/jira.md).

### specs.quality_targets

- **When**: quality targets (SCP-5) misbehave: **Choose quality targets** breaks or damages a document, the Checks tab
  fills with wrong lines about targets without a proof, or an organisation's own entries show up where they should not.
- **What people see**: the toolbar of a spec's requirements and of a product document has no **Choose quality targets**;
  the page **Quality targets** of the organisation still shows its entries and says that they are turned off, and
  changing one answers 403 `feature_disabled`. The Checks tab lists no target without a proof, and the approval window
  says nothing about targets. The MCP tools `list_quality_questions` and `suggest_quality_targets` are not listed and
  answer `feature_disabled`. **Keeps working**: every other check, targets already in documents (they are ordinary
  acceptance criteria with a note), their test cases, and suggestions already made. No entry is deleted.
- **Command and back on**: `kill specs.quality_targets`, then `set specs.quality_targets --enabled true`. An open
  document reads it again within 30 seconds of the next change. Guide: [../specs/quality-targets.md](../specs/quality-targets.md).

### specs.two_ways

- **When**: the check for days and amounts that can be two (#2547) misbehaves: **Checks** calls values ambiguous that are clear to
  everybody, or a document is slow to check because of it.
- **What people see**: **Checks** lists no day and no amount that can be read in two ways, a requirement says nothing of a source whose
  passage can be, and neither `read_spec_document`, `read_knowledge_file` nor the brief of a work item tells an agent to ask. An agent that
  drafts writes such a value as it finds it, or chooses. **Keeps working**: every other check, and the suggestions made with its buttons, which are ordinary ones. What people said of a source ("3 April 2027 is meant") is kept,
  and nobody can say it meanwhile (403 `feature_disabled`).
- **Command and back on**: `kill specs.two_ways`, then `set specs.two_ways --enabled true`. An open document reads it again with its next
  change. Guide: [../specs/checks.md](../specs/checks.md#days-and-amounts-that-can-be-two).

### specs.missing_topics

- **When**: the check for missing topics (SCP-12) misbehaves: the page **Topics** of a project fails or is slow, the agent
  records findings that make no sense, or the Approve dialog names topics that nobody checked.
- **What people see**: no project has the tab **Topics**, and its address answers that topics are turned off for now, above
  what was found before. The organisation's page **Topics to check** still shows its own topics; adding, changing and
  deleting one answers 403 `feature_disabled`, as does every change on the page of a project. The Approve dialog of
  requirements says nothing about topics. The MCP tools `list_topics` and `record_topics` are not listed and answer
  `feature_disabled`, so the built-in skill **Missing topics** gives its table in the chat instead. **Keeps working**:
  everything else, open points and suggestions made from a missing topic too. Findings, reasons and own topics are kept.
- **Command and back on**: `kill specs.missing_topics`, then `set specs.missing_topics --enabled true`. An open page reads
  it again within 30 seconds of the next change. Guide: [../specs/missing-topics.md](../specs/missing-topics.md).

### specs.scope

- **When**: the Scope board (SCP-11) misbehaves: the tab **Scope** fails or is slow, the proposed cut is wrong, or task lines
  get no work item although their requirements are wanted.
- **What people see**: no project has the tab **Scope**, no requirement has its mark, and a planned release has no
  **Scope** button. The board's address still shows what was decided and says that it is turned off; every change answers 403
  `feature_disabled`. "Not now" keeps nothing out any more: **Create work items** makes an item of every new line, the
  checks list criteria that no task covers for all requirements, and `read_spec_document` has no note about them.
  **Keeps working**: everything else. What was decided is kept, follows its requirement while the text changes, and is
  recorded when a release is frozen.
- **Command and back on**: `kill specs.scope`, then `set specs.scope --enabled true`. Look first which items were made
  meanwhile for requirements that are "not now": they stay. An open page reads the switch again within 30 seconds of the
  next change. Guide: [../specs/scope.md](../specs/scope.md).

### specs.goals

- **When**: the goals of a project (SCP-14) misbehave: storing a product document is slow or fails because of them, requirements
  are listed as **To decide** although their goal is as it was, or the page **Goals** fails.
- **What people see**: the page **Product** has no link to the goals, no requirement has a mark with its goals, and no product
  document says that a goal changed. The address of the page **Goals** still shows what was decided and says that it is turned
  off; every change answers 403 `feature_disabled`. The MCP tool `propose_goal_links` is not listed, so the built-in skill **Link
  requirements to goals** says that it cannot do it. **Keeps working**: everything else. Dropped requirements stay "not now" on
  the Scope board. The goals and their changes are still read when a document is stored, so that nothing is missing later: when
  storing itself is the trouble, this switch does not help.
- **Command and back on**: `kill specs.goals`, then `set specs.goals --enabled true`. An open page reads it again within 30
  seconds of the next change. Guide: [../specs/goals.md](../specs/goals.md).

### specs.ai_features

- **When**: what Specs offers for features that use AI (DSI-7) misbehaves: imports of test sets load the database, a run is judged
  wrongly and marks a criterion as failed, or documents have findings about AI that are wrong.
- **What people see**: no document has **AI behaviour** in its toolbar, no new spec can start from **Feature that uses AI**, and the
  checks say nothing about it. The page **AI test sets** stays: its test sets, cases and runs can be read, downloaded and deleted, and
  it says that it is turned off. An import, another name and counting a run again answer 403 `feature_disabled`. **Keeps
  working**: everything else. The sections and targets in the documents are text and stay. So do the test cases and results that
  runs recorded: a criterion that is wrongly Failed is corrected by removing the run there, or by a result of a person.
- `specs.tests` turns the test sets off as well, with every page of tests.
- **Command and back on**: `kill specs.ai_features`, then `set specs.ai_features --enabled true`. An open page reads it again
  within 30 seconds of the next change. Guide: [../specs/ai-features.md](../specs/ai-features.md).

### specs.measurements

- **When**: what was measured of today's systems (IMP-8) misbehaves: imports load the database, a second file marks requirements
  that show nothing new, or suggested targets have wrong numbers.
- **What stops**: no file is imported or deleted and no target is suggested (403 `feature_disabled`). The MCP tools
  `list_measurements` and `suggest_measured_targets` are not listed, and the agent is not told of measurements.
- **What people see**: the page **Measurements** by its address with everything that was imported, and that it is turned off;
  **Features** and **Choose quality targets** have no link to it. No requirement is shown as one to check because of new values.
- **What stays**: the imports, and the measurements that requirements have as their source, with the values of then.
- **Command and back on**: `kill specs.measurements`, then `set specs.measurements --enabled true`. What was marked before is
  shown again. Guide: [../specs/measurements.md](../specs/measurements.md).

### specs.feature_retirement

- **When**: retiring features (IMP-11) misbehaves: the job `specs.retirement.due` fails or loads the database, a feature is retired
  that should not be, or its notifications go to the wrong people.
- **What stops**: nobody plans, changes, withdraws or answers a plan, decides about open work or makes the work items (403
  `feature_disabled`), and no feature is retired on its day.
- **What people see**: the plan of a feature as it was, and that this is turned off for now. A feature without a plan has no
  **Retire** button.
- **What stays**: features that are retired **stay retired**: out of the tree, the limit and the agent's picture. Each can still be
  brought back on its page: `POST …/documents/<feature>/retirement/bring-back` works while the switch is off.
- **Command and back on**: `kill specs.feature_retirement`, then `set specs.feature_retirement --enabled true`. The next hourly run of
  the job retires the features whose day came meanwhile. Guide: [../specs/features.md](../specs/features.md#retiring-a-feature).

### specs.platform_upgrades

- **When**: the inventory of SAP and Salesforce projects or their upgrades (IMP-9) misbehave: the job
  `specs.platform_upgrades.read` keeps a Git host or the workers busy, or components are listed or matched wrongly.
- **What stops**: no repository is read and nothing is compared. A job that waits ends, and its inventory and upgrades show as
  failed. Every change answers 403 `feature_disabled`. The MCP tool `check_platform_upgrade` is
  not listed.
- **What people see**: the page **Platform upgrades** by its address with everything that was read and said, and that it is
  turned off; **Features** has no link to it.
- **What stays**: inventories, upgrades and what people said of components.
- **Command and back on**: `kill specs.platform_upgrades`, then `set specs.platform_upgrades --enabled true`. Somebody presses
  **Read again** or **Compare again** afterwards. Guide: [../specs/platform-upgrades.md](../specs/platform-upgrades.md).

### specs.question_sets

- **When**: the questions for each role (SCP-6) misbehave: sets go to the wrong people, reminders come too often, answers are
  compared wrongly, or open points are made from answers that say the same.
- **What people see**: no project has the tab **Questions for people**, and neither an open point nor the page **Topics** offers
  to ask somebody. The link of somebody who is asked says that the questions cannot be answered now, for members and for
  people outside the organisation. The MCP tool `propose_question_sets` answers `feature_disabled`, and every request 403
  `feature_disabled`. Nobody is reminded, and no set is closed. **Keeps working**: everything else, the open points and
  suggestions made from answers too. Guests keep their accesses; the days run on.
- **Command and back on**: `kill specs.question_sets`, then `set specs.question_sets --enabled true`. A set whose last day
  passed meanwhile is closed within the hour: move the last day first where people should still answer. Guide:
  [../specs/question-sets.md](../specs/question-sets.md).
### specs.shared_requirements

- **When**: requirements that several projects use (SGN-6) misbehave: a new version puts wrong words into its suggestions, the
  job that prepares them loads the database, or people of one project read of another what they should not.
- **What stops**: nothing is published, withdrawn or inserted, and no place is answered (403 `feature_disabled`). The job
  `specs.shared_requirement.follow` prepares no suggestion and tells nobody.
- **What people see**: the page **Shared requirements** by its address with everything that is published, and that it is turned
  off; **Features** and the documents have no link to it. No requirement is shown as one to check because of a newer version.
- **What stays**: the text in every project, and where it came from. Suggestions that wait can be accepted or rejected.
- **Command and back on**: `kill specs.shared_requirements`, then `set specs.shared_requirements --enabled true`. Places with an
  older version are shown as ones to check again; suggestions for them come with the next version, or when a person asks for one.
  Guide: [../specs/shared-requirements.md](../specs/shared-requirements.md).

### specs.signatures

- **When**: signatures (SGN-11) misbehave: people can sign without signing in again, a signature shows a wrong name, time or
  meaning, or the sign-in that a signature asks for goes in circles.
- **What stops**: nobody signs, and no approval policy or template can start to ask for signatures (403 `feature_disabled`).
  **A policy that asks for them goes on asking**: until this is on again nothing is approved there, rather than approved
  without the signature. An Owner or Admin of the project can take the setting out of the policy of a spec that cannot wait.
- **What people see**: **Approve** on such a spec answers "This feature is turned off for now."; the setting **Signature** cannot
  be turned on. **Keeps working**: the signatures that were given are on the page, in Word files, PDFs, downloads and
  releases, and can be checked. Withdrawing an approval, sending back and Finish approval go on.
- **Command and back on**: `kill specs.signatures` (or `set specs.signatures --deny-org <slug>` for one organisation), then
  `set specs.signatures --enabled true`. A signature that was begun can be finished until its 15 minutes are over.
  Guide: [../specs/signatures.md](../specs/signatures.md).

### specs.variants

- **When**: the variants of a project's text (SCP-10) misbehave: the text shown for a country lacks rules it should have or
  has wrong values, a file for one variant is wrong, or the checks report marks that are right.
- **What people see**: no project has the settings tab **Variants**, no document has **Show for**, and the toolbar's
  **Variants and values**, **Text for** in the download dialogs and the choices for a variant on the pages of tests are gone.
  A document, a file or a test run for one variant, and a change of the list, answer 403 `feature_disabled`. The checks say
  nothing of the marks. The agent reads documents without `variants`, and `suggest_from_copy` is not listed. **Keeps
  working**: everything else. The marks in the documents, the lists, what test cases are for and the results of runs stay;
  in the text the marks are two lines such as `_Variants: DE_`, which people can read and change.
- **While it is off**, nobody gets the text for one country from the app: whoever needs it reads the common text with its
  marks.
- **Command and back on**: `kill specs.variants`, then `set specs.variants --enabled true`. An open page has it again after a
  reload. Guide: [../specs/variants.md](../specs/variants.md).

### specs.hosted_model

Not a kill switch: the rollout of Nexgile's own model for the Specs agent (ACC-5, ADR 0018), off by default and off for
every organisation until the owner sets its prices. It offers the model only where platform-api also has the
platform's key (`PLATFORM_HOSTED_MODEL_API_KEY`); without the key the flag changes nothing.

- **To offer it**: to one organisation, `set specs.hosted_model --allow-org <slug>`; to everyone,
  `set specs.hosted_model --enabled true --percent 100`. An organisation with no default shared connection then drafts
  and chats on Nexgile's model, within 5 USD a day (`PLATFORM_HOSTED_MODEL_DAILY_COST_USD`) and its plan's monthly AI
  cost; its owners can turn it off in Settings > AI.
- **When to take it away**: the platform's key leaks or is misused, the provider fails or bills more than expected,
  or the model answers what it should not. `kill specs.hosted_model` (or `--remove-allow-org <slug>` for one
  organisation). To stop it at once everywhere, also remove the key from the secret store and restart platform-api.
- **What people see**: organisations with a default shared connection see nothing change. The others see the setup
  card of ACC-2 again (Draft and Ask the agent are offered once an admin adds a connection), and a new job or turn is
  refused with `agent_not_ready`. Runners drop the connection at their next heartbeat, so a job or turn still running
  on it may end with an error. Settings > AI no longer shows the switch for Nexgile's model. **Keeps working**:
  everything on a shared connection; usage already recorded stays on the usage page.
- **Back on**: `set specs.hosted_model --enabled true` (with the earlier `--percent` or allow-list). Runbook:
  [../cloud/organisation-ai.md](../cloud/organisation-ai.md#nexgiles-model).

### specs.cowork_connected

- **When**: the specs that a Cowork workspace knows by itself (CWK-1) misbehave: somebody reads what they may not, sessions fail
  because of it, or the Specs MCP server gets too many calls from workspaces.
- **What people see**: a session that runs is refused at its next call ("The specs in Cowork are turned off for now"), new sessions get
  neither the source nor the line that names the project, and "@" finds no items. **Keeps working**: everything else of Cowork, a
  `nexgile-specs` source that somebody connected by hand, coding agents outside of Cowork, and Specs itself.
- **Command and back on**: `kill specs.cowork_connected` (or `set specs.cowork_connected --deny-org <slug>` for one organisation), then
  `set specs.cowork_connected --enabled true`. Calls are refused at the next flag read (10 seconds). What the access may do:
  [cowork-specs-access.md](../security/cowork-specs-access.md).

### specs.run_steps

The six steps of a cloud run that builds a work item, and **Ask for a change** (CWK-2,
[run-in-cloud.md](../specs/run-in-cloud.md#the-six-steps)).

- **When**: the plan of two agents costs too much, steps say "done" and are not, or changes go wrong. When runs themselves are the
  trouble, turn `specs.run_in_cloud` off instead.
- **What people see**: a new run works as before the steps: one agent, no plan, no steps. No run shows any, so the item has the panel
  of before, and a change is refused (403 `feature_disabled`, "Run in cloud is turned off for now."). Runs that work go on, and their
  steps are kept: they are there again when the switch is back on.
- **Command and back on**: `kill specs.run_steps` (or `set specs.run_steps --deny-org <slug>` for one organisation), then
  `set specs.run_steps --enabled true --percent 100`. Runbook of the runs: [handoff-cloud-runs.md](handoff-cloud-runs.md).

### specs.run_check

The second agent that checks the change of a cloud run (CWK-3, [run-in-cloud.md](../specs/run-in-cloud.md#the-second-agent-checks)).

- **When**: the checks cost too much or take too long, or they send good work back again and again. When all steps are the trouble, turn
  `specs.run_steps` off instead.
- **What people see**: a new run, and a change that somebody asks for, has five steps: "Second agent checks" is not among them, and
  nothing is sent back to the builder before the tests. Runs that work go on with it, and what was checked stays on their pages.
- **Command and back on**: `kill specs.run_check` (or `set specs.run_check --deny-org <slug>` for one organisation), then
  `set specs.run_check --enabled true --percent 100`.

### specs.model_words

The words Recommended, Strong and Quick in place of the names of models (CWK-7,
[organisation-ai.md](../cloud/organisation-ai.md#models-for-hard-and-for-simple-work)).

- **When**: runs or automations work with a model that they should not, or cost much more than before the words. When one organisation
  chose the wrong models, its admin changes them under Settings, AI, and nothing has to be turned off.
- **What people see**: no choice "Model" at an item, in "Run in cloud" and in automations. What was chosen is kept and has no effect: new
  runs, jobs and answers take the model that they took before the words. Runs that work go on with theirs, and their pages still say
  which model did what.
- **Command and back on**: `kill specs.model_words` (or `set specs.model_words --deny-org <slug>` for one organisation), then
  `set specs.model_words --enabled true --percent 100`.

### studio.enabled

Not a kill switch: the rollout of Studio, the area in which business agents are built, tested and released (STU-1,
[ADR 0033](../adr/0033-studio-runtime-and-adk.md)). Off by default everywhere. It gates every route whose id begins with
`studio.` and the area `/o/<slug>/studio` of the web app. Agents that are placed in a Runtime do not pass through these
routes.

- **To offer it**: to one organisation, `set studio.enabled --enabled true --allow-org <slug>`; to everyone,
  `set studio.enabled --enabled true --percent 100`.
- **When to take it away**: something in Studio harms data or people. `kill studio.enabled` for everyone, or
  `set studio.enabled --remove-allow-org <slug>` for one organisation.
- **What people see**: the area Studio is gone from the menu within a minute, an open page of it shows "This feature is
  turned off for now.", its routes answer 403 `feature_disabled`. **Keeps working**: Agents and Specs, and everything
  that was made in Studio stays stored.
- **Back on**: `set studio.enabled --enabled true` (with the earlier `--percent` or allow-list).

The flag expires on 2027-06-20: the issue that opens Studio for everyone removes it and this section.

### studio.gaps.&lt;group&gt;

Not kill switches: the rollout of the new parts of Studio, one flag for each epic of plan #1959, by its letters (BAS-1,
[ADR 0037](../adr/0037-studio-without-gaps.md), [what each one is](../agents/new-parts.md#the-switches-of-studio)). Off by default
everywhere, until the test walk of the epic. Each counts only where `studio.enabled` is on too. The groups: `cht`, `chn`, `kbs`, `dat`, `cnx`, `fil`, `mdl`, `saf`, `qua`, `obs`, `org`, `opn`, `flw`, `sbx`, `lib`, `mem`, `hst`.

- **To offer one**: open it, and the Owners and Admins of the organisation turn it on ([below](#the-new-parts-of-studio)). To turn it on for them:
  to one organisation, `set studio.gaps.cht --enabled true --allow-org <slug>`; to everyone, `set studio.gaps.cht --enabled true --percent 100`.
- **When to take it away**: the new part harms data or people. `kill studio.gaps.cht` for everyone, or
  `set studio.gaps.cht --remove-allow-org <slug>` for one organisation.
- **What people see**: the buttons and pages of the group are gone within a minute, its routes answer 403
  `feature_disabled`. **Keeps working**: the rest of Studio, and everything that was made with the part stays stored. A
  package that uses it can still be opened, checked, released and run: what a Runtime does is switched in that Runtime
  (`areas.<id>.features`).
- **Back on**: `set studio.gaps.cht --enabled true` (with the earlier `--percent` or allow-list).
- **`studio.gaps.hst`** (epic HST, #1978) offers a Runtime for trials that Nexgile runs ([trial-runtime.md](../agents/trial-runtime.md)). It does nothing where `STUDIO_TRIALS_PROVIDER`
  is not set. Take it away when trials cost too much, or when somebody gets into one that is not theirs. Every trial closes for everybody within seconds, its machine is
  stopped within a minute, and its models answer nothing. **Keeps working**: each trial still ends on its day and is deleted, and the operators
  still see and end them all. To delete them at once, end each on the operators' card ([how](../agents/trial-runtime-operators.md#switch-it-off)).
  It also offers a Runtime for real work ([hosted-runtime.md](../agents/hosted-runtime.md)), where `STUDIO_HOSTED_REAL` allows the organisation. Taken away, nobody orders one
  or changes one, and its page is gone. **Keeps working**: every Runtime that is there, with all its work, because a customer's business runs in it
  ([how to stop one](../agents/hosted-runtime-operators.md#switch-it-off)).
- **`studio.gaps.cnx`** (epic CNX, #1966) gates the routes `studio.map.serviceFile` and `studio.map.source`, every route whose id begins with
  `studio.systems.` ([the fields of the company](../agents/connect-studio.md#the-fields-of-the-company)), and `studio.map.compare` as long as
  `studio.gaps.dat` is off too. The web app shows "Take in a service" in the business map and the ready connections only while it is on. Take it away
  when Studio asks hosts at addresses that people type and that harms somebody, when the page takes in what it should not, or when Runtimes are asked
  too much of the systems of their companies. An open page of it then says "This feature is turned off for now." **Keeps working**: every entry that was
  taken in, its review and its approval, every action with its fields, and the commands `draft-map` and `nexgile-adk map draft` with "A file for the map".
- **`studio.gaps.dat`** (epic DAT, #1965) gates every route whose id begins with `studio.tables.`
  ([questions about data](../agents/questions.md#in-studio)). While it is off, the business map has no "Tables and numbers", no "Draft from the
  database" and no "Compare with the database now", and no release asks whether the known answers of numbers are still right. Take it away when
  Runtimes are asked too much of their databases, or when drafts of databases show what they should not. **Keeps working**: every table and
  number that is in the map or in a package, its review and its approval, the command `map draft --from-sql`, and what a Runtime
  was asked already: its answer is kept and goes after 30 days.
- **`studio.gaps.fil`** (epic FIL, #1967) gates every route whose id begins with `studio.tryFiles.`
  ([files to try a draft with](../agents/try-a-draft.md#files)), and a try or an answer to one that has a file. Take it away when the files
  that people hand in fill the storage or harm somebody. The page then has a field for text in the place of a file, as before. **Keeps working**: a
  try that runs already still gets its files, and those that are here are deleted 30 days after they came.
- **`studio.gaps.opn`** (epic OPN, #1973) lets programs into Studio ([Studio for programs](../agents/studio-for-programs.md)): while it is off, every
  route of Studio refuses an API token, and no token is made with a right for Studio. Take it away when a script harms data or fills Studio. To stop one
  token alone, revoke it instead (Settings, **API tokens**). **Keeps working**: people in their browser, every other route that takes a token, and the
  tokens themselves, which reach Studio again when it is back on.
- **`studio.gaps.lib`** (epic LIB, #1976) gates every route whose id begins with `studio.registry.`
  ([the list of all agents](../agents/agents-list.md)) or `studio.tours.` ([the short tours](../agents/tours.md): the card and its entry
  under Help are gone, and what each person has seen stays stored), projects that organisations give to each other
  ([given projects](../agents/given-projects.md), which have a switch of their own too), the rule that a release needs somebody who answers for each agent, the
  notice that somebody who answered for agents has left, and the hourly question to agents of other platforms. Take it away when
  the list is slow or wrong, or when an address that a customer wrote down is asked too often. The page Agents is then as it was
  before, without folders, tags, people who answer and agents of other platforms, and no release is refused because nobody
  answers for an agent. **Keeps working**: what people noted stays stored, and somebody who leaves is still taken out of it.
- **`studio.gaps.org`** (epic ORG, #1972) gates every route whose id begins with `studio.access.`, `studio.groups.`,
  `studio.locks.` or `studio.units.` ([members of a project](../agents/project-members.md), [locks](../agents/project-locks.md),
  [units](../agents/units.md)), and making a project
  that only some people see. The routes of groups (`studio.groups.`) stay open while one of the parts of Cowork that name groups is on ([groups](../cloud/groups.md)).
  Take it away when changing who sees a project goes wrong, or when locks hold up work and nobody can
  end them. **Keeps working**: a project that only some people see stays shut for everybody else, with the same people and groups
  as before, and what belongs to a unit stays shut for everybody outside it. The database keeps the rule, and no switch opens a project. The
  members are a list of names and roles ([what each one uses](../agents/members.md), `orgs.people.*`), and no day on which somebody was here is written down. **Rests**: locks hold nothing while you have it off, because
  nobody could unlock, and hold again when it is on and their time is not over. When the organisation turned the part off itself, its locks still hold: whoever wants to end one turns it on again.

The flags expire on 2027-06-20: the issue that opens a group for everyone removes its flag, and the last one this section.

### The new parts of Studio

The groups above, as an organisation has them (RDY-1, [what its people see](../agents/new-parts.md#new-parts-of-an-organisation)). To **open** a group is
not to turn it on: its Owners and Admins do that on the page **New parts of Studio**, under Settings. Studio itself has to be on for them (`studio.enabled`).

```bash
bun run admin studio parts                                  # each group: for how many organisations it is open, how many use it, how many ask for it
bun run admin studio parts --part cnx                       # who has one group, since when, who turned it and why, and who asks for it
bun run admin studio parts --org <slug>                     # every group of one organisation
bun run admin studio open cnx --org <slug> --reason "<text>" --operator <your email>              # for one organisation, or several: --org again
bun run admin studio open all --environment staging --reason "<text>" --operator <your email>     # every group, for everybody in one environment
bun run admin studio open cnx --everybody --reason "<text>" --operator <your email>
bun run admin studio close cnx --org <slug> --reason "<text>" --operator <your email>             # and the same three for whom
```

- **When somebody asks for a group**: `studio parts` counts them, and `studio parts --part <group>` shows what they want to do with it. Opening it answers
  them: whoever asked gets a notice and an email, once. If they have left, the Owners and Admins get it.
- **To take it away from one organisation**: `studio close <group> --org <slug>`. It is off within seconds, whoever turned it on. Where everybody has the group,
  the organisation is named as the one that has not (`denyOrgs`). What they chose is kept, and holds again once it is open.
- **An organisation that began with a group** ([on from the start](../agents/new-parts.md#on-from-the-start)) has it without a rule: `studio parts` says "began with it", and
  `studio close <group> --org <slug>` takes it away all the same.
- **To take it away from everybody at once**: `flags kill studio.gaps.<group>`. It wins over everything here, and `studio open` refuses until
  `flags set studio.gaps.<group> --enabled true`.
- **What is written down**: each command writes the rules, a `feature_flag_changes` row and `admin.flag_changed`; the audit log of an organisation that was named says
  it too (`studio.part.opened`). What its own people do stands there as `studio.part.turned` and `studio.part.asked`.

### studio.given_projects

Not a kill switch: the rollout of projects that organisations give to each other (LIB-4, [given-projects.md](../agents/given-projects.md)), off
until the owner of the product opens it. It needs `studio.enabled`, `studio.gaps.lib`, and at least one person at Nexgile who checks what is
sent: their addresses stand in `STUDIO_GIVEN_CHECKERS` of platform-api. What these people do is in
[given-projects-operators.md](../agents/given-projects-operators.md).

- **To offer it**: name the people first, then `set studio.given_projects --enabled true --percent 100`. For some organisations only,
  `--allow-org <slug>`: those that are not on the list see no project of others.
- **When to take it away**: a project that harms somebody is out and it is not clear which one, nobody has time to check, or the page of the
  app store is slow because of it. To end one project alone, take it down on the page of those who check: everybody who has a copy is told.
- **What people see**: the app store shows the own projects and the ready ones, as before. The pages of given projects say that they are not
  there, and a request answers 403 `feature_disabled`. **Keeps working**: every project that somebody made from one stays theirs, with its versions,
  its tests and its releases. The list for the people who check stays open, so that they can still take a project down and answer.
- **Back on**: `set studio.given_projects --enabled true`.

### cloud.uploads, cloud.email

- **When**: uploads (PLT-17, and large files into cloud workspaces, WEB-14) are abused or the object store is in
  trouble; email (PLT-12) is going out wrong or the provider is failing.
- **What people see**: new uploads answer 403 `feature_disabled` (in the web app, a file over the message limit cannot
  be added to a workspace; smaller files still go through the workspace connection; spec attachments (SPC-17) and
  files of feedback items (SAG-05) cannot be added); email stays in the outbox
  (mandatory emails too) and goes out when the switch is back on. **Keeps working**: downloads, including large
  workspace files (`file_transfers` downloads are not gated); everything that does not send email.
- **Command and back on**: `kill <key>`, then `set <key> --enabled true`.

### cloud.desktop_workspaces

- **When**: the desktop app's cloud workspaces (HND-05) are abused, or token connections of the runner gateway
  misbehave (the `GatewayTokenHandshakeFailuresHigh` ticket of [gateway-token.md](gateway-token.md)).
- **Command**: `bun run admin flags kill cloud.desktop_workspaces …`, or `--deny-org <slug>` for one organisation.
- **What people see**: a token upgrade of the gateway answers 403 `feature_disabled`, and open token connections close
  with 4102 within 30 seconds; the desktop shows "Workspace unavailable" and retries later.
- **What keeps working**: the web app's connections to the same workspaces (session cookie), local workspaces in the
  desktop app, the desktop's Specs and MCP sign-in.
- **Back on**: `bun run admin flags set cloud.desktop_workspaces --enabled true …`; the desktop reconnects by itself.

### cloud.findings

Off by default until the owner turns it on (`set cloud.findings --enabled true`, or `--allow-org <slug>` for some organisations).

- **When**: the list of [security findings](../cloud/security-findings.md) shows somebody a finding that they must not see, takes in wrong ones in
  great number, or its jobs make the database slow; an [other scanner](../cloud/other-scanners.md) is asked too often or gets wrong states; or [Are we affected?](../cloud/are-we-affected.md)
  gives wrong answers or reads the repositories too often.
- **Command and back on**: `set cloud.findings --enabled false`, or `set cloud.findings --deny-org <slug>` for one organisation, then
  `set cloud.findings --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: the page Security is not in Cowork, and its addresses answer as if they were not there. Programs get 403 `feature_disabled`.
- **What keeps working**: everything else. Searches, reviews and scanners go on, and bring nothing into the list meanwhile. What is in the list stays,
  with its states. A search of the whole repository after it is on again brings the list up to date.
- **Other scanners and repair in groups**: no scanner is read or written to, and no further pull request of a group begins; those that are open stay. When it
  is on again, each scanner is read within the hour, states that waited are written, and the groups go on.
- **Are we affected?**: no repository is read and no message goes out. What was read stays, and the repositories are read again within a day after it is on, those with a push sooner. To keep the page and stop only the weaknesses of the
  open database, start the platform with an empty `ADVISORIES_URL`.

### cloud.public_code_check

Off by default until the owner turns it on (`set cloud.public_code_check --enabled true`, or `--allow-org <slug>` for some organisations). An organisation is checked only when an
owner or an admin of it turned the check on, too.

- **When**: [the check of new code against public code](../cloud/public-code-check.md) keeps pull requests from being opened that should be, threads write good code anew
  again and again, the set of fingerprints is wrong, or it takes too much memory of the service.
- **Command and back on**: `set cloud.public_code_check --enabled false`, or `set cloud.public_code_check --deny-org <slug>` for one organisation, then
  `set cloud.public_code_check --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: the card "Copied from public code?" is not on the page Searches. Programs get 403 `feature_disabled`. A thread opens its pull request without a check, also one
  that was told to write lines anew just before.
- **What keeps working**: everything else. The checks that were made stay.
- **Only the set is wrong**: `bun scripts/public-code-set.ts remove` in `apps/platform-api` takes it away, or `put` lays another one there; each instance sees it within 5 minutes.
  Checks then say that nobody compared.

### cloud.weakness_search

Off by default until the owner turns it on (`set cloud.weakness_search --enabled true`, or `--allow-org <slug>` for some organisations). It needs `cloud.findings` too.

- **When**: [searches of whole repositories](../cloud/code-searches.md), for weaknesses or [for speed, unused code, tests and barriers](../cloud/quality-searches.md), cost more than they should, take the places of other work, put many wrong findings into the list, or an
  agent of theirs reaches something that it must not (then also tell the security contact).
- **Command and back on**: `set cloud.weakness_search --enabled false`, or `set cloud.weakness_search --deny-org <slug>` for one organisation, then
  `set cloud.weakness_search --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: the page Searches is not in Cowork, and "Scan now" is not on the page Security. Programs get 403 `feature_disabled`. A search that runs ends its questions within some
  seconds and stands still; what it cost by then is counted.
- **What keeps working**: everything else. The list of findings with everything that searches found, reviews and scanners. The views of the four other searches stay as long as something of theirs is open.
- **Only one of the five**: turn its schedule off in the settings of each repository. Taking away `cloud.code_graph` stops the search for unused code alone.
- **After it is on again**: nobody has to do anything for the nights. A search that stood still goes on when somebody presses **Go on**, at the same place.

### cloud.incident_agent

Off by default until the owner turns it on (`set cloud.incident_agent --enabled true`, or `--allow-org <slug>` for some organisations). It needs `cloud.start_outside` too, which
begins its threads.

- **When**: [agents that look into alarms](../cloud/alerts-and-incidents.md) cost more than they should or take the places of other work, a channel gets wrong or too many
  messages, or an agent of theirs reaches something that it must not (then also tell the security contact).
- **Command and back on**: `set cloud.incident_agent --enabled false`, or `set cloud.incident_agent --deny-org <slug>` for one organisation, then
  `set cloud.incident_agent --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: the page of the incidents is not in Cowork, and links to it lead to "not found". Programs get 403 `feature_disabled`. No thread begins and nothing is told
  to a channel. A thread that works already goes on until it is done: its page in the app stops it, and `cloud.start_outside` stops new ones of every door.
- **What keeps working**: everything else. Alarms go on to arrive in Specs and are counted there.
- **After it is on again**: the next alarm that arrives brings those of the last hour with it. Older ones are not looked into. Nobody has to do anything.

### cloud.attack_tests

Off by default until the owner turns it on (`set cloud.attack_tests --enabled true`, or `--allow-org <slug>` for some organisations). It needs `cloud.findings` too, which
holds the list the findings go into. An owner of the organisation must also accept the agreement for a target with a fresh sign-in; the flag alone starts nothing.

- **When**: an [attack test](../cloud/attack-tests.md) reaches an address that is not in its agreement, touches a trap, runs too fast against a target, costs more than it should, or
  a run of theirs does something that it must not (then also tell the security contact).
- **Command and back on**: `set cloud.attack_tests --enabled false`, or `set cloud.attack_tests --deny-org <slug>` for one organisation, then
  `set cloud.attack_tests --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: the page Attack test is not in Cowork, and links to it lead to "not found". Programs get 403 `feature_disabled`. No run begins, no request leaves its gateway,
  and a run that works already stops: its own gateway is closed within a second and its findings so far stay.
- **What keeps working**: everything else. Targets, agreements and the findings found before a run all stay; the list of findings, searches, reviews and scanners go on.
- **After it is on again**: nothing runs by itself. A person starts a run again from the page, against a target whose proof still holds and whose agreement is still accepted.

### cloud.containers

Not a kill switch but one that is off until the owner opens it (MCH-5, [docker-in-a-workspace.md](../cloud/docker-in-a-workspace.md)): for everybody with
`set cloud.containers --enabled true --percent 100`, for one organisation with `--enabled true --allow-org <slug>`. It is turned off as a kill switch is.

- **When**: a container got out of its engine or past the workspace's network list (then at once, for everybody), or Docker takes the memory or the disk
  that the rest of the workspaces need.
- **Command**: `bun run admin flags set cloud.containers --enabled false …`, or `--deny-org <slug>` for one organisation. An owner or admin turns only
  Docker off for their organisation under Settings, Workspaces.
- **What people see**: with the next heartbeat (30 seconds) Docker ends in every workspace with its containers, `docker` is not found any more, and
  `apt-get install` is refused as before. The settings and their addresses go (403 `feature_disabled`), and so does the card Docker of a project.
- **What keeps working**: every workspace with its terminals, dev servers and agents. System packages that were added are not seen by commands while it is off.
- **What stays**: images, containers and volumes, and the system packages, on the disks of the workspaces. They count to the disk.
- **Back on**: `bun run admin flags set cloud.containers --enabled true …`. The next `docker` command starts Docker with what was there, and the
  system packages are seen again.

### cloud.phone_emulator

Not a kill switch but one that is off until the owner opens it (MCH-8, [phone-apps.md](../cloud/phone-apps.md)): for everybody with
`set cloud.phone_emulator --enabled true --percent 100`, for one organisation with `--enabled true --allow-org <slug>`. It is turned off as a kill switch is. A
phone starts only after an owner or admin of the organisation has accepted the licence of the Android tools under Settings, Workspaces.

- **When**: an app got out of its phone or past the workspace's network list (then at once, for everybody), or phones take the memory or the disk that
  the rest of the workspaces need.
- **Command**: `bun run admin flags set cloud.phone_emulator --enabled false …`, or `--deny-org <slug>` for one organisation.
- **What people see**: with the next heartbeat (30 seconds) every phone ends, the panel Phone goes from the threads, and an agent that uses `phone_tool`
  hears that phones are off. The setting and its addresses go (403 `feature_disabled`).
- **What keeps working**: everything else of a workspace, also building and testing an app without a phone.
- **What stays**: the Android tools, the phones as they were left and their films, on the disks of the workspaces, and who accepted the licence.
- **Back on**: `bun run admin flags set cloud.phone_emulator --enabled true …`. The next start of a phone goes on with what it had. Nobody accepts the
  licence again.

### cloud.environments

Not a kill switch but one that is off until the owner opens it (MCH-3, [environments.md](../cloud/environments.md)): for everybody with
`set cloud.environments --enabled true --percent 100`, for one organisation with `--enabled true --allow-org <slug>`. It is turned off as a kill switch is.

- **When**: builds take the places or the hours of an organisation, fill the host of the machines with copies, or a workspace starts with something that it
  must not have.
- **Command**: `bun run admin flags set cloud.environments --enabled false …`, or `--deny-org <slug>` for one organisation.
- **What people see**: with the next flag read (10 seconds) the page Environments and the mark "Also for builds" go, and the addresses answer 403
  `feature_disabled`. Builds that run end as stopped with their machines, and none begins. New workspaces start from our image.
- **What keeps working**: every workspace, also one that began with a build. The environments, their builds and the copies stay.
- **Back on**: `bun run admin flags set cloud.environments --enabled true …`. The next build begins in the night, or when somebody presses Build now.
- **To give the room of the copies back**: delete the environments on the page, or wait: only the last five good builds of each have one.

### cloud.desktop_screen

Not a kill switch but one that is off until the owner opens it (MCH-7, [screen.md](../cloud/screen.md)): for everybody with
`set cloud.desktop_screen --enabled true --percent 100`, for one organisation with `--enabled true --allow-org <slug>`. It is
turned off as a kill switch is.

- **When**: the screens of workspaces are used for abuse, or the X server or a program on it takes the memory that the
  rest of a workspace needs.
- **Command**: `bun run admin flags set cloud.desktop_screen --enabled false …`, or `--deny-org <slug>` for one organisation.
- **What people see**: with the next heartbeat (30 seconds) the screen ends with the programs on it, the Screen panel goes,
  the agent's `computer_use` tool answers that the screen is switched off, and a program that opens a window says that
  it found no display. The gateway answers the panel's calls `FEATURE_DISABLED` at once.
- **What keeps working**: the browser, terminals, dev servers and everything else in the workspace; films that were
  recorded stay.
- **Back on**: `bun run admin flags set cloud.desktop_screen --enabled true …`; the next program that opens a window
  starts the screen again.

### cloud.side_services

Not a kill switch but one that is off until the owner opens it (MCH-6, [databases-in-a-workspace.md](../cloud/databases-in-a-workspace.md)): for everybody with
`set cloud.side_services --enabled true --percent 100`, for one organisation with `--enabled true --allow-org <slug>`.

- **When**: the databases take the memory or the disk that the rest of a workspace needs, or one of the servers has a weakness that is used.
- **Command**: `bun run admin flags set cloud.side_services --enabled false …`, or `--deny-org <slug>` for one organisation.
- **What people see**: with the next heartbeat (30 seconds) the servers write everything to the disk and end, and the card goes. A command that starts then has no
  `DATABASE_URL` of ours, and finds nothing at the ports. One that is connected loses its connection.
- **What keeps working**: everything else in the workspace, Docker with databases of its own too.
- **Back on**: `bun run admin flags set cloud.side_services --enabled true …`. What was chosen is on again with its data, and starts with the next connection.

### cloud.code_completion

Off by default until the owner turns it on (`set cloud.code_completion --enabled true`, or `--allow-org <slug>` for some organisations). The guide:
[Suggestions while somebody types](../cloud/code-completion.md).

- **When**: the suggestions cost more than they help, the provider's limit is reached by them, or something goes to a model that should not.
- **Command and back on**: `set cloud.code_completion --enabled false`, or `set cloud.code_completion --deny-org <slug>` for one organisation, then
  `set cloud.code_completion --enabled true`. It counts at the next flag read (10 seconds) on platform-api, on the runners at their next heartbeat, and in an
  open page within a minute.
- **What people see**: no grey text after the cursor, no line about it above and below the code, and no section under **Settings, AI**. The channels answer
  `FEATURE_DISABLED`.
- **What keeps working**: the code editor with everything else. What was taken stays in the file, and the settings are there when it is back on.

### cloud.handoff

Off by default until the owner turns it on (`set cloud.handoff --enabled true`, or `--allow-org <slug>` for some organisations). It is the switch of
[chats that go on in the cloud, and of those that come back to a computer](../cloud/move-a-chat.md).

- **When**: a workspace takes chats that it should not take, a move fills the disks of workspaces or the storage, or a chat arrives in another state than it left; or the list of all work
  shows what it should not, or its calls are too much for the database.
- **Command and back on**: `set cloud.handoff --enabled false`, or `set cloud.handoff --deny-org <slug>` for one organisation, then
  `set cloud.handoff --enabled true`. It counts at the next flag read (10 seconds) on platform-api, and on the runners at their next heartbeat.
- **What people see**: the desktop app does not offer **Go on in the cloud** any more. A move that is on its way ends with "This is switched off
  now", and the chat on the computer is as it was. Chats that moved before stay, in the workspace and on the computer.
- **What stops**: `chatMoves.targets`, `ask`, `begin`, `part`, `finish`, `get`, `look`, `out` and `content` answer 403 `feature_disabled`, the job `chat_moves.take` makes no chat, and a runner refuses to
  make one or to store the file of one that goes to a computer. `chatMoves.drop` works, so that
  what was sent can be thrown away, and `chatMoves.arrived`, so that a chat that is on a computer already can say so. The rest is deleted after a day.
  The list of all work ([CLI-8](../cloud/all-work.md)): `allWork.list`, `allWork.waiting` and `allWork.answer` answer 403 too, no page names it, and the runners tell nothing of their chats. When it is
  on again each runner tells its whole list anew.
- **How to check**: `select state, failure, count(*) from chat_moves where created_at > now() - interval '1 day' group by 1, 2` shows how the moves of today
  ended (add `way` for the two directions); the log lines are `chat_moved` and `chat_move_failed` (platform-api), `runner.chat_moved` and `runner.chat_given` (the runner).

### cloud.previews

Off by default until the owner turns it on (`set cloud.previews --enabled true`, or `--allow-org <slug>` for some organisations). It also needs
`PLATFORM_PREVIEWS_ADDRESS` ([preview addresses](../cloud/previews.md#switch-it-on)).

- **When**: a [preview address](../cloud/previews.md) shows an app to somebody who must not see it, an app behind one harms its visitors, or the traffic
  of the previews makes the platform or the runners slow (`platform_previews_open`, `platform_previews_bytes_total`).
- **Command and back on**: `set cloud.previews --enabled false`, or `set cloud.previews --deny-org <slug>` for one organisation, then
  `set cloud.previews --enabled true`. It counts at the next flag read (10 seconds) on platform-api, and on the runners at their next heartbeat.
- **What people see**: every preview address answers like one that never was. What is open, a WebSocket too, ends within ten seconds. Nobody can make an
  address, change one or write a comment; the routes answer 403 `feature_disabled`. **Share** and **Settings, Previews** are not there.
- **What keeps working**: the workspaces, their apps and the Browser panel. The addresses stay as they are and work again when it is back, if their time is
  not over. A pull request that names one keeps the line until it is back.
- **Less than all of it**: an administrator ends one address, those of one person or all under **Settings, Previews**, and says there with whom people may share
  (`owners` and `editors` at `nobody` keeps new ones from being made and ends the open ones).

### cloud.local_folder

Off by default until the owner turns it on (`set cloud.local_folder --enabled true`, or `--allow-org <slug>` for some organisations). It is the switch of
[folders of own computers](../desktop/share-a-folder.md). An organisation has its own setting besides, which is off too.

- **When**: a chat reaches something on a computer that its person did not open, a chat of somebody else gets to a computer, or the lines make platform-api slow
  (`computer_lines_open`, `computer_calls_total`).
- **Command and back on**: `set cloud.local_folder --enabled false`, or `set cloud.local_folder --deny-org <slug>` for one organisation, then
  `set cloud.local_folder --enabled true`. It counts at the next flag read (10 seconds) on platform-api, and on the runners at their next heartbeat.
- **What people see**: every line is closed within ten seconds, and a command that runs is ended. The desktop app says that the organisation does not allow it any
  more. A chat has no tools for computers from its next message on, and says so when it had them before. **Own computers** is in no menu.
- **What keeps working**: the chats and everything else in them. Each share is over: when the switch is back on, a person opens the folders again.
- **Less than all of it**: an administrator says under **Settings, Own computers** how far it may go (`off` closes all computers of the organisation), a person presses
  **Stop**, and `"allowCloudFolders": false` in the managed settings of a company's computers switches it off there.

### cloud.published_creations

Off by default until the owner turns it on (`set cloud.published_creations --enabled true`, or `--allow-org <slug>` for some organisations). It is the switch of
[creations with an address](../cloud/published-creations.md).

- **When**: a published page shows something to somebody who must not see it or harms its visitors, what visitors write fills the database
  (`select pg_size_pretty(pg_total_relation_size('publication_rows'))`), or the pages make platform-api or the object storage slow.
- **Command and back on**: `set cloud.published_creations --enabled false`, or `set cloud.published_creations --deny-org <slug>` for one organisation, then
  `set cloud.published_creations --enabled true`. It counts at the next flag read (10 seconds) on platform-api, and on the runners at their next heartbeat.
- **What people see**: every address answers like one that never was, also in a page that is open, within ten seconds. **Publish** is not offered on a creation, and
  **Published pages** is in no menu.
- **What keeps working**: the creations in their workspaces, with their exports. Nothing is deleted: pages, versions and notes are there again when it is back on, unless
  their time is over. `publications.end` works whatever the switch says, so a page can be taken away for good.
- **Less than all of it**: an administrator ends one page under **Published pages**, and says under **Settings, Published pages** how far people may publish. A narrower rule
  holds back the pages that go further at once (`nobody` closes all of them for visitors).

### cloud.shared_chats

Off by default until the owner turns it on (`set cloud.shared_chats --enabled true`, or `--allow-org <slug>` for some organisations).

- **When**: a [shared chat](../cloud/share-a-chat.md) shows somebody something that must not leave its workspace, a message of a reader does more than it may, or the copies
  make platform-api or the runners slow.
- **Command and back on**: `set cloud.shared_chats --enabled false`, or `set cloud.shared_chats --deny-org <slug>` for one organisation, then
  `set cloud.shared_chats --enabled true`. It counts at the next flag read (10 seconds) on platform-api.
- **What people see**: the page of a shared chat says that this is switched off, and one that is open closes within five seconds. **Share** is not at the chats. The routes
  answer 403 `feature_disabled`, except the list of what is shared, ending it and the rule of the organisation.
- **What keeps working**: the chats and their workspaces. What is shared stays as it is, with its day, and whoever shares it or an administrator can end it. The runners send
  nothing while it is off, and bring the copies up to date when it is back. A message that waited for a workspace waits on.
- **Less than all of it**: an administrator ends one shared chat, lets the organisation's people share for reading only, or not at all, under **Settings, Shared chats**.

### cloud.web_editor

Off by default until the owner turns it on (`set cloud.web_editor --enabled true`, or `--allow-org <slug>` for some organisations). It also needs
`PLATFORM_PREVIEWS_ADDRESS` and, in the web app's build, `NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS` ([VS Code in the browser](../cloud/web-editor.md#switch-it-on)). It
does not need `cloud.previews`.

- **When**: a hole in the editor or in an extension that many use becomes known, editors take the memory that the workspaces need (`web_editor.start` with
  `no_memory`), or somebody gets into an editor that is not theirs.
- **Command and back on**: `set cloud.web_editor --enabled false`, or `set cloud.web_editor --deny-org <slug>` for one organisation, then
  `set cloud.web_editor --enabled true`. It counts at the next flag read (10 seconds) on platform-api, and on the runners at their next heartbeat.
- **What people see**: **Open in VS Code** is not in the menus. An open editor ends within ten seconds; its panel goes at the next look of the page at the switches. The
  routes answer 403 `feature_disabled`, except the one that deletes one's own settings.
- **What keeps working**: the workspaces, the app's own code editor, terminals and previews. Saved files are saved. What was typed and not saved, settings and
  extensions stay, and are there when it is back.
- **`cloud.terminal` off** ends the editors too, because one can start programs in them.

### cloud.tunnels

Off by default until the owner turns it on (`set cloud.tunnels --enabled true`, or `--allow-org <slug>` for some organisations). People sign their program in with a code, which needs
`cloud.terminal_program` too. The guide: [SSH into a workspace](../cloud/ssh.md).

- **When**: a hole in OpenSSH, in the line or in the ticket becomes known; somebody has a shell who should not; or the lines take the memory or the network of platform-api (`tunnel_lines_open`,
  `tunnel_bytes_total`).
- **Command and back on**: `set cloud.tunnels --enabled false`, or `set cloud.tunnels --deny-org <slug>` for one organisation, then `set cloud.tunnels --enabled true`. It counts at the next
  flag read (10 seconds) on platform-api, and on the runners at their next heartbeat.
- **What people see**: every open connection ends within 15 seconds ("An administrator switched SSH into workspaces off"), and what runs in those shells ends too. `nexgile cloud ssh` and `forward` say the
  same. The setting **SSH access** and **VS Code on your computer** are gone.
- **What keeps working**: the workspaces, the terminal of the app, the editor in the browser, previews. Saved files stay. A job in tmux is gone.
- **`cloud.terminal` off** ends these shells too.

### cloud.page_edits

Off by default until the owner turns it on (`set cloud.page_edits --enabled true`, or `--allow-org <slug>` for some organisations). It also needs
`cloud.browser_tool`. The guide: [Change a page by hand](../cloud/page-edits.md).

- **When**: the changes on a page disturb what people test there, or an agent writes something else into the code than what was shown.
- **Command and back on**: `set cloud.page_edits --enabled false`, or `set cloud.page_edits --deny-org <slug>` for one organisation, then
  `set cloud.page_edits --enabled true`. It counts at the next flag read (10 seconds) on platform-api, on the runners at their next heartbeat, and in an
  open page within a minute.
- **What people see**: **Select element** puts the element into the message box, as it did before. The panel beside the page and the list above the message
  box are gone. The channels answer `FEATURE_DISABLED`, and the agent's browser tool has no `check-edits`.
- **What keeps working**: the Browser panel with everything else. Nothing is lost in the code: a change by hand was never written there. What is still on an
  open page goes when the page is loaded again.

### cloud.prompt_hints

- **For one organisation**: `bun run admin flags set cloud.prompt_hints --enabled true --allow-org <slug> …`
- **When to take it away**: people say that the hints under the message box are wrong or in the way. One person ends them for
  themselves with **Do not show again** in the line, or in a chat under Settings, Input.
- **Command**: `bun run admin flags set cloud.prompt_hints --remove-allow-org <slug> …`, or `bun run admin flags kill cloud.prompt_hints …`
  for all. An open page follows within a minute.
- **What people see**: the message boxes are as they were before, and the row "Hints for a first message" is gone from Settings, Input.
- **What keeps working**: everything else. No route, no table and no model is behind it. What a person chose in Settings stays in their
  browser.
- **Back on**: the first command again.

### cloud.repository_wiki

Off by default until the owner turns it on (`set cloud.repository_wiki --enabled true`, or `--allow-org <slug>` for some organisations). It is off as well
where `cloud.ai` is.

- **When**: the [wikis of repositories](../cloud/repository-wiki.md) say something that nobody must read, cost more than they should although their limits
  are set, ask a Git host too often, or their jobs (`wiki.run`, `wiki.due`) make the database slow.
- **Command and back on**: `set cloud.repository_wiki --enabled false`, or `set cloud.repository_wiki --deny-org <slug>` for one organisation, then
  `set cloud.repository_wiki --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: Wiki is not in Cowork, and its addresses answer as if they were not there. Programs get 403 `feature_disabled`, a new thread
  begins without the first page, and the tools that read it are not offered.
- **What keeps working**: everything else. A question that is with a model at that moment is still answered and saved; the run then stands still and goes on
  when the switch is on again. Pushes meanwhile are not noted: the next one brings the pages up to date, or **Write it again**. The pages stay.

### cloud.adoption_numbers

Off by default until the owner turns it on (`set cloud.adoption_numbers --enabled true`, or `--allow-org <slug>` for some organisations).

- **When**: the [page Benefit](../cloud/benefit.md) shows numbers that are wrong or that nobody may see, its look at the pull requests asks a Git host too
  often, or its jobs (`benefit.run`, `benefit.due`) make the database slow.
- **Command and back on**: `set cloud.adoption_numbers --enabled false`, or `set cloud.adoption_numbers --deny-org <slug>` for one organisation, then
  `set cloud.adoption_numbers --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: Benefit is not in Settings, and its addresses answer as if they were not there. Programs get 403 `feature_disabled`. The line on Usage
  and plan that single people are listed is gone too, because nobody can see that list.
- **What keeps working**: everything else. A look at a repository that is under way ends with the pull request it is at. Nothing is counted while it is off;
  when it is on again, the next run makes up for the days between, with the same numbers. What was counted stays, for 25 months.

### cloud.data_agent

Off by default until the owner turns it on (`set cloud.data_agent --enabled true`, or `--allow-org <slug>` for some organisations).

- **When**: the [databases that a chat can ask](../cloud/data-connections.md) give what nobody may see, their questions cost a customer more than the limits
  say, or their jobs (`data.check`, `data.due`) make the database slow.
- **Command and back on**: `set cloud.data_agent --enabled false`, or `set cloud.data_agent --deny-org <slug>` for one organisation, then
  `set cloud.data_agent --enabled true`. It counts at the next flag read (10 seconds). To stop one connection only, pause it under Settings, Databases.
- **What people see**: Data is not in Settings, and its addresses answer as if they were not there. Programs get 403 `feature_disabled`, and a chat is not
  offered the tools that ask a database.
- **What keeps working**: everything else. A question that runs at that moment ends by itself, within a minute and a half. Connections, their secrets and their
  record stay, and nothing is checked until the switch is on again.

### cloud.company_map

Off by default until the owner turns it on (`set cloud.company_map --enabled true`, or `--allow-org <slug>` for some organisations). It is off as well where
`cloud.ai` is, and its questions need `cloud.data_agent` too.

- **When**: the [company map](../cloud/company-map.md) or its [graph](../cloud/company-map-graph.md) shows somebody an entry of a source that they may not ask, a draft counts as an answer, its numbers
  are wrong, a [model that came in](../cloud/company-map-models.md) changed what people approved, [the agent that drafts](../cloud/company-map-drafts.md) asks a source too often or costs too much (the jobs `company_map.draft` and `company_map.draft_due`), [notes and terms](../cloud/company-map-notes.md) become wrong drafts (the jobs `company_map.notes_due` and `company_map.read_notes`), a [question](../cloud/company-map-ask.md) or a
  [measurement](../cloud/company-map-quality.md) costs more than it should, [the agent that looks why an answer is wrong](../cloud/company-map-wrong-answers.md) asks too often or proposes nonsense (the jobs `company_map.wrong_look` and `company_map.wrong_due`), its lists make the database slow, [another AI tool](../cloud/company-map-from-other-tools.md) gets more than its person agreed to, or a [match of two lists](../agents/matching.md) (the jobs `company_map.match_due` and `company_map.match`) asks a source too often or takes the memory of the machine.
  The same for what the map does by itself: a [number that somebody watches](../cloud/company-map-watched-numbers.md) or that measures a goal tells somebody a value that is not for them, or asks too often (the jobs `company_map.number_due` and
  `company_map.number_look`), its [look after a source changed](../cloud/company-map-changes.md) counts too much (`company_map.watch_due`, `company_map.count_keys`, `company_map.count_fields`), or the
  [repository of the map](../cloud/company-map-as-code.md) gets what it should not (`company_map.home_due` and `company_map.home`).
- **Command and back on**: `set cloud.company_map --enabled false`, or `set cloud.company_map --deny-org <slug>` for one organisation, then
  `set cloud.company_map --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: Map is not in the top row, Home has no line to ask, and its addresses answer as if they were not there. Programs get 403 `feature_disabled`, and other AI tools have no tools for the map.
- **What keeps working**: everything else: chats, Studio, Specs, the databases that a chat can ask and the answers that people kept. A question that is answered at that
  moment ends by itself, within two and a half minutes. A measurement of questions with known answers waits, and so does what somebody said of a wrong answer; both go on when the switch is on again. Nobody looks at watched numbers meanwhile, a goal that one measures gets no value, and the next look after that is the next one by the clock. No further match is made, and pairs that are kept stay, encrypted. What was written and approved in the map stays, and is there again when the switch is on; what people asked is deleted after 90 days as
  always.
- **What stays closed**: a rule about [who sees which rows](../cloud/data-rows.md) of a database holds with the switch off too, in every chat, page and automation, and can still be changed.
  Turning the switch off gives nobody more rows.

### cloud.pull_request_page

Off by default until the owner turns it on (`set cloud.pull_request_page --enabled true`, or `--allow-org <slug>` for some organisations).

- **When**: the [page that shows a pull request](../cloud/read-pull-requests.md) shows somebody what they may not open at the Git host, a [review](../cloud/review-pull-requests.md)
  goes out in a wrong name or twice, a Git host limits us because of it, or one of its jobs (`pull_requests.look`, `pull_requests.explain`, `pull_requests.answer`,
  `pull_requests.send_review`) makes the database slow or costs more for the model than it should.
- **Command and back on**: `set cloud.pull_request_page --enabled false`, or `set cloud.pull_request_page --deny-org <slug>` for one organisation, then
  `set cloud.pull_request_page --enabled true`. It counts at the next flag read (10 seconds).
- **What people see**: Pull requests is not in Cowork, and its addresses answer as if they were not there. Programs get 403 `feature_disabled`.
- **What keeps working**: everything else: the pull requests themselves at their Git host, the automatic review, and the pull requests of threads and work items. Nothing
  is asked of a Git host for the list. What was kept stays until `pull_requests.sweep` takes it, and the files that people have read are still read when it is on again.
  A review that is on its way does not go on, and the drafts are there again when it is on.

### Single sign-on enforcement (`PLATFORM_SSO_ENFORCEMENT_OFF`)

Not a flag key: an environment variable of platform-api (PLT-18), so it takes a restart of the instances and no
`admin flags` command.

- **When**: an enforcing organisation's identity provider is down or unreachable and its owners cannot turn enforcement
  off themselves, or a bug of ours refuses members of many enforcing organisations (sso.md).
- **Command**: set `PLATFORM_SSO_ENFORCEMENT_OFF=1` on every platform-api instance and restart them (deploy.md).
- **What people see**: members of an enforcing organisation get in with their default sign-in again; nobody is answered
  403 `sso_required` and no break-glass is recorded. Each organisation's own setting stays on and works again when the
  variable goes.
- **What keeps working**: single sign-on itself (sign-in through an organisation's provider, just-in-time membership,
  test sign-ins), and everything else.
- **Back on**: remove the variable and restart the instances once the provider (or the release) is fixed.

### The rules cannot be read

`FlagRulesUnreadable`: no change applies until the reads work again. Fix the database (api-availability.md's database
mitigations). Do not restart platform-api instances to "pick up" a change while the database is down: a restarted
instance cannot read the rules either and falls back to the defaults, which turns every kill switch back on.

## When to escalate

- A kill switch changed that nobody on call can explain: SEV2, security incident (security-incident.md), and tell the
  owner of the flag (`owner` in `apps/platform-api/src/flags/registry.ts`).
- Turning a feature off did not stop the problem within 5 minutes: the cause is elsewhere; raise the incident's
  severity and page the second person ([incident-response.md](incident-response.md)).
- `FlagRulesUnreadable` for more than 30 minutes, or together with an availability page: escalate with the database
  incident; the owner of this alert is OPS-16.
