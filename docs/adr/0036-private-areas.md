# 0036. A private area is a hidden project of one person, and the database shuts it

- Status: Accepted
- Date: 2026-12-28
- Decision: D36
- Decided by: dev168, in KNW-3; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1942

## Context

People do not write unfinished thoughts where everybody reads. They want a place in a project that only they see: notes, files, recordings and drafts, until they publish one.

**What exists.** Whoever has a role on a project reads all of it. Owners and Admins of the organisation have a role on every project (`apps/platform-api/src/specs/authz.ts`). About 40 tables hold something of a page or a file: its versions, live updates, comments, links, passages, vectors, pictures. Lists, counts, searches, exports, jobs, the agent, the MCP server and the API read them, and each names the project (`project_id`). The organisation's own notes already live in a project that nobody sees (`spec_projects.kind` `org_knowledge`, KB-3).

**What a mistake costs.** One count that forgets the rule tells a colleague that somebody keeps something from them. Nobody would report it: its owner does not see what others see.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A column `private_to` on every page and file | The column on 40 tables, or a join in each; a condition in each query of a project | A page changes its state without moving | Whatever counts "the project" counts it until somebody remembers; publishing keeps the page's private history |
| B. A place of its own beside projects, with its own tables | A second editor, search, versions and comments | Full separation | Two of everything, which drift apart |
| C. A hidden project for each person and project, shut by row security | One kind of project, one policy on each table, one setting of each transaction | What reads a project leaves it out without knowing of it; pages, files, versions and comments work as they are | A list of projects that forgets the kind shows one more project, without anything in it |

## Recommendation

C. Forgetting shows nothing, because two things must fail together: the row has another project's id, and the database hides it.

## Decision

A private area is a row of `spec_projects` with the kind `private`: one for each person and project, made when they first keep something there (2026-12-28).

- **Two locks.** `private_of` says which project it belongs to and `private_to` whose it is. Its pages and files have its id as their project's. Under that, the restrictive policy `private_area` (`packages/db/migrations/0429_private_areas.sql`) on every table that can hold something of it shows a row only to its person. The functions of the search, which read as their owner, ask the same question.
- **A transaction says whose area it shows**, in `app.private_reader`: its person's own, or nobody's. Nobody's is what a service token, a guest, a model and a transaction without a person get. Everybody's is for the platform's own work on the pages (co-editing, reading an uploaded file, deleting); each such place is named with its reason in a guard test.
- **An owner of the organisation has no way in.** `privateAccess` gives a role to the area's person alone, as long as they have one on the project.
- **Publishing makes a new page** in the project, with a history that starts then. The private one goes, with its versions and comments. There is no way back; there is a private copy.
- **The agent** gets the area only in an answer that nobody else reads, and says that it used a private page.
- **A person who leaves** finds it again for 30 days. Then it is deleted.

## Consequences

- A new table that can hold something of a page or a file needs the policy. `apps/platform-api/src/specs/private-areas/__tests__/private-areas.integration.ts` reads every table as each other kind of person and fails when a row is seen.
- A list of projects asks `ofPeople()` (`apps/platform-api/src/specs/authz.ts`), which leaves out both hidden kinds.
- Each statement on these tables asks once whether the organisation has an area that is not the reader's; nothing is paid for each row where there is none.
- A key of six characters is used up for each area. A project of people that wants one gets it, and the area takes another.
- What an area uses counts against the organisation's limits, as a sum that names nobody.

## Issues this unblocks

KNW-3 (#1942).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When areas are wanted for more than one person, or outside of projects. A changed decision gets a new ADR that supersedes this one.
