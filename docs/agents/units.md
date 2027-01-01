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
| A shared text, or a [skill](skills.md) | down: into projects of its unit and of units below it |
| An entry of the app store | to people who see its unit. A project that somebody makes from it belongs to their unit, and does not name the entry to people who do not see it |
| A release | to the Runtimes of its unit, below it and above it. A release that was taken back is told to every Runtime |
| A try, a run of the tests | in a Runtime of the project's unit, below it or above it. Whoever sees the project and not the Runtime does not see the try |

Everything else in between answers 409 `other_unit`.

Two units can use the same name for a text or a Runtime. Neither hears of the other. One thing shows: two texts of the same title have different folders in a project
(`house-rules` and `house-rules-2`), because one project may take both.

## The page

**Business units** on Studio's start page (or under **Access to projects**, as long as there is no unit) shows the units as a tree. Beside it stands the chosen one, or the whole organisation:

- its numbers: people with a place in it or below it, projects, Runtimes, and what its agents cost this month beside its budget;
- what it may decide itself: the [rules](#rules-from-above), each with what comes from above. **Change** shows only what is allowed above;
- its administrators, and everybody else with a place in it. A place that somebody has in the unit above or below stands here too, and is changed there.

**New unit**, **Rename**, **Move** and **Close this unit** show for whoever may do it. Before a unit moves or closes, the page says what goes with it, who will see it and who will not see it any more.

Where a project, a Runtime, a text or an entry of the app store is shown, it names its unit. Whoever may change it finds **Move** there: for a project under **Who may see it…** in its menu. With units
there, somebody who makes something new says to which one it belongs, unless there is only one choice. The list of projects can be narrowed to a unit and what is below it.

A personal space has no units: nobody else is in it.

## A unit without an administrator

When the last person who looks after a unit (`people` or `manage`) leaves the organisation, gets a role that does not allow it, or gives it up, somebody has to say who does it from now on. The administrators of
the nearest unit above that has some get a notice and an email, or the Owners and Admins when there is none (`studio.unit.no_administrator`). They hear it once. A unit that never had an administrator is looked
after from above, and nobody is told.

A person who comes in through a [group](project-members.md) counts as long as they are in it. Somebody whom others take out of a group, or whose place somebody else takes away, is not reported: whoever does it
sees the unit.

## Move and close

Before something moves, `GET …/units/sight`, `…/move` and `…/close` say who will see it then and who will not see it any more, up to ten of each by name, with the number of all.

- **A unit moves** with everything in it and below it. Its own people keep their rights. The rights that came from the unit above end, and those of the new one begin.
- **A unit closes**: units below it, Runtimes, texts and entries move up to the unit above, or to the whole organisation. Its projects move up too, or are deleted, as the person chooses. A
  project with a published release, with a [lock](project-locks.md) in it, or one that the person does not see is never deleted: it moves up. A deleted project can be
  [brought back](projects.md) for 30 days, and belongs to the unit above then. A chat that hears of the findings of this unit is taken away, and the page says so: it would else hear of all units.
- Whoever moves or closes a unit manages it and the unit above. At the top that is an Owner or an Admin.
- A change says what the person saw before (`was`, `saw`). When somebody else was faster, the answer is 409 `changed_meanwhile`.

## Rules from above

What must hold for the agents of a unit is written once, at the unit, and holds in it and in every unit below. The whole organisation has such rules too: Owners and Admins write them.

| Rule | What it says |
| --- | --- |
| Models | which models agents may use, by their names. No list: every model |
| Ready connections | the only [ready connections](ready-connections.md) that a package may have, or all but these |
| Budget | what the models may cost in a month |
| Limits | how much money, how many tokens or how many runs [all Runtimes together](#limits-over-several-runtimes) may use in an hour, a day, a week or a month |
| Who approves a release | somebody with a place in this unit or below it, not only [a second person](releases.md). Not for the whole organisation, to which everybody belongs |
| Content | what the [content checks](content-checks.md) do at least with a kind of data on one way. Not for the whole organisation |

- **Never looser than above.** The rules of a line are joined from the top down, and the strictest value holds. Of two lists of models only what is in both is left, of two budgets the smaller one
  counts, and connections that one place forbids stay forbidden. A looser value is refused (400 `looser`, with the names). When something above becomes stricter later, that holds below at once.
- **Two sets in each unit.** `given` is what those above say about the unit, `own` what it says itself. So nobody changes what their unit was given. Whoever manages the unit above writes `given`, and at
  the top Owners and Admins do. Whoever manages only the unit writes `own`. Whoever looks after its people writes the budget and the limits, and nothing else.
- **A budget of a unit is for all of it**: what its Runtimes and those below it cost, and its packages in other Runtimes. A unit below has its own budget inside that one.
- Each change is a new set with a number, the last 1,000 are kept, and a change says which one the person saw (`was`). Else the answer is 409 `changed_meanwhile`.
- Whoever changes something can say why (`reason`, at most 200 characters). The page shows it beside their name and the day until the next change. The audit log keeps it, and for a budget and each limit the amounts before
  and after: `studio.unit.rules_written`.

Studio holds the releases of a project against the rules of its unit. A connection that is not allowed stops the request, the approval and the signature, also of a release for tests
(`connections` in what a release needs), and Studio's assistant says of such a system that a rule does not allow it and cannot propose it. When a unit wants somebody of its own, everybody else gets 403 `other_unit` for an approval or an exception from the tests, Owners and Admins too, as
long as they have no place there.

## In a Runtime

A connected Runtime hears the rules that concern it and holds them beside its own settings, when its settings name `rules` in [`studio.orders`](connect-studio.md#what-the-administrator-of-the-runtime-decides).
Nothing gets looser by them: what the settings of the Runtime refuse stays refused. Studio says at each unit how many of its Runtimes take rules.

A run follows two lines, that of the Runtime's unit and that of the package's unit, and of both the stricter value.

| Rule | What the Runtime does |
| --- | --- |
| Models | An agent does not ask a model that is not in the list. The run fails with `not_for_agent`, the operators read which unit says so, and no model steps in that is not allowed either. The name counts that the settings of the Runtime write, or the one of the model behind it |
| Ready connections | A call of one that is not allowed is refused before anybody is asked for an approval, and a start on events of such an app does not ask the app |
| Budget | A [budget](budgets.md) for each month, `studio:<unit>`. New runs wait at its end. The Console shows it with the name of the unit, and more is given in Studio alone. It holds in an area without the part `budgets` too, which then has no page for it |
| Limits | A [budget](budgets.md) `studio:<unit>…` in every area, for all of them together, that holds before each call of a model. The Runtime goes by [its share](#why-it-holds-without-a-line-to-studio) |
| Content | The [content checks](content-checks.md) do at least this in every area where a package of the unit is active, for all of the area. The Console shows that something comes from Studio, and a page cannot make it looser. What `readable` of the settings file names is still never hidden |

- **When.** A change arrives within seconds. What the other Runtimes of the unit have used is told about every half minute, and they tell their numbers every few minutes. So a unit with several Runtimes can pass its
  budget by what they use in these minutes. When this has to be impossible, write a [limit](#limits-over-several-runtimes) for a month instead: it is divided into shares.
- **When Studio is away,** what it said last goes on, also after a restart.
- **The [content rules of the whole organization](content-rules.md)** hold beside them: signed versions, which also reach a Runtime without a connection.
- **When it ends.** A Runtime that leaves Studio, or whose settings do not name `rules` any more, has no rules of units from then on. Only who runs the Runtime can do that.
- **A model for a whole area,** such as the one for the [search by meaning](search.md) or the judge of a topic, has to be allowed by the rules of every package in the area.
- **Something in a rule that the Runtime does not know** (a kind of data of a newer Studio) is not held. The log has `studio_rule_unknown` with its name; bring the Runtime up to date.
- **A try of a draft** follows the rules of the package that it is a draft of.

## Limits over several Runtimes

A budget for a month stops a loop at the end of the month. A limit stops it within the hour. A unit, and the whole organisation, can have limits that all their Runtimes hold together:

| Part | What it says |
| --- | --- |
| How long | an hour, a day, a week, a month, or any 60 minutes, 24 hours or 7 days. The last three roll: nothing begins anew, and what was used leaves the limit when it is as old |
| Of what | money, tokens or runs |
| How much | in all Runtimes together. Zero closes: nothing begins, and people read why |
| At the end | tell somebody only, one at a time, wait until there is room, or refuse. As in a [budget of a Runtime](budgets.md#what-a-budget-says) |
| Whose hours | the time zone of the hours, days, weeks and months, so that they are the same ones in every Runtime |
| For once | more until a moment, 31 days ahead at the latest, with a reason. Then the limit is what it was |

- **Which runs count.** All runs of the Runtimes of the unit and of those below it, and the runs of its packages in other Runtimes, as for [what a unit costs](#what-a-unit-costs).
- **Every limit of the line holds by itself**: those of the organisation, of the units above, and both sets of the unit. The page shows each one with how full it is. One that is for the same time and the same thing as one above, and larger, is
  refused (400 `looser`).
- **Before each call.** A Runtime asks before each call of a model, and before a run begins. A step that runs is never cut. The console of the Runtime shows such a limit with the name of the unit, and more is given in Studio alone.

**On the page** of the unit, and of the whole organisation, the card **Limits** has all that hold there. **New limit** makes one. A row opens to what each Runtime may use by itself and what it has used, and to **Change**, **More for once** and
**Take away** for whoever writes these rules. A limit from above is changed where it was made. What is typed in a form stays in the tab until it is sent, also when the sign-in ends.

### Why it holds without a line to Studio

Studio divides each limit into shares, one for each Runtime. A Runtime goes by its share alone and needs nobody for it. All shares together are never more than the limit.

- **Who gets how much.** A part goes to all alike, so that each can begin something. The rest goes to those that need it. When one comes to the end of its share and others do not need theirs, Studio moves it, usually within two seconds; who waits
  meanwhile reads that more comes in a moment.
- **Nothing is there twice.** What is taken from one Runtime is given to another one only after the first has said that it goes by the smaller share.
- **A line that is cut.** The Runtime works on with its share, and nobody else gets that share. After 20 seconds without more, who waits there reads that the share is used up. When the line is back, everything counts that was used meanwhile.
- **A Runtime that leaves** the unit, or that somebody removes in Studio, may work on with its last share. So that share is kept back until the time of the limit is over.
- **Whose clock.** Each Runtime says by its own [one time](runtime.md#one-time-for-all-runtimes) when an hour or a day is over. One whose clock is some minutes ahead begins the new day so much earlier, with its share alone. The page
  **Runtimes** in Studio says when a clock is wrong.
- **How far it can go over.** The last call of each Runtime begins while something is left of its share, and is not cut. So all of them together use at most the limit and one call for each Runtime (more when several calls of one Runtime were on
  their way at that moment). A limit that is lowered under what is used already stops at once, and takes nothing back.

### Who does not hold it

The page names every Runtime in which something of the unit works, with its share, what it has used, and how it stands:

| State | What it means |
| --- | --- |
| Goes by its share | it has said so |
| Hears of a smaller share | until it has said that it goes by it, nobody else gets the difference |
| No line | not heard for a minute. It works on with its share |
| Leaves | it does not belong here any more, and its share is kept back until the time is over |
| Has not heard of it | it works **without** the limit: it was not there since somebody wrote it, its settings do not take `rules`, or it is older than these limits |

What a Runtime [keeps back](all-runtimes.md) (its cost or how much runs) is counted here too, because the limit needs it, and the page says that there is more than it shows.

## What a unit costs

A unit shows what the models cost since the first of the month: everything in its Runtimes and those of the units below, and what its packages cost in all other Runtimes. Each run counts once.

## The routes

All of them are below `/api/v1/orgs/:orgId/studio`, need a session and the switch. `packages/platform-client/src/schemas/studio-units.ts` has every one with its body, and
`studio-unit-rules.ts` and `studio-unit-limits.ts` beside it those of the rules.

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
| `GET /units/:place/rules` | who sees the unit; for `company` everybody | what holds there, what comes from above, and which set the person writes |
| `PUT /units/:place/rules` | [see above](#rules-from-above) | writes that set |
| `PUT /projects/:projectId/unit` | who manages the project and may change things in the new unit | the project belongs somewhere else |
| `PUT /runtimes/:runtimeId/unit` | Owner, Admin | the same for a Runtime |
| `PUT /texts/:textId/unit` | who may change things in both units | the same for a shared text |
| `PUT /store/:entryId/unit` | who may approve in both units | the same for an entry of the store |

Limits: 1,000 units, four levels, 1,000 people and groups in one unit, and in the rules of one place 200 models, 500 connections, 200 kinds of data and 20 limits ([limits](../cloud/limits.md)). `PUT /units/:place/rules` without
`limits` leaves them as they are, so that an app from before them takes none away.

Audit: `studio.unit.created`, `.renamed`, `.moved`, `.closed`, `.given`, `.taken_away`, `.rules_written`, `studio.company.rules_written`, and `studio.project.placed`, `studio.runtime.placed`, `studio.text.placed`, `studio.store.placed`
([audit log](../cloud/audit-log.md)).
Whoever gives or takes a place in a unit can say why as well ([project members](project-members.md#the-routes)).

## For developers

The code is in `apps/platform-api/src/studio/units`.

The rule holds in the database, as that of [private projects](project-members.md#every-place) does: the restrictive policy `unit_access` stands on `org_units`, `org_unit_people`, `studio_runtimes`,
`studio_texts`, `studio_store_entries` and on every table that hangs on one of them. `project_access` asks for the unit of a project too. `org_unit_rights` says what a person may do in each unit;
`forNobody` of `@nexgile/db` is for code that has to know about every unit.

- **A new thing that can belong to a unit:** a nullable column `unit_id` with the foreign key to `org_units (org_id, id)`, the policy `unit_access` as in
  `packages/db/migrations/0476_org_units.sql`, a kind in `Thing` of `studio/units/store.ts`, so that it moves up when a unit closes, and `unitForNew` where one is made.
- **A new route** stands in a list of `studio/access/__tests__/routes-by-right.ts`. The tests then ask it from another unit too.
- **An error** that names something of another unit gives it away. Say `not_found`, exactly as for an id that never was.

- **A new rule** gets a field in `StudioUnitRuleSet`, a line in `joined` and in `looserThan` of `studio/units/rules-store.ts`, and is asked for where it holds.
- **What a Runtime hears** is `StudioLinkRules` of `packages/agent-spec/src/studio-link/rules.ts`, put together by `rulesIn` of `studio/units/for-runtimes.ts`. There `StudioRules`
  (`packages/agent-runtime/src/studio-link/rules.ts`) answers each part: the model client, the gateway, the starts, the search, the content checks and the budgets. Only the area
  settings and `apps/agent-runtime/src/studio-part.ts` know where it comes from.

Tests: `apps/platform-api/src/studio/units/__tests__`. `every-route` asks each route of Studio from another unit and with each right in the unit, `units` has the tree, the people, moving and closing,
`things` has Runtimes, texts, the store, releases and tries, `alone` the notice about a unit that nobody looks after, `rules` the rules from above, `for-runtimes` what a Runtime hears of them, and `studio/releases/__tests__/unit-rules` what they do to a release.
`apps/agent-runtime/src/__tests__/studio-rules.integration.ts` has the running program with them, and `studio/runtimes/__tests__/real-runtime` both together.
The page: `apps/web/src/studio/units`, with its own tests, and in the browser `apps/web/e2e/studio/units.e2e.ts`.
