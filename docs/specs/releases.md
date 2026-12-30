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
  - what was decided about the requirements ([scope.md](scope.md)): importance, value, effort and who said so;
  - for a whole project, the [controls of its regulations](controls.md#the-export-for-an-auditor) with their states, the requirements
    and tests behind them and their proofs;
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

It also names the branches, tags and commits the release stands for that the Git host does not have, since a frozen
release keeps a typing mistake for good. The form says so beside the field. That stops nothing, and nothing is said when
the host does not answer.

It also names the texts that hold what looks like a password or a key, with the line, but not the text itself. A
release with such a text can be frozen, but never [downloaded](#the-download): a frozen text cannot change. So take it out
of the document first.

By default the three warnings only warn, and the release keeps the numbers. An Owner or Admin can make each of them a **stop** for
the project; a freeze then answers 409 `release_blocked` and leaves nothing.

What was agreed can still change afterwards: with a [change request](change-requests.md) people see what it touches and costs, and
decide. A project can ask for one before a phase of a frozen version is reopened.

## In the web app

The project's page **Releases** (in the menu, under **All tools**) lists them: the planned ones first, then the frozen ones, newest first, and what was
deleted, with who, when and why. **New release or baseline** asks for a name, what it holds and, if you like, a day, a
note and the code; it says at once how much it would hold and what is still open. **Plan it** (or Enter) keeps it for
later, **Freeze now** freezes it. **What stops a freeze** is the project's rule for each warning. Everyone on the project
reads, compares and downloads; the buttons that change something are there for those who may.

A project in a [programme](programmes.md#the-releases-of-a-programme) can say, under **Settings > Programmes**, which of its
releases belongs to a release of the programme, and when that one is ready. It is then frozen together with those of the
other projects, by the programme's Owners and Admins, if it has not been frozen before.

### Reading a frozen release

A frozen release opens as the project was: its documents by feature and spec, the approvals, the work items, the test
cases with their last result, and the comment threads that were open. The bar of each page says which release it is, who
froze it and when, and has **Compare**; **Download** and **Ask about this
release** are in its menu (**⋯**), and what the release holds is on the line below.

- Nothing in it can be changed: a document is shown without an editor, suggestions, comments or statuses.
- **Links stay inside.** A link to another document opens that document as the release holds it, at the same heading,
  also when it was renamed or deleted since. A link to a work item or a test case shows the state the release recorded.
- A link to something the release does not hold (a spec made later, a knowledge file, a file of the code) is underlined
  with dashes. Pressing it says so, and offers the page as it is now where there is one, in a new tab. A link to another
  site opens there.
- Images, prototypes and videos show as they were, also those of a document that was deleted since.

- **Controls** is there when the project had a regulation: how many controls were in each state, and each list
  [as a file for an auditor](controls.md#the-export-for-an-auditor).

An address can be shared: it opens the same release, document and heading for everyone who may read the project.

### What changed

**Compare** puts a frozen release beside the project now, or beside another frozen release. Of two releases the one that
was frozen first is always the state before, whichever of the two you start from.

- **Documents**: added, removed, renamed (with the name before), moved under another feature, or with a new text. A
  document is the same one by its identity, not by its name, so a renamed one is never one removed and one added. One
  opens in the view that [compares two versions](versions.md).
- **Requirements** by their ID: new, changed, removed, or only with a new number, with each criterion's words before and
  after, those of features with an ID too. `REQ-PAY-003` is the same requirement wherever it stands. A numbered one (`Requirement 3`) is looked for by its
  words when the document was numbered again: taking out requirement 2 is one removed, and the rest only have another
  number.
- **Approvals** given and lost.
- **Scope**: requirements that are more or less important now, or worth or take something else ([scope.md](scope.md)).

The counts are always whole; a list ends at 2,000 entries and says so. Two releases of 300 documents compare in well
under a second in the test; 5 seconds is the most it may take. Two releases that do not hold the same part of the
project say so: a document outside one of them reads as added or removed.

## The download

**Download** gives one zip for somebody who has no account, now or in ten years:

| File | What it is |
|---|---|
| `.nexgile/specs/<spec>/requirements.md`, … | Each document as a file, at the path a [repository sync](repository.md) writes it to; the images its text shows are in `assets/` beside it |
| `.nexgile/specs/<spec>/api/orders.yaml`, … | Each [API contract](api-contracts.md) as the file it is, byte for byte |
| `CONTENTS.md` | What the release is, each document with its sum, the phases, the approvals, their [signatures](signatures.md), what was [decided about the requirements](scope.md), what was [taken over from before Nexgile](past-versions.md) and the counts, to read |
| `release.json` | The same for a program, with the ids, and the recorded work items, test cases and open comment threads |
| `SHA256SUMS` | The SHA-256 sum of every other file |

To check that no file changed, unpack the zip, open a terminal in its folder and run:

| System | Command |
|---|---|
| Linux | `sha256sum -c SHA256SUMS` |
| macOS | `shasum -a 256 -c SHA256SUMS` |
| Windows (PowerShell) | see below |

```powershell
Get-Content SHA256SUMS -Encoding utf8 | ForEach-Object {
  $sum, $file = $_ -split '  ', 2
  $now = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
  if ($now -eq $sum) { "${file}: OK" } else { "${file}: CHANGED" }
}
```

Every line must say `OK`. The files of the documents are the same bytes in every download of a release, so their sums can
be written down once and compared years later. `CONTENTS.md` and `release.json` name people as they are called today:
those two can differ in a later download after somebody was renamed or deleted their account. The names of
[signatures](signatures.md) never change: they are printed as they were on the day.

A text that holds what looks like a password or a key stops the download and names the file (422 `secret_in_export`), as
for every download of a project. A download is at most 5,000 files and 50 MB, and each one is in the audit log
(`specs.release.exported`).

## Ask about the code of a release

A release that names a branch, tag or commit of a repository can be asked about, planned or frozen (RPO-10). The question "How long is a session valid in
release 5?" is answered from the code of release 5, not from today's, and the answer says which commit it read.

- **Ask about this release** (in the list and on a frozen release's page) opens the agent on a new chat that names the release;
  you write the question. Naming the release in any chat of the project does the same.
- The agent opens the code with its tool [`open_code_release`](mcp.md#open_code_release). The first question takes longer: the workspace
  fetches the commit and makes its index from the one of the default branch, which reads only the files that differ. The chat shows
  how far it is. Under the answer stands "Read for this answer: the code of release Release 5 in acme/shop, at commit abc1234." Links to its code name the
  release.
- **A branch moves on.** A freeze therefore asks the Git host for the commit of each branch that the release names, and the release's page
  shows it. A release that names the repository's **default branch** is read at that commit: what is merged into `main` later is not part of it.
  Any other branch is one of the release itself and is read as it is when somebody asks, so that the fixes on `release/5` count. When the Git
  host did not answer at the freeze, and for releases frozen before 26 December 2026, the commit is not known: the default branch is then read
  as it is, and the agent says so. A tag or a commit always keeps the code of its day.
- **Compare the code** (on **Compare**) asks for the differences between two releases, or between one and the default branch as it
  is now. The guide [Compare releases](skills.md#compare-releases) reports what a user of the product notices: rules, limits and pages that
  were added, changed or removed, each with the line in both releases. The report is a note in the project's knowledge, which you accept as every
  proposal. The agent's tool [`compare_code_releases`](mcp.md#compare_code_releases) lists more than 300 files folder by folder.
- **A document can be about a release**: its links and its coverage are then checked against that code
  ([design documents](design-documents.md#a-document-about-a-release)).
- When the branch or tag is gone from the Git host, the agent says so and does not answer from other code.

Who may ask the agent may ask about a release. A repository that the person may not open on the Git host
([whose access](ask-the-agent.md#whose-access-the-agent-reads-with)) stays closed for its releases too. How it is stored, how long and how much:
[The code of a release](../cloud/code-index.md#the-code-of-a-release). Kill switch: `specs.code_releases`
([kill switches](../runbooks/kill-switches.md#specscode_releases)).

## Coding agents

`read_spec_document` ([MCP](mcp.md#read_spec_document)) takes `release`, the name of a frozen release: the
agent reads the document as it was agreed, also one that was deleted since. Without it, it reads the document as it is
now. `list_work_items` ([MCP](mcp.md#list_work_items)) takes `release` too: the work items the release holds, each with the
status it had when the release was frozen. The agent in **Ask the agent** has both, so you can ask what was open in June.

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
Who deletes a plan that somebody froze a moment before is told so and reads what would go now: nothing is deleted until they
press once more.

## Who may do what

| | Owner | Admin | Editor, Commenter, Viewer |
|---|---|---|---|
| Read (`releases.read`) | yes | yes | yes |
| Plan, change, freeze, set what stops a freeze (`releases.write`) | yes | yes | |
| Delete (`releases.delete`) | yes | | |

An organisation owner or admin acts as an Admin of every project ([roles](roles.md)). Without a role on the project a
release does not exist (404). API tokens and OAuth clients with `specs:read` read; planning, freezing,
deleting and downloading are for a signed-in person.

## Limits

At most 200 frozen and 200 planned releases a project (422 `limit_reached`; a deleted one makes room), names of 100, notes
of 2,000 and reasons of 1,000 characters, 500 specs or features named in one scope, 20 repositories. In a minute one
person makes or freezes at most 10 releases, asks for 30 comparisons and downloads 10 times (429 `rate_limited`). All
limits: [limits.md](../cloud/limits.md).

## The API

| Route | Does |
|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/releases` | the releases, planned ones first, then the newest frozen; the deleted ones; the policy; `allowed`. With `?documentId=` only the releases of that document: the frozen ones that hold it, and the planned ones that would take it as they are now |
| `POST …/releases` | a planned release, or with `freeze: true` a frozen one |
| `POST …/releases/check` | what a scope holds now and what a freeze would warn about |
| `PUT …/spec-projects/:projectId/release-policy` | for each warning `warn` or `stop` |
| `GET /api/v1/orgs/:orgId/spec-releases/:releaseId` | one release |
| `PATCH …/spec-releases/:releaseId` | change a planned one (`version`) |
| `POST …/spec-releases/:releaseId/freeze` | freeze a planned one (`version`) |
| `DELETE …/spec-releases/:releaseId` | delete it (`reason`; `state`: what the person saw it as. A `planned` one that was frozen meanwhile answers 409 `version_conflict` and stays) |
| `GET …/spec-releases/:releaseId/contents` | what a frozen one holds: its documents, specs and approvals |
| `GET …/spec-releases/:releaseId/documents/:documentId` | one document's text as it was |
| `GET …/spec-releases/:releaseId/states?section=workItems` | the recorded work items (`testCases`, `openPoints`), 1,000 at a time (`part`, `nextPart`) |
| `GET …/spec-releases/:releaseId/compare?to=current` | what changed until now, or until another frozen release (`to`: its id) |
| `GET …/spec-releases/:releaseId/compare/:documentId?to=current` | the same for one document's text |
| `GET …/spec-releases/:releaseId/export.zip` | the download (signed in only) |
| `GET …/spec-releases/:releaseId/control-lists/:listId/export?format=docx` | the controls of one list for an auditor, or as `csv` (signed in only) |

The last seven answer 409 `release_not_frozen` for a planned release.

A change that was made on the branch of a release and that the default branch does not have is listed under the releases:
[Fixes on release branches](release-fixes.md) (RPO-14).

The kill switch is `specs.releases` ([kill switches](../runbooks/kill-switches.md#specsreleases)); while it is off, what
releases hold stays held.
