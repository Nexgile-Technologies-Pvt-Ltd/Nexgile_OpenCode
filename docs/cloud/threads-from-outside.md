# Threads that start outside the app

A person can start work in Cowork without opening the app: with [an API token](api-threads.md), from [another AI tool](threads-from-other-tools.md), from a [chat program](chat-programs.md), with a
[comment on a pull request](pull-request-commands.md), in the terminal, or from a page of the platform such as [Security](security-findings.md#an-agent-repairs-it). Each of
these ways is a **door**. All doors use one part of the platform, so the rights, the limits, the states and the record are the same
for each of them (DOR-1, #2306).

The switch is `cloud.start_outside`. It is off by default
([kill-switches.md](../runbooks/kill-switches.md#cloudstart_outside)).

## What happens

1. A door checks who is there, and calls `startThread` with the person, the task and a key.
2. The platform checks the switch, the person's rights and the limits of the organisation, and finds the workspace. It writes the
   thread down as `queued` and answers at once.
3. A job starts the workspace when it sleeps, and gives the task to its runner (`threads:startOutsideThread`). The thread is made in
   the workstream of the repository's folder, with a worktree and a branch of its own, as every thread.
4. The runner tells each change (`outside_thread.changed`). The platform keeps how the thread stands, and tells the door.
5. The thread asks, ends, or waits. A message from the door answers a question or gives it more work.

## The states

| State | It means | What a door shows |
| --- | --- | --- |
| `queued` | It waits for a place among the threads and runs of the organisation, for its workspace, or for its turn in the workspace (`waitsFor`) | what it waits for |
| `starting` | Its workspace starts, or its folder is made ready | that it starts |
| `working` | It works. `pause` says when its AI model does not answer now; it asks again by itself | the link to it |
| `needs_you` | It waits for a person. `question.needs` says for what | the question and its answers to choose |
| `finished` | It reported that the work is done. When it opened a pull request, the workspace first asks the code host for it, for at most 20 seconds, so that both come together | its report and the pull request |
| `failed` | It could not do the work, or it did not start | the sentence in `error` |
| `stopped` | A person stopped it, or it reached its budget | who stopped it |

A door relies on these names. A message lets a thread go on that has ended, so `finished` is not always the last state.

A message answers a thread that needs a person only when `question.needs` is `question` or `blocked`. An approval, more budget,
another folder or a failed setup is decided in the app, or with a button for which the door checks the rights of the person itself.

`trust` means that the workspace has not worked with the repository yet, as in a workspace that was made for this thread. Its owner
opens the workspace, looks at what the repository would run there, and trusts it ([connect a repository](connect-a-repository.md)).
No door can do that for them. Until then `link` leads to the workspace, the thread holds no place among those that work, and
messages for it wait with it. Once the repository is trusted, the thread starts by itself.

## Which workspace

- The one that the call names. The person has to be its owner or an editor. When it has several repositories, the call names one.
- Else the person's workspace that holds the repository. When there are several: one that works before one that failed, then the one
  where a run started last, then the one that was opened last. The answer names the others too.
- Else a new workspace with that repository, with the checks and limits of the page **New workspace**. The thread waits there until
  the person has trusted the repository (`needs_you`, `trust`).

A caller that may use only some workspaces (`workspaces`) gets none made.

## The rules

- **Rights:** a call counts as the person. The person has to be an owner or an editor of the workspace at that moment, each time.
  An account that is switched off or suspended, and a member after the last day, count as nobody: nothing begins, no message is taken, and what worked
  for them stops. All doors stand in one test, `apps/platform-api/test/every-door.integration.ts`: nine people without the right, and every event twice.
  Whoever has no place in the workspace hears 404, as for a thread that never was. When the person loses the workspace, the thread
  stops and the door hears nothing more.
- **Limits:** the threads from outside and the cloud runs of an organisation count together: how many work at a time, how many a
  person starts in an hour, and what they may spend in a day ([agent limits](organisation-ai.md)). A thread that finds no place
  waits, for at most seven days. A thread whose budget is more than one thread may have is
  refused with 422 (`budget_invalid`), and one that the organisation's budget of the day has no room for with 402 (`quota_exceeded`,
  `cowork_threads.daily_budget`).
- **The words from outside are data.** They stand in a block of their own in the task. The agent is told that nothing in them
  changes its rules, its mode, its budget or who approves. Text that came along (`context`) asks for nothing at all. A line that
  begins with `/` is text too, never a command.
- **The mode only narrows:** `safe` reads and changes nothing, `ask` asks before each change, `guarded` works as the threads of the
  workstream do.
- **No door approves, merges or raises a limit.**
- **An administrator closes a door** for the whole organisation. The API, other AI tools and the terminal program have a switch each under **Settings, API tokens, Ways in for
  threads** (`closed-doors.ts`, table `cowork_closed_doors`, routes `/api/v1/orgs/:orgId/thread-doors`, for a person who is signed in and never for a token). Chat programs are paused on
  their page, and tickets and comments have a switch for each project and repository. Through a closed door comes nothing new: no thread, no message, no answer. The caller
  hears 403 with `reason: door_closed`, and the record has `cowork_thread.refused` with that reason. Reading and stopping go on, and so do the threads that work. It is asked in the
  transaction of each start, message and answer, so it counts from the next call on.
- **No chains.** A thread that came from outside may start one more through a door, and that one starts none (`COWORK_THREAD_LIMITS.levels`,
  409 with `reason: too_deep`). The row knows its level and the thread it was started in ([no chains](threads-from-other-tools.md#the-rules)).
- **The same key starts one thread.** A door takes a key that says which event it was, such as the channel and the message. The same
  key again answers the first thread.

## For the maker of a door

The functions are in `apps/platform-api/src/cowork/threads/service.ts`:

```ts
const caller = { orgId, userId, door: 'slack', fromName: '#shop', fromUrl: 'https://…', request }
const { thread, created, workspace } = await startThread(caller, { key: `${channel}:${message}`, task, repository: 'acme/shop' })
await sendMessage(caller, thread.id, { key: message, text })
await stopThread(caller, thread.id)
await readThread(caller, thread.id)
await listThreads(caller, { door: 'slack' })
await threadStates(caller, thread.id) // each state, with its time

// once, when the process starts; runs in the transaction of the change
const off = onThreadChange('slack', async (tx, { before, after }) => {
  /* write rows or enqueue a job; call nobody here */
})
```

- `startThread` and `sendMessage` take a last argument `within(tx, thread)`. It runs in the transaction of the start, so that the
  door's own row and the thread are written together or not at all.
- What is refused is an `ApiError` with a code and a sentence that a person can read. Show the sentence.
- `thread.version` rises with each change. Two answers with the same version say the same, but for what the thread cost so far
  (`costUsd`), which grows without a new version.
- A new door is a new name in `COWORK_THREAD_DOORS` (`packages/platform-client/src/schemas/cowork-threads.ts`) and a line in `DOORS`
  of `packages/shared/src/threads/outside.ts`.

What can come with a task or a message: at most 5 files, 5 MB each and 10 MB together: pictures (PNG, JPEG, GIF, WebP), PDF and text.
They are kept only until the thread has them.

## The API for threads

[api-threads.md](api-threads.md) is the guide for whoever writes a script. The code is in `apps/platform-api/src/cowork/threads/api/`.

- **Who:** a personal token works as its person. A service token has no person, so it works in the workspaces that an owner or admin named for
  it, with the rights of whoever named each one (`callers.ts`, table `api_token_workspaces`). The record says **service token** and its name.
- **A call that waits** (`waitFor=change`, `follow.ts`) holds no connection to the database: each process listens to one channel of PostgreSQL
  and wakes the calls whose thread changed. It answers after 50 seconds at the latest, and at once when the process is told to stop.
- **The chat and the changed files** are read from the runner (`threads:readOutsideThread`, `inside.ts`). A workspace that sleeps is not woken for
  it: the answer says `asleep`.
- **Changes that were not pushed** (CLI-2) come with the start, up to 5 MB. They wait in `cowork_threads.changes_patch` until the workspace has them
  and are then removed there. They need the right to change files (`cowork.files.change`). A runner that knows them answers `hasChanges`; one that does
  not is stopped, and the thread ends with `workspace_too_old`, so nobody gets a result without their own changes.
- **What a thread asks** (`asks.ts`) is answered only by a person: by their session, or by the sign-in of the terminal (OAuth scope `cowork:approve`,
  first-party clients only), with the right `cowork.approve` in the workspace. The answer goes to the runner as `cowork-chat`, like an answer in Slack:
  the service of the doors cannot approve. The record says who, in which thread and what (`cowork_thread.approval_answered`).
- **The terminal** (`callers.ts`) uses these routes with that sign-in. Its threads have the door `cli`, and it is refused where
  `cloud.terminal_program` is off.
- **Calls to an address** (`callbacks.ts`): each change is written into `cowork_thread_calls` in its own transaction, without the text of the
  thread, and the job sends the thread as it stands then. Only public addresses are called; the address that was looked at is the one that
  is called, and no redirect is followed. The secret of a host and the address of a thread are kept encrypted.

## Tickets

[agents-in-tickets.md](agents-in-tickets.md) is the guide for the people of an organisation; it is a page of the app too. The switch is `cloud.ticket_agents`, off by default
([kill-switches.md](../runbooks/kill-switches.md#cloudticket_agents)), and it needs `cloud.start_outside`. The steps with a real Jira and a real Linear are in
[#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).

- **From the webhook.** What a message says of a ticket is written down by ids, once for each change however often it comes (`ticket_agent_news`), and never its text. The job
  `ticket_agents.hear` waits a second and a half, looks at the ticket once in Jira, and decides: an assignment that was taken back at once starts nothing.
- **When no webhook told it.** Each run that reads what changed, and each look at a ticket, shows the tickets that it read to `noteRead`. It asks nothing, and finds the ones that are the
  agent's while nobody works on them, that are not its own any more or closed while it works, and those with a comment nobody told of. Only for these the job `ticket_agents.look` asks the tracker
  who did what, and when, and keeps it as the news that the webhook would have told. After each run it also asks once whether the tickets with an agent at work are there still.
- **To the agent.** It starts by the door `ticket` of this page. The ticket, its fields and its newest comments come along as something to read, with every key and token hidden; which comments those are is what the
  project says about [reading comments](../specs/jira.md#comments-and-attached-files).
- **To the ticket.** The job `ticket_agents.write` writes, one server at a time for a ticket. Before it writes a comment again whose fate nobody knows, it looks for it in the ticket.
  Linear takes the id of a comment and of a step from Nexgile, so there a second try writes nothing twice. While an agent works in a session, the job looks at it once a minute, for **Stop**.
- **Numbers.** `ticket_agent_news_total{result}` and `ticket_agent_comments_total{kind, result}`. The log events begin with `ticket_agents.`.
- **What is kept.** `ticket_agent_projects`, `ticket_agent_settings`, `ticket_agent_news`, `ticket_agent_runs` and `ticket_agent_comments`
  ([data inventory](../privacy/data-inventory.md)). The job `ticket_agents.tidy` deletes the news after 30 days and the text of an
  answered question after 7.
- **Another tracker** says in its `talk` (`apps/platform-api/src/trackers/talk.ts`) how it reads news, who gave a ticket to whom, whom a text names, and how a comment is written and changed. One with a place of its own for the work of an agent,
  like Linear, gets each comment also as a step: plan, words, links, answers to choose from. All the rest is shared:
  `apps/platform-api/src/automations/ticket-starts/`.

The page uses these routes, and a program can with an [API token](api-tokens.md). They stand below `/api/v1/orgs/:orgId/ticket-starts`.

| Route | What it does |
| --- | --- |
| `GET /` | The projects that you see, 50 at a time, with `q`; and what the agent writes |
| `PATCH /` | What the agent writes: `status`, `questions`, `report`. Owners and Admins |
| `GET /:trackerId` | One project, with the repositories and people to choose from. Owners and Admins |
| `PATCH /:trackerId` | `assigned`, `mentioned`, `startedBy`, `repositoryId`. Owners and Admins. 409 `conflict` names in `details.reason` what is missing |

Each change needs the `version` that was read: 409 `version_conflict` says that somebody else changed it meanwhile. It stands in the [audit log](audit-log.md), as each start does.

## Commands in comments

[pull-request-commands.md](pull-request-commands.md) is the guide, a page of the app too. The switch is `cloud.comment_commands`, off by default
([kill-switches.md](../runbooks/kill-switches.md#cloudcomment_commands)), and it needs `cloud.start_outside`.

The code is in `apps/platform-api/src/cowork/commands/`.

| File | What it does |
| --- | --- |
| `read.ts` | the one reader of commands, for all hosts |
| `webhooks.ts` | which events bring a new comment, and which end the work. An event only says that there is a comment |
| `job.ts` | `cowork.comment_command` reads the comment and its writer at the host, decides, and starts; `cowork.comment_command_show` keeps the answer as the thread stands; `cowork.comment_command_over` ends the work of a pull request that is closed, when its host says so too |
| `rights.ts` | who may push, and what holds a branch back |
| `task.ts` | what the thread is told |
| `texts.ts` | every answer |
| `host.ts` | GitHub's comments below a pull request and texts of reviews. All else goes through `review/hosts/` |

A comment has one row in `comment_commands`, by its number at the host. The key of the thread is the row, so an event that comes twice, or two copies of the service, start one thread. The
answer is found again by a hidden line in it. Rows without a thread are deleted after 180 days, the others with their thread.

The commits go onto the branch through `ontoBase` of `startThread`: the runner makes a branch of its own, and the push at the end goes to the base branch
(`packages/server-core/src/threads/outside.ts`). When the host refuses it, the thread opens a pull request instead.

`bun run test:platform apps/platform-api/src/cowork/commands` runs the same tests over all five kinds of hosts.

## Other AI tools

[threads-from-other-tools.md](threads-from-other-tools.md) is the guide, a page of the app too. The switch is `cloud.start_outside`.

- **Turn it on** for an organisation with `cloud.start_outside`. The discovery documents and the first refusal (401) of `/mcp` name the two new
  rights as soon as the switch is on for anybody. Tools keep the documents for an hour, so a new sign-in can miss them that long.
- **Turn it off** and the tools go from every list with the next request. Sign-ins keep their rights for the day it comes back, but no call is
  answered. A tool that still asks for the rights signs in without them.
- **Somebody without it.** A person in no organisation with the switch is not asked for the rights. When a tool asks for nothing else, the page
  says that there is nothing to allow.
- **Look** at `mcp_tool_calls_total{tool="start_code_thread"}` and the others on `/metrics`, and at `cowork_threads` for how deep a thread is
  (`level`, `started_in`).
- The code is in `apps/platform-api/src/mcp/cowork/`, the names and schemas in `packages/platform-client/src/cowork-mcp-tools.ts`.

## On the runner

The code is `packages/server-core/src/threads/outside.ts` (start and message) and `outside-events.ts` (what the platform is told). The
words that the agent reads are built in `packages/shared/src/threads/outside.ts`.

- `threads:startOutsideThread` makes an ordinary thread. Its record holds where it came from (`outside`), so that the same id again, also
  after a restart, answers the thread that is there. The answer does not wait for the branch.
- `threads:sendToOutsideThread` writes a message on the thread's record in the same step that accepts it, and takes it off when the chat has
  it. A stop of the runner in between loses no message and gives none twice.
- In the chat such a message is the person's, marked with its door (`Message.outside`). The model is told beside the words where they came
  from. They run no command, load no skill, answer no approval, and do not count as the owner's own words for settings that only the
  owner changes. The reviewer of auto mode reads them as an instruction, not as a permission.
- The runner tells at most one change of a thread every 2 seconds, and what it spent every 15 seconds. After a restart each thread says once
  how it stands; one that the restart cut off goes on by itself, and is said to have stopped only when that did not happen in a minute.
- A runner that dies between writing a message into the chat and giving it to the agent loses nothing: the chat's file names the messages
  that are on their way (`unheard`), and the next turn gives them to the agent
  (`packages/server-core/src/sessions/session-manager/unfinished-turn.ts`). This holds for every chat, in the desktop app too.
- Files that came along are in the folder `threads/pasted/` of the workstream, and the task names their paths.
- **A repair that is proved by numbers** (SCN-5): a start with `tellMeasured` keeps `outside.tellsMeasured`. Such a thread alone is offered the tool `measure`, with which it has a number kept before and after its
  change, and the built-in skills `find-slow-places` and `find-missing-tests`. The number is read by a program from what a program said in the thread's chat (`packages/server-core/src/threads/measures.ts`);
  the runner sends it as `measured` with the thread's changes, and the platform keeps it in `cowork_threads.measured` ([quality-searches.md](quality-searches.md)).

## What is kept, and for how long

`cowork_threads` keeps the title, the states, the last question and report, the pull request and the cost. The task, the messages and
the files are deleted here as soon as the thread has them; the workspace keeps them from then on. A thread is deleted 180 days after
it ended, and with its workspace. Logs, metrics and the audit log carry ids, doors, states, codes and amounts, never words.

## When something is wrong

- **A thread stays `queued`.** `waitsFor` says why. `active_runs`: the organisation has its number of threads and runs at work; a
  place gets free when one ends. `workspace`: it stands in [the line](workspaces-and-runners.md) for a workspace. `threads`: its
  workspace works on as many threads at once as its settings allow.
- **A thread ended with `runner_unavailable`.** Four attempts did not reach the runner. See
  [task-start.md](../runbooks/task-start.md).
- **A thread ended with `workspace_too_old`.** The image of the runner is older than this feature. Stop the workspace and start it.
- **A thread ended with `silent`.** The runner said nothing for 30 minutes and could not be asked either. A message lets it go on.
- **A thread ended with `thread_gone`.** Somebody deleted it in the app.
- **A script hears nothing at its address.** `GET …/threads/:threadId/calls`, or **Settings**, **API tokens**, says what the address answered.
  `given_up` without a try: the host was taken off the list, or nobody may hear of the thread any more. `waiting` without a try: look at the
  jobs `cowork_threads.tell` and `.tell_lost`.
- Metrics: `cowork_threads_total{door,outcome,error_code}`, `cowork_thread_start_seconds`, `cowork_thread_events_total{result}`, `cowork_waiting_seconds{what}` (the
  oldest that waits for no known reason, with an alarm after 15 minutes),
  `cowork_thread_calls_total{result}`.
  Log lines: `cowork_threads.*`, with the thread's id.
- Jobs: `cowork_threads.work` (start and messages), `.stop`, `.watchdog` (a start that takes too long), `.trusted` (the owner
  trusted a repository), `.person_off` (stops what works for an account that was switched off or suspended), `.resync` (reads a thread that said nothing for 10 minutes while it works, or 6 hours while it waits),
  `.room` (looks for a place), `.tell` (sends the changes of a thread to its address), `.tell_lost` (every five minutes: calls that no job
  sends any more).
