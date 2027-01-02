# Sets of rules

An organisation has one set of rules for everybody. Where some code, some people or some runs need stricter ones, it makes a **set of rules** with a name
("Strict", "Trying things out", "Payments"), says in it only what differs, and gives it to a repository, a group, a workspace, a scheduled task, an automation or a
door for threads from outside (CTL-6, issue #2386). This page is for the person who makes such sets, and for whoever runs or changes the service.

It stands behind the switch [`cloud.rule_sets`](../runbooks/kill-switches.md#cloudrule_sets), off by default. Without it the routes answer 403
`feature_disabled`, no set counts anywhere, and nothing is deleted.

## How it works

- **A set only makes things stricter.** Each rule of it stands beside what the organisation says, and the stricter one counts. A set can never allow more than
  the organisation, and the page shows a rule that changes nothing as such.
- **Where several sets meet, the strictest counts for each single rule.** A workspace can hold the set of its repository, one of the group of the person who
  writes, and one of the scheduled task that runs. "What holds here?" shows for each rule what counts, and which set makes it so.
- **A set of a repository or a workspace** counts for everything in the workspace: chats, threads, sub-tasks, scheduled runs and its own machine for a thread.
- **A set of a repository or a workspace can open [a system of your own network](inner-systems.md)**, which an Owner or Admin chose under **Network access**. This is the one thing that a
  workspace has more through a set, and it is not a rule of the set: **Network access** names the sets, and a deleted set opens nothing.
- **A set of a [group](groups.md)** counts for the work of the people in it, in every workspace. Where several people write to one chat, the sets of all of them count. A sub-task
  and a thread have the people of the chat that started them. What nobody started counts as the work of the owner of the workspace.
- **A set of a task, an automation or a door** counts for the work that comes from it, and for all threads and sub-tasks that it starts.
- **A change holds within a minute**, without a restart: the runner hears of it with its next heartbeat. A turn that works with a model that is no longer allowed
  stops and says why. A thread goes on by itself once the model is allowed again. In a chat the person picks another one; the coordinator of a project where nobody chose a
  model takes one that is allowed, and its own again when the rules let it. A chat whose permission mode a set lowered stays there until somebody raises it.
  Secrets that a set takes away are gone for every command that starts from then on; one that runs already keeps what it began with. One
  that is allowed again comes with the next message. A smaller machine comes with the next start of the workspace, because a start makes the machine new; the page says so. What was shared further than a set
  allows is closed at the next visit, and leaves the lists within five minutes.

## The rules

| Rule | What it says | The strictest of two | Who holds it |
| --- | --- | --- | --- |
| `models` | only these models: words of the organisation (**Recommended**, **Strong**, **Quick**) and names, with `*` for any signs | what both allow | the runner, before each call of a model |
| `mode` | the highest permission mode | the lower one | the runner, at each step of an agent |
| `approvals` | what a person says yes to each time, whatever the mode: commands, pushes, pull requests, sources, the web | all of both | the runner, at each step. It reads a command as the shell does: quotes inside of a word, an alias that the line itself gives and a command that is handed to another program (`find -exec`, `git rebase -x`) change nothing, and a word that only the shell can read (`git $WHAT`) counts as a push. So does a commit that goes to the server without Git: through its API, or with a tool of a source such as `push_files` |
| `network` | only these addresses, with or without the registries of packages | what both allow | the proxy of the chat's sandbox, and the web tools |
| `sources` | only these sources and MCP servers | what both allow | the runner, when a source is offered and at each call |
| `skills` | only these skills | what both allow | the runner, when a skill is offered and at each use |
| `plugins` | only these [plugins](plugin-rules.md) | what both allow | the runner, before anything of a plugin is used |
| `givenPlugins` | these plugins are always there; each has to be on the organisation's list | all of both, but for those that the other one does not allow | the runner, in the same place |
| `secrets` | only these of the secrets that the workspace gets otherwise | what both allow | the platform for the sets of the workspace, when it hands secrets out; the runner for those of a person, a task, an automation or a door, for each command |
| `threadsAtOnce` | how many threads of a workspace work at the same time | the smaller number | the coordinator: the others wait and say why |
| `threadsADay` | how many threads a workspace starts in a day | the smaller number | the coordinator, and the doors from outside |
| `mergeWhenReady` | nobody switches on that a pull request of an agent merges when it is ready | off | the runner: it can not be switched on, and does not merge where it was on before |
| `sharing` | how far apps, files and chats may be shared | the smaller circle | the platform for apps and chats, when something is shared and at each visit; the runner for creations |
| `size` | the largest machine | the smaller one | the platform, when a machine is made, gets another size or starts, also after a crash and for a thread's own machine |

How far something is shared, from the smallest circle to the largest: nobody, the workspace, named people, the organisation, everybody with the link and a password.
For an app of a workspace that is whom its address lets in ([previews.md](previews.md)). A chat of a specification needs "the workspace", a copy of a creation to send
"named people", and publishing a creation "everybody".

Who types in a terminal of the workspace is a person like any other: the terminal has the network and the secrets that the rules of everybody at it allow. The same holds for [the editor in the browser](web-editor.md), which runs like a terminal of its one person.

`mergeWhenReady` is about the switch in this product. Whoever turns on the same thing on the page of the Git server itself does that with their own rights there, and
the rules of the protected branch decide.

`network` never cuts off the Git host of the workspace's repositories (with its interface, where that has an address of its own), the platform itself or the services of the AI connections: without them nothing would work at
all. Everything else that is not named is refused, also for commands of the agent and for the tests that they run.

Two sets stand ready to begin with: **Strict** (asks before everything, packages only, four threads, nothing is shared or merges by itself) and **Trying things out**
(auto mode, two threads at a time and twenty a day, a small machine). They are ordinary sets: change them or delete them.

## Who tried it

When a rule keeps an agent, a terminal or a schedule from something, whoever wanted it reads the sentence that says so and names the set. A thread that reports that it waits for a
key or an address which the rules hold back is told once which set it is, so that the person reads it too. Whether somebody entered that key is not said: not everybody may know which secrets there are. Administrators read it in the
[audit log](audit-log.md) as `workspace.work_refused`: when, in which workspace and chat, for whom, which rule, and for `network` which address. The same row says when a
[right was missing](roles.md#what-the-agent-may-do-for-somebody) (`by`: `right`). No command, file name or message is in it.

- An agent that is refused often tries again, and one page can ask for a hundred addresses. So the same thing stands there once an hour for a chat and its person, and at
  most 20 things of one chat in an hour.
- Somebody who has left is named too, if they had worked in the workspace within the last 30 days.
- `threadsAtOnce` refuses nothing: the others wait, and the chat of the workstream says so. `mode`, `approvals`, `secrets` and `size` hold before the work begins or ask a person first.
- What a rule for messages finds has [a list of its own](message-rules.md). What the platform refuses at a door has rows of its own ([threads-from-other-tools.md](threads-from-other-tools.md)).
- A size or a sharing that the platform itself refuses because of a set stands there as `authz.denied`, with the person, the action `rule_set.size` or `rule_set.sharing`
  and the reason `rule_set`. Where the organisation's own rules for apps, chats and published pages say no, the reason is `preview_rules`, `shared_chat_rule` or `reach`.
- A workspace whose runner is older than this tells nothing until it starts with today's image. What it cannot send while the platform is away it sends later.

## How a workspace gets them

The platform puts together which sets can hold for some work in a workspace, signs the answer with its own key for that machine alone, and says its version in
each heartbeat. The runner asks for the answer when it is another one, checks the signature, the machine, the time and the version, and keeps it in a file of its
own that no command of an agent can reach.

- An answer that was changed on the way, that is older than the one it has, or that is meant for another machine is refused. Until a genuine one comes all sets that
  the runner knows count for everybody, the refusals say so, and the operator reads `runner_rules_refused` in the log.
- When the platform is away the rules stay as they are. After 24 hours without an answer all sets that the runner knows count for everybody, because it cannot know who
  is in which group any more; the refusals say so.
- When the disk of the workspace is full the new answer holds all the same. It cannot be kept then, so the file goes, and the runner writes it as soon as there is
  room again: filling the disk is no way back to the rules of before.
- When the runner starts and gets no answer, it takes the one of its file. With none at all it is as strict as it can be, until it gets one: no agent works.
- When the switch is turned on for an organisation whose workspaces run, nothing is refused before the first answer is there, some seconds later. If none comes
  within a minute, or one that is not genuine, the runner is as strict as it can be.
- A runner that is too old for a kind of rule holds the others and says so. **What holds here?** names the workspace and the rule that does not hold there yet: it does
  once the workspace has started with the new version.

## A workspace that runs an older version

A workspace keeps the program that it started with until it stops and starts again, by itself when nobody worked in it for a while (30 minutes, unless somebody set another
time). A program of before a rule cannot hold it, and nobody stops a workspace for that: it may be in the middle of somebody's work. So the pages say where a rule does not hold yet.

- A runner says which rules it holds seconds after its start and after each change. What the one before it said is forgotten at each start, because an update can be taken back, or be
  tried with some workspaces first.
- A workspace that runs for two minutes and said nothing has a program from before the sets of rules. Nothing that came with them or later holds there: no set, no list of plugins, no
  rule for messages; a chat goes on behind the end of a [budget in money](budgets.md), and an agent merges for a person whose [role](roles.md) no longer allows it. What the platform checks itself holds all the
  same: who may open the workspace and start work there, which secrets it gets, its size, and how far something is shared.
- The pages of the sets of rules, the roles and the budgets name these workspaces, and so do those of the [plugins](plugin-rules.md) and the [messages](message-rules.md).
  **Settings, Workspaces** marks them in the list, where an administrator stops them; after the next start everything holds. **What holds here?** names each rule of a set that does not hold.
- The same is said of a runner that names a kind of rule that it does not know, or that does not look at messages where the organisation can have rules for them.
- In the code: `apps/platform-api/src/modules/rule-sets/older.ts`. Whoever adds a rule that a runner holds needs nothing more when it travels with the sets. A rule that goes another way is
  not held by older programs either, and needs its page to name them (`OlderWorkspaces` in `apps/web/src/settings/components/`).

## The API

| Route | What it does |
| --- | --- |
| `GET /api/v1/orgs/:orgId/rule-sets` | all sets with their rules and places, and what the organisation itself says |
| `POST /api/v1/orgs/:orgId/rule-sets` `{ name, description?, ready?, rules }` | makes one; 409 `name_taken`, 422 `limit_reached` at 200 sets |
| `PATCH /api/v1/orgs/:orgId/rule-sets/:setId` `{ expectedVersion, name?, description?, rules? }` | changes it; 409 `version_conflict` when somebody else was first |
| `DELETE /api/v1/orgs/:orgId/rule-sets/:setId?expectedVersion=&evenInUse=` | deletes it, and with it the [rules for messages](message-rules.md) that hold only with it; 409 `rule_set_in_use` when it holds somewhere and `evenInUse=true` is missing |
| `GET /api/v1/orgs/:orgId/rule-sets/:setId/places?q=&offset=` | where it holds, 50 on a page |
| `POST /api/v1/orgs/:orgId/rule-sets/:setId/places` `{ to: [{ kind, id, workspaceId? }] }` | gives it to a `repository`, `group`, `directory` (a group of the company's directory), `workspace`, `task` (with its workspace), `automation` or `door`; up to 100 at once, all or none |
| `DELETE /api/v1/orgs/:orgId/rule-sets/:setId/places/:placeId` | takes it away |
| `GET /api/v1/orgs/:orgId/rules-here?userId=&workspaceId=&repositoryId=` | "What holds here?": each rule, what counts, and what makes it so; everybody asks it for themselves |

All of them need the right "Manage sets of rules" (`rules.manage`; Owners and Admins, and [own roles](roles.md) that have it), and a token the scope `rules:write`
([api-tokens.md](api-tokens.md)). `rules-here` and the search for places are for people only. Each change is in the [audit log](audit-log.md) as `rule_set.created`,
`.changed`, `.deleted`, `.given` or `.taken`, with the kinds of rules and never with their content.

Two things come with a set besides its rules: [systems of your network](inner-systems.md) that are open for it, and a [cloud sign-in](cloud-sign-in.md) for it. Giving such a set to
a further place opens them there, so it needs the right for that as well: `organisation.change` for systems (a repository or a workspace), `secrets.manage` for a cloud sign-in (any
place), and a token a scope for it. Without it the answer is 403 `right_missing` with the `rights` that are missing. Taking a set away needs neither.

## For whoever changes the code

- The kinds and their form: `packages/platform-client/src/schemas/rule-sets.ts` (`RULE_KINDS`, `SetRules`). How two meet: `packages/shared/src/rule-sets/join.ts`,
  one function for the runner, the platform and the page.
- **A new kind** needs a line in `SetRules` and `RULE_KINDS`, its way to join in `join.ts`, a part that holds it, a row on the page, a line above, and its case in
  `apps/cloud-runner/src/rules/__tests__/rules.test.ts` ("no kind is shown that nobody holds"), which fails for a kind that nobody holds.
- What the platform holds itself: `apps/platform-api/src/modules/rule-sets/hold.ts`. What a runner gets: `runner.ts` beside it, and
  `packages/platform-client/src/internal/rules.ts` for its form. What a runner does with it: `apps/cloud-runner/src/rules/`.
- Engine code asks `rulesOfSession(sessionId)` of `@nexgile/shared/rule-sets/in-force`. On the desktop and in tests nobody answers, so nothing is held.
- That answers only in the runner's own process. The agent's commands and the pages it fetches start in a process of its own (`packages/pi-agent-server`), which
  holds what it is told: the addresses, and the secrets that a command does not get any more (`set_rules`, `chat-rules.ts` there; before its first call, at each
  change and before each answer to a call). Whatever else starts something in another process has to tell it too. `apps/web/e2e/rule-sets-in-a-workspace.e2e.ts`
  tries every kind of rule from inside a real workspace.
- Whatever refuses something for a rule or a missing right calls `noteRefusedWork` of `@nexgile/shared/rule-sets/refused-work` where it is tried, not where it is only asked
  (a list of what is offered). The runner makes the event `work.refused` of it (`apps/cloud-runner/src/refused-work.ts`), the platform the row (`apps/platform-api/src/cowork/refused-work.ts`).
- Tables: `org_rule_sets`, `org_rule_set_places` and `workspace_rules_held` ([database.md](database.md)).
