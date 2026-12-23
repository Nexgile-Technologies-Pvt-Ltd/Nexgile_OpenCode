# 0027. The database decides what belongs to a part of a project, and a route opts in

- Status: Accepted
- Date: 2026-12-23
- Decision: D27
- Decided by: dev200, in SGN-7; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1081

## Context

A supplier builds the shipping part of a product and must not read what the prices will be. Until now a role was for a whole project, so such a person got everything, or single documents without work items, tests and search (gap G20).

**What exists.** `authorize()` and the resolvers of `apps/platform-api/src/specs/authz.ts` decide by project: whoever has a role there reads all of it. About 190 tables hold something of a project, 900 routes and 60 tools of the agent and the MCP server read them, and most lists, counts and searches name the project alone. No table says to which part of the project its rows belong; the feature tree (DOC-2) and the features a spec changes (DOC-1) do.

**What a mistake costs.** A list that forgets the parts shows a supplier the title of a document they must never hear of. Nobody sees such a mistake: the supplier says nothing, and the team's own view is right.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A column `area` on every document, item and test | 20 tables and their writers; a job when something moves | Simple conditions | It is a copy of what the features already say, and it is wrong for a while after each change; a spec of two parts does not fit |
| B. A condition in each query, from one helper | An edit in each of some hundred queries | No change of the database | The query that nobody edited shows too much |
| C. Functions in the database that say what a person sees, asked by a restrictive policy on every table, and routes that opt in | The policies; a look at each new table | One rule for lists, counts, search, export, the agent and live connections | A policy asked for each row makes lists slow, if written badly |
| D. A project of its own for each supplier, with copies | Copies that drift apart | Full separation | The team works in two places |

## Recommendation

C. It is the only one where forgetting shows too little.

## Decision

An area is a feature with everything under it, and what belongs to it is worked out, never stored (2026-12-23).

- **One rule, in SQL.** `area_documents_of(person)` and the functions beside it (`0293_project_areas.sql`) say which features, specs, documents, work items, test cases and knowledge files somebody with a role on a part sees. A spec belongs to every part whose features it changes; a work item belongs to its spec; a test case to the specs and items it covers; a knowledge file to the documents and items it is linked to. What belongs to none is for people with a role on the whole project.
- **Two locks, both closed by default.** A route admits somebody because of a part only when it is in `AREA_ROUTES` (`apps/platform-api/src/authz/area-routes.ts`), a tool only when it is in `AREA_TOOLS` (`src/mcp/area-tools.ts`); every other one answers as to a person without a role. Under that, the restrictive policy `area_limit` (`0294_project_area_policies.sql`) on every table that holds something of a project hides the rows that are not theirs, so a filter that somebody forgets shows too little.
- **A transaction says for whom it reads.** `app.user_id`, as before. A job of the platform reads everything; one that works for a person (the agent's chat, a notification, a live connection) runs its reads as that person (`asReader` of `packages/db`), or asks `area_readers_of` whom something may be told.
- **A part gives no more than work inside it** (`AREA_ACTIONS`): read, comment, suggest, edit, decide suggestions, work items. What changes the project, or what belongs to a part (making a spec, moving a feature, approving, deleting), needs a role on the whole project.
- **The code is not offered.** The agent of such a person gets no repository and runs in a workspace of its own. Which folders of a repository belong to a feature is not known well enough to cut a repository by it.
- **A guest can be given a part too**: one more column on `org_guest_grants` (`with_area`), read by `guest_documents_of` of [ADR 0025](0025-guests.md).
- **Private projects only.** Where the whole organisation reads everything, a part would take nothing away.

## Consequences

- A new table with something of a project fails `src/specs/areas/__tests__/tables.integration.ts` until it has the policy, or a line that says why not. So does a new function that reads as its owner, because no policy reaches into one.
- A new route is closed for these people until it is put on the list. `test/area-routes.integration.ts` calls every route as a supplier and looks for a word of the rest in the answer.
- Everybody without a part pays one look at an index for each statement (`area_open()`), and nothing for each row.
- What belongs to a part can change by an edit elsewhere: a feature moved, a spec tied to another feature. The dialogs that do it say who gains and who loses, from `area_readers_of`.
- The text of a document is what its writers wrote. A link in it to something outside is shown without its title, but its address and the words around it stay.
- SGN-10 (#1084), guests with a role on a whole project, uses the same policies.

## Issues this unblocks

SGN-10 (#1084).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

The switch `specs.areas` turns roles on a part off without a deployment. Storing the area of each row later (option A) would change the functions only, not the routes.
