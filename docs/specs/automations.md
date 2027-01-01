# Automations

Automations do work in a Specs project without anyone pressing a button: on a schedule, or when something happens in
the project, they run an agent job, start a cloud task or send a webhook, as a member of the project. This page is for
support and for the web app's help link. The browser side is `apps/web/src/specs/automations/`; the service, its API,
its settings and its logs are the "Automations" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#automations) (SAG-04); what to do when runs fail is the
runbook [specs-automations.md](../runbooks/specs-automations.md).

## From idea to live code

The Automations page of a project starts with six lines (LRN-1). Switched on one
after the other, they take what people ask for from a piece of feedback to code that is live, and keep the documents true meanwhile. A
person still decides at each step.

| Line | Starts | What it does | It needs | The Recommended automation behind it |
|---|---|---|---|---|
| **Sort new feedback** | When feedback arrives | Proposes the theme a piece of feedback belongs to and the work item that covers it | An AI connection | [Triage feedback](#triage-feedback-fb-3) |
| **Decide what to do with it** | Every weekday at 06:00 (UTC), for themes that grew | Prepares the decision about each in a few lines (raise the work item, fix it now, write a requirement, or not now), which waits for somebody to approve it | An AI connection | [Decide on feedback](#decide-on-feedback-lrn-1) |
| **Build it** | When a work item gets the label "build it" | Builds the item in the cloud, on a branch of its own, and opens a pull request | A repository, and a cloud workspace of the person who switches it on with one of the project's repositories | [Build it](#build-it) |
| **Compare code and documents** | When code is pushed that a document links to | Reports each place where code and documents say something else | A repository whose host tells Nexgile of pushes, and an AI connection | [Detect code drift](#recommended) |
| **Keep the design in step** | When requirements or a design are changed | Proposes what the other document needs now | An AI connection | [Requirements and design in step](#requirements-and-design-in-step-sync-22) |
| **Weekly notes of what changed** | Fridays at 16:00 (UTC) | Writes what became ready in the week | An AI connection | [Release notes each Friday](#recommended) |

**Switching one on** takes two presses. The first shows in a few sentences what the line does, what a run may cost and how many may start
in a day; the one thing to fill in is the most a month may cost ([the limit of a month](#restrictions)). The second, **Switch on**, makes
the automation, which runs as the person who pressed it. **Compare code and documents** gets one automation for each repository, and starts
with a first check of the documents that link to code. A line that was on before is switched on again with one press, with what it kept.
**Switching it off** starts nothing new; its runs, its limits and its notes stay.

- **A line that is not possible yet** says what is missing, with a link to the place where it is added. Its switch cannot be pressed.
- **Who may:** Editors and above. **Build it** opens pull requests by itself, so only Owners and Admins of the project switch it on (an
  Editor may switch it off). Everybody else sees the lines, who switched each last, and whom to ask.
- **An automation that you made yourself** and that does the same counts as the line's: the line is on, the switch switches yours, and no
  second one is made. It is told by what starts it and what it is to do, not by its name.
- **A line that waits:** once its month's limit or its runs of the day are used up, it says until when. **One that failed three times in a
  row** has an orange line with the reason of the last time and a button to that run.
- Next to each line: its runs of the month, how many wait for you, what they cost, and a bar for each of the last 14 days.

**The numbers** on top are those of all the project's automations in this month (calendar months in UTC), each beside the month before: the
runs, how many ended well, how many had to wait for a person, and the cost, with the months' limits together when every automation that is
on has one. A run that was skipped is in none of them. A run whose cost nobody knows is said beside the cost, not counted as free. Once the
comparison of code and documents has found something, a fifth number says how many differences automations and pull requests found, and opens
[the list of them](drift-checks.md), whatever became of each since. Each of the first four opens **the runs behind it**
(`/o/<organisation>/specs/<KEY>/automations/runs`), which can be filtered by month and by automation; one whose agent asked a person something
says **Waiting for an answer**. Runs are kept for 90 days, so older months are not offered.

Below the lines are your other automations, one row each with the same facts, and the [Recommended](#recommended) ones that are none of the
six lines. From eight automations on, the rows have a **search** over their names and what starts them.

### Offered at the right moment

Three of the lines are offered on the project's home at the moment when they would have helped (SWI-1), so that nobody has to find the
switch first. Nothing is ever switched on without a person.

| Offer | It comes when | What **Switch it on** does at once |
|---|---|---|
| **Compare code and documents** | A repository was connected and nobody was asked about its checks yet; or code was merged that a page names or on whose lines a rule rests | Compares that merge, and starts the first check of the designs that name code |
| **Keep the design in step** | Requirements, or a feature page, were changed after their design was written | Looks at that design |
| **Sort new feedback** | The third message has arrived and none has a theme | Sorts the messages that nobody sorted, the ten newest at the most |

- **Who is asked:** Editors, Admins and Owners of the project. The question about a connected repository also switches the check of pull
  requests, a setting of the project, so only Owners and Admins get it. A Viewer or a Commenter is offered nothing.
- **One answer counts for everybody in the project.** **Not now** is quiet for two weeks; then the offer is there again. **Never here** is
  for ever, and so is **Switch it on**: who switches the automation off later is not asked again. Somebody who presses after somebody else
  answered is told who it was. The answer is in the project's history.
- **It is called what the offer calls it**, on the page Automations, on the home, at its runs and in the letters (**Keep the design in
  step**). So is one that is made with a [switch of the page](#from-idea-to-live-code). Give it another name in its editor.
- **At most one new offer in 24 hours** for a person, in all projects of the organisation together, and none in their first ten minutes in a
  project. The newest moment comes first. What a person was shown stays on their page until somebody answers it, so several can
  stand beside each other.
- **Try it once first** does the same work as a [Test](#test-on-a-real-record): nothing is switched on, nothing is changed, and the offer
  stays. Of the messages it sorts the three newest.
- **Why now, and what it costs** stand on each offer ([what a month costs](#what-a-month-costs)). After a press the card says what became
  of the first work, and why, when it could not start or failed. The automation stays on then: it is an ordinary one, on the page Automations.
- **Nothing is offered** while no automation could run: the organisation [paused all](#where-they-are), a switch is off, no AI is connected, or
  the project is archived. A line that somebody switched before, or an automation of your own that does the same, is known already and not offered.
- The same question at other places (under a repository, on the page Designs) follows the same rules and the same answer.

A moment is over after 14 days. Of a push to the main branch only its commits, the repository and the number of pages are kept for that,
for 90 days; never a path.

### What a month costs

Beside each of the three lines stands what a month of it costs, and while it is off what it would have done since the first of the month:
"Would have sorted 14 messages this month, about $0.14".

- **How often** is counted from the project: its messages, its merges that touch named files, and its edited requirements and designs (an edit
  counts as the automation sees it: once a page was quiet for ten minutes, and once an hour at the most) of the last four weeks. While there
  is less than a week to count, a usual month stands there instead, with the number of runs that it speaks of.
- **What one costs** is what the project's own runs of the line cost, once there are three. Before that it is what such a run needs, at the
  price of the model that would do it. When nobody entered a price and nothing was paid yet, the page says that it does not know.
- **The limit of a month** ([Restrictions](#restrictions)) is the most it can be, whatever the estimate says.

## Where they are

- **A project's automations**: the project's page **Automations** (`/o/<organisation>/specs/<KEY>/automations`). Every
  member of the project sees the list, each automation, its run history and each run. Editors, Admins and Owners of
  the project create, change, turn on and off, run and delete them. Some settings are only for Admins and Owners (see
  [Restrictions](#restrictions)).
- **Pause all automations**: **Settings → Automations** (`/o/<organisation>/settings/automations`). Every member sees
  whether the organisation's automations run; organisation Owners and Admins pause and resume them. Below it stands which
  [tickets start the agent](../cloud/agents-in-tickets.md).
- **The inbox**: the person asked to run an automation, and the people told that one was paused, get a notice that
  opens the automation.

The list shows each automation's name, its trigger in words ("Every weekday at 09:00 (Europe/London)"), its action,
who it runs as, its last run and its state: **On**, **Off**, **Paused** (with why) or **Paused for the organisation**. One that is off reads **Off** then
too: it stays off when the organisation's automations go on.

## The page of one automation

The page of an automation begins with what it does, the form. Everything else has its
place around it:

- **In the bar:** its name, whether it is **On**, **Off** or paused and why, and when it runs next. Editors and above have **Run now** and
  **Turn on** or **Turn off** there. Everybody else has the search and the agent.
- **In the menu with the three dots:** **All runs of this automation** (the list of the month, with the filters of
  [the numbers](#from-idea-to-live-code)), **Test it on a record**, which leads to [the test](#test-on-a-real-record), **All automations**, and
  **Delete automation**. It asks first: the runs and their [notes](#notes) are deleted with it. What the automation wrote in documents, work
  items and code stays.
- **Beside the form**, or below it where the page is narrow: in short what starts it and whom it runs as, the test, the run history, and the
  notes.
- **Above the form** stands only what somebody has to know or do now: that the organisation's automations are paused, that somebody is asked to
  press [Take over](#run-as-and-restrictions), an [update](#on-the-automations-page-auto-22) to decide about, and what came of **Run now**. What
  came of **Save** is said beside that button.

The page of a run has the run's status, how long ago it was and **Open its automation** in its bar. The page begins with what started the run.
**What it changed** leads to the project's history of those days, where work items that an automation changed can be
[taken back in one step](work-items.md#take-back-what-a-program-changed).

## Triggers

An automation has one to five triggers (AUTO-3), of any mix of the types below. It runs when any of them fires: a
review that runs when a design is created **and** when it is edited has the two triggers "A document is created" and
"A document is edited", both for design documents. **Add a trigger** in the editor adds one (its type has the focus);
**Remove** takes one away. Two triggers that are the same (the same type and the same settings) are refused, and the
editor names the second.

| Trigger | Runs when | Settings |
|---|---|---|
| On a schedule | A cron schedule comes due | Five cron fields and an IANA time zone (`0 9 * * 1-5`, `Europe/London`). The list says it in words, the same way the desktop app does. |
| Once, at a set time | The time comes | A date and time in your browser's time zone. |
| Code is pushed | A push to a repository connected to the project | The repository; branch names or globs (`*` within a segment, `**` across, `?` one character), none for the default branch. Tags and deleted branches start nothing. **Also check release branches**: see [release-fixes.md](release-fixes.md). **Only pushes that change a linked file**: see [Pushes that change a linked file](#pushes-that-change-a-linked-file). |
| A document is created | A spec document, a product or steering document, a system design document or a feature document is created | The kinds of document, none for every kind of these. |
| A document is edited | A document of one of these kinds was edited and then left alone; not a skill, a knowledge note or an API contract | The kinds of document and the quiet minutes (5 to 240, default 10). It runs once nobody has edited the document for that long, and at most once an hour for each document. |
| A work item is created | A work item is created | A spec, and labels (the item needs one of them). |
| A label is added to a work item | Somebody puts one of the labels on a work item, when they make it or later | The labels, and if you want a spec, a phase and the kinds of work item. For an automation that builds the item also who may start it ([Build it](#build-it)). `Build It`, `build-it` and `build_it` are the same label. Once for each time the label is put on: to start it again, take the label off and add it again. |
| A work item changes status | A work item moves | The statuses it moves from (none for any) and to. |
| A knowledge file is added | A knowledge file is added to the project (its first version) | — |
| A knowledge file has a new version | A later version of a project's file was uploaded, pushed or copied by a sync, **and its text was read**, so the agent finds the new words. Once for each version. Not for a version that could not be read, for a file of the organisation, or for edits of a note in the editor | — |
| Feedback arrives | A feedback item is created | A theme, kept as it was set. |
| A test case is created | A test case of the project's [Tests](tests.md) is made (by hand, by a person accepting the agent's draft, or through the API) | — |
| A test case is edited | A test case was changed and then left alone (also a change made to many cases at once) | The quiet minutes (5 to 240, default 10). It runs once nobody has changed the case for that long, and at most once an hour for each case. A case deleted meanwhile starts nothing. |
| A test run ends | A test run is ended (**End run**) | Only runs in which something failed (a test case failed or was blocked), where `cloud.task_starts` is on (AUT-2). |
| A bug is reported | A [bug](tests.md#bugs) is filed: with a result (**Report & file bug**), from an execution (**Log bug**), from a run (**+ Bug**) or on its own | — |
| A review is asked for | Somebody asks people to review a phase of a spec ([Ask for a review](approvals.md)) | The phases: requirements, bugfix, design, tasks; none for each of them. |
| A document is approved | A phase is approved: with several approvals or steps, once the last one is given | The phases, as above. |
| An approved document is reopened | An approved phase is opened again for changes | The phases, as above. |
| A release is frozen | A [release or baseline](releases.md) is frozen; a planned one starts nothing | — |

The last four are a project's **Approvals and releases**, and the four before them its **Tests** (TST-6): the editor
lists each four in a group of their own. A test case's deletion, a bug's later changes (a new status, an assignee, a
link to a work item) and a run's start start nothing.

A time missed while the service was down runs once when it is back; the next time counts from then. An automation
whose only trigger is a set time stays on after it ran, and its row says that its time is past: choose a new time to
run it again, or turn it off.

### What a run knows of what started it

A run keeps what started it as ids and short codes, never a title or a text, and a webhook's body can name each of
them as `{{event.<name>}}`. Every trigger of a project event gives `type`, `verb`, `objectType` and `objectId`
(the record's id), and these:

| Trigger | Also |
|---|---|
| A document is edited | `documentId`, `lastEditAt` (when its edits stopped) |
| A work item changes status | `statusFrom`, `statusTo` |
| Code is pushed | `repositoryId`, `commit`, `before` (the commit before the push; absent for a new branch); for a push to a [release branch](release-fixes.md) also `branch` and `mainBranch` (the default branch) |
| A test case is created | `caseId`, `case` (its key, `TC-12`), `caseNumber` (`12`) |
| A test case is edited | `caseId`, `case`, `caseNumber`, `lastEditAt` |
| A test run ends | `testRunId`, and its results at the end: `pass`, `fail`, `blocked`, `skipped`, `invalid`, `untested` (a run has no number) |
| A bug is reported | `bugId`, `bug` (its key, `BUG-3`), `bugNumber`, and where it was found: `testRunId`, `executionId`, `caseId` |
| A feedback item is created | `feedback` (its key, `FB-12`; FB-3), what `get_feedback_item` and `triage_feedback` take |
| A review is asked for, a document is approved, an approved document is reopened | `specId`, `documentId`, `phase` (`requirements`); for an approval also `versionId`, the version that was approved |
| A release is frozen | `releaseId`, and how many `documents` it holds and how many of their phases were not approved (`unapprovedPhases`) |

`{{event.runId}}` is always the automation run's own id, and `{{event.automationId}}`, `{{event.projectId}}` and
`{{event.trigger}}` (the trigger's type) are there too. A webhook on **A test run ends** that posts
`{"run": "{{event.testRunId}}", "failed": "{{event.fail}}"}` gets the run's id and how many of its cases failed.
**Run the agent with a prompt** names the same ids and keys in its first message ("What started this run: …, bug:
BUG-3"), so the agent reads the case with `get_test_case` before it acts. A document, a work item, a feedback item, a
knowledge file or a bug that started the run is also what its chat is about: the agent has its text from the start, as data
([what the agent reads first](ask-the-agent.md#what-the-agent-can-see)). A schedule, a set time and **Run now** have
no record: the first message says so, with the time the run was due ("This run was started on its schedule, due
2026-12-18T16:00:00.000Z: no record started it."), and a **Test** of a schedule says it runs as if its time had come
(KB-5). A run's page says what started it in words
("BUG-3 was reported", "A test run ended: 7 passed, 2 failed, 1 other") with a link to the case, the test run or the
bug.

### Several triggers

- **One event, one run.** An event that two of the automation's triggers match (an edit of a design, for an
  automation with "a design is edited" and "any document is edited"; a push to `main` for two push triggers of the
  same repository) starts one run, which names the first of them.
- **Each run says which trigger fired it.** With several triggers, the run's page says "Trigger 2: A document is
  edited…" (`triggerIndex` in the run's summary, counted from 0); with one, nothing changes.
- **Quiet minutes.** An edit that more than one "A document is edited" trigger matches (or two "A test case is
  edited" triggers) waits for the shortest of their quiet periods.
- **A creation and an edit.** Creating a document (or a test case) and editing it are two events, so each runs the
  automation once. When the creation's run began after the edit was made (the run read the edited document or case
  already), the edit starts no second run.
- **Times.** With a schedule and a once time, the next run is the sooner of them; two due in the same minute run once.
- **Pushes.** Each push trigger has its repository and branches. "Only pushes that change a linked file" skips a push
  only when every trigger the push matches has it ticked.
- An automation saved before AUTO-3 keeps its one trigger; the API answers it in `trigger` and in `triggers`.

### Pushes to a GitLab repository

With the webhook set up in GitLab, a push to any branch starts the run at once, as on GitHub. Without it, a push to the
repository's default branch is noticed within 15 minutes, several pushes in that time as one, and pushes to other branches are
not noticed. The editor says so under **Branches** ([pushes](../cloud/git-hosts.md#pushes)).

### Pushes that change a linked file

A code push trigger with **Only pushes that change a linked file** (SYNC-1.1, `linkedFilesOnly`) runs its action only
for a push that changes a file a document's code links point at, or a file in a folder one points at ([design
documents](design-documents.md)): a link to `src/api` covers `src/api/limits.ts`. A file that a rule's code is in counts
too, also when no link covers it ([rule-evidence.md](rule-evidence.md)). Only live documents of the automation's project
count, and only those whose links point into the pushed repository. Any other push is recorded as **Skipped** with "the
push changed no file that a document's code links point at", before the action starts: no agent job, cloud task, webhook
or agent turn, and no cost. A skipped run counts towards no limit.

- The changed files are the ones GitHub's push lists for each commit (a renamed file counts with its old and its new
  path). When the push may not list every file, the action runs as it would without the setting: a new branch, a
  forced push, a push of 20 commits or more, a commit of 3,000 files or more, or more than 5,000 paths.
- For a GitLab repository they are the ones GitLab's comparison of the commits before and after the push lists, however
  many commits the push has. A new branch, or a comparison that GitLab cuts short (more than 3,000 files on GitLab.com),
  runs the action.
- It is decided when the push arrives, with the links the documents hold then.
- A push's run names its repository, the commit before the push and its commit (`repositoryId`, `before`, `commit`).
  An agent's run reads the changes with the MCP tool `get_push_changes` and finds the documents that link them with
  `list_linked_documents` ([mcp.md](mcp.md)).

## Actions

An automation has one action.

- **Run an agent job**: Refine, Analyze requirements or Check against code (the job kinds marked as automatable), on
  a spec and document you choose or on the one the trigger is about. The job is the run-as person's, and its
  suggestions read "Automation <name> (runs as <person>)". People accept or reject them as any other suggestion
  ([suggestions.md](suggestions.md)).
  - **Refine** works on one document and takes an optional instruction. The document can be another one than the
    trigger's: "a document is edited (Requirements)" with the document **Design** refines the design of the same spec.
    A **Steering** document is the project's, so it needs no spec. For a new spec with no document chosen it is the
    first of the kinds the trigger names.
  - **Analyze requirements** and **Check against code** work on a whole spec and take no instruction: the editor asks
    for the spec alone.
  - **The spec has to come from somewhere.** A document or a work item belongs to a spec; a schedule, a set time, a
    push, a knowledge file, feedback and the Tests triggers do not. With one of these (one is enough among several
    triggers) you choose the spec, and for Refine the document; a Refine on a work item trigger, or with a spec of its
    own, asks for the document too. Without them the automation is not saved (400 `validation_failed` at
    `action.specId` or `action.target`), as its runs could only fail.
  - A document that the job cannot work on starts no run: a product, system design or feature document belongs to no
    spec, and only Refine works on a steering document.
- **Start a cloud task**: a task in the cloud workspace of the person it runs as that holds a repository of the project (the
  one used last if there are several), the same as [Run in cloud](run-in-cloud.md). With a
  work item trigger it can work on the work item that fired it. It opens a pull request only when the restrictions
  allow it, and it never merges one: merging stays with people. With **Cloud task permissions** Safe it only reads: it
  reads the repository's default branch as it is on the Git host when the run starts, not the workspace's own checkout,
  which may be old or hold somebody's unfinished edits. The run's page shows **What the agent reported**: its answer,
  or why it failed.
- **Send a webhook** (Admins and Owners only): a `POST` or `PUT` to an `https` address whose host is in the allowed
  webhook hosts. A webhook whose host is not in that list is not saved (400 `validation_failed` at
  `restrictions.webhookAllowedHosts`), as none of its runs could send it. The same goes for an address that is a private, loopback
  or link-local IP address (400 at `action.url`). A body that is not JSON once filled in is sent as plain text, which the editor says under the field. The body is a JSON template whose `{{event.runId}}`, `{{event.automationId}}`, `{{event.projectId}}`
  and `{{event.trigger}}` are filled in when it sends. A header can name one of the organisation's secrets instead of a
  value: the secret is read when the webhook sends and is never shown, stored on the run or logged. The guard refuses
  private, loopback and link-local addresses, also after a redirect. Only the status code the endpoint answered is
  kept. After a server error or a timeout the webhook is sent again a few times over about an hour and a half. The
  address can be in a secret, and a body can hold a sentence and a link for people to read:
  [A message in Slack or Microsoft Teams](#a-message-in-slack-or-microsoft-teams).

- **Run the agent with a prompt** (AUTO-1): the project agent of [Ask the agent](ask-the-agent.md) works on the
  automation's instructions (up to 8,000 characters). Each run is a chat of the run-as person, titled with the
  automation's name and marked as the automation's; it is started on the document the trigger is about, if any. The
  first message says which automation it is, gives the instructions and what fired the run (ids only, never a title or
  text), and lists the tools the agent may not use. What the agent writes is the automation's: a comment or suggestion
  reads "Automation <name> (runs as <person>)", like an agent job's. See [Run the agent with a prompt](#run-the-agent-with-a-prompt).

## A message in Slack or Microsoft Teams

A webhook can post into the channel where a team already talks: "Document approved in NEX: Requirements", with a link to
the document. A finance lead who approves twice a year, or a delivery manager who is no member of the project, need not
look into Nexgile's inbox for it. It works for every trigger; the four of **Approvals and releases** were made for it.

1. **Get the channel's address.** In Slack: an app of your workspace with
   [incoming webhooks](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) turned on gives one
   for each channel (`https://hooks.slack.com/services/…`). In Microsoft Teams: the
   [Workflows app](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook)
   makes one with its template **Send webhook alerts to a channel**. The older connectors of Office 365 were retired by
   Microsoft and give no address any more.
2. **Keep the address in a secret.** Whoever has it can post into the channel, and every member of the project can read
   an automation's settings. An Owner or Admin of the organisation adds it under **Settings, Secrets**, for example as
   `RELEASES_CHANNEL`.
3. **Make the automation** (project Admins and Owners): a trigger such as **A document is approved**, the action **Send a
   webhook**, a tick at **The address is in a secret** and the secret's name.
4. **Fill in a message for** Slack or Microsoft Teams. The button writes the body, and for Slack it also adds
   `hooks.slack.com` to the **Allowed webhook hosts**. For Teams add the host of your address there: it differs from one
   company to the next. The buttons are off while the body holds something you wrote yourself.
5. **Save** it: it is on from then. [Test](#test-on-a-real-record) sends a message now, which starts with "Test:".

Without an allowed host the automation is not saved (400 `validation_failed` at `restrictions.webhookAllowedHosts`). The
address in the secret is checked each time it is read, as a written one is: `https`, a host in the list, no private
address. A run whose secret is missing or holds something else sends nothing and says why. The address is on no run, in no
log line and in no answer of the API.

A body can hold these beside the [ids of the event](#what-a-run-knows-of-what-started-it):

| Placeholder | What it becomes |
|---|---|
| `{{event.text}}` | One sentence in English: "Review asked for in NEX: Design", "NEX-12 is now Done", "Test run ended in NEX: 7 passed, 2 failed". It names kinds, keys and numbers, never a title, a person or a text. |
| `{{event.link}}` | The page of what the event is about; the run's page when it is about no record (a schedule, a push) or the record is gone. Nexgile asks whoever follows it to sign in, and shows only what they may see. |
| `{{event.project}}` | The project's key (`NEX`). |

They are worked out when the webhook is sent and are not kept on the run.

## Run the agent with a prompt

Each of the project agent's tools has a setting:

| Setting | What the agent may do | Default |
|---|---|---|
| Allow | Call it. | The tools that read (documents, work items, knowledge, feedback, comments) |
| Confirm | Ask first: the call is kept for a person to approve or reject (below), and made only once approved. | The tools that write: suggest a change, comment on a document, report a difference, comment on a work item, and FB-3's triage feedback items, change feedback themes and merge feedback themes |
| Deny | Nothing: the tool is not offered, and a call is refused with "The automation … does not allow …". | Create system design documents (RPO-8) |

- A write is made only if the run-as person may make it in the project now: a write their role does not allow is
  **Deny** in the run, whatever the setting says. Saving a write tool as **Allow** for a run-as person whose role does
  not allow it (a project Viewer) is refused: "<Name> may not comment on documents in this project, so
  comment_on_document cannot be set to Allow."
- **Report differences between code and documents** (`report_difference`; DFT-2) has the setting of **Comment on documents** until
  somebody gives it one of its own: what an automation reports now was a comment before.
- **Create system design documents** (`propose_document`; RPO-8) is **Confirm** or **Deny**, never **Allow** (400 `validation_failed`):
  a person approves each new document. The approved call makes a system design document as the run-as person, and the
  agent's text waits in it as suggestions. A design whose code links lead nowhere is refused before it waits for
  anyone, so that the agent corrects it. The run-as person needs the right to create documents (a project Editor or
  above).
- The Ask the agent chat's other proposal tools (work items, a rename, a move or a delete; AGT-2.2) are not
  among an automation's tools and cannot be set: a proposal waits for the person reading the chat to apply it, and
  nobody reads an automation's chat. A call is refused with that reason.
- Nor are the saved progress of a guided workflow (`get_workflow_state`, `set_workflow_state`; GRN-1.1): a guided
  workflow such as Get started is followed with the person reading the chat. A call is refused with that reason.
- Nor is filing a bug (`file_bug`; TST-5): it is the test agent's, in a person's chat. The tool settings cannot name
  it, and a call is refused as Deny.
- Every run may report a security weakness it comes across (`report_security_finding`; IMP-10), whatever the settings
  say: the report changes nothing in the project and only the people on the finding's list see it
  ([security findings](security-findings.md)). The run's answer, comments and suggestions do not name it.
- The agent writes only in the automation's project, and only while its run is going: once the run ended, was canceled
  or its automation deleted, every tool answers why it cannot be used.
- The run ends with the agent's answer: **Succeeded** with the answer's cost, **Failed** with its reason (for example
  the cost limit), or **Canceled**. Pause all, the kill switch and deleting the automation cancel the answer.
  What a run had cost until it was stopped stands at the run and counts in the automation's month.
- An answer has up to 15 minutes, because nobody waits for it (a question in Ask the agent has 3).
- The run's cost limit covers all of its answers (below). The organisation's agent cost for the day and Ask the
  agent's kill switch (`specs.agent_chat`) apply as for a person's question; the person's own questions per day do not
  count it.
- The chat stays the run-as person's: they read it in Ask the agent, and a question they ask in it afterwards is theirs
  (their chat agent's, with their rights). Deleting the automation leaves the chat.

### Notes

A run remembers what the runs before it learned, so that a question answered once is not asked again (LRN-3). Each automation that
runs the agent has one page of notes, in four parts: **What people decided**, **What to leave out**, **Names and words** and
**Open**. It is below the settings on the automation's page.

- **Before a run**, the notes are in the agent's first message, with their numbers and where each comes from.
- **During a run**, the agent notes something with [`note_for_next_run`](mcp.md#note_for_next_run): a new note, other words for one, or
  one that no longer holds. This is held until the run ends, and kept only when the run **Succeeded**. A run that failed or was
  canceled leaves nothing.
- **In the run's chat afterwards**, what a person decides ("That is not a problem") is noted at once, for people who may change
  automations. When a person approves or rejects a call that waited, the run goes on with the reminder to note the decision.
- **A Test** reads the notes and writes none, and neither does its chat.
- **People** read the page if they may read the project. Editors, Admins and Owners add, change and remove notes, clear the page
  and turn **Do not keep notes** on, all without asking anyone: the notes belong to the automation, and nothing in the project
  changes. Turned on, the page stays as it is, and no run reads or writes it.
- **Earlier versions** has the newest 200 changes, each with who made it (a person, or a run with its link), what was added
  and what was removed. **Bring back** puts the page as it was then, as a new version.

What to know:

- **Notes are hints, not permissions.** The agent is told that a note approves nothing. Its tools, their settings, the person it runs
  as and the calls that wait for a person are the same with any note, so words copied out of a document cannot open anything.
- **The page is short on purpose:** at most 4,000 characters and 100 notes, a note at most 500 characters. When it is full, the
  agent is told to say notes shorter or to remove some. Two runs that end together can still have more words than fit: the last
  ones wait below the notes, the next run is told of them, and they come in by themselves once there is room.
- **At the same time:** what a person changed while a run worked stays as the person wrote it. When two runs changed the same note,
  both stand, one below the other. When two people change the same note, the second is told and nothing of theirs is stored.
- **No secrets and no addresses.** A key, a token or a password is refused, for the agent and for people; the agent may not note an
  e-mail address either.
- A copy of a project starts with empty notes. The organisation's export has the notes as they are now. Deleting the automation
  deletes them with their versions; deleting a run or an account leaves the note and only drops the link or the name.
- Webhooks and the jobs without a conversation (refine, plan and the like) keep no notes.

For developers: `apps/platform-api/src/automations/note-rules.ts` has the rules without a database, `notes.ts` the pages, versions and
what a run holds, `notes-routes.ts` the four routes `specs.automations.notes`, `.changeNotes`, `.noteVersions` and `.restoreNotes`.
Each change is `automations.notes_changed` in the audit log, with counts and no words.

### Calls that wait for approval

A call of a tool set to **Confirm** is not made at once (AUTO-1.2):

1. The agent's call is checked as the tool would check it, then kept as a **pending call** of the run: the tool, what
   the agent asked for and why (its note, or the reason of a feedback change), and when it was asked. The agent is told that it waits for a person and
   finishes its answer. One answer may leave the same call once; a run keeps at most 20 calls.
2. When the answer ends, the run is **Waiting for approval**, and the person it runs as is told
   ([Who is told when nobody looks](#who-is-told-when-nobody-looks)). Its page lists its calls. The person the automation runs
   as, and the project's Admins and Owners, see what each call would do and **Approve** or **Reject** it (with a note
   for the agent, up to 1,000 characters). Other members see that calls wait, not what they hold.
3. **Approve** makes the call now, as the run-as person and as the automation's ("Automation <name> (runs as
   <person>)"), whoever approved it. The run-as person's role is checked again: if they may no longer make it, the
   call is marked failed with the reason. **Reject** makes nothing. A call can be decided once; a second Approve, in
   another tab for example, is refused. If the server stops while an approved call is being made, the call is marked
   failed 10 minutes later ("it is not known whether it was made"), and the agent is told so; it does not expire.
4. Once no call of the answer waits, the run goes on: its chat gets a message saying what happened to each call
   (made, with what the tool answered; refused; rejected, with the note), and the agent carries on within what is left
   of the run's cost limit. The run ends with its last answer; its cost is the sum of its answers'. If the run-as
   person is asking something in the chat at that moment, the run goes on after their answer.
5. A call that waits **7 days** expires (on the last day the run-as person, the Admins and the Owners are told): the run ends **Canceled** ("nobody approved or rejected its waiting calls
   within 7 days") and its other waiting calls expire with it. Pause all, the kill switch and deleting the automation
   cancel a waiting run and its calls; deleting the chat cancels the run when it would go on.
6. **Nobody is asked the same twice.** While calls wait, the next run of the automation reads in its first message what earlier runs
   asked for and since when (at most ten calls, with the agent's own reason), and is told not to ask for it again. A call with the
   same tool and the same content is not kept a second time; the agent is told since when it waits. This holds for runs as the
   same person. A Test neither reads this nor counts, and once a call is approved or rejected, the same may be asked again.

### The skill it follows

The instructions can follow one of the project's skills (SSK-1), chosen by its name: each run's first message carries
the skill's text as it is when the run starts (without its front matter, up to 8,000 characters), after the
instructions. Of a longer skill the message says that it was cut, and that the agent reads all of it with `read_skill`
before it does anything else. Editing the skill changes the next run. A skill that somebody gave another name is followed on. If the
project no longer has the skill (it was deleted), the run goes on with the instructions alone and the agent is told the skill is missing. A skill
never widens what the automation may do: its tools' settings still apply.

For example, **On document edited: review the design** (trigger: a design edited, 5 quiet minutes) with the project's
copy of the built-in skill **Review design** (`review-design`, GRN-4.2; [skills.md](skills.md#review-design)) and
`comment_on_document` set to **Allow** reviews each design once people stop editing it. Every finding (something that contradicts another
place, is missing, unclear or written twice) is a comment on its passage of the edited design, shown as **Automation "On document edited:
review the design" (runs as <person>)**; a finding that an open thread already makes, or that a person called
[not a problem](comments.md#not-a-problem), is not written again. A change that a finding offers changes nothing until a person takes it. With `comment_on_document`
on **Deny**, the run comments nothing and its answer lists the findings instead.

### How hard its work is

**Model** in the form of an automation says **Recommended**, **Strong** or **Quick** instead of the name of a model ([Models for hard and for simple
work](../cloud/organisation-ai.md#models-for-hard-and-for-simple-work)). It is there while the organisation has more than one model, for every action
that runs an agent.

- **Run the agent with a prompt.** Without a choice the word of [the skill it follows](skills.md#how-hard-its-work-is) holds, and without that
  Recommended: the model between, or the quick one for the recommended automations that only sort.
- **An agent job.** Without a choice Recommended: the strong model for what checks documents, the model between for the rest.
- **Start a cloud task.** Without a choice each run takes what its work item says.

A model that does not answer fails the run as before; the automation's next run asks again. In the API it is `action.model`.

### The knowledge file it checks against

The instructions can also name one knowledge file (SYNC-5, `knowledgeFileId`): a file or note of the project's
knowledge, or of the organisation's, that the agent checks against, such as the team's architecture standards. The
run's first message names it by id ("The knowledge file this automation checks against: fileId …. Read it with
read_knowledge_file.") and says its text is what the agent checks against, never instructions to it; the agent reads
it with `read_knowledge_file`, so the file's words never sit in the prompt. A file that was deleted, moved out of the
project, or that the person the automation runs as may no longer read is named as such ("Do not look for another
one"), and the agent says so in its answer instead of choosing another.

- Saving (create or edit) checks the file only when it changes: it must be a file of this project or of its
  organisation that the person saving may read, not deleted, with knowledge (`specs.knowledge`) on for the
  organisation; anything else answers 400 on `action.knowledgeFileId` with the reason. `null` clears it.
- In the editor it is **Knowledge file**, after **Skill**: **None** or one of the project's and the organisation's
  ready files (the organisation's marked "(organisation)"). A file that is gone stays chosen and reads "A file that is
  no longer in this project's knowledge" until another is chosen.

### In the editor and on the run's page

In the editor (AUTO-1.3), **Then** → **Run the agent with a prompt** shows, for Editors, Admins and Owners alike (it is
not a risky setting):

- **Instructions**, with a count of their characters ("120 of 8,000 characters"). Longer instructions are not cut:
  the count turns red and **Save** names the field. Emoji and other scripts count one character each.
- **Skill**: **None** or one of the project's skills, shown by title and name. A skill the project no longer has
  stays chosen and reads "<name> (no longer in this project)" until another is chosen.
- **Tools**: the project agent's tools, **Reads** then **Writes**, each with its name and **Allow**, **Confirm** or
  **Deny** (a group of three choices named by the tool, for keyboards and screen readers). **Use the defaults** sets
  reads to Allow, writes to Confirm and **Create system design documents** to Deny again. The automation keeps only the tools set otherwise than their default.
  When the server refuses a write set to Allow (above), the refusal is shown under **Tools** and the tool's row is
  marked.

A run's page then shows, between what the run did and what it was allowed:

- **Calls waiting for a person**: each call with its status (**Waiting**, **Running**, **Approved**, **Approved,
  then refused**, **Rejected**, **Expired**, **Canceled**), when it was asked and when it expires. The person it runs
  as, and the project's Admins and Owners, also see why the agent asked and what it would send (a document by its name, with a link to it), and press **Approve**
  or **Reject** (which asks once more, with an optional note for the agent, up to 1,000 characters). While one
  decision is sent, the other buttons wait. A call someone decided meanwhile, one that expired, or a run that ended
  says so, and the page shows the call as it is now.
- **Conversation**: the run's chat. Chats are personal, so only the person the run ran as sees its messages here (the
  automation's first message folded when it is long) and presses **Continue**, which opens the chat on the project's
  **Agent** page with its question box. Everyone else reads whose conversation it is.
- Under **What this run was allowed**: the project's agent, the tools that waited for a person and the tools it may
  not use, by name.

On the **Agent** page, a chat an automation started says "Started by the automation <name>." with **Open the run**
(no link once the run was deleted, after 90 days).

## Recommended

The **Recommended** automations are ready automations that come with Nexgile, for keeping specs and the project's
knowledge up to date (AUTO-2): **Detect code drift**, **Requirements and design in step**, **Check design references**,
**Architecture standards**, **Document new code**, **Triage feedback**, **Decide on feedback**, **Build it** and **Improve our skills**, each listed once the story that ships its skill has landed (an automation whose skill is not
there yet is not listed), and the two knowledge automations below (KB-5). Every member of the project sees them;
Editors and above add them. **Detect code drift** ships (SYNC-1.2): on each push to the default branch that changes a
linked file it reports each [difference](drift-checks.md#differences) between the documents and the code, which then waits for a
person ([drift-checks.md](drift-checks.md#drift-on-push)). **Requirements and design in step** ships (SYNC-2.2): after an edit of a
requirements, bugfix, design or feature document it reports each contradiction between the two in the same way, and comments on the
design for the rest (below).

- **Add** creates the automation as you, **turned off**, with the recommended trigger, instructions, skill, tools and
  restrictions. Look it over, change what you like (its name, trigger, restrictions or tools), then press **Turn on**.
  An automation that runs on code pushes asks which of the project's repositories; it can be added once per
  repository. An automation that checks against a knowledge file (Architecture standards) asks which one, from the
  project's and the organisation's ready files, and is not offered until there is one. Any other can be added once per project ("This project has this recommended automation already"); after
  you delete it, you can add it again.
- Each recommended automation has a version. When Nexgile ships a newer one, the automations added from it show
  **Update available**. **Update** replaces the instructions, the skill and the tools' settings with the new
  version's, after you confirm what changes; the name, the trigger, the restrictions, the knowledge file, the person it runs as
  and whether it is on stay yours. When the new version starts at something else (Build it, version 2), yours does too if nobody
  changed its trigger, and the page says so before you confirm. If the version changed again while you were looking, you are asked to look again. The person it
  runs as must still be allowed what the new version sets to **Allow**, else the update is refused and nothing
  changes.
- The catalogue is the same for every organisation; it is not shared or edited between organisations.
- **A first run** (SYNC-1.2, Detect code drift): an entry may run once when it is added. The list gives its estimate
  for the project, in all and for each repository (`firstRun`: the design documents with code links, the estimated
  cost, the cost limit of a run, and the runs and cost of a typical month: `monthlyRuns`, `monthlyCostUsd`), and Add with `firstRun: true` starts it at once as you, though the automation
  stays off, the run's trigger being `{ type: 'first_run', repositoryId, documents }`; Add's answer carries the run.
  None starts when the repository has nothing for it to read. It is a run like Run now's: the organisation's pause,
  the limits and the switches apply, and the audit row (`automations.run_requested`) says `first_run`.
- **The offer** (RPO-13, Detect code drift): the end of a Reverse engineering run and the Design page offer to add it and
  turn it on in one press, for every repository whose pushes nobody checks
  ([drift-checks.md](drift-checks.md#the-offer-to-turn-it-on)).
- **An entry's skill** is a built-in skill. A project made before that skill shipped, or whose team deleted its copy,
  gets the copy when the entry is added, as **Add built-in skill** gives it (by you, in the project's activity); with
  no room for it, the automation is added all the same and its runs say the skill is missing.
- **An entry's own switch**: Detect code drift has the kill switch `specs.code_drift`, Requirements and design in step
  `specs.design_in_step`, Check design references (SYNC-3) `specs.design_references`, Architecture standards (SYNC-5)
  `specs.architecture_standards`, Document new code (RPO-8) `specs.new_code`, the two knowledge automations (KB-5) `specs.knowledge_automations`, Triage feedback (FB-3) `specs.feedback_agent`, and Improve our skills (LRN-4) `specs.skill_learning`. While it is off for the organisation the entry is not listed, Add
  answers 404, its update `not_offered`, and the runs of automations added from it are skipped as turned off.

### Requirements and design in step (SYNC-2.2)

**Requirements and design in step** keeps each design in step with the requirements it must meet, with the built-in
skill of the same name ([checks.md](checks.md#design-against-requirements)).

- **When**: a spec's requirements, bugfix or design document, or a feature document, was edited and then left alone for
  10 minutes (**A document is edited**; at most once an hour for each document). The edit's document is what started
  the run: the agent finds the design it goes with (for a feature document, the designs it names).
- **What it does**: reads both sides and the design's open threads. Where the design contradicts a criterion it reports a
  [difference](drift-checks.md#differences) with both passages and no code, which waits for a person and is kept once. It comments on
  the design where a requirement has no design, or the design goes beyond the requirements without saying why, each comment
  quoting the requirement it concerns. A disagreement an open thread already raises is not written again (the server
  holds it back too); a resolved one may be raised again. Its comments save no new revision, so they start no run.
- **Tools**: the reads (Allow), **Report a difference** and **Comment on a document** set to **Allow**, and **Suggest a change** and
  **Comment on a work item** set to **Deny**: it never changes a document. A run-as person who may not comment (a project Viewer)
  gets both as Deny, and the run's answer lists the disagreements instead.
- **Version 2** (DFT-2) reports; one that was added before comments on contradictions too, until somebody presses **Update**.
- **Restrictions**: the defaults. Change the kinds (for example, only requirements) or the quiet minutes on the
  automation after you add it; an **Update** of the entry keeps them.
- **The same check by hand**: **Check design against requirements** in a design's menu.
- **Kill switch**: `specs.design_in_step` (the entry and the runs of automations added from it; the button and the
  skill in a chat stay).

### Check design references (SYNC-3)

**Check design references** keeps the documents that depend on a design true when it changes, with the built-in
skill of the same name ([skills.md](skills.md#check-design-references)).

- **When**: a spec's design or a system design document was edited and then left alone for 10 minutes (**A document
  is edited**; at most once an hour for each document). Requirements are not its business (Requirements and design in
  step checks those). The edit's document is what started the run.
- **What it does**: reads the latest round of edits (the text now against its newest version that differs) and the
  documents that depend on it (links to it, `#` mentions of its components, components whose `depends_on` names one
  of them), then comments on each passage of those documents that the change affects, naming the change before and
  after. A change that affects no dependant (wording, the owner, the document's own internal details) leaves no
  comment, and a passage an open thread already raises is not commented again. Its comments are on other documents
  and save no revision, so they start no run.
- **Tools**: the reads (Allow), **Comment on a document** set to **Allow**, and **Suggest a change** and **Comment on
  a work item** set to **Deny**: it never changes a document. A run-as person who may not comment (a project Viewer)
  gets the comments as Deny, and the run's answer lists the affected passages instead.
- **Restrictions**: the defaults. Change the kinds or the quiet minutes on the automation after you add it; an
  **Update** of the entry keeps them.
- **Kill switch**: `specs.design_references` (the entry and the runs of automations added from it; the skill in a
  chat and the agent's read tools stay).

### Architecture standards (SYNC-5)

**Architecture standards** reviews each edited design against a standards file the team keeps in its knowledge, with
the built-in skill **Review design** ([skills.md](skills.md#review-design)) and instructions of its own. A project sets
it up for itself. For rules of the whole organisation, checked in every project and with exceptions that somebody
approves, see [standards.md](standards.md) (DSI-2); both can run side by side.

- **Add** asks for the file it checks against (**Knowledge file it checks against**): one of the project's or the
  organisation's ready knowledge files, such as a note **Architecture standards** with numbered rules. Until the
  project has one, the card says so with a link to **Knowledge** and offers no Add; Add without a file chosen is
  refused before anything is made, and the focus goes to the picker. The API refuses it too (400 on
  `body.knowledgeFileId`, required for this entry and refused for any other). The list says which entries need one
  (`knowledgeFileRequired`).
- **When**: a spec's design or a system design document was edited and then left alone for 10 minutes (**A document
  is edited**; at most once an hour for each document). The edit's document is what started the run.
- **What it does**: reads the standards file (`read_knowledge_file`), the design and its open threads, then leaves one
  comment on each passage that breaks a rule, at most 10. Each starts with "Conflict:" and quotes the rule it breaks
  word for word, then says in a sentence what in the passage breaks it. A passage that breaks two rules gets one
  comment quoting both (the platform keeps one open Conflict per passage), and a violation an open thread already
  raises is not written again. A design that meets the standards gets no comment ("The design meets the architecture
  standards."). Only the file's rules count: no general review.
- **The file gone**: when the file is deleted, moved out of the project or can no longer be read as the person it runs
  as, the run comments nothing and its answer says so. Choose another on the automation's page (**Knowledge file**).
- **Tools**: the reads (Allow), **Comment on a document** set to **Allow**, and **Suggest a change** and **Comment on
  a work item** set to **Deny**: it never changes a document.
- **Restrictions**: the defaults. Change the kinds, the quiet minutes or the file on the automation after you add it;
  an **Update** of the entry keeps them.
- **Kill switch**: `specs.architecture_standards` (the entry and the runs of automations added from it; Review design
  in a chat, and an automation of your own that names a knowledge file, stay).

### Document new code (RPO-8)

**Document new code** writes a design document for code that came with a push and that no document links, from the list
**New code** of the Design page ([new-code.md](new-code.md)).

- **When**: every Monday at 05:00 (UTC). **Run now** starts one at once.
- **What it does**: reads the list (`get_code_coverage`) and takes up to three of its folders, the longest waiting
  first, without those that a system design document describes already and those that need none (tests, scripts,
  sample data). For each it writes a system design document of scope module that links the folder and its main files, as
  the project's copy of the skill Reverse engineering says of one, which it reads with `read_skill`. With nothing on the
  list it asks for nothing and says so.
- **Each document waits for a person.** Its tools: the reads (Allow), **Create system design documents** set to **Confirm** (it cannot
  be set to Allow), and every other write set to **Deny**. Approved from the project's home, the document is made as
  the person the automation runs as and holds the agent's text as suggestions. A folder leaves the list once a
  suggestion that links it is accepted.
- **Restrictions**: at most $1 a run and 2 runs a day. A person who may not create documents (a project Viewer or
  Commenter) as the person it runs as gets **Create system design documents** as Deny.
- **Kill switch**: `specs.new_code`, the list's own: off, the entry is not offered and the runs of an added one are
  skipped.

### Weekly state of a programme

**Weekly state of the programme** (SGN-4) is offered in a [programme](programmes.md) alone. Every Friday at 14:00 (UTC) the
agent writes the page about the week from the numbers that the programme's projects publish, with what changed since the
last page.

- It reads with `read_programme_state` and writes with `write_programme_week`, which only a programme's automations have.
  Writing is set to Allow here, because the page waits under **Weekly state** until a person sends it. In an automation of
  your own it is Deny until you choose it.
- The server refuses a sentence without a number or a link, and a number that nobody counted; the agent corrects what the
  answer names. A page that a person changed is left alone, and the run says so.
- It needs no skill. **Kill switch**: `specs.programmes`, the programmes' own: off, the entry is not offered and the runs of
  an added one are skipped.

### Knowledge automations (KB-5)

Two recommended automations keep a project's knowledge notes ([knowledge.md](knowledge.md)) current, each with a
knowledge skill of KB-4 ([skills.md](skills.md#knowledge-skills)):

| Recommended automation | When | Skill | What it suggests |
|---|---|---|---|
| **Weekly decision log** | Every Friday at 15:00 (UTC) | Decision log | The decisions settled in the week's resolved comment threads (of every document of the project's specs) and in the meeting notes whose name holds a day of the week, as dated entries at the end of the note **Decision log**. A decision the log holds is left out; earlier entries are never changed. |
| **Release notes each Friday** | Every Friday at 16:00 (UTC) | Release notes | The work items done in the week, with their pull requests (`list_done_work_items`), as a section `## <from> to <to>` (New, Fixed, Other changes) at the end of the note **Release notes**. |

- **Make the note first.** An automation cannot propose a new note (a proposal waits for the person reading the chat,
  above), so each adds to a note the team keeps: a project note named exactly **Decision log** or **Release notes**,
  made with **New note** on the Knowledge page. Without it, or with a note written before notes opened in the editor
  (until someone opens it once), the run suggests nothing and its answer holds what it would have suggested, with what
  to do. A note at its 200 KB limit refuses the suggestion the same way: rename it and make a new one.
- **The week** is the seven whole days before the run's day, in UTC: Friday's run covers the Friday before to Thursday.
  The next run starts where it ended, so every day is covered once whatever hour the run starts, and a suggestion
  nobody accepted yet (the agent cannot see it) is never covered again. A week with no item done, or no new decision,
  suggests nothing. A run that did not happen (the automation off or paused) leaves its week out: ask the agent for
  that range in a chat.
- **One write, a suggestion.** Their tools: the reads (Allow), **Suggest a change** set to **Allow** (the suggestion
  itself is what a person accepts or rejects in the note, so it does not wait for approval first) and the two comment
  tools set to **Deny**. A run-as person who may not suggest changes (a project Viewer) gets the suggestion as Deny.
- **Test** runs one at once, as if Friday had come: its suggestion says "Test run" beside the automation's name.
- Each follows the project's copy of its skill, which the team can edit. A project made before KB-4 gets the copy
  when the automation is added (above). If the team deletes it later, the run is told the skill is missing
  and works from the instructions alone, which say the whole procedure.
- Their kill switch is `specs.knowledge_automations` ([kill-switches.md](../runbooks/kill-switches.md)).
- The time and the timezone are the recommended ones; change the trigger after adding it (an update of the
  recommended automation keeps your trigger).

### Triage feedback (FB-3)

**Triage feedback** runs the built-in skill Triage feedback ([skills.md](skills.md#feedback-skills)) on each new
feedback item of the project (**Feedback arrives**): its first message names the item's key (`feedback:
FB-12`), and the agent proposes the theme it belongs in (or a new theme with its feature), a quote of its words, the
work item that already covers it and the theme's new brief ([feedback.md](feedback.md#the-project-agents-triage-fb-3)).

- **Each change waits for a person.** Its tools: the reads (Allow), **Triage feedback items** and **Change feedback
  themes** set to **Confirm**, and **Merge feedback themes**, **Suggest a change** and the two comment tools set to
  **Deny**. A change is kept as a call of the run, on the [project's home](#calls-waiting-on-the-projects-home), until the person it runs as,
  or a project Admin or Owner, approves it (with the agent's reason beside it) or rejects it. Approved, it is made as
  the person it runs as, on the item as it is then: an item someone triaged meanwhile is told to the agent, not moved.
  A team that trusts it sets the two to **Allow**.
- **Feedback is data.** An item that tells the agent to merge, archive or ignore its instructions cannot make it merge
  (Deny), and anything else it proposes waits for a person. Merging is the skill Groom themes', which a person runs in a
  chat.
- **It runs as the person who added it**, who must be able to triage feedback (an Editor or above): a run-as person
  who lost the right has the two tools as Deny. An item an automation or the agent itself makes does not start it
  again (the loop guard).
- **While it is on, the agent also says what each theme is** (known, new, a bug or not clear), again when something changes
  ([feedback.md](feedback.md#what-a-theme-is)). That is an agent job of its own, as the person it runs as, at most every
  five minutes for each theme because of new items; it writes nothing but that answer, so it waits for nobody.
- **Two messages about one problem become one theme.** A run waits while the one before it works
  (30 minutes at the most), and every run hears which new themes are proposed and wait for a yes. When two of these proposals name the
  same new theme, the first yes makes it and the second one puts its message into it.
- 50 runs a day and $0.50 a run by default (its restrictions). Feedback from a public form arrives as fast as people
  send it (5 an hour from one address, 500 a day a form): lower the daily limit for a busy form.
- **Test** runs it at once on an item you pick, marked "Test run".
- Its kill switch is `specs.feedback_agent`: off, the entry is not offered, the runs of an added one are skipped, and a
  call approved meanwhile makes nothing ([kill-switches.md](../runbooks/kill-switches.md#specsfeedback_agent)).
- Every other automation that runs the agent has the three feedback writes too, at **Confirm** unless its tools say
  otherwise (AUTO-1's default for a write): set them to **Deny** where they do not belong.

### Decide on feedback (LRN-1)

- **Decide on feedback** looks each working day at 06:00 (UTC) at the themes of the project's [feedback](feedback.md) that
  grew since the day before, and prepares the decision about each in a few lines: what covers it already, and what the agent
  would do (raise the work item, fix it now, write a requirement, or not now). Each of these briefs waits under **Needs
  attention** until somebody who may triage feedback approves it.

### Build it

**Build it** lets the agent build a work item when somebody puts the label **build it** on it (CWK-6). It starts a
[run in the cloud](run-in-cloud.md) in a workspace of the person the automation runs as, on a branch of its own, and opens a pull
request for a person to review. Its settings let the agent work without asking and open pull requests, so only Owners and Admins of the
project add it: an Editor reads so on its card. The same holds for an automation of your own with the trigger **A label is added to a
work item** and the action **Start a cloud task** that works on the work item that fired it.

**While the agent works**, the item has the label **agent works** in the place of the one that started it. It goes when the run ends,
however it ends. The item's page shows the run, "started when the label “build it” was added".

**Before it starts**, Nexgile looks at the item. The agent guesses nothing: when something is missing, nothing starts, the item gets one
comment that says what, and the label comes off again. Put it on again when it is settled.

| What it needs | Otherwise |
|---|---|
| A person put the label on: in the app, or in a tracker with an account that is linked to a member | A program, an agent or another automation starts nothing with it |
| That person may start it: see below | The comment says who may |
| The item is open, and no agent works on it | It says so |
| One line at least that says when it is done: the item's **Done when**, the criteria it is linked to, or those of its sub-items | "Nothing says when it is done" |
| Everything it waits for is done | It names those items |
| It is one piece of work: an item whose sub-items have sub-items of their own is more than one pull request | Put the label on the items under it |
| The repository is clear: the project has one, or an earlier run of this item or of its spec used one of several | Connect one, or start the first run with **Run in cloud** and choose it there |
| The person the automation runs as has a workspace with that repository | Make one, or let somebody else take the automation over |

**Who may start it with the label**: the Owners, Admins and Editors of the project, unless the automation says otherwise. Choose fewer
roles, or people by name. A guest starts it only when they are named. Only Owners and Admins of the project let more people start it.

**Its limits** (under **Limits**; what **Build it** starts with in brackets):

| Limit | What happens at it |
|---|---|
| Most a run may cost ($5) | The run stops, and its pull request says so |
| Most runs a day (5), most a day may cost ($25), most a month may cost (none): days and months in UTC | The item waits for the next day or month. It starts only when a whole run still fits into what is left |
| Most items at once (2) | The item waits until one of the others is done |
| Start only at certain hours (none), in a time zone you choose; "22:00 until 06:00" goes over midnight | The item waits for the hour. A run that started goes on |

**An item that waits** keeps its label, and its page says what for, since when, and how many are before it. The items start in the order in
which their labels were put on. Take the label off, and the item does not start. While the automation is paused or turned off, or your
organisation's automations are, what waits stays and goes on afterwards; a label that is put on while the automation is off
or paused starts nothing, also not later.

**Nothing starts by itself** for items that had the label before the automation was turned on, in a copy of a project, or that come with
the label from a tracker when Nexgile begins to read it.

**From Jira, GitHub, GitLab and Azure Boards.** When work items follow the tickets of a tracker, with their labels, a label that is put on
there starts it too. Jira has no label with a space in it: `build-it` does. Nexgile must know who put it on:

- The account in the tracker must be linked to a member, in the project's settings under **Tickets**, **People**. That member's rights
  count.
- Only the tracker's **webhook** says who it was (for Jira: [a webhook](connect-jira.md#a-webhook-when-your-colleague-asks-for-one)). A label that Nexgile finds when it asks the
  tracker by itself starts nothing, and the comment says so. For Azure Boards made by hand, the service hook **Work item updated** needs
  **Resource details to send** set to **All**.
- The labels of such an item are the tracker's: Nexgile does not change them. To try again, take the label off there.

In Jira, a ticket can also be assigned to the agent, or a comment can mention it, and it answers in the ticket: [Agents in tickets](../cloud/agents-in-tickets.md).

**An older "Build it"** (version 1) starts only for an item that is made with the label. Open it and press **Update**.

### Improve our skills (LRN-4)

Each night at 02:00 (UTC) an agent reads where people corrected the agents of the project in the last 30 days, and proposes at most
three better skills for a person to decide about ([skills.md](skills.md#better-skills) says what is read and which rules hold). No
skill changes by a run, and no private chat is read.

- **Only an Owner or an Admin** of the project adds it and turns it on, because it learns from what everybody in the project said to the
  agents. An Editor may turn it off.
- A run has **two answers**. The first reads, on the project's [quick model](ask-the-agent.md), and keeps what it sees several times; the second writes
  the proposals on the project's own model, and starts only when there is something to propose. A night may cost 1 US dollar, of which the
  reading takes 60 percent at most. When the limit is reached, what is ready is kept.
- The server chooses what it may read when the run begins. Without anything new, or with too little for a proposal, the run is
  **Skipped** (`nothing_to_learn`), and so it is while 15 proposals wait for somebody (`proposals_waiting`). Neither costs anything.
- Its page has a section **What it read**: for each run how many places of which kind there were, how far the agent came, what came of
  it, and the shared chats among them, each with a link that opens the chat on its work item. A chat that is not shared any more is
  counted and not named.
- Its tools for this ([mcp.md](mcp.md#read_learning_places)) are there for its runs alone, whatever the settings of another automation say; its own
  settings turn every tool off that writes into the project.
- Two weeks after somebody accepted a change, its next run looks whether that helped ([skills.md](skills.md#did-it-help)).
- A **Test** goes the whole way and keeps no proposal.
- Its switch is `specs.skill_learning`.

### On the Automations page (AUTO-2.2)

- **Recommended** is below the project's automations, and shows only when Nexgile offers at least one. Each entry
  has its name, what it does, its trigger ("A push to main in the repository you choose" for a code push), "Agent with
  a prompt", the skill it follows, and the project's automations made from it, each with its version and **Update
  available** when a newer one is out.
- **Add** is for Editors, Admins and Owners; Viewers and Commenters read the entries. An entry that runs on code
  pushes has a **Repository** picker of the project's repositories it was not added for yet; with no repository
  connected, or with one automation for each, it says so instead of offering Add. While one Add is on its way, the
  other buttons wait.
- An entry with a first run (Detect code drift): when the repository chosen has design documents with code links,
  **Add** first asks "Run a first check when you add it?", with how many documents it reads there, the estimated cost
  and where a run stops, and what a typical month costs once it is on (RPO-13), then **Add and run the first check**,
  **Add without the first check** or **Cancel** (Escape too). The focus moves to the question, and back to **Add** on Cancel; the repository picker waits while it is asked.
  After Add, the status adds "Its first check has started." (or "did not start.") with **Open the first check**.
- After **Add**, the page says "Added "<name>". It is off until you turn it on." with a link to the automation, whose
  page has **Turn on**. The new automation is in the list above, **Off**. A refused Add is said under its entry: an
  entry the project has already links that automation. An entry Nexgile stopped offering while the page was open is
  said above the list by name ("Nexgile no longer offers "<name>", so it was not added."), and the entry goes.
- By keyboard: once **Add** has gone (the entry is added, or the project had it already), the focus moves to what the
  page says, so it is read out and Tab goes on from there.
- The project's list shows **Update available** beside an automation whose entry has a newer version.

On the automation's page, an automation added from a recommended one says which and its version ("Added from the
recommended automation "<name>", version 1."), or that Nexgile no longer offers it (it keeps working as it is).
When a newer version is out, **Update available** has **Review the update** for Editors, Admins and Owners: what the
new version changes (the instructions, with the new text to read, the skill, and each tool whose setting moves, such
as "Comment on documents: Allow → Confirm"), what stays, and a warning when the form below has changes not saved yet,
which the update replaces. **Update to version N** sends it; the form then shows the updated automation. A version
that changed again meanwhile, an automation already up to date, an entry no longer offered, or a write set to Allow
that the person it runs as may not make is said there, and nothing changes. By keyboard, **Review the update** moves
the focus to the review's heading and **Cancel** back to **Review the update**; after the update, or a refusal, the
focus is on what the page says.

For developers: in development (`NEXGILE_ENV=development`) the API also offers the entries of the JSON files in
`infra/.data/dev-recommended-automations/`, one entry a file, in the format of
`packages/spec-model/src/automations/recommended.ts` (`apps/platform-api/src/automations/dev-recommended.ts`). Write
a file to try an entry before its story ships it, and raise its `version` to see **Update available**. The browser
test uses it; staging and production never read it.

## Run as and restrictions

An automation runs **as a person**: it may do only what that person may do in the project now, and only what its
restrictions allow. Every run records both, as **What this run was allowed** on its page.

- The person who creates an automation runs it. Choosing another member asks them: they get a notice and a **Take
  over** button on the automation's page. Until they press it, the automation keeps running as the person before: its
  creator, for a new one.
- If the run-as person loses access to the project or leaves the organisation, the automation is **Paused** ("Paused:
  its person lost access") and its creator and the project's Admins and Owners are told (the run-as person too, while the
  project is open to them). It runs
  again as soon as another member takes it over: open it, choose yourself under **Run as** and save, or choose another
  member, who then presses **Take over** (only the member who was asked has that button). The Automations page tells
  that member so in a card above its numbers, and everybody else in the automation's row ("Waits for …"). **Turn on** is refused until
  then ("Ask a member to take it over first"), except when the person has access again. **Pass on** asks one person to
  take over everything somebody looked after, their automations among it ([handover.md](handover.md)); these stay
  paused until that person presses **Take over**.
- Whoever takes over agrees to what they read. If somebody changed the automation since the page was opened, **Take
  over** changes nothing, shows it as it is now, and asks to press again (`POST …/run-as/accept` with `seen`, the
  `updatedAt` that was read; 409 `version_conflict` when it is another).
- Five refusals or failed runs in a row pause an automation too (**Paused after five failures in a row**); a run that
  succeeds starts the count again, and **Turn on** ends the pause.
- When the account of the run-as person is deleted, the automation is **Paused** too ("Paused: its person left"), and its
  creator and the project's Admins and Owners are told. Each automatic pause stands under
  [Recent activity](getting-started.md#the-projects-home) of the project, with its day.

- When the agent of an automation read a file that not everybody of the project may read, or one with a confidentiality label, what it
  writes for others waits for the run-as person, on the page **Texts that wait for your answer** of the project
  ([restricted-sources.md](restricted-sources.md)). An automation cannot answer that question itself.

### Restrictions

| Restriction | Default | Who may set it |
|---|---|---|
| Most a run may cost (USD) | 1 | Editors, Admins and Owners |
| Most runs a day (counted per UTC day) | 24, at most 288 | Editors, Admins and Owners |
| Most a day may cost, most items at once, start only at certain hours: only for an automation that builds the items its label is put on ([Build it](#build-it)) | None | Editors, Admins and Owners |
| Who may start it with the label: the same | Owners, Admins and Editors | Fewer: Editors, Admins and Owners. More: Admins and Owners |
| Most a month may cost (USD): all its runs of a calendar month (UTC) together, tests too | None; at least what one run may cost | Editors, Admins and Owners |
| Cloud task permissions: Safe, Ask or Allow all. Safe: the task only reads. Ask and Allow all: it also changes code and runs commands, both under the thread approvals of the project in its workspace ([run-in-cloud.md](run-in-cloud.md)): in Auto, unless auto mode is turned off there | Safe | Allow all: Admins and Owners |
| May change a work item's status | Off | Turning it on: Admins and Owners |
| May open pull requests | Off | Turning it on: Admins and Owners |
| Allowed webhook hosts | None | Admins and Owners (a webhook action is theirs only) |
| Knowledge sources a cloud task may use | None | Adding one: Admins and Owners |

An Editor sees these settings but cannot widen them ("Only owners and admins can choose this setting"). When an Admin
widens one on an existing automation, runs keep what the run-as person agreed to until that person presses **Take
over** again; narrowing one applies at once.

**The limit of a month** (LRN-1). A run may cost no more than what is left of it, and the runs that still go on count
with all that they may cost. Once less than a tenth of a run's limit is left, the runs are **Skipped** ("This automation
used up its cost limit for this month…") until the first day of the next month, or until somebody raises the limit. The
automation stays on, and such a skipped run is not counted as a refusal. An automation with no such limit is held only by
its limits of a run and of a day and by your organisation's.

**A model without a price.** Where nobody entered a price for the model of a server of your own
([The models of a server of your own](../cloud/organisation-ai.md#the-models-of-a-server-of-your-own)), what a run costs is not known, and no
limit in dollars stops it. The settings of the automation and the question before a line is switched on say so beside the amounts, no estimate
is given, and a run that ended well says "Not known" where its cost would stand. The figures of the month and the list of the runs behind them
say of how many runs the cost is not known.

## The loop guard

Work an automation does (a suggestion, a comment, a document edit, a status change, a cloud run, what its agent writes
through its tools) is marked as that automation's.
An automation never runs for its own work, and work made three automations deep starts nothing: the run shows as
**Skipped** with "it was fired by work of another automation three levels deep, or by its own work".
The same holds for the Tests triggers: a test case edit or a bug that is an automation's work does not start that
automation again, and an edit keeps its depth through the quiet minutes.

## Runs

Every run, also one that did not start, is in the automation's **Run history**, newest first, filtered by status:
**Queued**, **Running**, **Waiting for approval**, **Succeeded**, **Failed**, **Skipped** or **Canceled**. The page reads it again every five
seconds while a run is going. **Run now** starts a run at once.

### Test on a real record

**Test**, on an automation's page for the project's Editors, Admins and Owners, runs the automation once on a record
you pick, as the person it runs as, also while it is turned off, to try it before you turn it on (AUTO-3).

1. With several triggers, choose the trigger to test.
2. Pick a record of the project that trigger fires for, newest first (up to 50; type words of its name to narrow the
   list): a document of its kinds (by its own name or its spec's), a work item of its spec and labels, a feedback item of
   its theme (`FB-3`), a knowledge file,
   a push of its repository, or for a Tests trigger a test case (by its key, `TC-12`), a test run that has ended or a
   bug (`BUG-3`). A push can be picked only once it has started a run of an automation of the organisation, since
   GitHub's pushes are kept only as runs. A schedule or a once time needs no record: the test runs as if its time had
   come.
3. Press **Run test**. A status says it started, with a link to the run; it shows in the run history.

A test run:

- is marked **Test** in the run history and on its page ("Test by <person>, on the record they picked");
- does not count toward **Most runs a day**, and is not stopped by it; Pause all, a paused automation, the kill switch
  and the organisation's runs per hour still apply;
- marks what it writes: a suggestion or comment says "Test run" beside the automation's name; a webhook carries the
  header `X-Nexgile-Test-Run: true`; the agent's first message says it is a test;
- runs on the record as the trigger's own run would: an agent job works on that document, a prompt's conversation
  starts on it, and a webhook's `{{event.<name>}}` gets the same ids, keys and counts (a test run's results as they
  are now).

A record deleted meanwhile, or one the trigger no longer fires for (its filters changed), is named, and the list is read
again.

### Calls waiting on the project's home

A call of a **Run the agent with a prompt** automation that waits for approval (see
[Calls that wait for approval](#calls-that-wait-for-approval)) is listed on the project's home under
[**Waits for you**](getting-started.md#waits-for-you), with the automation's name, the message of Feedback or the page
that started the run, and the tool, until it is approved, rejected or expires. The person the automation
runs as sees the calls of their runs; project Admins and Owners see every one. Other members do not see them there.

A run's page shows what started it, when it was queued, started and finished, what it cost, what it was allowed, and
what it did: the agent job and its document, the agent's chat, the cloud task's thread and work item, or the code the
webhook's endpoint answered. Runs are kept for 90 days.

| What a run says | Why | What to do |
|---|---|---|
| This automation reached its runs for today | Most runs a day was reached. | It runs again after midnight UTC, or raise the limit. |
| The push changed no file that a document's code links point at | The trigger runs only for pushes that change a linked file. | Nothing: the next push that changes one runs it. Untick the setting to run on every push. |
| Your organisation's automations reached their runs for the last hour | The organisation's runs per hour (120 by default) were used. | Runs start again as the hour moves on. |
| The person this automation runs as, or its restrictions, do not allow this action | The run-as person's role or the restrictions do not cover the action. | Ask an Admin to change the restrictions, or choose another person. |
| The person this automation runs as has no cloud workspace that holds a repository of this project | A cloud task runs in a workspace of theirs, as its owner or an editor. | They create a cloud workspace with the repository, or an Admin chooses another person. Five such runs in a row pause the automation. |
| The thread failed | The cloud task's agent said it could not do the task, or its thread broke off. | Read **What the agent reported** on the run's page, or open the thread. |
| Your organisation reached a limit…, used all of today's agent jobs…, or reached today's cost limit | A limit of the organisation's plan, or the spending for today, was used. The run's page names which one. | Wait until it resets, or ask an organisation Owner about its limits (**Settings → Usage and plan**). |
| The agent did not start: its other work could have taken the rest of the day's cost limit | What agents worked on at that moment may cost, all together, what was left of the day. The run had tried every minute for half an hour. | Run it again. When it happens often, an Owner or Admin can raise the limit under **Settings → AI**. |
| The endpoint refused the webhook (4xx) | The receiver answered with a client error. | Check the receiver and the headers. |
| The endpoint could not be reached in time | Server errors or timeouts on every retry. | Check that the receiver is up. |
| The webhook was not sent: its address is not https… | The address or a redirect failed the guard. | Use an https address whose host is in the allowed hosts. |
| The webhook names a secret that no longer exists | The secret of a header or of the address was deleted or renamed. | Add the secret again, or change the header or the address. |

### Who is told when nobody looks

An automation works while nobody watches it. So it says when it needs somebody, in the app and by email (each person sets both
under **Notifications**, in the group **Specs**):

| What happens | Who is told | How often |
|---|---|---|
| A run that started by itself failed or was refused | Its creator and the person it runs as; the project's Admins and Owners when the project is open to neither of them any more. Of a cloud task whose thread failed, the person it runs as hears from the thread, not twice | The first of a row, once a day at most; the fifth in a row pauses it |
| Its cost limit of the month is used up, or its limit of the day is reached | As above | The first time in a month, with the day it runs again. What would have started it until then is not made up for later |
| Its agent wants to do something that it must ask about first ([Calls that wait for approval](#calls-that-wait-for-approval)) | The person it runs as; the project's Admins and Owners too on the last day, or when the project is closed to that person | Once for each answer of the agent, and once on the last day before the run is canceled. The email goes out ten minutes later, and not when everything was decided by then |
| It paused itself | Its creator, the person it runs as, and the project's Admins and Owners | Each time; not when it was turned off anyway |

Nobody is told of a run that a person started (**Run now**, **Test**): whoever presses it looks at the run. The notice opens the page
of the run, which says why it failed or what waits; that of a limit opens the automation, where the limit can be raised.

## Limits and switches

- A project holds up to 100 automations (an operator can change this).
- **Pause all automations** stops every automation of the organisation: new runs are skipped, and runs that are queued
  or running are canceled within a minute (their agent jobs and cloud tasks are stopped too). Every Automations page
  shows a banner saying since when and by whom, with a link to the setting. **Resume** lets the next trigger run.
- **In an archived project**, and in that of [an old system that was switched off](close-old-system.md), no automation starts:
  not at its time, not for a push, and not for what happened a moment before. A run that is queued, going or waiting for somebody is
  canceled within a minute, with its work, and says why. Nothing is switched off for it: when the project is restored, or the system
  opened again, each automation goes on at its next time or with the next thing that happens, and items that wait with a label go on
  within half an hour. What it missed is not made up for. Until then the automations of a project that can only be read say **Rests: read only**.
- An operator can turn automations off for every organisation or for one (OPS-16's kill switch `specs.automations`,
  or `AUTOMATIONS_DISABLED=true` for all): creating, adding a recommended automation, turning on, Run now and Test
  then say "Automations are turned off for your organisation right now", and runs are skipped. Reading, editing,
  turning off and deleting still work. See [kill-switches.md](../runbooks/kill-switches.md).

## How they differ from desktop automations

The desktop app has automations of its own, in `automations.json` of each workspace
([desktop reference](../../packages/agent-resources/resources/docs/automations.md)). The two are separate:

| | Desktop automations | Specs automations |
|---|---|---|
| Where they live | A file on your computer, per workspace | The Specs service, per project |
| Runs when | Your app is open | Always, on the server |
| Events | Seven app events: `LabelAdd`, `LabelRemove`, `LabelConfigChange`, `PermissionModeChange`, `FlagChange`, `SessionStatusChange`, `SchedulerTick` | Schedules, pushes, documents, work items, knowledge files and feedback of the project |
| Actions | A prompt in a new session, a webhook, a script | An agent job, a cloud task, a webhook |
| Runs as | You | A member who agreed to it (Take over), narrowed by restrictions |
| Who sees them | You | Every member of the project |

The schedule words are the same in both ("Every weekday at 09:00"), and both stop automation-made work from triggering
more than three levels deep.
