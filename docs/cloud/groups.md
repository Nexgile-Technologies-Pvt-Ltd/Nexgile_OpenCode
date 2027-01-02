# Groups

A group puts people of an organisation together who belong together: a team, a department, people from outside. What is then given to the group holds for everybody in
it, and for whoever joins it later. This page is for the person who looks after the people of an organisation, and for whoever changes the service (CTL-15, issue #2486).

## What names a group

| Part | What the group gets | Switch |
| --- | --- | --- |
| [Budgets](budgets.md#groups) | one amount that its people share, or one for each of them | `cloud.person_budgets` |
| [Own roles](roles.md) | the rights of the role, for everybody in the group | `cloud.own_roles` |
| [Sets of rules](rule-sets.md) | the stricter rules, for the work of everybody in the group | `cloud.rule_sets` |
| [Shared chats](share-a-chat.md) | reading a chat, or writing in it | `cloud.shared_chats` |
| [Projects and units of Studio](../agents/project-members.md) | a right on the project or the business unit | `studio.enabled` with `studio.gaps.org` |

**The page Groups** stands under **Settings**, **People**, as soon as one of the first four switches is on (`GROUP_FLAGS` in `packages/platform-client/src/schemas/flags.ts`).
Studio is not needed for it. Studio shows the same groups on its page for the access to projects. A personal space has no groups.

Groups began in Studio (ORG-1). Until CTL-15 their routes asked for Studio's two switches only, so an organisation that used Cowork alone could give a budget to a group
but had no place to make one.

## Two kinds

- **Made here.** Whoever has the right **Manage groups** (`studio.people.manage`: owners and admins, or an [own role](roles.md) with it) makes them, names them, puts
  people in and takes them out. Guests cannot be in one: they see single documents and do no work.
- **From the company's directory** ([directory.md](directory.md)). They are in the same list with a sign of their own, and everything above can be given to them. Their
  name and their people are changed in the directory; here they can only be read.

## What to know

- **Nobody hands on a right that they do not have.** When the group has an own role, only somebody with all rights of that role can put people into it. The refusal
  names the rights that are missing.
- **Taking somebody out** takes away what the group gave them, at once for what the platform decides and within a minute in a workspace that is open.
- **Deleting a group** takes along what was given to it: its budgets, its roles, its place in sets of rules, its shares of chats and its rights in Studio. The question before
  it counts them. Its people stay members.
- **A project of Studio never loses its last manager.** A group through which the only person manages a project cannot be deleted, and that person not be taken out of it,
  before somebody else is named there. The refusal names the projects.
- An organisation has up to 500 groups with up to 5,000 people each.

Every change is in the [audit log](audit-log.md) (`studio.group.created`, `studio.group.changed`, `studio.group.deleted`, `studio.group.person_added`, `studio.group.person_removed`),
with ids and never with names.

## The routes

| Route | What it does |
| --- | --- |
| `GET /api/v1/orgs/:orgId/studio/groups?q&offset` | both kinds, by name, 100 at a time, each with its people and what names it (`budgets`, `roles`, `ruleSets`, `chats`, `projects`, `units`) |
| `POST …/groups` `{ name, description? }` | makes one; 409 `name_taken`, 422 `limit_reached` |
| `GET …/groups/:groupId?q&offset` | one group with its people |
| `GET …/groups/:groupId/find?q` | people of the organisation who can be added; whoever is in it already has `isIn` |
| `PATCH …/groups/:groupId` | another name or description |
| `DELETE …/groups/:groupId` | deletes it; 409 `last_manager` with the projects |
| `PUT` and `DELETE …/groups/:groupId/people/:userId` | puts somebody in, takes somebody out; 403 `right_missing` with the rights |

The addresses kept the word `studio` from where groups began. They all need `studio.people.manage`, and answer 403 `feature_disabled` when none of the switches above is on
(`openedBy` in `apps/platform-api/src/flags/registry.ts`). Groups can also be [kept in code](settings-api.md), as the kind `groups`.

The platform's part is `apps/platform-api/src/studio/access/groups.ts`, the page `apps/web/src/groups/`. Tests:
`apps/platform-api/src/studio/access/__tests__/groups-without-studio.integration.ts` and `apps/web/e2e/groups.e2e.ts`.
