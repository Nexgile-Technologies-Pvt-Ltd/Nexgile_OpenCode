# All agents

"Do we have an agent for invoices already? And who answers for it?" On Studio's first page, press **All agents**. The page has every agent of every project
that you may see: what it is for, what it may do, who answers for it, where it works, and how it is. Agents that run on other platforms can stand in the
same list.

Folders, tags, who answers, the state, the page of one agent and the agents of other platforms came with the [switch](new-parts.md) `studio.gaps.lib`. While it is
off, the page is a list with a search, and with two filters: what an agent may do, and where it is.

## Find one

Type words in any order. They are looked for in the name of the agent, in what it is for, in its tools, in the title and description of its project, in its
tags and its folder, and in who answers for it. Capital letters and accents make no difference. When the list is sorted by name, agents with the words in
their name come first.

**+ Filter** adds a filter. What you chose stands above the list, each with a ✕ that takes it away. Of one filter you can choose several values: the list
then has the agents with **one** of them. Between two filters stands an "and": an agent has to pass **every** one. "Starts by: chat or schedule" and "Can: reads
files" leaves the agents that read files and begin with a chat or at a set time.

| Filter | |
| --- | --- |
| What it may do | **Changes something**: its mode is `act`, and it or a helper that it asks has at least one action. **Only looks up**: it has tools, and none with which it can change something. **Only answers**: it has no tools, and works with what a step gives it |
| Starts by | **By hand**, **schedule**, **event** and **program** are the starts of the workflows that use it, also through a workflow that begins another one. **Chat**: people write to it. **Chat program**: a Runtime told that people reach it there. **Other agent**: another agent asks it, in its package or from outside |
| Answer | **Text**: one text and nothing else. **Object**: several fields, or one that is no free text. **File**: it writes files too |
| Can | Reads files, searches, writes files, uses a browser, calculates with code, works at a shell, works in code repositories, remembers, talks with people without an account. It is what the file of the agent, its tools and the steps with it allow |
| Version | **Newest**: every place with real work has the last release. **Older than the newest**: one place has an older one. Or exactly one version |
| Last used | In the last 7 or 30 days, over 30 or 90 days ago, or never as far as a Runtime told |
| Cost, 30 days | From and to, in US dollars |
| Made, changed | Between two days, both with it, as on the clock where you are. An agent is **changed** when its own file is |
| Language | In which language its instructions are written. Studio tells it by the words, so a few words are not enough |
| Folder, tag, answers for it | Also in the panel beside the list. "Not in a folder" is a folder too, and **Nobody** can answer |
| Model, tool | The name of the model in the project, such as `main`. One tool: what it looks up, can do, or decides by |
| State | [How it is](#how-an-agent-is) |
| Kind, Runtime, project | Of Studio or [of another platform](#agents-of-other-platforms), where it is active, and what it is part of |
| A note | Each [note](#notes) by its name: one of its values, words in it, between two numbers or days, empty, or a value that does not fit |

What an agent is like is read out of its package, so nobody has to note it. Of an agent of another platform Studio knows only what somebody wrote down: a filter
by its start, its answer or its version leaves it out.

Sort by name, by when they were last used, by runs, by how many failed, by cost, by who answers, by when they were made or changed, by version, or by a note.
Those without a value come last. **Columns** chooses what the list shows beside the name, up to 12 columns, the notes among them.

The words, the filters, the order and the columns stand in the address of the page, so you can send somebody the link. **Save this list** puts them under a name in
**My lists**; only you see yours, and you can have 50. **Save as CSV** saves all agents that the filters leave, and not only those on the screen, with a column
for each note.

## Folders, tags, and who answers

Tick one agent or many, then press **Put into a folder**, **Add a tag** or **Name who answers** below the list. The first box ticks all that are shown, and
"Choose all" those that are not shown yet, up to 1,000 at a time. The page of an agent has the same three for that agent alone.

- **A folder** holds agents of any project. An agent is in one folder or in none. There can be 200. When you delete a folder, its agents stay as they are.
- **A tag** is a word or a few, such as `pilot` or `customer data`. An agent can have 20. Capital and small letters are the same: `EU only` and `eu only` are one
  tag, written as it was written first.
- **Who answers** is a person of the organisation, or a role that you name yourself, such as `it-lead`. When a person leaves the organisation, their agents
  say **Nobody** from that moment, and the Owners and Admins get one [message](../cloud/notifications.md) about it, however many agents it is. Whoever removes them can give the agents to
  somebody else in the same step ([handover](../specs/handover.md)).

What you note here belongs to the organisation, not to the package. It needs no new version and no release, and it does not travel with an export.

When two people note something about the same agent at the same time, the second one is told who was faster. Nothing of theirs is written, and nothing
of the first one is lost. A second press is then about what is there now.

### Named by the page

Above the list stand up to three lines with their numbers, as long as there is something to say: the agents for which **nobody answers**, those that work and that
**nobody has used for 90 days**, and those of which **a note that must be there is empty**. Each leads to those agents.

### Before a release

An Owner or Admin can ask that **a release needs somebody who answers for each agent**. It is a box in the panel beside the list. From then on the page
[Releases](studio-releases.md) of a project names the agents without one, and nobody can ask for a release before each has one. A release that is only for tests does
not need it.

## Notes

"SAP module: FI", "Data protection check: 12 May 2026", "Asks before: 500 EUR". A note is a name and a value. It belongs to the agent and not to a version, so it needs
no release, and a new version of the package keeps it.

Tick one agent, or open its page, and press **+ Note**. An agent can have 30 notes of its own beside those that the organisation fixes. A name has up to 100
characters and no colon. A value is any text up to 2,000 characters. Capital and small letters of a name are the same: `SAP module` and `sap module` are one note.
Its **history** says what stood there before, who changed it and when: the last 50 values of each note.

For several agents at once, tick them and press **Write a note**. When somebody else was faster, or one of them has the note already, nothing is saved: the page
says who it was and what stands there now, and saving again writes over it.

### Notes that every agent has

Owners and Admins fix a note for every agent: **Notes that every agent has** below the list, then **+ Fix a note**. There can be 30.

| | |
| --- | --- |
| Kind | **Text**, **number**, **day**, **choice** or **person**. A choice has up to 100 choices, and an agent can have one or several of them. A person is a member of the organisation |
| Must be there | An agent without it is named: in the row, above the list, and under [To do](#to-do) |
| Who changes it | **Who may change the agent**, only **who answers for it**, or only **Owners and Admins**. Owners and Admins change every note of every agent |

When agents have a note of this name already, it becomes the fixed one, and its values stay. A value that does not fit the kind stays too, and the page
says so: "in May" is no day. The same happens when you take a choice away that is in use, when you change the kind, and when a person leaves the organisation.
**Does not fit** in the filter of the note finds all of them. Nothing is guessed and nothing is deleted.

Give a note another name, and its values go along. When agents have a note of their own with the new name, the page refuses it and says how many. When you delete
a fixed note, its values stay as notes of the single agents.

### To do

Whoever answers for an agent sees **To do** beside the list as long as a note that must be there is empty, with the agent, the name of the note and a button **Fill it in**.
When only Owners and Admins may change that note, the line says whom to ask.

### Notes out of a file

**Take notes in from a file** reads an Excel file (`.xlsx`) or a CSV file, up to 4 MB, 10,000 rows and 100 columns. The first row has the names of the columns. One column says which
agent a row is about: `Agent`, with its name or its id. When several agents have this name, a column `Project` says which one, or a column `File name` with its id.
Every other column is a note. **Save as CSV** writes such a file, so you can save the list, fill it in and take it in again. A cell that nobody changed is never a mistake and changes nothing.

A note that a spreadsheet would change when it opens the file begins with an apostrophe there, such as `'004711`, `'+49 30 1234` or `'10:30`. Leave it, or write your own words without it: it goes again when the file is taken in.

First the page looks at the file and says what it found: how many rows are right, which are wrong and why, and how many values it would write over. You choose
which columns are taken in; a note with a new name only when you tick it. Nothing is written before you press **Take in**. Rows that are wrong are left out, the others are taken in, and an empty cell changes nothing.

- **A day** is `2026-05-12` or `12.5.2026`. `5/12/2026` is two different days in two countries, so it is refused. A cell that is a day in Excel is always right.
- **A number** is `1250.5`, `1250,5` or `1.250,50`. `1,250` can be two numbers and is refused. `1.250` is one and a quarter.
- **Several choices** stand in one cell with commas: `FI, HR`.
- **A person** is written with the email address, or with the name when only one member has it.

When somebody changes one of these notes between the look and the taking in, nothing is written, and the page looks once more.

## How an agent is

| State | |
| --- | --- |
| Answers, 0.8 s | Its Runtime asked it the harmless question of its file, and it answered in that time |
| No answer since 08:10 | It did not answer the question the last time. The reason stands below |
| Nothing heard since 08:10 | Its Runtime has said nothing for a while. What the page shows is as old as that |
| At work | A release that has it is active in an area with real work, and its file has no question, or nobody asked it yet |
| In tests | A release that has it is active in areas for tests only |
| Released | The last published release has it, and it is active nowhere that Studio knows |
| Draft | No release has it |
| Not asked | An agent of another platform without the address of a card |

Where an agent works in more than one place, the list shows the one that needs a person most, in the order of this table. Its page shows each place.

**The harmless question** is a part of the agent's file, [`sign_of_life`](package-format.md). The Runtime asks it once an hour, for at most one cent a day and agent. It has no
tools while it answers, so it cannot do anything. Whoever runs the Runtime switches this on for each area: [Whether an agent answers](connect-studio.md).

**30 days** says how often it worked, how many of these runs failed, what its models cost and when it worked last. A connected Runtime sends these numbers once an
hour. Runs in areas for tests are not counted. A line (–) means that no Runtime told anything about it: it is not at work, or its Runtime is older than this page.

## The page of one agent

Press the name of an agent. The page says:

- what it may do, with its tools, its [skills](skills.md) and the [texts that it always reads](shared-texts.md), its helpers and its model;
- where it works: each area of each Runtime with the version, how it is there, and how much it did;
- the last 30 days: runs, what failed, the cost, the cost of a run, and a bar for each day;
- who answers for it, its folder and its tags, and who changed them last;
- what uses it: the workflows with a step for it, and the agents that ask it;
- the last test report of its package, and of which version it is;
- its releases, and in which of them its file changed.

**Open it in the project** leads to its form, or to its file for whoever may not change it.

The list shows the newest version of each project. An agent that somebody took out of the project, and that an older release still has at work, stays in the
list and says so. A release that was taken back is no last release any more. When a Runtime goes on with it, the list still says that it is at work there.
A package that was never in Studio, because somebody signed it with the program, is not in the list: **Runtimes** shows where it is active.

## Agents of other platforms

Press **Add an agent of another platform**. Say what it is called and where it runs, what it is for, what it may do, which data it sees, who answers for it,
and until when the contract runs. It then stands in the list, with the mark **Other platform**, and every filter finds it. There can be 1,000.

An agent that speaks the [A2A protocol](https://a2a-protocol.org) has a card that says what it can do. Give the address of the agent or of its card and press **Read the card**: what the
card says is filled in, and what you typed stays. Studio looks at that address, and then at `/.well-known/agent-card.json` and `/.well-known/agent.json` of the same
host. When the card is not open to everybody, put in its text instead.

With the address of a card, Studio asks for the card once an hour. When it comes, the agent **answers**; when not, the page says since when and why. Studio asks only
addresses that begin with `https://`, and none in a private network. It sends nothing but the request for the card, and it never gives the agent any work. That does the Runtime, for a package that names a skill of it: [Ask agents of other platforms](other-agents.md).

Studio does not run these agents, so it knows no runs and no cost of them. Do not write a password or a key into the fields: Studio refuses what looks like one.

## Who sees it, and who changes it

Everybody who may see the projects of the organisation sees the list. The agents of a [project that is shut to somebody](project-members.md) are for them in no
line, no number, no choice of a filter and no file. Nobody sees an agent of another organisation. Projects that were deleted are not in it, and what was noted
about their agents goes with them.

A note with its values is seen by whoever sees the agent. The values that a filter offers, and the numbers beside them, are of those agents only.

Whoever may change packages (Editors, Admins and Owners) changes folders, tags, who answers, notes, and the agents of other platforms. Which notes every agent has is
said by Owners and Admins, and each of these notes can be shut to some of the others. Owners and Admins decide whether a release
needs somebody who answers. Whoever may only look at a project notes nothing about its agents. Each change stands in the [audit log](../cloud/audit-log.md).

## Large organisations

An organisation can have 500 projects with 50 agents each. The list has the 10,000 agents of the projects that changed last, and says when there are more. What an
agent is and may do is read from the projects, so the list can never say something else than they do. After a start of the service, the first person to open the
page sees the first agents at once and the rest a moment later.

A page with 2,000 agents and 20,000 notes answers each filter in under half a second.

## For programs

The routes are in `packages/platform-client/src/schemas/studio-registry.ts`, under `/api/v1/orgs/:orgId/studio/registry`. The list answers with 50 agents at a time: `after` takes the
`next` of the answer before, and `waiting` says how many files were not read yet, so ask again. A note about agents carries the `revision` that you saw of each; 409 `conflict` with the
reason `changed` names those that somebody else changed meanwhile. A filter with several values stands there several times, `starts=chat&starts=schedule`; two days are
`changed=2026-06-01..2026-09-30`, and one end can be missing.

A program filters by a note with `note=SAP module:FI`, sorts by it with `sort=note:SAP module`, and gets notes as columns with `columns=note:SAP module`. After the colon stands exactly this value, or
nothing (it is empty), `*` (something is there), `!` (it does not fit), `~words` (it has these words) or `10..100` (between two numbers or days). `POST …/values` sets up to 1,000 notes at once, all
of them or none: each with its agent, the id of the fixed note or the name, the values, and the `revision` that you saw. `POST …/values-file/look` and `POST …/values-file` take a file. The contract
is in `packages/platform-client/src/schemas/studio-registry-values.ts`. Only people fix the notes that every agent has.

The list of the page before, `GET /api/v1/orgs/:orgId/studio/agents`, goes on working. Programs reach
them with an API token too ([Studio for programs](studio-for-programs.md)). The code is in `apps/platform-api/src/studio/registry`, `apps/platform-api/src/studio/agents` and `apps/web/src/studio/agents`.
