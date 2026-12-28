# Units inside an organisation

A large company does not want one pot for everything. Finance in Germany has its own people, its own projects and its own Runtime, and what it writes does not concern Sales in
France. So an organisation can have **units**: a tree of at most four levels, such as *Europe → Germany → Finance*. A project, a [Runtime](connect-studio.md), a
[shared text](shared-texts.md) and an entry of the [app store](app-store.md) belong to one unit, or to the whole organisation.

For whoever has no place in a unit, what belongs to it does not exist: not in a list, a search, a number, an error or an email.

Switch: `studio.gaps.org` ([kill switches](../runbooks/kill-switches.md)). While it is off, nobody changes a unit, and what belongs to one stays shut for everybody else.

An organisation without units works as before. Nothing has to be set up.

## Who sees what

| Somebody has a place in | They see |
| --- | --- |
| Germany | what belongs to Germany and to every unit below it, with the right that they have there; what belongs to Europe and to the whole organisation, to look at |
| no unit | what belongs to the whole organisation |
| the organisation as Owner or Admin | everything: they look after all units |

Names of units above theirs are shown, so that the way down to a unit can be read. A unit beside theirs is not.

| Right in a unit | What it allows, in the unit and in all below it |
| --- | --- |
| Look (`look`) | see everything in it |
| Change (`change`) | also make projects and shared texts there, change them, try them |
| Approve releases (`release`) | also approve releases and entries of the business map. The person also needs the tick **approver** of the organisation |
| Look after its people (`people`) | see everything, and say who has a place in the unit. Nothing in a project |
| Manage (`manage`) | all of it: also rename the unit, make units below it, move and close those |

- A right in a unit never gives more than the person's [role in the organisation](../cloud/organisations-and-roles.md): a Viewer who may "change" still only reads. The list says so.
- Of several rights a person has the highest: their own, those of their groups, those of the units above.
- A project that is for [only some people](project-members.md) stays for them alone, also inside a unit. A person who stands in the list of a project sees that project, also when its unit is shut to
  them. Then the project does not say to which unit it belongs.
- Whoever looks after people gives nobody `manage`, and nobody gives themselves more than they have.
- [A token for programs](studio-for-programs.md) that belongs to nobody sees only what belongs to the whole organisation.

## Where something new belongs

A new project, text or Runtime belongs to the unit that its maker names. Who names none:

- somebody who works in one unit: that unit;
- somebody who works in several: they are asked (400 `which_unit`, with the units that they can choose);
- Owners, Admins and people who may change things of the whole organisation: the whole organisation.

A project made from another one, or from an entry of the store, belongs where that belongs, if its maker may change things there.

## What goes from one unit to another

| | Goes |
| --- | --- |
| A shared text | down: into projects of its unit and of units below it |
| An entry of the app store | to people who see its unit. A project that somebody makes from it belongs to their unit, and does not name the entry to people who do not see it |
| A release | to the Runtimes of its unit, below it and above it. A release that was taken back is told to every Runtime |
| A try, a run of the tests | in a Runtime of the project's unit, below it or above it. Whoever sees the project and not the Runtime does not see the try |

Everything else in between answers 409 `other_unit`.

Two units can use the same name for a text or a Runtime. Neither hears of the other. One thing shows: two texts of the same title have different folders in a project
(`house-rules` and `house-rules-2`), because one project may take both.

## Move and close

Before something moves, `GET …/units/sight`, `…/move` and `…/close` say who will see it then and who will not see it any more, up to ten of each by name, with the number of all.

- **A unit moves** with everything in it and below it. Its own people keep their rights. The rights that came from the unit above end, and those of the new one begin.
- **A unit closes**: units below it, Runtimes, texts and entries move up to the unit above, or to the whole organisation. Its projects move up too, or are deleted, as the person chooses. A
  project with a published release, with a [lock](project-locks.md) in it, or one that the person does not see is never deleted: it moves up. A deleted project can be
  [brought back](projects.md) for 30 days, and belongs to the unit above then.
- Whoever moves or closes a unit manages it and the unit above. At the top that is an Owner or an Admin.
- A change says what the person saw before (`was`, `saw`). When somebody else was faster, the answer is 409 `changed_meanwhile`.

## What a unit costs

A unit shows what the models cost since the first of the month: everything in its Runtimes and those of the units below, and its packages in Runtimes of the whole organisation.

## The routes

All of them are below `/api/v1/orgs/:orgId/studio`, need a session and the switch. `packages/platform-client/src/schemas/studio-units.ts` has every one with its body.

| Route | Who | What it does |
| --- | --- | --- |
| `GET /units` | everybody | the units that the person sees |
| `POST /units` | who manages the unit above, or an Owner or Admin at the top | a new unit |
| `GET /units/:unitId` | who sees the unit | what it has, how many people, what it costs |
| `PATCH /units/:unitId` | who manages it | another name |
| `GET`, `POST /units/:unitId/move` | who manages it and the unit above | what a move would do; moves it |
| `GET`, `POST /units/:unitId/close` | the same | what closing would do; closes it |
| `GET /units/:unitId/people` | who sees the unit | its administrators, or everybody else with a place in it, 100 at a time, with those of the units above and below |
| `GET /units/:unitId/find`, `POST`, `PATCH`, `DELETE …/people` | who looks after its people | finds people and groups, gives a right, changes it, takes it away |
| `PUT /projects/:projectId/unit` | who manages the project and may change things in the new unit | the project belongs somewhere else |
| `PUT /runtimes/:runtimeId/unit` | Owner, Admin | the same for a Runtime |
| `PUT /texts/:textId/unit` | who may change things in both units | the same for a shared text |
| `PUT /store/:entryId/unit` | who may approve in both units | the same for an entry of the store |

Limits: 1,000 units, four levels, 1,000 people and groups in one unit ([limits](../cloud/limits.md)).

Audit: `studio.unit.created`, `.renamed`, `.moved`, `.closed`, `.given`, `.taken_away`, and `studio.project.placed`, `studio.runtime.placed`, `studio.text.placed`, `studio.store.placed`
([audit log](../cloud/audit-log.md)).

## For developers

The code is in `apps/platform-api/src/studio/units`.

The rule holds in the database, as that of [private projects](project-members.md#every-place) does: the restrictive policy `unit_access` stands on `org_units`, `org_unit_people`, `studio_runtimes`,
`studio_texts`, `studio_store_entries` and on every table that hangs on one of them. `project_access` asks for the unit of a project too. `org_unit_rights` says what a person may do in each unit;
`forNobody` of `@nexgile/db` is for code that has to know about every unit.

- **A new thing that can belong to a unit:** a nullable column `unit_id` with the foreign key to `org_units (org_id, id)`, the policy `unit_access` as in
  `packages/db/migrations/0476_org_units.sql`, a kind in `Thing` of `studio/units/store.ts`, so that it moves up when a unit closes, and `unitForNew` where one is made.
- **A new route** stands in a list of `studio/access/__tests__/routes-by-right.ts`. The tests then ask it from another unit too.
- **An error** that names something of another unit gives it away. Say `not_found`, exactly as for an id that never was.

Tests: `apps/platform-api/src/studio/units/__tests__`. `every-route` asks each route of Studio from another unit and with each right in the unit, `units` has the tree, the people, moving and closing,
`things` has Runtimes, texts, the store, releases and tries.
