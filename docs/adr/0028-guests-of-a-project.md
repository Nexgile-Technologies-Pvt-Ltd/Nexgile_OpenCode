# 0028. A guest with a role on a project stays a guest, and reads through the policies of a part

- Status: Accepted
- Date: 2026-12-23
- Decision: D28
- Decided by: dev200, in SGN-10; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1084

## Context

A freelancer or a customer's product owner works in one project for some months: they write documents, take work items and use the project's pages. A guest (ADR 0025) reads chosen documents on pages of their own and changes nothing, so such a person was made a member, with a paid seat, a look at the organisation's people and projects, and an access that nobody ended (gap G21).

**What exists.** ADR 0025 has two locks for guests: `authz.guests` on a route, and a transaction of their own (`Db.withGuest`) in which no table shows a row but through a `guest_read` policy. ADR 0027 has two for a role on a part: a list of routes (`AREA_ROUTES`), and the restrictive policy `area_limit` on every table of a project (`packages/db/migrations/0294_project_area_policies.sql`).

A guest with a role on a project needs what a member with that role reads: some 190 tables of the project, but no row of another project and nothing of the organisation itself.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A membership that is marked as external | Little | Every page works at once | Every rule that says "a member" lets them in, which ADR 0025 decided against |
| B. `Db.withGuest` with a `guest_read` policy on each table of a project | 190 policies, and all writing goes round them | The same lock as before | The routes write in the same transaction as they read, so each would need a second one |
| C. The organisation's transaction, with `area_limit` closing every other project and a second restrictive policy closing what belongs to no project | One policy on some hundred tables without a project; a look at each new table | Routes, tools and jobs work as they are, each opened by name | A table of the organisation without the policy shows its rows to a route that is open to them |

## Recommendation

C, with a test that fails for a table without either policy.

## Decision

A guest with a role on a project is a row in `org_guest_grants` without a spec and without a document (2026-12-23). They stay a guest: no seat, no membership, a last day that must be named.

- **A route opts in by name.** `GUEST_PROJECT_ROUTES` (`apps/platform-api/src/authz/guest-project-routes.ts`) is the list of ADR 0027 and some more; a tool of the MCP server is open when it is in `AREA_TOOLS`. Any other route answers 404, as it does somebody outside.
- **The database closes the rest.** For such a person `area_projects()` is every project but theirs, so `area_limit` shows no row of another one. `guest_limit` (`0303_guest_project_policies.sql`) is on every table of the organisation that names no project: members, settings, connections, tokens, workspaces. `src/specs/guests/__tests__/guest-tables.integration.ts` names the tables without it, each with a reason.
- **Role by role, less than a member.** Viewer, Commenter or Editor, with the actions of a role on a part and those the list names; never the project's people, settings, repositories, automations or approvals. Approving stays with the Approver of a document (ADR 0025).
- **One job ends everything** (`guests.expire`, every minute): it ends accesses and memberships whose last day is over, asks 14 days and 1 day before, has the projects' Owners confirm their guests every three months, and pauses what nobody confirmed. The end is also a condition in every function that says who sees what, so an access gives nothing from the first moment of the next day, whether the job ran or not.
- **Paused is not ended.** `paused_at` on the same row: confirming it clears the column, and the role, the day and the tokens are what they were.
- **No answer means the end, or the pause.** An access that nobody thinks of must not go on.
- **The agent is off for guests until the organisation allows it**, because its answers cost the organisation money; then each guest has a number of answers a month.
- **The last day of an ordinary member** is a column of `memberships`; with it over, the member is removed as an owner or admin would remove them.

## Consequences

- A new table of an organisation fails a test until it has `area_limit`, `guest_limit` or a line that says why not.
- A new route is closed to these guests until it is put on the list. `test/guest-project-routes.integration.ts` calls every route as a guest Editor, once with a project of their own and once with a role on every project, and looks for the organisation in the answers.
- The project's pages show a guest fewer places (`apps/web/src/specs/areas/places.ts`), as they do for somebody with a part.
- A guest's API tokens exist, and end with their last role on a project. A token of a guest reaches the same routes as the guest.
- Two people who both think the other will extend an access lose it. The email says so.

## Issues this unblocks

None waits on it.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

The switch `specs.project_guests` turns the roles on a project off without a deployment; guests of single documents stay. The accesses are kept.
