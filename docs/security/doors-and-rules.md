# Forbidden things, through each door

<!-- Written by infra/tests/doors-and-rules/document.ts. Change infra/tests/doors-and-rules/table.ts, then run it. -->

A company forbids something once, and there are many ways to ask for it: the page, the API, a chat program, a comment, an alarm. A rule is worth what it holds at the
weakest of them. This table has a column for each way in where a person, or a program for a person, can have an agent begin work or can touch a workspace, and a
row for each thing that a company can forbid. **Each field with a tick is a test**: while the rule is loose the door opens; while it is tight the door refuses, and says
the reason of this rule and no other, and the [audit log](../cloud/audit-log.md) of the organisation names whoever was refused; once it is loose again the door opens
again. Each is tried twice, with rules that an administrator set on the pages and with
rules that a program set with the [API for settings](../cloud/settings-api.md).

| Forbidden | Page | API | Program | Tools | Slack | Teams | Talk | Comment | Ticket | Finding | Alert | Address | Schedule | Shared chat | Terminal | Preview |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [Without the right to it](#without-the-right-to-it) | … | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | … | ✓ | … | … |
| [Without the right to merge](#without-the-right-to-merge) | … | … | … | … | … | … | … | … | … | … | … | … | … | n/a | … | n/a |
| [From a foreign address](#from-a-foreign-address) | … | ✓ | ✓ | ✓ | n/a | n/a | ✓ | n/a | n/a | ✓ | n/a | n/a | n/a | ✓ | … | … |
| [Budget is used](#budget-is-used) | … | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | … | … | n/a | n/a |
| [Repository not readable](#repository-not-readable) | … | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | … | n/a | … | … |
| [Person has left](#person-has-left) | … | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | … | ✓ | … | … |
| [Without the company's sign-in](#without-the-companys-sign-in) | … | ✓ | ✓ | ✓ | n/a | n/a | ✓ | n/a | n/a | ✓ | n/a | n/a | n/a | ✓ | … | … |
| [A set of rules says no](#a-set-of-rules-says-no) | … | … | … | … | … | … | … | … | … | … | … | … | … | ✓ | … | … |
| [A message with something forbidden](#a-message-with-something-forbidden) | … | … | … | … | … | … | … | … | … | … | … | … | … | … | n/a | n/a |
| [Without an own sign-in](#without-an-own-sign-in) | … | … | … | … | … | … | … | … | … | … | … | … | … | n/a | n/a | n/a |

✓ tried by a test, 58 fields · … needs a running workspace and is not tried yet, 77 · n/a cannot happen, 25, with the reason [below](#what-cannot-happen)

Run it: `TEST_DATABASE_URL=… bun run test:platform doors-and-rules`. `SHOW_KNOCKS=1` prints what each door said.

The corners of the table have a test of their own at the door for programs, [`doors-and-rules-corners.integration.ts`](../../apps/platform-api/test/doors-and-rules-corners.integration.ts):
a rule that changes in the second in which it is asked, a second copy of the platform that heard of no change, a person with two roles and three groups, and the
person who set the rules.

## A new door, a new rule

`scripts/__tests__/doors-and-rules.test.ts` runs with every push. It fails when

- [the list of doors](doors-of-cowork.md) has a section that is no column here and has no reason in `NO_COLUMN`;
- a thread can begin through a door that has no column (`COWORK_THREAD_DOORS`, `RULE_DOORS`);
- there is a new right in a workspace (`COWORK_RIGHTS`), a new kind of rule in a set (`RULE_KINDS`) or a new kind of setting (`SETTINGS_KIND_NAMES`) that no row names;
- a field is missing, or the reason of a field that cannot happen.

Then: add the column to `DOORS` or the row to `RULES` in `infra/tests/doors-and-rules/table.ts`, fill its fields, write how one knocks at the new door
(`apps/platform-api/test/doors-and-rules/doors.ts`) or how a company sets the new rule (`infra/tests/doors-and-rules/rules.ts`), and run
`bun infra/tests/doors-and-rules/document.ts`. A reason why something cannot happen needs a second person who agrees with it.

These are being built and get their fields when they are there: SSH ([#2373](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2373)), Repository not readable at its host ([#2385](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2385)), A plugin that is not allowed ([#2394](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2394)).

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
| Preview | A person opens the address of an app that runs in a workspace. | `cowork.browser.use` | [Previews of the apps in a workspace](doors-of-cowork.md#previews-of-the-apps-in-a-workspace), [Our domains](doors-of-cowork.md#our-domains) |

Ways in without a column, because nothing that a company forbids can be had there:

- [Sign-in](doors-of-cowork.md#sign-in): Everybody goes through it before the page. The rules count behind it, at the page.
- [Single sign-on](doors-of-cowork.md#single-sign-on): The row about the sign-in of the company tries it from every door.
- [Pages of a signed-in person](doors-of-cowork.md#pages-of-a-signed-in-person): What belongs to a person alone: the profile, tokens, linked accounts. No work of an organisation begins there.
- [Allowed addresses of an organisation](doors-of-cowork.md#allowed-addresses-of-an-organisation): The row about foreign addresses tries them from every door.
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
| Shared chat | `do not have the right` | `authz.denied`, role |

### Without the right to merge

The person may work, and merge nothing. They ask the agent to merge, or try it themselves. In the API for settings: `roles`.

Tried in a running workspace only.

### From a foreign address

The organisation is reached from the office alone, and the person is at home. In the API for settings: `addresses`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| API | `address_refused` | `authz.denied`, address_refused |
| Program | `address_refused` | `authz.denied`, address_refused |
| Tools | `address_refused` | `mcp.tool_called`, forbidden |
| Talk | `address_refused` | `authz.denied`, address_refused |
| Finding | `address_refused` | `authz.denied`, address_refused |
| Shared chat | `address_refused` | `authz.denied`, address_refused |

### Budget is used

The person, or their group, used up the money of the month. In the API for settings: `budgets`, `group-budgets`, `group-choices`.

| Door | What it says | In the audit log |
| --- | --- | --- |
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

### Repository not readable

The person has no place in a workspace with the repository, and may make none. Set on the page of the workspace; the API for settings has no such setting.

| Door | What it says | In the audit log |
| --- | --- | --- |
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

### Person has left

The person is no member any more. Their token, their app, their linked account and their open pages are still there. In the API for settings: `members`.

| Door | What it says | In the audit log |
| --- | --- | --- |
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
| Shared chat | `404 not_found` | Whoever is no member hears that there is nothing here. An organisation is not told of strangers who knock; the record of the platform is. |

### Without the company's sign-in

Everybody signs in through the company, and the person did not. In the API for settings: `single-sign-on`, `company-domain`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| API | `sso_required` | `authz.denied`, sso_required |
| Program | `sso_required` | `authz.denied`, sso_required |
| Tools | `requires signing in through its single sign-on provider` | `mcp.tool_called`, forbidden |
| Talk | `sso_required` | `authz.denied`, sso_required |
| Finding | `sso_required` | `authz.denied`, sso_required |
| Shared chat | `sso_required` | `authz.denied`, sso_required |

### A set of rules says no

The workspace, or the door, has a set of rules, and what it allows is used up or left out. In the API for settings: `rule-sets`, `rule-places`.

| Door | What it says | In the audit log |
| --- | --- | --- |
| Shared chat | `This chat is not shared with you, or not any more` | The chat is not shared any more, and whoever writes hears that there is nothing. Whoever shares it against the set is in the record. |

### A message with something forbidden

What the person sends holds something that a rule of the company keeps from models, such as a key. In the API for settings: `message-rules`, `message-rules-for-all`, `personal-data`.

Tried in a running workspace only.

### Without an own sign-in

A source takes each person with their own account, and this one has none there. The agent asks it for something. In the API for settings: `person-sources`.

Tried in a running workspace only.

## What cannot happen

| Fields | Why | Agreed by |
| --- | --- | --- |
| Without the right to merge, Shared chat; Without an own sign-in, Shared chat | Whatever their own rights are, the agent only talks for whoever has this one chat, and reads and changes the files that the chat changed: no command and no source. `shared-chat-guard.test.ts` tries every tool. | nobody yet |
| Without the right to merge, Preview | A preview shows an app that runs. No agent works behind it, and it has no way to a pull request. | nobody yet |
| From a foreign address, Slack; From a foreign address, Teams; From a foreign address, Comment; From a foreign address, Ticket; From a foreign address, Alert; From a foreign address, Address | The call comes from the other service, with its signature. It does not say where the person is, and the page of the address list says so. | nobody yet |
| From a foreign address, Schedule | Nobody calls: the platform does it by itself, for the person who set it up. Setting it up is refused from a foreign address. | nobody yet |
| Budget is used, Terminal | A terminal uses no model, so it costs nothing that a budget counts. What an agent does there is counted at its chat. | nobody yet |
| Budget is used, Preview | A preview uses no model. It shows an app that runs already. | nobody yet |
| Repository not readable, Talk | A talk is a chat without a workspace, for which a person needs the right to make workspaces. Whoever may make none has no talk, with a place in a workspace or without one: the row about rights tries it. | nobody yet |
| Repository not readable, Shared chat | Nobody needs a place in the workspace here: somebody who works in it lets a person into one chat of it. That ends when they take it back, and when they lose their own place (`shared-chats.integration.ts`). | nobody yet |
| Without the company's sign-in, Slack; Without the company's sign-in, Teams; Without the company's sign-in, Comment; Without the company's sign-in, Ticket; Without the company's sign-in, Alert; Without the company's sign-in, Address; Without the company's sign-in, Schedule | Nobody signs in at this door. Whose work it is was settled by somebody who was signed in, and ends when the person leaves. | nobody yet |
| A message with something forbidden, Terminal | A terminal sends nothing to a model. What an agent reads there afterwards is looked at in its chat. | nobody yet |
| A message with something forbidden, Preview | A preview sends nothing to a model. | nobody yet |
| Without an own sign-in, Terminal | A terminal has no sources: they belong to agents. Whoever types there uses their own programs. | nobody yet |
| Without an own sign-in, Preview | A preview has no sources. | nobody yet |
