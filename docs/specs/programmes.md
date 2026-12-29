# Programmes: several projects that build one thing

"Eight teams build the new tax system. Who sees all eight, and where do we write down what they share?" A **programme**
(SGN-4) is a place for that. It says which projects belong together, and it has documents of its own for what they share.

This page is for everybody who works on several projects, for owners and admins, and for developers.

## What a programme is

A programme is a space of its own kind. It has everything a project has: documents, features, work items, comments,
approvals, releases, members and settings. It has a key like a project's, so its spec `TAX` / *Filing rules* is found,
linked and approved like any other. Its menu begins with one entry more, **Projects**, with three pages: the projects
that are in it, its [releases](#the-releases-of-a-programme) and its [weekly state](#the-weekly-state).

People make one with **New programme** on the Specs home, under their projects. Whoever may make a project may make a
programme. Its creator is its Owner and adds the others under **Settings > Members**, with the
[same roles](roles.md) as in a project: Owners and Admins run the programme, Viewers read it, and an Editor or a Commenter
works on its documents.

A project can be in several programmes. A programme cannot be in a programme.

## Being in a programme opens no project

**A role on a programme is a right on the programme's own documents and on nothing else.** Nobody can open, find, read or
change anything of a project because the project is in a programme they belong to, not even as the programme's Owner. A role
on a project gives no right on its programmes either. Who may open a project is said in one place, the project's own
members.

On **Projects** each person therefore reads:

| | The person has a role on the project | They have none |
| --- | --- | --- |
| The project's name | yes, as a link | yes, as text |
| Its key and their role | yes | no |
| Whether it publishes its numbers, and whether it is archived | yes | yes |
| Everything else | as their role says | no |

Owners and admins of the organisation can open every project, so they see each one.

## Taking projects in and out

- The programme's Owners and Admins press **Add projects**. They choose from the projects that they themselves have a role
  on, so nobody learns of a project by trying to add it. An archived project cannot be added.
- **The project's Owners and Admins are told**, in the app and by email, with the name of the programme. The notice opens
  the project's **Settings > Programmes**.
- The programme's Owners and Admins can take a project out, and the project's own can leave with **Leave the programme**.
  The project, its documents and its roles stay as they are.
- A project that is archived stays in the programme and says **Archived**.

Both sides have it in their activity and in the audit log. There the programme's side does not name who left, and the
project's side does not name who added it. The project's **Settings > Programmes** name who added it, so that its people
know whom to ask.

## What the programme may read

A programme can show the numbers of its projects: how many phases are approved, how many points are open, the work items
by state, the failed tests, the late dependencies. **That is a decision of each project.** In the project's
**Settings > Programmes** its Owners and Admins tick **Publish the numbers of this project to the programme**, for each
programme on its own.

- Until they do, the programme shows the project with "Keeps its numbers to itself".
- Only numbers are published, never a title, a text or a person's name.
- They can take it back at any time. A project that is taken out and added again starts without it.

## The releases of a programme

"Can we go live in June?" A **release of the programme** answers that. It names one [release](releases.md) of each project
and shows where each of them stands.

1. **Plan it.** The programme's Owners and Admins press **New release** under **Releases** and give it a name, and a day
   and a note if they like. Every project of the programme belongs to it. One that has nothing to do with it is left out
   with **Leave out**, and can be taken in again.
2. **Each project names its own.** In the project's **Settings > Programmes** its Owners and Admins choose which of their
   releases belongs to it, and tick **It is ready** when it may be frozen. A change of that release afterwards takes the
   tick back, so nobody freezes something other than what they agreed to.
3. **Freeze it.** **Freeze** freezes the release of every project in one go. If one project is not ready, none is frozen,
   and the dialog names each project that stops it and why: no release named, not said to be ready, archived, stopped by
   the project's own [rules for a freeze](releases.md), nothing in the release, or the most frozen releases a project can
   have. A frozen release cannot be changed or deleted.

### What the page of a release shows

One line for each project: how it stands (a word, never only a colour), the name of its release, and five numbers.

| Number | Counted as | Leads to |
| --- | --- | --- |
| Phases approved | the phases of its specs that take an approval, and those that have it | the project's specs |
| Open points | open points in the state Open, as that list has them: an [oddity](oddities.md) counts once it is 30 days old | its open points |
| Work items | by state, whatever the project calls its states | its work items in that state |
| Failed tests | test cases whose last result is Fail, of all of them | its test cases with that result |
| Late dependencies | [requests to other projects](project-requests.md) promised for later than they are needed, or needed before today and not done | its late requests |

- **A number is a link when you may open the project.** Without a role on it you read the numbers while its people publish
  them, and the word for how it stands. If they do not publish them, you read its name and that word, and nothing else.
- The last line adds up the projects whose numbers you can read and says how many those are. Two people can therefore read
  different sums, and each sum is that of the lines above it.
- The page says when the numbers were counted. Before the freeze that is now, and they are of the whole project. A frozen
  release keeps the numbers of its freeze: phases, work items and tests are those that each project's release holds, and
  open points and late dependencies are those of that moment, each by its key.
- What a frozen release shows of a project stays when the project leaves the programme. Whether the project published its
  numbers when it was frozen decides who reads them there.
- **Download as CSV** gives the same lines, with a column for each state of work items. It has no line with the sum, so
  that nobody adds that one up as well. The columns stand apart [in your spreadsheet](work-item-views.md#a-table-in-your-spreadsheet).

## The weekly state

**Weekly state** has one page about each week: how the projects stand and what changed since the page before. It is written
from the same numbers, and **nobody gets it until a person sends it**.

- The programme's Owners and Admins press **Write this week's page**. The page then holds the numbers of today of every
  project that publishes them, with the change in brackets, and the planned releases. How many projects keep their numbers
  to themselves is said, and not which.
- The agent writes a page that says it in words when the [recommended automation](automations.md#weekly-state-of-a-programme)
  **Weekly state of the programme** is added, every Friday. It works with the published numbers alone, whatever the person
  it runs as may open.
- **No sentence without something behind it.** Each sentence and each point of a list needs a number or a link. A text with
  one that has neither is not saved, and the page names it. The agent may moreover only write numbers that were counted
  this week or on the page before, or the difference of two of them, and "2 of 12 phases" only when 2 is the part of these 12. What a person writes is not held to that, but such a
  number is pointed out before the page is sent.
- When somebody else changed the page while you were writing, **Save** shows you their page above your text. Your text
  stays in the field, and saving it once more puts it in place of theirs.
- One page waits at a time. **Write it again** replaces it, also a text that a person changed, after a question. The agent
  never replaces a text that a person changed.
- When a project leaves the programme or publishes no more, a page that waits and counted it is written again without it.
- **Send** tells everybody with a role on the programme, in the app and by email. What was sent stays as it is. Every
  Viewer of the programme reads it, so it only ever holds what was published to the programme.

## Finding what a programme shares

The programme's documents are found by [search](search.md) by the people of the programme, beside those of their projects,
and each result says the programme's name. The programme's whole name typed alone lists its newest documents first.
The list of projects on the Specs home has no programmes in it: they have a list of their own below. An agent over
[MCP](mcp.md) finds programmes in `list_projects`, with `kind` `programme`.

A requirement that holds for all of them is [shared](shared-requirements.md) from the programme's own documents: each project puts
it into its specs, and decides about each new version.

## Limits

An organisation can have 100 programmes that are not archived, and a programme 100 projects and 200 releases. A weekly page
has at most 150,000 characters. The numbers are in [limits.md](../cloud/limits.md).

## For developers

- **Tables**: a programme is a row of `spec_projects` with `kind` `programme` (as the organisation's knowledge is one with
  `org_knowledge`), so documents, members, search, approvals and archiving are the project's own code. `programme_projects`
  says which projects are in it, and `publishes` whether they publish. Both are in `0245_programmes.sql`. `0262_programme_releases.sql`
  adds `programme_releases`, `programme_release_projects` (what each project said, and what was counted when it was frozen)
  and `programme_weeks`.
- **Rights**: `requireSpecsRole` on the programme decides everything about it, and nothing reads `programme_projects` to
  decide about a project. `programmes/__tests__/programmes.integration.ts` walks through the routes of a project with the
  people of a programme it is in.
- **Routes**: `specs.programmes.*` in `packages/platform-client/src/schemas/specs-programmes.ts`, `specs.programmeReleases.*`
  and `specs.programmeWeeks.*` in `specs-programme-releases.ts`; the list in
  [apps/platform-api/README.md](../../apps/platform-api/README.md).
- **Numbers**: `programmes/numbers.ts` counts as the project's own lists do, in five queries for all projects. A new number
  needs a list with a filter that shows the same entries, because each number is a link. The sums, the text of a week and
  the rule about sentences are in `packages/spec-model/src/programme-week.ts`, which the server and the agent's tools share.
- **A freeze** runs in one transaction with the freeze of each project (`releases/freeze.ts`, `freezeInTx`).
- **The agent's tools** are `read_programme_state` and `write_programme_week` ([mcp.md](mcp.md)), in a programme's own chats
  and automations alone.
- **Kill switch**: `specs.programmes`, in [kill-switches.md](../runbooks/kill-switches.md#specsprogrammes).
- **Web**: `apps/web/src/specs/programmes/`; the journey is `apps/web/e2e/specs/specs-programme.e2e.ts`.
