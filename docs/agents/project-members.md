# Members of a project, and private projects

At first everybody in the organisation sees a project of Studio. Whoever manages a project can show it to **only the people below** instead: to people, to
groups that were made here, and to groups from the company's directory. For everybody else that project does not exist: not in a list, a search, a number, an
error or an email.

Switch: `studio.gaps.org` ([kill switches](../runbooks/kill-switches.md)). While it is off, nobody can change who sees a project, and what is private stays private.

The code is in `apps/platform-api/src/studio/access`, the schemas are in `packages/platform-client/src/schemas/studio-access.ts` and `studio-projects.ts`, the pages in
`apps/web/src/studio/access`.

## The pages

- **Project → Who may see it…** opens the list of a project. Everybody who sees the project can read it. Whoever manages the project changes it.
- **Access to projects**, on the start page of Studio for Owners and Admins (`/o/<organisation>/studio/access`), has who sees a new project, the groups, and the projects that the
  person does not see.

A project that only some people see has a mark beside its name, in the list and on its own page.

## The four rights

| Right | What it allows |
| --- | --- |
| Look at it (`look`) | read all of it: the procedure, the rules, the tests, the versions, the tries and the releases |
| Change it (`change`) | also change it, try it, run its tests, work on it with the assistant, ask for a release, [bring a branch into another one](bring-into.md) |
| Approve releases (`release`) | also approve entries of the business map and releases, say yes to a branch that waits for a protected one, sign or take back a release, start a release in a Runtime |
| Manage the project (`manage`) | also say who sees the project, connect it with Git, choose its [way](ways.md) from development to live, put it into the [app store](app-store.md), delete it |

A right on a project never allows more than the person's [role in the organisation](../cloud/organisations-and-roles.md): a Viewer who may "change" a project still only reads it, and
the list says so beside the name. Of several rights (their own, and those of their groups) a person has the highest.

| The project is seen by | Who may do what |
| --- | --- |
| everybody in the organisation | The role decides, as before. Whoever stands in the list with `manage`, and every Owner and Admin, also manages the project |
| only the people below | Only the list counts, for Owners and Admins too |

A project of a [unit](units.md) that everybody sees is for everybody in the unit: there their right in the unit decides.

`studioRightAllows` in `packages/platform-client/src/schemas/studio-projects.ts` says which action needs which right. The service and the pages both ask it. An action that it does not
know is refused.

- Whoever makes a project manages it. Whoever makes a project private and stands in no entry becomes its manager with that.
- Somebody has to manage a project. The last person who can is not taken away, also not by deleting a group or by taking a person out of one (409 `last_manager`). A Viewer does not count.
  When people leave the company, or the directory changes a group, nobody can be asked: then an Owner or Admin gives themselves access.
- A change says what the person saw before (`was`). When somebody else was faster, the answer is 409 `changed_meanwhile` and the page shows how it is now.

## New projects

