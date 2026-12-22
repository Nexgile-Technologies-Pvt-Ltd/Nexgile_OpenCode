# Releases

A release freezes a whole project as one version: "this is what we agreed on in June". It names, for every document it
holds, the version that document had in one moment, and keeps the states beside the text. Nothing in it changes
afterwards, whatever people edit, rename or delete, and no cleaning ever removes it (SCP-4).

The service is the "Releases" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#releases).

## What a release holds

- **Documents.** For the whole project: its specs' documents with their [API contracts](api-contracts.md), the product,
  steering, system design and feature documents and its skills, as a download of the project has them. Not its knowledge
  files: they are sources, not what was agreed. A release can also hold only some **features** (with every feature under
  them, and the specs that change one of them) or only some **specs**.
- **States**, as a list of keys, titles and states, never a copy of a text and never a person's name:
  - each spec's phases and which were approved, and each approval (who and when stays with the approval; it reads as
    "Deleted user" once that account is deleted);
  - work items: key, title, type, status and the requirements they stand for. Those of the held specs, and for a whole
    project also the ones without a spec;
  - test cases: number, title, status, the criteria they check, and the last result with when it was recorded;
  - which spec changes which feature;
  - the sources of the requirements ([sources.md](sources.md)) that counted then, each at its place;
  - open points: today the comment threads that are open on a held document. The questions and assumptions of REG-1
    will be counted here too when a project has them.
- **Name**, unique in the project whatever its case, **kind** (a *baseline*, a state everybody agreed on, or a
  *release*, what ships; both work the same), an optional **date** and **note**, and for each connected repository the
  **branch, tag or commit** the release stands for. The repository's name stays when it is disconnected.

A release is **planned** until it is frozen: everything above can change, and nothing is held yet. Freezing is once and
for good.

## Freezing

Owners and Admins freeze. What people type goes on: nobody is stopped, and nothing typed is lost.

- Every document in it is from **one moment**. Text typed a second before is written to the database first, as an
  approval does it. A document that changed since its last version gets a version of the kind **Baseline** in its
  history; one that did not keeps the version it has.
- It either happens whole or not at all. A failure in the middle leaves no version and no release.
- Pressing twice gives one release (`Idempotency-Key`; without it the second answers that the name is taken, or that the
  release is frozen already).
- A project of 300 documents takes well under a second in the test, while five people type
  (`releases.integration.ts`); 10 seconds is the most it may take.

Before it, `POST …/releases/check` says what a freeze would hold and what is still open:

| Warning | Counted |
|---|---|
| Pending suggestions | suggestions nobody decided, on the documents in it |
| Open points | open comment threads on the documents in it |
| Phases without approval | phases of its specs that need an approval and do not have it (Quick specs have none) |

By default these only warn, and the release keeps the numbers. An Owner or Admin can make each of them a **stop** for
the project; a freeze then answers 409 `release_blocked` and leaves nothing.

## How long it is kept

For as long as the release is there:

- Thinning old versions ([versions](versions.md#how-long-versions-are-kept)) never takes a version a release holds.
- When a deleted spec or document is purged after 30 days, the held versions, the images and files their text shows
  and the sources of their requirements stay; its other versions, comments and suggestions go as always, and its name is free again.
- The database itself refuses to delete a held version, whatever asks for it.
- An archived project takes its releases with it when it is purged, and a deleted organisation all of them. The export
  of an organisation's data treats releases as it treats the documents they hold.

Only an **Owner of the project** deletes a release, with a reason. That it existed, who deleted it, when and why stays in
the list; what it held does not: versions only it held become automatic versions, which are thinned by age. A release that
a signed approval names cannot be deleted (409 `release_signed`).

## Who may do what

| | Owner | Admin | Editor, Commenter, Viewer |
|---|---|---|---|
| Read (`releases.read`) | yes | yes | yes |
| Plan, change, freeze, set what stops a freeze (`releases.write`) | yes | yes | |
| Delete (`releases.delete`) | yes | | |

An organisation owner or admin acts as an Admin of every project ([roles](roles.md)). Without a role on the project a
release does not exist (404). API tokens and OAuth clients with `specs:read` read; planning, freezing and deleting is
done signed in.

## Limits

At most 200 frozen and 200 planned releases a project (422 `limit_reached`; a deleted one makes room), names of 100, notes
of 2,000 and reasons of 1,000 characters, 500 specs or features named in one scope, 20 repositories, and 10 releases made
or frozen a minute by one person. All limits: [limits.md](../cloud/limits.md).

## The API

| Route | Does |
|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/releases` | the releases, planned ones first, then the newest frozen; the deleted ones; the policy; `allowed` |
| `POST …/releases` | a planned release, or with `freeze: true` a frozen one |
| `POST …/releases/check` | what a scope holds now and what a freeze would warn about |
| `PUT …/spec-projects/:projectId/release-policy` | for each warning `warn` or `stop` |
| `GET /api/v1/orgs/:orgId/spec-releases/:releaseId` | one release |
| `PATCH …/spec-releases/:releaseId` | change a planned one (`version`) |
| `POST …/spec-releases/:releaseId/freeze` | freeze a planned one (`version`) |
| `DELETE …/spec-releases/:releaseId` | delete it (`reason`) |

The kill switch is `specs.releases` ([kill switches](../runbooks/kill-switches.md#specsreleases)); while it is off, what
releases hold stays held.
