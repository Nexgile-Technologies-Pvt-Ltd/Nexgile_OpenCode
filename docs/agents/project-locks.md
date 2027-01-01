# Lock a project, a folder or a file

During an audit, or while a release is looked at, nobody should change a project of Studio by accident. So whoever manages the project locks it, with a reason.
What is locked stays as it is, whichever way a change comes. Everybody can still read it, try it, test it and compare it.

Switch: `studio.gaps.org` ([kill switches](../runbooks/kill-switches.md)). While it is off nobody could unlock, so a lock that is there holds nothing.

The code is in `apps/platform-api/src/studio/locks`, the schemas are in `packages/platform-client/src/schemas/studio-locks.ts` and `studio-projects.ts`, the pages in
`apps/web/src/studio/locks`.

## Lock and unlock

**Project → Who may see it…** has a card for it beside the list of [members](project-members.md). Whoever locks says:

- **what**: the whole project, a folder such as `ontology/rules/`, or one file;
- **why**: one line that everybody reads who sees the project;
- **until when**, if wanted. The lock ends by itself at that time, to the second. Nobody has to do anything.

Whoever [manages the project](project-members.md#the-four-rights) or may approve its releases locks and unlocks, also what somebody else locked. So nobody waits for a person who has left.
When nobody is left who could unlock a private project, the page says so: then an Owner or Admin [gives themselves access](project-members.md#owners-and-admins) first.

A lock says which version was the newest one. A save that was faster is in that version, and one that comes later is refused.

## Ask to unlock

Everybody who may change the project can ask once for each lock, with a few words if they want. The person who locked it gets a [notification](../cloud/notifications.md)
(`studio.lock.asked`). When that person cannot unlock any more, those who manage the project get it, and when nobody does, those who may approve its releases. Whoever may unlock sees on the page
who asked, and why.

When somebody unlocks, everybody who asked hears it (`studio.lock.ended`), and so does whoever locked it. Then the words of the asks are deleted. No one hears of a lock that ended by itself.

## What is refused

| | The whole project is locked | A folder or a file is locked |
| --- | --- | --- |
| Save on a page, in the code view, on the canvas or through the API | refused | refused when a locked file would change, be new, go away or get another name |
| Go back to an old version, take in [a file](package-as-file.md) as a new version | refused | refused when a locked file would change with it |
| Write, answer, move or close a [note](notes.md) on the picture | refused | goes on, except when `notes/` itself is locked |
| A commit from [Git](git.md) | waits, and is taken when the lock ends | the same, when a locked file is in it |
| The [assistant](assistant.md) | takes no message. An answer that is being written reads on, and its draft is refused | keeps locked files out of its draft and says so |
| Take a newer version from the [app store](app-store.md) or of a [shared text](shared-texts.md), turn a [judge](judges.md) on or off or take its newer version, propose one of its judges to the organisation, take a [model](models.md) for an agent, let a model write the [texts of tools](tool-texts.md) or take them, make tests from the map or take a proposed one from a real case, accept [real runs](test-sets.md#sets-of-real-runs) for the project, take entries of the [company map](from-company-map.md), take over a change that a Runtime has [tried](improve.md) | refused | refused when a locked file would change |
| [Bring another branch into it](bring-into.md), say yes to one that waits, or bring back what came in. What waits stays as it was | refused | refused when a locked file would change |
| Write another [value of a step](ways.md#values-of-a-step) for this branch | refused | refused when the value stands in a locked file |
| Decide about an entry of the [business map](business-map.md) | refused | refused for the entry of a locked file |
| Rename the project, change the settings of its map, let a program put finds into the map | refused | goes on |
| Ask for, approve or sign a [release](studio-releases.md), allow an exception | refused | goes on: a release changes no file |
| Delete the project | refused | refused |

These go on in every case: read, compare, make a [branch](branches.md), which has no lock, bring it into another branch, copy into a new project, save as a file, give entries to the [company map](from-company-map.md), try, pin an answer of a try, run tests, let simulated users talk with an agent, let a Runtime look at what goes wrong and try a change for it, test cases, measure a judge, comments of a review; withdraw or refuse a request for a release, take a release back, [send one to the trial Runtime](trial-runtime.md); say who sees the
project; connect it with Git. A draft of the assistant from before the lock waits, and can be taken after it.

Whoever is refused gets 409 `conflict` with `details.reason: locked`, the lock (by whom, why, until when) and the files that it is about, the first 20 of them. Nothing of the change is lost: the page
keeps it, and offers to save it as a new project.

A lock is there against accidents. It is no way to hide something ([members](project-members.md) are), and whoever may unlock can always do it. Both are on the record.

## Git

A commit that changes what is locked waits: the connection has `state: stopped` and the problem `locked` with the files ([Git](git.md#when-both-changed)). When somebody unlocks, or when the lock's
time is over, the job looks again and takes the newest state. Nobody has to push again. Until then later versions of Studio wait too, as with every other problem.

## In the list of versions, and on the record

The version that was locked has a line of its own in the [list of versions](projects.md#versions), with who locked it, why and until when, also after the lock has ended.

Audit: `studio.lock.set` with what was locked, the version, the end and the reason; `studio.lock.asked`; `studio.lock.ended` with how many had asked ([audit log](../cloud/audit-log.md)). A lock that ends by itself
has no row of its own: its end stands in `studio.lock.set`. The last 200 locks that ended stay with the project.

## The routes

All of them need a session and the switch.

| Route | Who | What it does |
| --- | --- | --- |
| `GET …/studio/projects/:projectId/locks` | who sees the project | what is locked now, the locks that ended, and what the person may do with them |
| `POST …/projects/:projectId/locks` | manager, approver of releases | locks: `path` (empty for all, a folder ends with a slash), `reason`, `until` |
| `POST …/locks/:lockId/unlock` | manager, approver of releases | ends it |
| `POST …/locks/:lockId/asks` | who may change the project | asks for that, with `words` |

`GET …/projects/:projectId` has the open locks as `locks`. The same request twice leaves one lock, one ask and one end. A second lock of the same path is refused with 409 and
`details.reason: locked_already`, which names the first one.

Limits: 50 locks at the same time in a project, 200 letters for a reason and for the words of an ask, an end at most 366 days away ([limits](../cloud/limits.md)). A
[personal space](../cloud/organisations-and-roles.md) has no locks, because nobody else is there.

## A new way to change a project

Every version is made in one place, `nextVersion` in `apps/platform-api/src/studio/projects/service.ts`, and that place asks for the locks. So whatever saves through `saveVersion` is held without doing anything. Whatever changes a
project without a version, or releases it, calls `refuseLocked` (`studio/locks/check.ts`) while it holds the project's row.

## Tests

`apps/platform-api/src/studio/locks/__tests__`: `every-way` asks every route below a project while it is locked, and fails for a new route that says nowhere what a lock does with it; `one-door` fails when another file begins to write
versions; `locks` has the rights, folders and files, times and limits; `locked-git` and `locked-assistant` have those two. In the browser: `apps/web/e2e/studio/members.e2e.ts`.
