# The way of an organisation: development, test, live

Work on an agent goes through steps before customers meet it. An organisation says once what its steps are: which branch of a project each step is, what must be true before something comes into it, and which area of which Runtime gets the
releases of it. Studio then shows for each project how far its work is, and holds what is not ready.

Switch: `studio.gaps.lib` ([kill switches](../runbooks/kill-switches.md)), as for the [branches](branches.md). While it is off, nobody sees or changes a way. What a way says about a branch holds all the same: the branch stays protected, and a
release still goes only where the step says.

The code is in `apps/platform-api/src/studio/ways`, the schemas are in `packages/platform-client/src/schemas/studio-ways.ts`.

## A way

A way has a name and two to six steps. One way can be the default: every project goes it that has chosen no other. A project can go another way, or none. Owners and Admins of the organisation make ways and say which one a project goes. Whoever manages
one project alone does not, because a way says who has to say yes.

| A step has | What it means |
| --- | --- |
| a name | "Development", "Test", "Live" |
| a branch | The first step is every branch that is no step of its own: where people work. Each later one is the main branch, or a branch with a name, such as `release` |
| what must be true before | see below; the first step asks for nothing |
| areas | The areas of connected Runtimes that get the releases of this step. Without one, a release goes to every Runtime that may have the project, as without a way |

## What must be true before

Something comes into a step only from the step before it. Whoever wants to bring a branch from "Development" into "Live" is told that "Test" lies between them. Back to an earlier step everything can go, for example a repair that was made in "Live".

| Condition | It holds when |
| --- | --- |
| **Tests are green** | the newest [report of tests](studio-releases.md) about exactly the version that comes says that they passed, and nothing has changed since that makes it worthless |
| **Judges give at least …** | every [judge](judges.md) of that report gave at least this on average, on its own scale. Without a judge it does not hold |
| **A second person** | somebody says yes who may release the project and has written nothing of what comes. When nobody knows who wrote something of it, whoever asked is not that person |
| **One of these people** | one of the named people says yes and may release the project. They can have a title together, such as "Head of finance" |

A branch of a later step is [protected](branches.md#protected-and-may-be-released) in any case: somebody who may release the project says yes to everything that comes. One yes can count for several conditions. Whoever asks and may release the project
themselves has said yes with it.

It is asked three times: when somebody [brings a branch](bring-into.md) or opens the pull request, when somebody says yes, and once more when it arrives. So a pull request that somebody merges at the Git server while a condition is not true does not
come into Studio. The [connection](git.md#when-both-changed) says `protected_here` then, and somebody who may release the project decides.

**What a way does not do.** Whoever may release a project can change a protected branch by hand, also that of a step. This is on the record as every version is. Whoever shall not be able to do that does not get the right to release.

Only somebody who may release the project makes the branch of a later step, gives another branch its name, or takes one with this name in from the repository. Otherwise anybody could begin "Live" with something that nobody has looked at.

## Where the releases go

A release that is made from the branch of a step gets the areas of the step, and keeps them. Only the Runtimes with one of these areas hear of it, and there it is offered in these areas alone. When it is taken back, every Runtime hears of that. The page of a
release names the areas, and before a release the page counts only those among the places to run. A step with an area may be released without another rule for its branch.

Runtimes that are older than this do not know the areas of a release and offer it in all of them. Nothing is installed or put to work by itself, neither there nor here: a person at the Runtime does that ([connect Studio](connect-studio.md)).

A release brings no documents of a [knowledge base](knowledge-bases.md) along. Whoever looks after the base takes them from the area of one step to the area of the next one [as a file](knowledge-bases.md#a-base-as-a-file).

## Values of a step

Some things are different on purpose: the limit in "Test" is 100, in "Live" it is 2,000. The connection leads to the test system here and to the real one there. Such a place is named once as a **value of the step**: a single setting in a file, or a whole
file, for example a text.

- The value stands in the file of each branch, where it always stood. Nothing is filled in later, so what is tested and released is what one reads.
- When something is brought from one step into another, the value of the other step stays as it is. It is no change and no question.
- A step that does not have this place yet gets it with the value that comes. The page says so.
- The page shows the values of all steps side by side, and which ones differ. Whoever may change the branch writes another value right there. That is a new version of the branch, as if they had changed the file.
- A new branch begins with the values of the branch that it is made from.

What looks like a password or a key cannot be a value. If one stands in a file all the same, the page shows that something is there, and not what. Secrets belong to the [connections](connections.md) of the Runtime.

When two steps shall have their own numbers for releases, `version` in `agent-package.yaml` can be a value of the step too.

## For programs

| Route | Who | What it does |
| --- | --- | --- |
| `GET …/studio/ways` | who sees projects | all ways; for whoever may change them also the areas and the people to choose from |
| `POST …/studio/ways` | Owner, Admin | makes one: `name`, `isDefault`, `steps` |
| `PUT …/studio/ways/:wayId?version=` | Owner, Admin | changes it, when `version` is still the newest one |
| `DELETE …/studio/ways/:wayId?version=` | Owner, Admin | its projects go the default way again, or none when it was the default one. The question says how many they are, also those that one does not see |
| `GET …/studio/projects/:projectId/way` | who sees the project | its way, which branch each step is, what waits for the next step, and what was released last from it |
| `PUT …/studio/projects/:projectId/way` | Owner, Admin | `choice`: `default`, `own` with `wayId`, or `none` |
| `GET …/way/values` | who sees the project | the values of the steps |
| `GET …/way/settings?search=` | who sees the project | what can be one |
| `POST …/way/values` | who may change the project | names one: `file` and `path` |
| `PUT …/way/values/:valueId` | who may change that branch | writes another value: `branch`, `version`, `value` |
| `DELETE …/way/values/:valueId` | who may change the project | it is an ordinary place again |

What is refused has a `details.reason` of `STUDIO_WAY_CONFLICTS`. When something is brought, the reasons `skips_step` and `step_not_ready` say that a step lies between, or which condition does not hold ([bring one branch into another](bring-into.md#for-programs)).

Limits: 20 ways, 6 steps, 10 people and 10 areas for a step, 100 values for a project ([limits](../cloud/limits.md)).

## On the record

Audit: `studio.way.made`, `studio.way.changed`, `studio.way.deleted`, `studio.way.chosen`, `studio.step_value.added` and `studio.step_value.removed`, with numbers and no names. A new value is a version of the branch, `studio.version.saved`
([audit log](../cloud/audit-log.md)).

## Tests

`apps/platform-api/src/studio/ways/__tests__`: `ways.integration.ts` has the ways, their conditions and the areas of the releases, `values.integration.ts` the values of a step, and `reading.test.ts` what can be one. `promotions-git.integration.ts` beside the
[bringing of branches](bring-into.md#tests) goes from development over the test to live on each made-up Git server. In the browser: `apps/web/e2e/studio/ways.e2e.ts`.
