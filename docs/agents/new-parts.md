# New parts: switches, recipes and words

For whoever builds something new for Studio, the Runtime or the kits. It says how a new part is switched on for one area only, which files have to change for a new kind of step, a new kind of connection and a new field, and which word stands for which thing.

What was decided, and what stays as it is, stands in [ADR 0037](../adr/0037-studio-without-gaps.md). Where a new file goes, stands in [ADR 0033](../adr/0033-studio-runtime-and-adk.md#decision).

## Turn a part on and off

Administrators do it on the page **New parts** in the Console, the last one under **Set up**. Auditors see the same page without buttons. It lists every part with one sentence about it, how it was tried, what it needs and whether it is on.

1. **Turn on …** asks for a reason and says before: which parts go on with it, what can leave the network, and what works better with something that is not there yet. A part that needs something that is missing cannot go on. Its row says what, with a link to where that is set up.
2. Within five seconds the part is on in every running copy of the program. Its pages stand in the navigation, its routes answer, and its work in the background begins. Nothing is restarted, and runs that are open go on.
3. The **switch** of a part that is on turns it off. The page first counts what works with it: open conversations, schedules, connections, packages. All of that waits. Nothing is deleted, and it goes on when the part is on again. When a rule becomes looser without the part, such as content checks that are stricter in the Console than in the file, a second administrator has to agree. Whoever has a page of the part open at that moment, such as a conversation, reads that it is turned off and that nothing is lost, and the page opens by itself when the part is on again.
4. Below the list stands who turned which part, when and why. The same stands in the [record of the area](record.md) as a change of the setting `parts.<name>`.

| What you see | Why |
| --- | --- |
| "On, by the settings file" and no switch | The settings file names the part under `features`. Take it out there, and it goes off with the next start |
| "The settings file lets no page turn it" | `locked: [parts]` or `locked: [parts.<name>]` |
| "Goes on with …" | The part is turned on, and a part under it is off. It goes on by itself with that one |
| "Waits for a second administrator" | `twoPeople: [parts]`, or a rule that would become looser: somebody else agrees or refuses on the same page |
| Whoever writes to the bot of a channel hears that it is switched off | `channels` or `chat` is off. Each place hears it once an hour at the most |

A program can do the same: `GET /api/v1/areas/<area>/new-parts` lists the parts and `POST` turns them, for people who administer the area and never for a key ([the API](runtime-openapi.json)). In an older Runtime there is no such page, and only `features` in the settings file turns a part on. While copies of the old and of the new release run beside each other during an update, a part that somebody turns on answers only where the new release runs. Turn it on when the last old copy is gone.

## The switches of an area

A new part of the Runtime is off until an administrator turns it on, or the settings file names it for an area, `features: [chat, files]`. The names, and what each one is, stand in [the settings of the Runtime](runtime.md#new-parts-of-an-area).

- What nobody turned on is off. The program reads the file at its start. Until the next start nothing of a change in the file holds, and the log says so (`settings_file_changed`). What is turned on the page holds within five seconds.
- An unknown name, a name in capitals and a name that stands there twice are mistakes in the settings: the program does not start, and says the name, its line and the names that exist.
- People with a role in the area see on its page **Overview** in the Console what is on. `GET /api/v1/areas/<area>` and `GET /api/v1/me` have it as `features`, and without the field nothing is on. Nobody else is told.
- A Runtime from before does not know `features`. It does not start with it, and names the line. Take the line out, or bring the newer version.

On a developer's machine: `bun run agents:dev --features=chat,files` switches both on for the area Finance, and Support has none ([local-stack.md](local-stack.md)). What is not named there, you turn on the page.

**In code**, off means that nothing of the part is there:

| Where | What to write |
| --- | --- |
| A route of the Runtime | `feature: 'chat'` in its line of the table (`apps/agent-runtime/src/http/routes.ts`). While it is off, people of the area get 404 as at an address that was never there, and everybody else the same answer as always. The description of the API names the switch |
| Anything else in the Runtime | `hasFeature(settings, area, 'chat')` of `apps/agent-runtime/src/features.ts`, **each time** and never once at the start: the answer changes while the program runs. Work in the background asks it for each area and in each round, and does nothing for one that has it off. What an open stream shows ends with `StreamKind.isOn` (`src/events`) |
| A page of the Console | `feature: 'chat'` in its line of `PAGES` (`apps/agent-console/src/pages/index.ts`). Its `group` says under which heading of the menu it stands, and it stands beside the other pages of that group. While it is off, the page is neither in the navigation nor behind its address. A part of a page looks at `area.features` |
| A package that needs the part | The Runtime says at the installation which switch is missing, by its name, and does not activate the release |
| A new part | One entry in `packages/agent-spec/src/parts/area-parts.ts`: its name, one sentence in English and German, what it needs, the parts under it, what leaves the network, how it was tried and its guide. The Runtime, the page **New parts**, the page **Overview** and the table of [runtime.md](runtime.md#new-parts-of-an-area) take it from there. Then `cd packages/agent-spec && bun run docs`. A test says what is missing in it |
| What stands still without it | A count in `apps/agent-runtime/src/new-parts/stops.ts`, when the part has work of its own, such as open conversations: whoever turns it off reads it first. A rule that holds only with the part belongs into `looser` in `area-settings-part.ts`, so that nobody loosens it alone |

Test each part twice: switched on, and switched off. What was written while it was on stays when it is switched off, and is there again when it is on.

## On from the start

What nobody turned on is off, in every area and every organisation. Which parts will be on by themselves in **new** ones, and in which order, is written down and tested, and today it is switched off: a new area and a new organisation begin with nothing.

| Step | What is in it | Parts of an area | Groups of Studio |
| --- | --- | --- | --- |
| 1 | Needs nothing, and sends nothing out of the company's network until an administrator names a place, such as the address that a schedule calls | `settings`, `changes_overview`, `runs`, `usage`, `budgets`, `schedules`, `tours` | `org`, `flw`, `lib` |
| 2 | Needs only what is there anyway: the models that the area has chosen for its agents, or a Runtime. Nothing goes anywhere else | `chat`, `files`, `questions`, `answer_sources`, `quality` | `cht`, `fil` |
| None | Something comes first: a decision of the customer, something to set up, or a try with a real account | All others | All others |

The last column of [the parts of an area](runtime.md#new-parts-of-an-area) and of [the groups of Studio](#the-switches-of-studio) says it for each one, with what comes first.

- **What exists keeps what it has.** What an area or an organisation began with is written down once, when it is made (`areas.parts_from_start`, `org_studio_parts.from_start`). A newer release never turns a part on in one that is there already, and one that takes a step back never turns a part off.
- **It goes off like any other part**, by an administrator on the page **New parts** or by an Owner or Admin on **New parts of Studio**, with a reason. The page says "On from the start" for a part that nobody has turned yet. In the settings file, `locked: [parts.<name>]` keeps a part away from new areas too.
- **In an area for tests** (`forTests: true` in the settings file) an administrator turns on everything that can go on with one press, **All on, for this test area**. In an area for real work each part is a decision of its own.

**To turn a step on**, whoever makes a release writes its number into the one line `ON_FROM_THE_START` of `packages/agent-spec/src/parts/by-default.ts`, and renews the tables with `cd packages/agent-spec && bun run docs`. The tests hold both directions: `new-parts-start.integration.ts` of the Runtime, `from-start.integration.ts` of Studio. It is the decision of the owner of the product, so nobody writes a number there along the way.

## Tests with every part on

A test runs with its part and without all others, because that is what a company has at first. Whoever turns on everything finds other mistakes: two parts that want the same place, a menu that is too long, work in the background that adds up. So the same tests run a second time with every part on:

| What | How |
| --- | --- |
| A Runtime on your own machine | `bun run agents:dev --features=all` |
| Integration tests of the Runtime | `NEXGILE_TEST_PARTS=all bun test ./apps/agent-runtime/src/__tests__/<file>.integration.ts` |
| The Console in a browser | `cd apps/agent-console && NEXGILE_TEST_PARTS=all bun run test:e2e --project=chromium` |
| Studio in a browser | `NEXGILE_TEST_PARTS=all bun run test:e2e:web -- studio/ --project=chromium` |

What they said the last time:

<!-- tests -->
| Tests, on 2027-01-01 | As each test has them | Every part on |
| --- | --- | --- |
| Runtime, integration | 7,064 green | 7,064 green |
| Console, in a browser | 3,373 green | 3,373 green |
| Studio, in a browser | 1,022 green | 1,022 green |
| Packages | 10,708 green | 10,708 green |
<!-- end -->

In CI the workflow **Every part on** ([`every-part-on.yml`](../ci.md)) does it each night, and by hand at any time: Actions → Every part on → Run workflow.

**A test that is about how something is without a part** has to say which one it means. Then it means the same in both runs: `createInstallation(change, sound, { off: ['alerts'] })` or `start({}, change, { finance: ['settings'] })` for the Runtime, `setGaps(page.request, org, 'lib', false)` for Studio. `off: 'as-written'` leaves everything as the test writes it, for one that turns parts on and off itself.

### What the parts cost

One Runtime with an area of 1,000 employees and 100 agents, where nobody works, on 31 December 2026 (4 processors, 16 GB, PostgreSQL 16 on the same machine):

| | No part on | Every part on |
| --- | --- | --- |
| A start with an empty database | 5.8 s | 5.8 s |
| A start with the database of the company | 3.5 s | 3.5 s |
| Memory after ten minutes at rest | 378 MB | 397 MB |
| Connections to the database | 13 | 19 |
| Processor in a quiet hour | 66 s | 91 s |
| Statements in a quiet hour | 132,000, together 2.8 s in the database | 264,000, together 4.1 s in the database |

A start is the middle one of five. A quiet hour is counted from ten minutes. What people, orders and agents do comes on top: [sizing.md](sizing.md) has the numbers of a full day, and [another measurement of all parts](sizing.md#with-every-new-part-on) with the time that the pages take.

After a new part with work in the background, measure again. It needs a PostgreSQL that loads `pg_stat_statements` (`shared_preload_libraries`), and nothing else that works on the machine:

```sh
cd apps/agent-runtime
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres bun run scripts/measure-parts.ts    # about 25 minutes; `1 1` after it is a short try
```

It is good when a start takes at most 2 seconds longer than with no part, the memory is at most 150 MB more, and the statements are at most three times as many.

## New parts of an organisation

Studio has 17 groups of new parts, such as **Connect systems**. Nexgile opens a group for an organisation, and its Owners and Admins turn it on and off on the page **New parts of Studio**, under **Settings** of the organisation. Everybody else in the organisation sees the same page without buttons.

1. A group that is open has a switch. **Turn on** asks for a reason, which stands in the audit log. The pages of the group are there at once for whoever turned it on, and within a minute for everybody else.
2. A group that is not open has **Ask for it**. Write in a sentence what you want to do with it. Whoever asked gets a notice and an email when it is open. It is still off then.
3. **Turn off** says before what stops, and how much of it there is: tokens of programs, a trial that runs, versions that wait for somebody. Nothing is deleted. All of it is there again when the group is on.
4. Below each group stands who turned it, when and why.

| What you see | Why |
| --- | --- |
| "These rules hold all the same" | Rules that somebody made with a part hold for everybody also while your organisation has it off: locks, rules of units, projects that only some people see, the approval of skills, the known answers that a release has to know. Otherwise one person could turn a part off to get around them. To change such a rule, turn the part on |
| "Somebody turned it meanwhile" | Another Owner or Admin was faster. The page shows how it stands now, and nothing of yours was written |
| No switch, and "This installation has no place where Runtimes of ours run" | **Runtimes hosted by us** needs a service that whoever runs Studio sets up ([trial-runtime-operators.md](trial-runtime-operators.md)) |
| "Works once a Runtime is connected" | Most groups work in a Runtime. [Connect one](connect-studio.md), and turn on the parts of the same work there, on its own page [**New parts**](#turn-a-part-on-and-off) |
| A group that was on is gone from one day to the next | Nexgile closed it. What you chose is kept, and holds again when it is open |

`GET /api/v1/orgs/<id>/studio/parts` lists the groups, also for a program with a token that may read Studio. Only people turn them.

How Nexgile opens a group, and who has what: [the runbook](../runbooks/kill-switches.md#the-new-parts-of-studio).

## The switches of Studio

Each epic of [the plan](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1959) has a [flag](../cloud/feature-flags.md) of its own in Studio, `studio.gaps.<group>`, beside `studio.enabled`. The group is the three letters of the epic. All are off for everybody. What you write in Studio is there anyway, so "Nothing more" means that a group adds nothing to it. What leaves your network at work, stands with [the parts of an area](runtime.md#new-parts-of-an-area):

<!-- groups -->
| Group | What people get | What it needs | What can leave your network | How it was tried | On from the start |
| --- | --- | --- | --- | --- | --- |
| `cht` | **[Talk with an agent](try-a-draft.md)**. Write to an agent of a draft before it is released, with two models side by side, and say in the project who may talk with it, also people without an account. | A Runtime that is connected with Studio | Nothing more | Real account, 2026-12-28. With 20 whole conversations with real models of a vendor. | Prepared, step 2 |
| `chn` | **[Teams, Slack and Telegram](channels.md)**. Agents answer where your people write already. The Console of the Runtime prepares the app of each chat program, and an administrator connects it there. | A Runtime that is connected with Studio | What people and agents write there goes through Microsoft, Slack or Telegram. | Made-up service, 2026-12-29. With made-up copies of Teams, Slack and Telegram that refuse what their documents refuse. Not with a real one yet. | After a decision: That conversations go through Microsoft, Slack or Telegram |
| `kbs` | **[Knowledge bases](knowledge-bases.md)**. Agents search in collections of documents that a department keeps up to date by itself, and every answer names its place. | A Runtime that is connected with Studio | Nothing more | Made-up service, 2026-12-29. The search with a real model on our own machine. Document systems with made-up services, not with a real account yet. | After a try: A real document system over a real account |
| `dat` | **[Ask databases](questions.md)**. People ask your databases in plain words. You say what the columns mean and who sees which rows, and a program checks every query. | A Runtime that is connected with Studio | The names of tables and columns come from the Runtime to Studio, where an administrator of the Runtime allows it. No row does. | Real account, 2026-12-29. With 60 questions to two models of a vendor over a real account, and with six real databases in containers. The warehouses in the cloud were made up. | After a decision: Whether the names of tables and columns come from a Runtime to Studio |
| `cnx` | **[Connect systems](ready-connections.md)**. A catalogue of business systems that are ready to use, MCP servers, and services taken in from a file, an address or a pasted command. A model proposes better texts for their tools. | A Runtime that is connected with Studio | The names of fields come from the Runtime to Studio, where an administrator of the Runtime allows it. No key and no record does. | Made-up service, 2026-12-29. With made-up services that refuse what the documents of the vendors refuse. Not with a real account yet. | After a decision: Which systems agents may read and change |
| `fil` | **[Files in and out](files.md)**. Agents read scans, photos, tables and emails, and write Word, PDF, Excel and PowerPoint files from your templates, and pages and data files. | A Runtime that is connected with Studio | Nothing more | Real program, 2026-12-29. With real files and a real SFTP server. Drives in the cloud were made up. | Prepared, step 2 |
| `mdl` | **[More models](models.md)**. Choose between the models of more makers by price and by your own tests, let Studio propose one for an agent, and say which one steps in when another is away. In the settings, eleven makers stand ready to choose, each with where your data goes. | A Runtime that is connected with Studio | What the models of an area for tests cost and can do comes from the Runtime to Studio, where an administrator of the Runtime allows it. No key and no text does. | Made-up service, 2026-12-31. With made-up vendors that fail in each way that the real ones document, and with made-up models of different strength. Not with two real accounts yet. | After a decision: To which other vendors of models the texts of a case may go |
| `saf` | **[Rules for contents](content-rules.md)**. Rules for every text of every agent, written in one place, approved by a second person and sent to all your Runtimes, with ready sets for laws and standards, and a report that says what is kept. | A Runtime that is connected with Studio | Which version works comes from the Runtimes to Studio, and for a law or a standard numbers out of their record. No text of a case and no name does. | Real program, 2026-12-29. With the real Studio and two real Runtimes on one machine. The checks of cloud vendors were made up. | After a decision: Who writes rules for all Runtimes, and who approves them |
| `qua` | **[Judges and simulated users](judges.md)**. Marks for what agents write, before a release and in real work, simulated users that talk with an agent, proposals for what to improve, looks at the real work that begin by themselves, and one page for the findings of all agents with messages about them. | A Runtime that is connected with Studio | A test out of a real case comes to Studio only where an administrator of the Runtime allows it, without the names of people. | Real account, 2026-12-29. The judges, the simulated users and the proposals with two models of a vendor, over a real account. | After a decision: Whether tests out of real cases come to Studio, without the names of people |
| `obs` | **[All Runtimes on one page](all-runtimes.md)**. What all your agents do and cost, who answers for each one, who builds them, and an email on Monday for whoever wants it. | A Runtime that is connected with Studio | Numbers and names of agents come from the Runtimes to Studio. No text of a case does. | Real program, 2026-12-29. With the real Studio and real Runtimes on one machine. | After a decision: Numbers and names of agents come from the Runtimes to Studio |
| `org` | **[Large organisations](units.md)**. Units with their own people and budget, projects that only some people see, groups, and locks for what nobody should change. | Nothing | Nothing more | Real program, 2026-12-29. It asks nobody outside. It was tried with the real Studio and its database. | Prepared, step 1 |
| `opn` | **[Open for programs](studio-for-programs.md)**. Tokens with exact rights for your build server and your scripts, ready code for each agent and workflow, and agents that work with agents of other makers. | Nothing | Nothing more | Real program, 2026-12-29. With programs in four languages, and with agents that were made with the kits of the protocol. No agent of another company was asked yet. | After a decision: Which programs reach Studio with a token |
| `flw` | **[More for workflows](reshape-data.md)**. Steps that rank, plan and reshape data, all kinds of decision tables with a library, workflows that use another project, a project as a file, and the design of the emails in which agents ask people. | Nothing | Nothing more | Real program, 2026-12-29. With the real Studio and the real Runtime. Emails went to a made-up mail server. | Prepared, step 1 |
| `sbx` | **[Code and computers](sealed-box.md)**. Agents calculate with code and work in a browser or at a shell of their own, also in your code repositories, in a closed place that people watch and stop. | A Runtime that is connected with Studio, with the service of the sealed boxes | Nothing more | Real account, 2026-12-29. With a real model of a vendor and real boxes, on made-up sites of ours. | After it is set up: The service of the sealed boxes at a Runtime |
| `lib` | **[Library](agents-list.md)**. Find every agent with its owner and the notes of your organisation, share skills and texts between projects, begin with ready skills and with ready projects of your industry, and work on several branches of a project. | Nothing | Nothing more | Real program, 2026-12-29. With the real Studio and the real Runtime. The ready projects work with made-up business systems, and repositories were made on made-up Git servers. | Prepared, step 1 |
| `mem` | **[Memory](memory.md)**. Say what an agent may remember from one case to the next, and what a workflow keeps for its next run. | A Runtime that is connected with Studio | Nothing more | Real program, 2026-12-31. With the real Studio, the real Runtime and its database. Memory services of other vendors were made up. | After a decision: What agents may remember about people, and for how long |
| `hst` | **[Runtimes hosted by us](trial-runtime.md)**. Try a release at once on a Runtime that we run for you for a few days, with made-up business systems. Where we offer it, order one for real work too, which we run in the region that you choose. | A place where they run, which we set up | The release and what you type in a trial are at the provider of the place until the trial ends. Do not enter real data there. A Runtime for real work, with everything in it, is in the region that you choose. | Real program, 2026-12-29. With the real program and its image on one computer. Neither a trial nor a Runtime for real work has run at a provider yet. | After a decision: A trial costs units, and somebody else runs the Runtime |
<!-- end -->

| Where | What to write |
| --- | --- |
| A route of Studio | Its id under the group in `STUDIO_GAPS` (`apps/platform-api/src/flags/registry.ts`). While the group is off it answers 403 `feature_disabled` |
| Other work of the platform | `flags.isEnabled('studio.gaps.cht', { orgId, userId })` |
| A rule that somebody makes with the group, and that binds others: a lock, an approval by a second person | `flags.holds('studio.gaps.org', { orgId })` where it is enforced. It holds also while the organisation has the group off itself. Count it under `holds` in `apps/platform-api/src/studio/parts/stops.ts` |
| Work of the group that rests while it is off | Count it under `stops` in the same file: whoever turns the group off reads it first |
| A page or a button | `useGap('cht', orgId)` of `apps/web/src/studio/gaps.ts`. It is off until the platform has said that the group is on |
| What the format of a package gets: a kind of file, a kind of step, a field, a word of a field, one of several forms of a place, a function of an expression | Its group in `packages/agent-spec/src/new-parts`. While the group is off, no list and no form of Studio offers it, the code editor neither, and the [assistant](assistant.md#what-is-not-switched-on) does not write it. Where a package has it already, it shows, and can be changed. A test compares the format with what it was before the plan, and names what has no group |
| A ready project that begins with a new part | `needs: ['cht']` in `packages/agent-spec/src/app-store/ready.ts`. It stands in the store where all of these are on |
| A test in the browser | `setFlag('studio.gaps.cht', '--allow-org', org.slug)`, as `apps/web/e2e/studio/support/studio.ts` does it for `studio.enabled` |

To open one for an organisation, so that its Owners and Admins can turn it on: `bun run admin studio open cht --org <slug> --reason "<text>" --operator <email>`. To turn it on for them: `bun run admin flags set studio.gaps.cht --enabled true --allow-org <slug> --reason "<text>" --operator <email>` ([the runbook](../runbooks/kill-switches.md#the-new-parts-of-studio)).

A flag says what Studio offers, and never what a package may hold: a package with a new step can be opened, checked, compared and released where the group is off.

## Recipes

Each recipe is a list to tick. It names every file that has to know the new thing. The compiler finds eight of the places of a step by itself, and most others say nothing when they are forgotten: a step that no check knows is a step that nobody checks.

Ask at any time what is left:

```sh
bun scripts/agent-new-parts.ts step <kind>         # what is still to do for a new kind of step
bun scripts/agent-new-parts.ts connection <kind>   # the same for a new kind of connection
bun scripts/agent-new-parts.ts field <name>        # the same for a new field, as it stands in a file
```

Not every place has something to do with every kind. Where a new one has nothing to do, its name goes into `nothing` of that place in `scripts/agent-new-parts.ts`, beside those for which the same reason holds. So somebody has thought about each place. `bun run test:guards` fails while a place of a kind that the format has says nothing, and names the file.

The lists come out of that file. After a change of it: `bun scripts/agent-new-parts.ts --write`.

### A new kind of step

<!-- recipe: step -->

- [ ] [`packages/agent-spec/src/schema/step-kinds.ts`](../../packages/agent-spec/src/schema/step-kinds.ts): The name in `STEP_KINDS`.
- [ ] [`packages/agent-spec/src/schema/workflows.ts`](../../packages/agent-spec/src/schema/workflows.ts): A type of its own in `Step`, and its fields in `STEP_SCHEMAS`. A step that holds other steps also goes into `listsInside`.
- [ ] [`packages/agent-spec/src/schema/__tests__/examples.ts`](../../packages/agent-spec/src/schema/__tests__/examples.ts): One step that is right.
- [ ] [`packages/agent-spec/fixtures/v1`](../../packages/agent-spec/fixtures/v1): The step with every field of it in `everything`, or a new folder. `smallest`, `refund`, `complaints` and `credit` stay as they are: a test holds their digests.
- [ ] [`packages/agent-spec/src/places/index.ts`](../../packages/agent-spec/src/places/index.ts): What a step gives to those after it, and every place in it where a value or an expression can stand.
- [ ] [`packages/agent-spec/src/check/names.ts`](../../packages/agent-spec/src/check/names.ts): The entry of the package that the step names, so that a wrong name is found; and whether a person can answer in it.
- [ ] [`packages/agent-spec/src/check/writes.ts`](../../packages/agent-spec/src/check/writes.ts): What the step can change outside, and whether it holds back what comes after it: what is final needs a question first.
- [ ] [`packages/agent-spec/src/check/order.ts`](../../packages/agent-spec/src/check/order.ts): Whether the run can end in the step, so that nothing after it is ever done.
- [ ] [`packages/agent-spec/src/check/times.ts`](../../packages/agent-spec/src/check/times.ts): How long the step takes at least, when the package says so: a case that is over before its end is found by it.
- [ ] [`packages/agent-spec/src/check/titles.ts`](../../packages/agent-spec/src/check/titles.ts): Texts of the step that people read, beside its title.
- [ ] [`packages/agent-spec/src/check/expressions.ts`](../../packages/agent-spec/src/check/expressions.ts): Names that only the steps inside of it know, such as `item`.
- [ ] [`packages/agent-spec/src/hints/half-written.ts`](../../packages/agent-spec/src/hints/half-written.ts): A step of which only half is written yet, so that hints and the canvas do not fall over it.
- [ ] [`packages/agent-spec/src/hints/names.ts`](../../packages/agent-spec/src/hints/names.ts): Names that a hint offers for its fields, and whether a test can give an answer for the step.
- [ ] [`packages/agent-spec/src/forms/names.ts`](../../packages/agent-spec/src/forms/names.ts): Which field of the step names an entry, so that its form offers the entries that are there.
- [ ] [`packages/agent-spec/src/edit/steps.ts`](../../packages/agent-spec/src/edit/steps.ts): The lists of steps that it holds, so that the canvas can put steps in and move them.
- [ ] [`packages/agent-spec/src/changes/steps.ts`](../../packages/agent-spec/src/changes/steps.ts): For the comparison of two versions: whether the step does something or guards it, and which entries it names.
- [ ] [`packages/agent-spec/src/changes/table.ts`](../../packages/agent-spec/src/changes/table.ts): Its fields among the forms of a step, with what a change of each one means for the risk. Without it the comparison of two versions breaks off.
- [ ] [`packages/agent-spec/src/changes/reach.ts`](../../packages/agent-spec/src/changes/reach.ts): Whether the step keeps later ones from being done, so that a change of it reaches them.
- [ ] [`packages/agent-spec/src/make-tests/coverage.ts`](../../packages/agent-spec/src/make-tests/coverage.ts): Whether a test has come to the step, and which tests can be proposed for it.
- [ ] [`packages/agent-spec/src/one-agent/alone-in-case.ts`](../../packages/agent-spec/src/one-agent/alone-in-case.ts): What one agent alone would do in place of the step, or why it cannot: the comparison with one agent.
- [ ] [`packages/agent-spec/src/one-agent/at-work.ts`](../../packages/agent-spec/src/one-agent/at-work.ts): Whether agents work in the step: a case shows who is at work.
- [ ] [`packages/agent-spec/src/step-shapes/index.ts`](../../packages/agent-spec/src/step-shapes/index.ts): The form of its `with`, and the shape of what it gives: for a run or a try that begins again at the step, and for the names of its values in Studio. The compiler asks for both.
- [ ] [`packages/agent-spec/src/studio-link/pins.ts`](../../packages/agent-spec/src/studio-link/pins.ts): Whether a try can keep what it gives and go on without doing it: not when it changes something. The compiler asks for it.
- [ ] [`packages/agent-spec/src/changes/references.ts`](../../packages/agent-spec/src/changes/references.ts): The entries that it names, each with its place: who uses an entry, what a new name of it changes, and what a change of it reaches.
- [ ] [`packages/agent-spec/src/scores/roles.ts`](../../packages/agent-spec/src/scores/roles.ts): The models that it asks by itself, by their names in `models.yaml`: an area that has none for them does not take the release.
- [ ] [`packages/agent-runtime/src/interpreter/kinds.ts`](../../packages/agent-runtime/src/interpreter/kinds.ts): What the Runtime does for the step. What it does outside goes through the gateway.
- [ ] [`packages/agent-runtime/src/interpreter/checked.ts`](../../packages/agent-runtime/src/interpreter/checked.ts): What is looked at before a run begins: entries that are not there, whether it can change something, and whether the run can stop in it.
- [ ] [`packages/agent-runtime/src/interpreter/work.ts`](../../packages/agent-runtime/src/interpreter/work.ts): Whether the step does its steps more than once, and whether the run ends in it.
- [ ] [`packages/agent-runtime/src/interpreter/repeat.ts`](../../packages/agent-runtime/src/interpreter/repeat.ts): What the step says by itself, without the steps inside of it: whether a run can go on from an earlier one behind it.
- [ ] [`packages/agent-runtime/src/budgets/most.ts`](../../packages/agent-runtime/src/budgets/most.ts): The most that it can cost, which is set aside when a run begins: its own budget, that of its agent, or that of the steps inside of it. The compiler asks for it.
- [ ] [`packages/agent-runtime/src/releases/check.ts`](../../packages/agent-runtime/src/releases/check.ts): In `NEEDS_FEATURE`, for a kind behind a switch: which part of the Runtime an area must have on before the release can work there.
- [ ] [`packages/agent-runtime/src/interpreter/workflow-run.ts`](../../packages/agent-runtime/src/interpreter/workflow-run.ts): In `tookOf`, for a run that goes on from an earlier one: whether the step is done once more in any case.
- [ ] [`packages/agent-runtime/src/store/events.ts`](../../packages/agent-runtime/src/store/events.ts): Whether something that nobody can do twice has happened when the step is over, so that a run that goes on begins behind it.
- [ ] [`packages/agent-runtime/src/telemetry/decision-page.ts`](../../packages/agent-runtime/src/telemetry/decision-page.ts): Where a value came from, in a few words in English and in German: the page that explains a decision.
- [ ] [`packages/agent-runtime/src/telemetry/decision.ts`](../../packages/agent-runtime/src/telemetry/decision.ts): What the step adds to the reasons of a decision.
- [ ] [`packages/agent-runtime/src/tries/steps.ts`](../../packages/agent-runtime/src/tries/steps.ts): What a person who tries a draft can do while the step waits.
- [ ] [`packages/agent-runtime/src/case-tests/build.ts`](../../packages/agent-runtime/src/case-tests/build.ts): What a test that is made of a real case has to say in place of the step, because a test cannot do it again.
- [ ] [`packages/agent-runtime/src/interpreter/__tests__/kinds.test.ts`](../../packages/agent-runtime/src/interpreter/__tests__/kinds.test.ts): The step on its own: it is done, fails, is left out, is stopped at each moment and is canceled.
- [ ] [`packages/agent-runtime/src/interpreter/__tests__/random-workflows.ts`](../../packages/agent-runtime/src/interpreter/__tests__/random-workflows.ts): The step in workflows that are made at random: they are killed at every moment, and have to come to the same end.
- [ ] [`apps/agent-runtime/src/__tests__/made-up-values.ts`](../../apps/agent-runtime/src/__tests__/made-up-values.ts): The step in workflows made at random that hand texts from step to step: nobody reads through it what only somebody else may read.
- [ ] [`apps/agent-runtime/src/runs/package-names.ts`](../../apps/agent-runtime/src/runs/package-names.ts): The names of the steps that it holds, and of the classes between which it decides.
- [ ] [`apps/agent-runtime/src/agents/personal-data.ts`](../../apps/agent-runtime/src/agents/personal-data.ts): What goes through it to an agent: which fields of a read come out of it again. Without it, the page of the agent keeps silent about personal data that the agent reads.
- [ ] [`apps/agent-runtime/src/runs/picture.ts`](../../apps/agent-runtime/src/runs/picture.ts): The field in which it names what it uses. The compiler asks for it.
- [ ] [`apps/agent-console/src/runs/story.ts`](../../apps/agent-console/src/runs/story.ts): How the story of a case tells the step: in a line of its own, by another event, or as a group.
- [ ] [`apps/agent-console/src/runs/run-index.ts`](../../apps/agent-console/src/runs/run-index.ts): Whether the step is done more than once: its rounds are counted.
- [ ] [`apps/agent-console/src/runs/picture/run-times.ts`](../../apps/agent-console/src/runs/picture/run-times.ts): Whether its time is time of waiting: the picture of the times shows where the work is slow, and not where a person thinks.
- [ ] [`packages/adk/src/kit/workflow.ts`](../../packages/adk/src/kit/workflow.ts): A method that writes the step, with types for what it gives, a sentence and an example.
- [ ] [`packages/adk/src/kit/__tests__/doc-examples.ts`](../../packages/adk/src/kit/__tests__/doc-examples.ts): The example of the method once more, as code that compiles.
- [ ] [`packages/adk/src/kit/__tests__/packages`](../../packages/adk/src/kit/__tests__/packages): The step with every field of it in the package that has it in the fixtures: `everything`, or one of its own.
- [ ] [`packages/adk/src/kit/__tests__/packages/each-kind.ts`](../../packages/adk/src/kit/__tests__/packages/each-kind.ts): The step in the package that has every kind. `packages/adk/src/kit/__tests__/editor.test.ts` counts them.
- [ ] [`sdks/python/src/nexgile_adk/workflows.py`](../../sdks/python/src/nexgile_adk/workflows.py): The same method for Python, with the same words.
- [ ] [`sdks/python/tests/packages`](../../sdks/python/tests/packages): The step in the same package: both kits write it alike.
- [ ] [`packages/agent-picture/src/page/shapes.ts`](../../packages/agent-picture/src/page/shapes.ts): Its icon and its shape on the canvas.
- [ ] [`apps/web/src/studio/canvas/facts.ts`](../../apps/web/src/studio/canvas/facts.ts): Its name, what it is and what this one does, in words.
- [ ] [`apps/web/src/studio/edit/new-things.ts`](../../apps/web/src/studio/edit/new-things.ts): What a new one begins with.
- [ ] [`apps/web/src/studio/try/standing.ts`](../../apps/web/src/studio/try/standing.ts): Where a try stands on the canvas while it is in this step.
- [ ] [`packages/shared/src/i18n/locales/en.json`](../../packages/shared/src/i18n/locales/en.json): The words: `studio.canvas.kind`, `studio.canvas.about` and `studio.changes.word.step`, each with the kind behind it.
- [ ] [`apps/web/e2e/studio/code.e2e.ts`](../../apps/web/e2e/studio/code.e2e.ts): A line in `EACH_KIND`: the step is changed on the canvas and in the code, and both show the same.
- [ ] [`docs/agents/interpreter.md`](../../docs/agents/interpreter.md): What the Runtime does for it, and what happens when it fails.
- [ ] [`docs/agents/package-format.md`](../../docs/agents/package-format.md): Written by `cd packages/agent-spec && bun run docs`. An example of the step goes into `packages/agent-spec/scripts/format-page.ts`.
- [ ] [`packages/agent-spec/json-schema/workflows.schema.json`](../../packages/agent-spec/json-schema/workflows.schema.json): Written by the same command.

<!-- end -->

Each field of the new step is [a new field](#a-new-field) too: `bun scripts/agent-new-parts.ts field <name>` says what is left for it.

Then run `cd packages/agent-spec && bun run docs`, and the tests of `packages/agent-spec`, `packages/agent-runtime`, `packages/agent-picture`, `packages/adk`, `apps/agent-runtime`, `apps/agent-console` and `apps/web/src/studio`, with those of the Python kit. Some tests count the kinds, and fail until the number in them is right: `src/hints/__tests__/hints.test.ts` of `packages/agent-spec`, `src/interpreter/__tests__/random-workflows.test.ts` of `packages/agent-runtime`, `src/kit/__tests__/examples.test.ts` and `editor.test.ts` of `packages/adk`, `src/__tests__/picture.test.ts` of `packages/agent-picture`. `__tests__/data-words.test.ts` of `apps/web/src/studio` names one step of the package `everything` by its place, so put yours behind that one or write the new place. `src/studio/assistant/__tests__/format-help.test.ts` of `apps/platform-api` names the order of a few kinds, as the assistant of Studio reads them: it takes the fields of a new kind out of the page of the format by itself. Three keep pictures of all forms and words, which `bun test -u <file>` writes again: `src/forms/__tests__/forms.test.ts` of `packages/agent-spec`, and `edit/__tests__/new-things.test.ts` and `form/__tests__/labels.test.ts` in `apps/web/src/studio`.

### A new kind of connection

<!-- recipe: connection -->

- [ ] [`packages/agent-spec/src/schema/files.ts`](../../packages/agent-spec/src/schema/files.ts): The name in `CONNECTION_KINDS`.
- [ ] [`packages/agent-spec/src/schema/calls.ts`](../../packages/agent-spec/src/schema/calls.ts): What a read and an action write to call it: a line in the table, and a form of its own when none of those that are there fits.
- [ ] [`packages/agent-spec/src/check/names.ts`](../../packages/agent-spec/src/check/names.ts): Which forms of a call belong to it: `kindsFor` and `CALL_OF`.
- [ ] [`packages/agent-spec/src/schema/test-documents.ts`](../../packages/agent-spec/src/schema/test-documents.ts): What a test may put in its place under `start`, when the format knows the form of it.
- [ ] [`packages/agent-spec/fixtures/v1`](../../packages/agent-spec/fixtures/v1): A package with a connection of it, a read and, when it can, an action. In `everything`, or in a new folder: the others stay as they are.
- [ ] [`packages/adk/src/kit/agent.ts`](../../packages/adk/src/kit/agent.ts): The kind in the type of a connection.
- [ ] [`packages/adk/src/kit/__tests__/packages`](../../packages/adk/src/kit/__tests__/packages): A connection of it in `everything.ts`, or in the same new package as in the fixtures: both kits write it alike.
- [ ] [`sdks/python/src/nexgile_adk/resources.py`](../../sdks/python/src/nexgile_adk/resources.py): The kind in the type of a connection.
- [ ] [`sdks/python/src/nexgile_adk/call.py`](../../sdks/python/src/nexgile_adk/call.py): A line in the table, and a function when the call has a form of its own.
- [ ] [`sdks/python/tests/packages`](../../sdks/python/tests/packages): The same connection as in the other kit.
- [ ] [`packages/adk/src/cli/dev/replay.ts`](../../packages/adk/src/cli/dev/replay.ts): What stands in its place when a recording is played again.
- [ ] [`packages/adk/src/cli/dev/test-runs.ts`](../../packages/adk/src/cli/dev/test-runs.ts): Whether a test at a terminal brings all that stands behind it, so that nothing has to be set up.
- [ ] [`packages/agent-runtime/src/connectors/index.ts`](../../packages/agent-runtime/src/connectors/index.ts): Its connector, in a folder of its own beside this file: settings, reads, actions, what counts as "nothing has happened", limits, a proof of the connection. Only the gateway calls it.
- [ ] [`apps/agent-runtime/src/connectors-part.ts`](../../apps/agent-runtime/src/connectors-part.ts): Its settings in the file of the Runtime, with the secret.
- [ ] [`apps/agent-runtime/src/connection-file.ts`](../../apps/agent-runtime/src/connection-file.ts): The same settings in a file for the commands `try-read` and `check-map`.
- [ ] [`apps/agent-runtime/src/try-read.ts`](../../apps/agent-runtime/src/try-read.ts): What `try-read` says and tries, so that an administrator sees whether the connection works.
- [ ] [`apps/agent-runtime/src/package-tests/systems.ts`](../../apps/agent-runtime/src/package-tests/systems.ts): Which request a test means when it orders a fault for one read or action.
- [ ] [`apps/agent-runtime/src/package-tests/bench.ts`](../../apps/agent-runtime/src/package-tests/bench.ts): What stands behind it in a test when that is not a made-up system with a world for each test.
- [ ] [`apps/agent-runtime/src/package-tests/in-test.ts`](../../apps/agent-runtime/src/package-tests/in-test.ts): Whether its content stands in the test itself, so that nothing outside is asked.
- [ ] [`infra/dev`](../../infra/dev): A made-up service that refuses what the real one refuses, with the address of the page that says so. `agents:dev` starts it.
- [ ] [`apps/web/src/studio/store/Needs.tsx`](../../apps/web/src/studio/store/Needs.tsx): The kind in the list of what a ready project needs.
- [ ] [`packages/shared/src/i18n/locales/en.json`](../../packages/shared/src/i18n/locales/en.json): The words: `studio.changes.word.connection` and `studio.store.connection`, each with the kind behind it.
- [ ] [`docs/agents/runtime.md`](../../docs/agents/runtime.md): What an administrator writes into the settings, with a link to a page of its own for the system.
- [ ] [`packages/agent-spec/json-schema/connections.schema.json`](../../packages/agent-spec/json-schema/connections.schema.json): Written by `cd packages/agent-spec && bun run docs`, with the page of the format.

<!-- end -->

Beside this list: its page in `docs/agents`, with what an administrator sets up at the maker; the assistant's help of the format, which reads the pages; and who may sign in with it as a person ([person-access.md](person-access.md)).

### A new field

<!-- recipe: field -->

- [ ] [`packages/agent-spec/src/schema`](../../packages/agent-spec/src/schema): The field: always `.optional()`, always with `.describe()`. A list, a text and a number have a limit in `limits.ts`.
- [ ] [`packages/agent-spec/fixtures/v1`](../../packages/agent-spec/fixtures/v1): A package that uses it: `everything`, or a new folder. The others stay as they are.
- [ ] [`packages/agent-spec/src/changes/table.ts`](../../packages/agent-spec/src/changes/table.ts): What a change of it means for the risk of a new version.
- [ ] [`packages/agent-spec/json-schema`](../../packages/agent-spec/json-schema): Written by `cd packages/agent-spec && bun run docs`, with the page of the format.
- [ ] [`packages/adk/src/kit`](../../packages/adk/src/kit): The same field in TypeScript, `maxModelCalls` for `max_model_calls`.
- [ ] [`sdks/python/src/nexgile_adk`](../../sdks/python/src/nexgile_adk): The same field in Python.
- [ ] [`packages/shared/src/i18n/locales/en.json`](../../packages/shared/src/i18n/locales/en.json): Its name in a form, `studio.form.label.<field>`, and the sentences for a change of it, `studio.changes.*`. The tests of Studio say which are missing.
- [ ] `packages/agent-spec/src/check`: what can be wrong with it that the form does not say, with a rule in [checks.md](checks.md). A name of another entry has to be there.
- [ ] `packages/agent-spec/src/places`, when a value `${…}` or an expression can stand in it.
- [ ] `packages/agent-spec/src/hints/names.ts` and `src/forms/names.ts`, when it names another entry.
- [ ] `packages/agent-spec/src/hints/half-written.ts`, when it is a list or an object that is looked into: half of it can be written.
- [ ] `packages/agent-runtime` or `apps/agent-runtime`: what the Runtime does with it, and what it does without it: exactly what it did before.
- [ ] `packages/adk/src/kit/__tests__/packages/each-value.ts` and `sdks/python/tests/packages/`: both kits write it, and `map-to-code` reads it back.
- [ ] `agents.change.<part>.<field>` in the words of the Console, `apps/agent-console/src/i18n/locales`, in English and in German, when the comparison of two versions names the field itself. Its test `changes.test.ts` says which name is missing.
- [ ] `apps/web/src/studio/changes/sentences.ts`: how Studio shows the two sides of a change of it, in the sentence or, for a long text and for data, below it.
- [ ] Write it only when somebody has chosen something. A default that is written down changes the digest of old packages.
- [ ] A Runtime from before refuses a package with the field and names it. Say so where the field is explained.

<!-- end -->

## Words

One word for each thing, in code, on pages and in documents. The words for what is there already stand in [the guide](README.md#words).

| Word | German | Means | Auf Deutsch |
| --- | --- | --- | --- |
| Conversation | Gespräch | What a person and an agent write to each other, message after message, with its own record | Was ein Mensch und ein Agent einander schreiben, Nachricht für Nachricht, mit eigenem Protokoll |
| Knowledge base | Wissensbasis | Documents of an area that agents may search, with the rules for who may read which | Dokumente eines Bereichs, in denen Agenten suchen dürfen, mit den Regeln, wer welche lesen darf |
| Sealed box | Abgeschlossene Box | A closed place in which code runs alone, without the network, without rights and without secrets, and which is gone afterwards | Ein geschlossener Ort, an dem Code allein läuft, ohne Netzwerk, ohne Rechte und ohne Geheimnisse, und den es danach nicht mehr gibt |
| Judge | Gutachter | A model with a written question and a scale, which gives a mark for what an agent did, and decides nothing | Ein Modell mit einer geschriebenen Frage und einer Skala, das für die Arbeit eines Agenten eine Note gibt und nichts entscheidet |
| Budget | Budget | The most that may be spent on models, for a step, an agent, a day or a month; at its end work waits or stops | Das Höchste, was für Modelle ausgegeben werden darf, für einen Schritt, einen Agenten, einen Tag oder einen Monat; an seinem Ende wartet die Arbeit oder hört auf |
| Unit | Einheit | A part of an organisation in Studio with its own people, projects and budget, such as a department | Ein Teil einer Organisation in Studio mit eigenen Menschen, Projekten und eigenem Budget, etwa eine Abteilung |
| Channel | Kanal | A place outside of the Console where people write and an agent answers, such as Teams | Ein Ort außerhalb der Konsole, an dem Menschen schreiben und ein Agent antwortet, etwa Teams |

Not used, because each means something else here or to a reader:

| Not | But |
| --- | --- |
| thread, session, dialogue | conversation. A session is the time for which somebody is signed in |
| vector store, corpus, dataset | knowledge base. What the search uses inside is the index |
| sandbox, container, interpreter | sealed box. The interpreter is the part of the Runtime that does the steps of a workflow |
| evaluator, grader, scorer | judge. An evaluation is the run of a set of tests |
| quota, credits, spend cap | budget for money, limit for how much an action may do |
| tenant, department, team, workspace | unit. A team is an agent with its helpers, and a workspace belongs to the coding product |
| integration, connector, surface | channel for a place where people write, connection for a system that agents use |
| bot, copilot, assistant | agent. The assistant is the one in Studio that helps to build |
| node, block | step |
| guardrail | limit, rule or content check, whichever it is |