The organisation chooses who sees a new project: everybody (as before), or only the person who makes it, until they add others. Whoever makes one can choose the other. Projects that are
there already stay as they are. [A new project from this one](projects.md#a-new-project-from-this-one) is private when the first one is: only whoever made the copy sees it at first.

## Groups

A group is made under **Access to projects** with a name and a description, and Owners and Admins put people in it. A person can be in several. Groups that the company's
[directory](../cloud/directory.md) sends are there too and are changed only in the directory. When the directory cannot be reached, the groups stay as they were last.

A group that is deleted, in Studio or in the directory, is gone from every project that named it. Before somebody deletes it in Studio, the page says how many people are in it and what they no longer have then: projects, units, roles, budgets, sets of rules, shared chats. A person who leaves the organisation loses all of it at once.

## Owners and Admins

They do not see a private project either, unless they stand in its list. Under **Projects that you don't see** they find its name and who manages it, nothing else, and can give themselves
a right with a reason. Then:

- the project's list shows them, with "gave themselves access" and the reason, for everybody who sees the project;
- everybody who manages it gets a [notification](../cloud/notifications.md) (`studio.access.let_in`), up to 50 people;
- the audit log has `studio.access.let_in` with the reason.

## Locks

Whoever manages a project, or may approve its releases, can lock it, a folder or a file for a while: [locks](project-locks.md).

## Every place

The rule holds in the database: a restrictive policy (`project_access`) on `studio_projects` and on each table that belongs to a project hides the rows from whoever does not see the
project, so a query that forgets to ask cannot show them. `authorize()` then asks for the right that the action needs.

| Place | For whoever does not see the project |
| --- | --- |
| Each route below `/studio/projects/:projectId` | 404, as for an id that never was |
| Lists, searches, the agents of all projects with what is noted about them, the progress on Home, shared texts, the assistant and its tools | not there, and not counted. One exception: who may delete a text, a skill, a judge, a decision table or a way from development to live is told how many more projects have it, and never which |
| Notifications and emails | none are sent, and earlier ones are gone from the list |
| A link in an old email or an invitation | the page says that the project is not there |
| The number of a release that a private project has already, a folder in Git that belongs to one | said without the name of the project |
| [Runtimes](releases.md) | whoever may work in the area Runtime sees every package that runs there. For others a package of a private project is left out, also of the sums |
| The app store | an entry never names the project behind it. To put a private project there needs `manage` and a yes that everybody may read that version |
| The export of a person's data | their own rows, without the name of a project that they don't see |
| The export of the organisation | what the person who asks for it can see, and how many private projects were left out |

Who may act but has too low a right on the project hears 403 `forbidden` with `details.reason: project_right`.

A page that is open when a right is taken away notices within 10 seconds: it says that the project is not there, and an answer that the assistant is still writing stops.

**Git is outside.** Whoever can open the repository that a project is [connected to](git.md) reads the files there. The page says so when a private project has a connection.

Jobs of the service see all projects. In code that acts for a person but has to know about every project (is this number free, who manages it), `forNobody` of `@nexgile/db` says so.

## One person

Owners and Admins open **Access to projects** and look under **One person** for somebody by name or address. The page of this person says, before they change teams or leave:

| Part | What it says |
| --- | --- |
| The projects that they see | Each with what they may do there and every reason for it: it is for everybody, their role, a place in a [unit](units.md), a group, or their own name in the list, with who gave it and when. What their role in the organisation does not allow stands beside it |
| Groups and units | In which ones they are, and whether a unit would have no administrator without them |
| What needs somebody else | Private projects that nobody else manages, and the agents, skills, decision tables and tests for which they answer |
| Keys | The [API tokens](../cloud/api-tokens.md) with which programs act as them, and when each was used last. Never the key |

A private project is named here with its title, also when it is shut to the Owner or Admin who looks, as in the list of the projects that are shut to them. Nothing in it can be read, and to go in they still have to give a reason.

**When somebody leaves**, the page has the steps in their order: give what needs somebody else to another person, then take them out of the organisation under Settings, Members. What they answer for (agents, agents of other platforms, skills, decision tables and sets of settled cases) can go to somebody else in one step: **Pass on** beside their name there, or **Remove**, which shows the same list first ([handover](../specs/handover.md)). That also gives on what is in projects that are shut to whoever does it. Private projects that nobody else manages and units without another administrator are given on one by one. That ends their keys and every right in Studio at once, and nobody answers any more for what is still theirs. A role in a Runtime is not one of Studio: in the Console of each Runtime an administrator presses [Has left](console.md#people-and-keys).

## The routes

All of them need a session and, except for the settings that everybody reads, the switch.

| Route | Who | What it does |
| --- | --- | --- |
| `GET …/studio/projects/:projectId/access` | who sees the project | who sees it, the list, and where the project can be read elsewhere |
| `PUT …/projects/:projectId/access` | manager | everybody, or only the list |
| `GET …/projects/:projectId/access/find?q=` | manager | people and groups that fit, up to 20 |
| `POST …/projects/:projectId/access/people` | manager | adds a person or a group |
| `PATCH`, `DELETE …/access/people/:entryId` | manager | another right, or none |
| `GET`, `PATCH …/studio/access` | everybody reads, Owners and Admins change | who sees a new project |
| `GET …/studio/access/shut` | Owner, Admin | the projects that are shut to them |
| `POST …/studio/access/shut/:projectId` | Owner, Admin | gives themselves a right, with a reason |
| `GET …/studio/access/people?q=` | Owner, Admin | the people of the organisation, by name or address |
| `GET …/studio/access/people/:userId` | Owner, Admin | one of them: groups, units, what they answer for, the keys that act as them |
| `GET …/studio/access/people/:userId/projects?q=` | Owner, Admin | the projects that they see, and why each one |
| `…/studio/groups` and below | Owner, Admin | the groups and their people |

The page draws 100 entries at first and 100 more with each press on **Show more**; the search looks through all of them.

Limits: 1,000 people and groups for a project, 500 groups that an organisation makes, 5,000 people in a group ([limits](../cloud/limits.md)).

Audit: `studio.access.set`, `.given`, `.changed`, `.taken_away`, `.let_in`, `.new_projects`, `studio.group.created`, `.changed`, `.deleted`, `.person_added`, `.person_removed`
([audit log](../cloud/audit-log.md)).

Whoever gives or takes a right can say why: **Say why** on the page of the members, of a group and of a unit goes with the next change there. The reason (`reason` in the request, at most 200 characters)
stays in the audit log, beside the person and the time. The pages do not show it.

## A new route, table or page that belongs to a project

- **Route:** put it below `/studio/projects/:projectId` and give it an action of `apps/platform-api/src/authz/actions.ts`: `authorize()` then answers 404 or 403 by itself. Name it in
  `access/__tests__/routes-by-right.ts`, with its right, and in `every-way.integration.ts` with what a [lock](project-locks.md#a-new-way-to-change-a-project) does with it. A route of the whole organisation that takes a project in its body asks `requireInProjects` (`apps/platform-api/src/studio/rights.ts`).
- **Table:** its migration adds the policy `project_access`, as the loop in `packages/db/migrations/0445_studio_project_access.sql` does.
- **Notification:** `reaches` and `managersOf` say who hears of a project.
- **Page:** `mayInProject` hides what the person may not do there. The service refuses it too.

## Tests

`apps/platform-api/src/studio/access/__tests__`: `every-route` asks each route of Studio about a private project and fails for a new route that has no case; `project-access`, `groups`,
`places` and `agents-list` have the rights, the groups and every other place. In the browser: `apps/web/e2e/studio/members.e2e.ts`.
