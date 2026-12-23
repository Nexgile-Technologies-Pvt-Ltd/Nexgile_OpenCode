# Programmes: several projects that build one thing

"Eight teams build the new tax system. Who sees all eight, and where do we write down what they share?" A **programme**
(SGN-4) is a place for that. It says which projects belong together, and it has documents of its own for what they share.

This page is for everybody who works on several projects, for owners and admins, and for developers.

## What a programme is

A programme is a space of its own kind. It has everything a project has: documents, features, work items, comments,
approvals, releases, members and settings. It has a key like a project's, so its spec `TAX` / *Filing rules* is found,
linked and approved like any other. In front of its tabs it has one more, **Projects**, with the projects that are in it.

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

Both sides have it in their activity and in the audit log. The programme's side does not name who left, and the project's
side does not name who added it.

## What the programme may read

A programme can show the numbers of its projects: how many phases are approved, how many points are open, the work items
by state, the failed tests, the late dependencies. **That is a decision of each project.** In the project's
**Settings > Programmes** its Owners and Admins tick **Publish the numbers of this project to the programme**, for each
programme on its own.

- Until they do, the programme shows the project with "Keeps its numbers to itself".
- Only numbers are published, never a title, a text or a person's name.
- They can take it back at any time. A project that is taken out and added again starts without it.

## Finding what a programme shares

The programme's documents are found by [search](search.md) by the people of the programme, beside those of their projects,
and each result says the programme's name. The programme's whole name typed alone lists its newest documents first.
The list of projects on the Specs home has no programmes in it: they have a list of their own below. An agent over
[MCP](mcp.md) finds programmes in `list_projects`, with `kind` `programme`.

## Limits

An organisation can have 100 programmes that are not archived, and a programme 100 projects. The numbers are in
[limits.md](../cloud/limits.md).

## For developers

- **Tables**: a programme is a row of `spec_projects` with `kind` `programme` (as the organisation's knowledge is one with
  `org_knowledge`), so documents, members, search, approvals and archiving are the project's own code. `programme_projects`
  says which projects are in it, and `publishes` whether they publish. Both are in `0245_programmes.sql`.
- **Rights**: `requireSpecsRole` on the programme decides everything about it, and nothing reads `programme_projects` to
  decide about a project. `programmes/__tests__/programmes.integration.ts` walks through the routes of a project with the
  people of a programme it is in.
- **Routes**: `specs.programmes.*` in `packages/platform-client/src/schemas/specs-programmes.ts`; the list in
  [apps/platform-api/README.md](../../apps/platform-api/README.md).
- **Kill switch**: `specs.programmes`, in [kill-switches.md](../runbooks/kill-switches.md#specsprogrammes).
- **Web**: `apps/web/src/specs/programmes/`; the journey is `apps/web/e2e/specs/specs-programme.e2e.ts`.
