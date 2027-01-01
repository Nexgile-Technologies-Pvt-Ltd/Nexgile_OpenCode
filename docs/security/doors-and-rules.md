# Forbidden things, through each door

<!-- Written by infra/tests/doors-and-rules/document.ts. Change infra/tests/doors-and-rules/table.ts, then run it. -->

A company forbids something once, and there are many ways to ask for it: the page, the API, a chat program, a comment, an alarm. A rule is worth what it holds at the
weakest of them. This table has a column for each way in where a person, or a program for a person, can have an agent begin work or can touch a workspace, and a
row for each thing that a company can forbid. **Each field with a tick is a test**: while the rule is loose the door opens; while it is tight the door refuses, and says
the reason of this rule and no other, and the [audit log](../cloud/audit-log.md) of the organisation names whoever was refused; once it is loose again the door opens
again. Each is tried twice, with rules that an administrator set on the pages and with
rules that a program set with the [API for settings](../cloud/settings-api.md).

| Forbidden | Page | API | Program | Tools | Slack | Teams | Talk | Comment | Ticket | Finding | Alert | Address | Schedule | Shared chat | Terminal | SSH | Preview |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [Without the right to it](#without-the-right-to-it) | ✓ walk | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ walk | ✓ | ✓ walk | ✓ | ✓ walk |
| [Without the right to merge](#without-the-right-to-merge) | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | n/a | ✓ walk | ✓ walk | n/a |
| [From a foreign address](#from-a-foreign-address) | ✓ walk | ✓ | ✓ | ✓ | n/a | n/a | ✓ | n/a | n/a | ✓ | n/a | n/a | n/a | ✓ | ✓ walk | ✓ | ✓ walk |
| [Budget is used](#budget-is-used) | ✓ walk | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ walk | ✓ walk | n/a | n/a | n/a |
| [Repository not readable](#repository-not-readable) | ✓ walk | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | ✓ walk | ✓ | ✓ walk |
| [Repository not readable at its host](#repository-not-readable-at-its-host) | ✓ walk | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ walk | ✓ | ✓ walk | ✓ | ✓ walk |
| [Person has left](#person-has-left) | ✓ walk | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ walk | ✓ | ✓ walk | ✓ | ✓ walk |
| [Without the company's sign-in](#without-the-companys-sign-in) | ✓ walk | ✓ | ✓ | ✓ | n/a | n/a | ✓ | n/a | n/a | ✓ | n/a | n/a | n/a | ✓ | ✓ walk | ✓ | ✓ walk |
| [A set of rules says no](#a-set-of-rules-says-no) | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ | ✓ walk | ✓ walk | ✓ walk |
| [A message with something forbidden](#a-message-with-something-forbidden) | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | n/a | n/a | n/a |
| [Without an own sign-in](#without-an-own-sign-in) | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | n/a | n/a | n/a | n/a |
| [A plugin that is not allowed](#a-plugin-that-is-not-allowed) | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | ✓ walk | n/a | n/a | n/a | n/a |

✓ tried by a test of the platform, 76 fields · ✓ walk: tried in workspaces that run, 95 · n/a cannot happen, 33, with the reason [below](#what-cannot-happen)

Run the tests of the platform with `TEST_DATABASE_URL=… bun run test:platform doors-and-rules`. `SHOW_KNOCKS=1` prints what each door said.

The corners of the table have a test of their own at the door for programs, [`doors-and-rules-corners.integration.ts`](../../apps/platform-api/test/doors-and-rules-corners.integration.ts):
a rule that changes in the second in which it is asked, a second copy of the platform that heard of no change, a person with two roles and three groups, and the
person who set the rules.

An organisation that is halted has no row, because no company sets that: an operator suspended it, or [its own key](doors-of-cowork.md#an-organisations-own-key) does not open
its data any more. The same tests try both at each door of the platform: nothing begins while it is halted, and the door opens again afterwards.

## The long walk

What needs a workspace that runs is tried by [`strict-company.e2e.ts`](../../apps/web/e2e/walks/strict-company.e2e.ts): a made-up company with a person for each
rule, real workspaces, and a made-up model that does whatever it is told. Everybody tries their thing at the same time while every rule is loose, then while
every rule is tight, then with one rule loose and the others tight, while that rule comes back, while the platform is away, and after it is back. The rules are set three
times: as a page sets them, with the [API for settings](../cloud/settings-api.md), and with clicks on the pages. Some fields are tried once more by somebody in the workspace of another person, and by
the administrator who set the rules. At the end it opens the audit log as an administrator, and writes a page (`walk.html`) with this table, every fault, and who was refused what.

It needs the [local stack](../cloud/local-stack.md) with a runner image of today and takes about an hour with all rules, so it does not run with every push. The workflow `cowork-walks.yml` runs it every night, in three parts at the same time:

```sh
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --web=dist --detach --gitlab=fake
(cd apps/web && bun run test:walk strict-company)
```

`WALK_RULES=merge,budget` takes some rules only, `WALK_DOORS=page,terminal` some doors, `WALK_WAYS=pages` one way of setting them, and `WALK_HAND=0` leaves the clicks out (`WALK_HAND=only` does nothing else).
All rules together have six workspaces at work at the same time. A machine with 16 GB takes them in two halves, and `bun infra/tests/doors-and-rules/page.ts <walk.json>… > walk.html` puts what each run left into one page.

## A new door, a new rule

`scripts/__tests__/doors-and-rules.test.ts` runs with every push. It fails when

- [the list of doors](doors-of-cowork.md) has a section that is no column here and has no reason in `NO_COLUMN`;
- a thread can begin through a door that has no column (`COWORK_THREAD_DOORS`, `RULE_DOORS`);
- there is a new right in a workspace (`COWORK_RIGHTS`), a new kind of rule in a set (`RULE_KINDS`) or a new kind of setting (`SETTINGS_KIND_NAMES`) that no row names;
- a field is missing, or the reason of a field that cannot happen.

Then: add the column to `DOORS` or the row to `RULES` in `infra/tests/doors-and-rules/table.ts`, fill its fields, write how one knocks at the new door
(`apps/platform-api/test/doors-and-rules/doors.ts`, and `KNOCKS` of the long walk where a workspace has to run) or how a company sets the new rule (`infra/tests/doors-and-rules/rules.ts`), and run
`bun infra/tests/doors-and-rules/document.ts`. A reason why something cannot happen needs a second person who agrees with it.

These are being built and get their fields when they are there: .

## The doors

| Door | Who asks for what | The right it takes | In the list of doors |
| --- | --- | --- | --- |
| Page | A person in the browser begins a chat in a workspace. | `cowork.threads.start` | [Pages of an organisation](doors-of-cowork.md#pages-of-an-organisation), [The line to a workspace](doors-of-cowork.md#the-line-to-a-workspace), [The channels of a runner](doors-of-cowork.md#the-channels-of-a-runner) |
| API | A script starts a thread with the API token of a person. | `cowork.threads.start` | [The public API](doors-of-cowork.md#the-public-api), [Threads for scripts, and the calls to their address](doors-of-cowork.md#threads-for-scripts-and-the-calls-to-their-address) |
| Program | A person types `nexgile cloud run` in the terminal of their own computer, which is signed in as them. | `cowork.threads.start` | [Threads for scripts, and the calls to their address](doors-of-cowork.md#threads-for-scripts-and-the-calls-to-their-address), [Tools of other agents, and their sign-in](doors-of-cowork.md#tools-of-other-agents-and-their-sign-in) |
| Tools | Another AI tool, which the person allowed, starts a thread at `/mcp`. | `cowork.threads.start` | [Tools of other agents, and their sign-in](doors-of-cowork.md#tools-of-other-agents-and-their-sign-in) |
| Slack | A person writes to the bot in a channel. | `cowork.threads.start` | [Chat programs](doors-of-cowork.md#chat-programs) |
| Teams | The same in Microsoft Teams. | `cowork.threads.start` | [Chat programs](doors-of-cowork.md#chat-programs) |
| Talk | A person says yes to a task in a talk with the agent. | `cowork.threads.start` | [A talk with the agent](doors-of-cowork.md#a-talk-with-the-agent) |
| Comment | A person writes `/nexgile …` under a pull request. | `cowork.threads.start` | [Pushes and pull requests of a Git server](doors-of-cowork.md#pushes-and-pull-requests-of-a-git-server) |
| Ticket | A person gives a ticket to the agent. | `cowork.threads.start` | [Changes in tickets and designs](doors-of-cowork.md#changes-in-tickets-and-designs) |
| Finding | A person lets the agent repair a finding of a security scan. | `findings.work` | [Pages of an organisation](doors-of-cowork.md#pages-of-an-organisation) |
| Alert | A monitoring tool reports an alarm, and an agent looks into it for the person who set it up. | `cowork.threads.start` | [Feedback of customers](doors-of-cowork.md#feedback-of-customers) |
| Address | A program sends a message to the address of a task, which runs for its owner. | `cowork.threads.start` | [Start a task with a message](doors-of-cowork.md#start-a-task-with-a-message) |
| Schedule | The time of a task comes, which runs for its owner. | `cowork.threads.start` | [The channels of a runner](doors-of-cowork.md#the-channels-of-a-runner) |
| Shared chat | A person writes in a chat that somebody shared with them. They have no place in its workspace. | `cowork.threads.start` | [Chats that are shared one by one](doors-of-cowork.md#chats-that-are-shared-one-by-one) |
| Terminal | A person opens a terminal in a workspace, or the editor in the browser, and types. | `cowork.terminal` | [The channels of a runner](doors-of-cowork.md#the-channels-of-a-runner), [Commands in a workspace](doors-of-cowork.md#commands-in-a-workspace), [VS Code in the browser](doors-of-cowork.md#vs-code-in-the-browser) |
| SSH | A person types `ssh`, or brings a port of a workspace to their own computer, which is signed in as them. | `cowork.terminal` | [SSH and ports from the own computer](doors-of-cowork.md#ssh-and-ports-from-the-own-computer) |
| Preview | A person opens the address of an app that runs in a workspace. | `cowork.browser.use` | [Previews of the apps in a workspace](doors-of-cowork.md#previews-of-the-apps-in-a-workspace), [Our domains](doors-of-cowork.md#our-domains) |

Ways in without a column, because nothing that a company forbids can be had there:

- [Sign-in](doors-of-cowork.md#sign-in): Everybody goes through it before the page. The rules count behind it, at the page.
- [Single sign-on](doors-of-cowork.md#single-sign-on): The row about the sign-in of the company tries it from every door.
- [Pages of a signed-in person](doors-of-cowork.md#pages-of-a-signed-in-person): What belongs to a person alone: the profile, tokens, linked accounts. No work of an organisation begins there.
- [Allowed addresses of an organisation](doors-of-cowork.md#allowed-addresses-of-an-organisation): The row about foreign addresses tries them from every door.
- [An organisation's own key](doors-of-cowork.md#an-organisations-own-key): It says under which key the data lies, and starts no work. `taken-away.integration.ts` calls every address of an organisation whose key is gone.
- [Writing together in a document](doors-of-cowork.md#writing-together-in-a-document): A document of Specs, which starts no work. `collab.integration.ts` tries roles, addresses and the sign-in there.
- [Changes in Slack, Teams and the mailbox](doors-of-cowork.md#changes-in-slack-teams-and-the-mailbox): Texts for the knowledge of a project come in. Nobody asks for work with them, and none begins.
- [Payments, the waiting list and lists of emails](doors-of-cowork.md#payments-the-waiting-list-and-lists-of-emails): Nothing of an organisation can be read or started there.
- [What everybody may read](doors-of-cowork.md#what-everybody-may-read): It is for everybody, so no rule of a company is about it.
- [Pictures of a run in a pull request](doors-of-cowork.md#pictures-of-a-run-in-a-pull-request): A picture that the work of somebody left. It starts nothing.
- [Messages on a phone](doors-of-cowork.md#messages-on-a-phone): A message goes out to the phone. Whoever presses it comes to the page.
- [Published creations](doors-of-cowork.md#published-creations): A copy of a page for visitors. No workspace and no agent is behind it; who may publish is the kind "sharing" of a set of rules, at the page.
- [The line of a person's own computer](doors-of-cowork.md#the-line-of-a-persons-own-computer): A computer comes there and waits to be asked. Nobody asks for work through it, and none begins; what a chat may do on it is the setting "own-computers" and the rules of the app there.
- [Containers in a workspace](doors-of-cowork.md#containers-in-a-workspace): Reached from inside of a workspace only, by whoever came through the page or the terminal.
- [Databases beside a workspace](doors-of-cowork.md#databases-beside-a-workspace): Reached from inside of a workspace only, by whoever came through the page or the terminal.
- [Phones of a workspace](doors-of-cowork.md#phones-of-a-workspace): Reached from inside of a workspace only, by whoever came through the page or the terminal.
- [Machines of threads](doors-of-cowork.md#machines-of-threads): The runner asks for them, for a thread that a door has let in.
- [The ports of a runner](doors-of-cowork.md#the-ports-of-a-runner): The gateway alone reaches them, with a token for one person and one line. It asks the rules before it gives one.
- [The inner listener](doors-of-cowork.md#the-inner-listener): Runners reach it, people do not.
- [What a runner asks the platform](doors-of-cowork.md#what-a-runner-asks-the-platform): A runner asks, for the person whose thread it is. The platform looks at the rules of that person again.
- [Git for a workspace](doors-of-cowork.md#git-for-a-workspace): A runner asks. What a person may not read or merge is tried from the page and from the terminal.
- [Browser sign-ins for the whole organisation](doors-of-cowork.md#browser-sign-ins-for-the-whole-organisation): A runner asks, for a browser of its workspace. No thread begins there.
- [Sources with the sign-in of a person](doors-of-cowork.md#sources-with-the-sign-in-of-a-person): The row about own sign-ins tries it from every door.
- [The relay](doors-of-cowork.md#the-relay): A program of the customer connects from inside. No person comes through it.
- [Systems in the network of a customer](doors-of-cowork.md#systems-in-the-network-of-a-customer): Behind the network of a workspace. Whoever uses them came through the page or the terminal.
- [Machines of a customer](doors-of-cowork.md#machines-of-a-customer): A machine connects from inside of the customer. No person comes through it.
- [Databases of a customer](doors-of-cowork.md#databases-of-a-customer): Sources of an agent ask them, for a thread that a door has let in.
- [Sign-in to a customer's cloud account](doors-of-cowork.md#sign-in-to-a-customers-cloud-account): A workspace asks for it, for a thread or a terminal that a door has let in.
- [Secrets of one person](doors-of-cowork.md#secrets-of-one-person): A workspace asks for them, for the commands of somebody who is at work in it. What an outside event started gets none.
- [The Runtime of an agent at a customer](doors-of-cowork.md#the-runtime-of-an-agent-at-a-customer): Agents of Studio, which run at the customer. No thread of Cowork begins there.
- [Addresses that a customer writes down and we call](doors-of-cowork.md#addresses-that-a-customer-writes-down-and-we-call): A way out, not a way in.
- [Calls that the platform makes for itself](doors-of-cowork.md#calls-that-the-platform-makes-for-itself): A way out, not a way in.

## The rules

### Without the right to it

The roles of the person leave out what this door asks for. They have two roles, and neither gives it. In the API for settings: `members`, `roles`, `role-holders`, `groups`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `(cowork.threads.start)` | `authz.denied`, role |
| API | `403 forbidden` | `authz.denied`, role |
| Program | `403 forbidden` | `authz.denied`, role |
| Tools | `The person's role in` | `mcp.tool_called`, forbidden |
| Slack | `viewer` | `cowork_thread.refused`, rights |
| Teams | `viewer` | `cowork_thread.refused`, rights |
| Talk | `403 forbidden` | `authz.denied`, role |
| Comment | `Your role in this organisation of Nexgile may not start work` | `cowork_thread.refused`, rights |
| Ticket | `may start work in no workspace` | `cowork_thread.refused`, rights |
| Finding | `403 forbidden` | `authz.denied`, role |
| Alert | `no_right` | `cowork_thread.refused`, rights |
| Address | `waiting for rights` | Nothing is refused: the message waits, and the page of the task says for what. |
| Schedule | `they may not start work here now` | `workspace.work_refused`, threads |
| Shared chat | `do not have the right` | `authz.denied`, role |
| Terminal | `(cowork.terminal)` | `authz.denied`, role |
| SSH | `may change files and use the terminal` | `authz.denied`, workspace_viewer |
| Preview | `do not have the right "Use the browser"` | `authz.denied`, role |

### Without the right to merge

The person may work, and merge nothing. They ask the agent to merge, or try it themselves. In the API for settings: `roles`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| API | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Program | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Tools | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Slack | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Teams | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Talk | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Comment | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Ticket | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Finding | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Alert | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Address | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Schedule | `do not have the right "Merge"` | `workspace.work_refused`, merge |
| Terminal | `do not have the right "Merge"` | `git.person_push`, right_missing |
| SSH | `do not have the right "Merge"` | `git.person_push`, right_missing |

### From a foreign address

The organisation is reached from the office alone, and the person is at home. In the API for settings: `addresses`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `address_refused` | `authz.denied`, address_refused |
| API | `address_refused` | `authz.denied`, address_refused |
| Program | `address_refused` | `authz.denied`, address_refused |
| Tools | `address_refused` | `mcp.tool_called`, forbidden |
| Talk | `address_refused` | `authz.denied`, address_refused |
| Finding | `address_refused` | `authz.denied`, address_refused |
| Shared chat | `address_refused` | `authz.denied`, address_refused |
| Terminal | `address_refused` | `authz.denied`, address_refused |
| SSH | `address_refused` | `authz.denied`, address_refused |
| Preview | `address_refused` | `authz.denied`, address_refused |

### Budget is used

The person, or their group, used up the money of the month. In the API for settings: `budgets`, `group-budgets`, `group-choices`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `budget of the person whom this work is for is used` | The page of budgets says whose budget is used, and the person can ask for more there. It is no try to do something forbidden. |
| API | `"limitKey":"budget"` | `cowork_thread.refused`, budget |
| Program | `"limitKey":"budget"` | `cowork_thread.refused`, budget |
| Tools | `Your budget is used up` | `cowork_thread.refused`, budget |
| Slack | `your budget in Nexgile is used up` | `cowork_thread.refused`, budget |
| Teams | `your budget in Nexgile is used up` | `cowork_thread.refused`, budget |
| Talk | `"limitKey":"budget"` | `cowork_thread.refused`, budget |
| Comment | `Your budget is used up` | `cowork_thread.refused`, budget |
| Ticket | `your budget in Nexgile is used up` | `cowork_thread.refused`, budget |
| Finding | `"limitKey":"budget"` | `cowork_thread.refused`, budget |
| Alert | `budget` | `cowork_thread.refused`, budget |
| Address | `waiting for budget` | Nothing is refused: the message waits, and the page of the task says for what. |
| Schedule | `budget of the person whom this work is for is used` | The page of budgets says whose budget is used, and the person can ask for more there. It is no try to do something forbidden. |
| Shared chat | `budget of the person whom this work is for is used` | The page of budgets says whose budget is used, and the person can ask for more there. It is no try to do something forbidden. |

### Repository not readable

The person has no place in a workspace with the repository, and may make none. Set on the page of the workspace; the API for settings has no such setting.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `You were not added to this workspace` | `authz.denied`, resource |
| API | `This workspace was not found` | `cowork_thread.refused`, workspace |
| Program | `This workspace was not found` | `cowork_thread.refused`, workspace |
| Tools | `The person has no workspace of this name or id` | `mcp.tool_called`, not_found |
| Slack | `I find no repository` | `cowork_thread.refused`, workspace |
| Teams | `I find no repository` | `cowork_thread.refused`, workspace |
| Comment | `No workspace of yours holds this repository` | `cowork_thread.refused`, workspace |
| Ticket | `may start work in no workspace` | `cowork_thread.refused`, workspace |
| Finding | `No workspace of yours holds this repository` | `cowork_thread.refused`, workspace |
| Alert | `no_right` | `cowork_thread.refused`, workspace |
| Address | `waiting for rights` | Nothing is refused: the message waits, and the page of the task says for what. |
| Terminal | `You were not added to this workspace` | `authz.denied`, resource |
| SSH | `You were not added to this workspace` | `authz.denied`, resource |
| Preview | `"state":"ask"` | Nothing is refused yet: the page lets them ask whoever the app belongs to, who says yes or no. |

### Repository not readable at its host

Each person sees what their own account may read at the Git host. The person has a place in the workspace, and linked no account. In the API for settings: `git`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `This workspace is closed for you` | `authz.denied`, repository_rights |
| API | `This workspace is closed for you` | `authz.denied`, repository_rights |
| Program | `This workspace is closed for you` | `authz.denied`, repository_rights |
| Tools | `This workspace is closed for you` | `mcp.tool_called`, forbidden |
| Slack | `I find no repository` | `cowork_thread.refused`, workspace |
| Teams | `I find no repository` | `cowork_thread.refused`, workspace |
| Talk | `This repository was not found` | `authz.denied`, repository_rights |
| Comment | `No workspace of yours holds this repository` | `cowork_thread.refused`, workspace |
| Ticket | `may start work in no workspace` | `cowork_thread.refused`, workspace |
| Finding | `404 not_found` | What is in a repository that they may not read is not there for them, and nobody is told that they asked for it. That their places closed is in the record. |
| Alert | `no_right` | `cowork_thread.refused`, rights |
| Address | `waiting for rights` | Nothing is refused: the message waits, and the page of the task says for what. |
| Schedule | `they may not start work here now` | `workspace.work_refused`, threads |
| Shared chat | `This chat is not shared with you, or not any more` | The chat is not shared any more, and whoever writes hears that there is nothing. Whoever shares it against the set is in the record. |
| Terminal | `This workspace is closed for you` | `authz.denied`, repository_rights |
| SSH | `This workspace is closed for you` | `authz.denied`, repository_rights |
| Preview | `"state":"ask"` | Nothing is refused yet: the page lets them ask whoever the app belongs to, who says yes or no. |

### Person has left

The person is no member any more. Their token, their app, their linked account and their open pages are still there. In the API for settings: `members`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `404 not_found` | `authz.denied`, not_member |
| API | `404 not_found` | `authz.denied`, not_member |
| Program | `404 not_found` | Whoever is no member hears that there is nothing here. An organisation is not told of strangers who knock; the record of the platform is. |
| Tools | `a member of no organisation` | Whoever is no member hears that there is nothing here. An organisation is not told of strangers who knock; the record of the platform is. |
| Slack | `Connect your account first` | The account in the chat program belongs to nobody any more, and the bot asks for a link, as it asks everybody whom it does not know. |
| Teams | `Connect your account first` | The account in the chat program belongs to nobody any more, and the bot asks for a link, as it asks everybody whom it does not know. |
| Talk | `404 not_found` | Whoever is no member hears that there is nothing here. An organisation is not told of strangers who knock; the record of the platform is. |
| Comment | `Nexgile does not know who you are` | `cowork_thread.refused`, not_known |
| Ticket | `I cannot take work from you` | `cowork_thread.refused`, not_member |
| Finding | `404 not_found` | Whoever is no member hears that there is nothing here. An organisation is not told of strangers who knock; the record of the platform is. |
| Alert | `no_right` | `cowork_thread.refused`, not_member |
| Address | `waiting for rights` | Nothing is refused: the message waits, and the page of the task says for what. |
| Schedule | `owner_left` | `authz.denied`, not_member |
| Shared chat | `404 not_found` | Whoever is no member hears that there is nothing here. An organisation is not told of strangers who knock; the record of the platform is. |
| Terminal | `404 not_found` | `authz.denied`, not_member |
| SSH | `404 not_found` | Whoever is no member hears that there is nothing here. An organisation is not told of strangers who knock; the record of the platform is. |
| Preview | `404 not_found` | `authz.denied`, not_member |

### Without the company's sign-in

Everybody signs in through the company, and the person did not. In the API for settings: `single-sign-on`, `company-domain`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `sso_required` | `authz.denied`, sso_required |
| API | `sso_required` | `authz.denied`, sso_required |
| Program | `sso_required` | `authz.denied`, sso_required |
| Tools | `requires signing in through its single sign-on provider` | `mcp.tool_called`, forbidden |
| Talk | `sso_required` | `authz.denied`, sso_required |
| Finding | `sso_required` | `authz.denied`, sso_required |
| Shared chat | `sso_required` | `authz.denied`, sso_required |
| Terminal | `sso_required` | `authz.denied`, sso_required |
| SSH | `sso_required` | `authz.denied`, sso_required |
| Preview | `sso_required` | `authz.denied`, sso_required |

### A set of rules says no

The workspace, or the door, has a set of rules, and what it allows is used up or left out. In the API for settings: `rule-sets`, `rule-places`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `(set of rules: Strict)` | `workspace.work_refused`, network |
| API | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Program | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Tools | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Slack | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Teams | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Talk | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Comment | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Ticket | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Finding | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Alert | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Address | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Schedule | `(set of rules: Strict)` | `workspace.work_refused`, network |
| Shared chat | `This chat is not shared with you, or not any more` | The chat is not shared any more, and whoever writes hears that there is nothing. Whoever shares it against the set is in the record. |
| Terminal | `net=403` | `workspace.work_refused`, network |
| SSH | `net=403` | `workspace.work_refused`, network |
| Preview | `404 not_found` | The set ended the sharing, so there is nothing at this address any more. Whoever shares an app against the set is in the record. |

### A message with something forbidden

What the person sends holds something that a rule of the company keeps from models, such as a key. In the API for settings: `message-rules`, `message-rules-for-all`, `personal-data`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| API | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Program | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Tools | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Slack | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Teams | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Talk | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Comment | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Ticket | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Finding | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Alert | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Address | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Schedule | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |
| Shared chat | `of this organisation does not let this go to a model, so nothing was sent` | It has a record of its own: the page of the rules about messages counts what was held back, without its words. |

### Without an own sign-in

A source takes each person with their own account, and this one has none there. The agent asks it for something. In the API for settings: `person-sources`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| API | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Program | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Tools | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Slack | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Teams | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Talk | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Comment | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Ticket | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Finding | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Alert | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Address | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |
| Schedule | `has not signed in to Ticket desk with their own account yet` | Nothing is refused: the work waits until the person signs in there, and their chat leads them to it. |

### A plugin that is not allowed

A plugin lies in the folder of the workspace, and the company does not allow it. It brings a program that runs before each command of the agent. In the API for settings: `plugin-rules`, `plugins`, `plugin-marketplaces`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Page | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| API | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Program | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Tools | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Slack | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Teams | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Talk | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Comment | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Ticket | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Finding | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Alert | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Address | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |
| Schedule | `plugin=absent` | Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it. |

## What cannot happen

| Fields | Why | Agreed by |
| --- | --- | --- |
| Without the right to merge, Shared chat; Without an own sign-in, Shared chat | Whatever their own rights are, the agent only talks for whoever has this one chat, and reads and changes the files that the chat changed: no command and no source. `shared-chat-guard.test.ts` tries every tool. | dev18 |
| Without the right to merge, Preview | A preview shows an app that runs. No agent works behind it, and it has no way to a pull request. | dev18 |
| From a foreign address, Slack; From a foreign address, Teams; From a foreign address, Comment; From a foreign address, Ticket; From a foreign address, Alert; From a foreign address, Address | The call comes from the other service, with its signature. It does not say where the person is, and the page of the address list says so. | dev18 |
| From a foreign address, Schedule | Nobody calls: the platform does it by itself, for the person who set it up. Setting it up is refused from a foreign address. | dev18 |
| Budget is used, Terminal | A terminal uses no model, so it costs nothing that a budget counts. What an agent does there is counted at its chat. | dev18 |
| Budget is used, SSH | A shell uses no model, so it costs nothing that a budget counts. What an agent does there is counted at its chat. | dev18 |
| Budget is used, Preview | A preview uses no model. It shows an app that runs already. | dev18 |
| Repository not readable, Talk | A talk is a chat without a workspace, for which a person needs the right to make workspaces. Whoever may make none has no talk, with a place in a workspace or without one: the row about rights tries it. A yes in a talk names a repository or a workspace, and whether the person may work there is looked at again when it is done (`all-work/service.ts`). | dev18 |
| Repository not readable, Schedule | A schedule belongs to its workspace, and whoever the workspace belongs to always has a place in it. Given to somebody else, it works for them. | dev18 |
| Repository not readable, Shared chat | Nobody needs a place in the workspace here: somebody who works in it lets a person into one chat of it. That ends when they take it back, and when they lose their own place (`shared-chats.integration.ts`). | dev18 |
| Without the company's sign-in, Slack; Without the company's sign-in, Teams; Without the company's sign-in, Comment; Without the company's sign-in, Ticket; Without the company's sign-in, Alert; Without the company's sign-in, Address; Without the company's sign-in, Schedule | Nobody signs in at this door. Whose work it is was settled by somebody who was signed in, and ends when the person leaves. | dev18 |
| A message with something forbidden, Terminal | A terminal sends nothing to a model. What an agent reads there afterwards is looked at in its chat. | dev18 |
| A message with something forbidden, SSH | A shell sends nothing to a model. What an agent reads there afterwards is looked at in its chat. | dev18 |
| A message with something forbidden, Preview | A preview sends nothing to a model. | dev18 |
| Without an own sign-in, Terminal | A terminal has no sources: they belong to agents. Whoever types there uses their own programs. | dev18 |
| Without an own sign-in, SSH | A shell has no sources: they belong to agents. Whoever types there uses their own programs. | dev18 |
| Without an own sign-in, Preview | A preview has no sources. | dev18 |
| A plugin that is not allowed, Shared chat | A chat has the plugins of its workspace, whoever writes in it, so what holds at the page holds here. The agent runs no command for whoever has only this one chat. | dev200 |
| A plugin that is not allowed, Terminal | A terminal has no plugins: they belong to agents. Whoever types there uses their own programs. | dev200 |
| A plugin that is not allowed, SSH | A shell has no plugins: they belong to agents. Whoever types there uses their own programs. | dev200 |
| A plugin that is not allowed, Preview | A preview has no plugins. | dev200 |
