# Projects in Studio

A **project** holds one agent package: a set of text files that say what a team of agents does, what it knows and what it may do. People
work on it at the same time, on the canvas, in the chat or in code. Every change makes a new version, and no save ever overwrites one.

The page of a project shows its workflows [as pictures](canvas.md), its [business map](map-review.md), [its versions with what is different
between two of them](versions-page.md), and [its folder in Git](git.md#the-page).

The start page of Studio lists the projects, the one that was changed last first. From six projects on there is **Find a project**: it shows those
with all of the words in the name or the description, and the words stand in the address (`/o/<organisation>/studio?search=refund`).
So do the words and the filters of the other lists on the pages of Studio: they are still there after a reload and when somebody comes back to the
list, and a link to it shows somebody else the same lines.

**Project**, beside the name, holds what a person does with the project as a whole: its name and description, [a new project from this
one](#a-new-project-from-this-one), and [deleting it](#deleting). A Viewer does not have this menu. **Deleted projects**, below the list on the
start page, shows those that can still be brought back. **Who may see it…** opens [the members of the project](project-members.md): everybody in the
organisation, or only some people and groups. There a project, a folder or a file can also be [locked](project-locks.md). Another name is no new version: the page goes on saying when the newest version was saved,
and by whom.

The code is in `apps/platform-api/src/studio/projects`, the schemas are in `packages/platform-client/src/schemas/studio-projects.ts`, and
the names come from [ADR 0033](../adr/0033-studio-runtime-and-adk.md).

## The five steps

Every project goes the same way, and the header of its page shows it: **Procedure**, **Rules**, **Try it**, **Tests**, **Release**. Each step
is a link to the view where it is done, and nobody has to take them in this order. Everything else about the project ([the assistant](assistant.md),
the documents, the tables, the code, the versions, Git) stands as a quiet link above them.

| Step | It is done when |
| --- | --- |
| Procedure | The package has an agent or a workflow |
| Rules | Every entry of the [business map](map-review.md) is approved, for exactly what its file says |
| Try it | Somebody tried it, in the newest version or an earlier one. Passed tests count as well |
| Tests | There is a [test report](test-report.md) about exactly these files, it passes, and it is not too old |
| Release | The newest release is signed, not taken back, and is about exactly these files |

So a change can open a step again: with other files, the tests have to run again and the release is an older one. The line beside the title
says in words what comes next, such as "3 of 5 rules checked" or "Waits for the yes of a second person", and once it runs, where:
"At work in Finance". An area that is only for tests counts as a trial, not as work.

The first page of Studio shows the same for the projects that changed last, under **Agents at …** with the name of the organisation. Both come from
one route, `GET /api/v1/orgs/:orgId/studio/progress` (`apps/platform-api/src/studio/progress`). It reads what the [releases](studio-releases.md),
the review and the [list of agents](agents-list.md) already know and keeps nothing of its own. Every member may ask it. `project` asks about one
project, `limit` about up to 12.

## Versions

- A version has a number that counts up in its project, who made it and when, one sentence, and the version it is based on. `madeBy` says
  whether a person wrote it, the assistant for a person, or the customer's own Git. `review` is a version in which a person only approved an
  entry of the [business map](map-review.md): they have not written what it says.
- A save sends only the files that are new, changed or deleted. It says on which version the change was made (`base`).
- A save without a difference makes no version and says so (`saved: false`). So a page that never heard an answer can send its save again.
- Restoring takes the files of an old version again, as a new version. If somebody saved a version that the person has not seen, the answer
  is 409 `conflict` with `reason: newer_version`.

## Sittings

On the canvas, each finished change is a version of its own. That is right for undo and for two people at once, and it makes hundreds of
versions in an hour. A **sitting** is what one person changed in one go: versions that one person made in the same way, with at most
10 minutes between two of them and nobody else's in between. `GET /:projectId/sittings` lists them, and the page shows each one as one line
that opens. Nothing about sittings is stored: the server works them out on each read, so a list is always right.

These have a line of their own, also in the middle of a sitting, so that everybody finds them again (`marks` says why):

- a version with a release or with a report of its tests, and one that was restored;
- in Git: the version where the branch and the pull request stand now, a version that came from there, and the last one of each merged pull
  request. Not each version that Studio wrote there: a connected project has a commit for every one, and all of them would be no list again;
- the version that was the newest one when somebody [locked](project-locks.md) the project or a part of it, with by whom, why and until when.

A version that somebody compared with another one ends its line, so that both ends of the comparison are in the list. So does a version for
which a person wrote what they changed, on the page of the code or of a table (`named` in the save): their words stand in the list and not
behind a click. The canvas writes its messages itself, and those do not count.

## Room for new versions

A project has at most 5,000 versions and 500 MB. Before a save is refused for one of the two, the project makes room, up to 500 versions at a
time and the oldest ones first: old versions go into the next version that stays. That one then has all their changes, and `standsFor` says of
how many versions. Numbers count on, up to 1,000,000, and none is given twice.

There are five ways, and the project takes the next one only when the ones before it give nothing more:

| Way | What goes | What stays beside what always stays |
| --- | --- | --- |
| 1 | the middle of sittings | everything that something points to: a state in Git, a comparison that somebody opened, words that a person wrote for it, a decision about the business map, an order to a Runtime, a try, an answer of the assistant, the base of a version that was joined |
| 2 | all but the last version of each hour | the same, but not the versions of decisions about the map: a map with thousands of approvals has one for each |
| 3 | all but the last version of each day | the same as in way 2 |
| 4 | all but the last version of each day | words that a person wrote, and the end of each merged pull request |
| 5 | all but the last version of each month | nothing else |

These always stay:

- the first and the newest version, and each version of the last 24 hours;
- a version with a release, or with a report of its tests;
- a version that was restored, and the one that did it;
- where the branch and the pull request stand in Git now;
- what a draft of the assistant, or an order that a Runtime has not finished, works with;
- the last version in which an entry of the business map stood that somebody took out, and the one that brought it back.

Hours, days and months are those of UTC. The save is refused only if all 5,000 versions, or all 500 MB, are of these kinds.

A version that is left of an hour, a day or a month has the changes of several sittings, also those of other people. It has a line of its own in
the list, and `withOthers` says that not all of it is by its `author`. The project remembers everybody who wrote something in it, so the rule
of the [second person](studio-releases.md#the-second-person) holds for it as before: none of them approves the release.

The audit log says how many versions went, how many are left and how many bytes it freed (`studio.versions.put_together`). A request for a
version that went answers 404 with `reason: put_together` and the version that has its changes now (`into`). A page that was open all the
time loses nothing: its save answers 409 `same_place_changed` with every file that is different, and the page joins it with its own copy.

## A new project from this one

**Project → New project from this one** makes a project whose first version has the files of the version that the page shows. It is the way on for
a project that has no room for another version, and for a second agent that begins like the first one. Everything else stays where it is: the
versions before, the releases, the test sets, the tries, the chats and the connection to Git. Three rules go along, so that a copy is no way around
the [second person](studio-releases.md#the-second-person):

- **Who wrote it.** Everybody who changed the files since the last release that was signed up to this version counts as an author of the first version of
  the new project, and cannot approve its first release. Without a release of the old project that is everybody who changed it. An author whom nobody
  knows any more stays an unknown author.
- **Who sees it.** The copy of a project that [only some people see](project-members.md) is private too, and only whoever made it sees it at first.
- **Who approved the map.** The approvals of the [business map](map-review.md) stay in the old project: they were given there. The release page of the new one asks
  for them again.

The audit log says from which project and version a copy is (`copiedFrom`).

## What can be saved

A project holds drafts. A file is saved as soon as it can be read, also when it lacks a field, names a step that does not exist or says
something that no release may say: the check of a package names all of that, and only a release needs a clean one. A project without any
file, or without `agent-package.yaml`, is fine too.

A file that nobody could read is refused with 400 `validation_failed`. `details.files` names every such file of the save, with the line
where there is one, and nothing is saved:

| `code` | Why |
| --- | --- |
| `path` | the name: a folder that a package does not have, `..`, a capital letter, a space or an emoji in the id, a name that Windows cannot have |
| `not_readable` | the text is no YAML, or has a part that a package cannot have: a field that is there twice, an anchor, a tag, a second document. A skill without its head |
| `not_text` | no UTF-8, or a NUL character |
| `too_large` | more than 1 MB, or so many values that reading takes more than 10 seconds |
| `twice` | the file is there twice in the same save |

The names and the texts are read as [the format](package-format.md) says, by `unreadableBecause` of `packages/agent-spec/src/files`, so a
page can say the same while a person types. Up to 64 KB are read at once; more is read on threads of its own
(`apps/platform-api/src/studio/reading`), so a large package never keeps other people waiting.

What needs whole packages runs in processes of their own (`studio/reading/pool.ts`, #1661): the check of a release, what is different
between two versions, what the assistant proposes, the tests, and joining two changes of more than 1 MB. How much memory that takes depends on what is in the package, and the
service that all organisations share has 2 GB.

- **One task may take 1 GB and 25 seconds,** a comparison or two joined changes 1.5 GB. A [Runtime](releases.md) gives the check as much and needs less for it, so it can install what was released here. Then only this
  process ends, and the person reads that the package is too large: 400 `validation_failed` with the reason `too_long`, or `limit_reached`
  for a comparison.
- **Together they never take what the service needs.** When the machine has less than 200 MB left, the ones that only wait for the next task
  end first, then the largest one. Its page is answered 503 with `Retry-After`, and asks again.
- **A process stays for a minute** after its task, two of them at most, so that the next page is as fast as the last one. It knows no
  password and no address of the service.

| Package | The release page needs | Seconds |
| --- | --- | ---: |
| The example `refund` | 0.2 GB | 0.3 |
| 90 workflows of 200 steps, 1 MB | 0.35 GB | 1.7 |
| 90 decision tables of 1,000 rows, 6 MB | 0.6 GB | 13 |
| 90 workflows in which each step waits for all earlier ones, 12 MB | 0.85 GB | 9 |
| As large as a package can be: 1,874 files with 735 tests, 19.5 MB | 0.9 GB | 13 |

Most of that memory is what such a process has used and needs no more. So while it reads and checks a package, it tidies up each time it has
grown by 50 MB (`tidiesUp` in `packages/agent-spec/src/files/tidy.ts`, #1705). A process that works with whole packages has to say that
once, when it begins.

A request that reads a whole package keeps its transaction open meanwhile, and with it one of the connections to the database that all
organisations share. A check of the largest package takes seconds. So such a request first waits for a place, while it holds no
connection (`studio/reading/places.ts`, #1544). There is a place for 40% of the connections of `DATABASE_POOL_MAX`: 8 of 20. An
organisation has at most half of them, and a person at most half of those. Who gets none within 10 seconds is answered 503 `unavailable`
with `Retry-After`, and a page that only reads asks twice more by itself. The routes are named in `READS_PACKAGES`. One that is forgotten
there fails in its own tests.

## When two people change the same project

The second save has an old `base`. The server compares three states of each file: the base, the newest version, and what was sent.

| What the two changed | What happens |
| --- | --- |
| Different files | Both changes are in the new version |
| The same file, but different entries (a step, a rule, a statement of a policy, a paragraph of know-how, a line of a script that has at least one unchanged line between it and the other change) or different fields of one entry | The file is joined, with every comment, and the answer names it in `joined.files` |
| The same field; one deleted what the other changed; both put something new in the same place | 409 `conflict` with `reason: same_place_changed`. Nothing is saved, also not the files without a conflict |

A small group of values that only makes sense together counts as one field: a limit with its currency and its period, an approval with its
deadline, a period of validity. Two people can never make a limit that neither of them chose.

The 409 names each place with the file, the way to it in the file, and up to three values: `base`, `theirs` and `mine`. A value of more than
4,000 characters is left out (`long: true`), and the page reads it from the two versions. The person decides, and the page saves again with
the newest version as `base`.

The joined text is checked by reading it again. A file that is no valid YAML in one of the three states is not joined; the whole file is then
one place. `packages/agent-spec/src/merge` does all of this without a server, so a command line or a page can use it too.

What stands beside the files has no version: the title and the description of a project, a [group](project-members.md), a [set of tests](test-sets.md), the
name of a [Runtime](connect-studio.md), and who answers for a table of the [library](decision-tables.md). A change of these says with `was` what the person
saw. When somebody else has changed the same field since, nothing is saved: 409 `conflict` with `reason: changed_meanwhile`, and `now` has what stands
there. The page shows it and keeps what the person typed; the next press replaces it. Without `was` the change is written as it comes.

The same holds for what somebody chooses: the way that a project goes from branch to branch, how many people an action needs that cannot be taken
back, and for how many days a test report counts in the organisation. What everybody is told about findings is set one box at a time: with `was`
only the boxes that differ from it are set, so two people who change different ones both keep theirs.

## The routes

All of them are under `/api/v1/orgs/:orgId/studio/projects` and need a session. Every member reads; Owners, Admins and Editors change, as far as the
[members of the project](project-members.md) allow it. A project of another organisation answers 404, and so does one that is shut to the person. As long as the switch `studio.enabled` is off, each of them answers 403 `feature_disabled`.

| Route | What it does |
| --- | --- |
| `GET /` | the projects, the one changed last first; `?deleted=true` lists those that can be brought back |
| `POST /` | makes a project, empty, with `files`, or with the files of a version of another project (`from`: `projectId`, `version`); version 1 |
| `GET`, `PATCH`, `DELETE /:projectId` | the project; its title and description; deletes it |
| `POST /:projectId/bring-back` | brings a deleted project back |
| `GET /:projectId/versions` | the versions, the newest first; `limit` (up to 500) and `before` |
| `GET /:projectId/sittings` | the same as one line for each sitting; `limit` (up to 100) and `before`, the `first` of the last line |
| `POST /:projectId/versions` | saves a change: `base`, `files`, `deleted`, `message`, and `named` when a person wrote the message |
| `GET /:projectId/versions/:version` | a version with the files it added, changed and deleted |
| `GET /:projectId/versions/:version/files` | the names, sizes and SHA-256 of its files |
| `GET /:projectId/versions/:version/file?path=` | one file |
| `GET /:projectId/versions/:version/package` | all files with their content |
| `GET /:projectId/versions/:version/download?as=zip` | the version as [one file](package-as-file.md), a `zip` or a `tar.gz` (switch `studio.gaps.flw`) |
| `POST /:projectId/versions/:version/restore` | a new version with the files of this one; `base` is the newest version that the person saw |
| `GET /:projectId/compare?from=&to=` | what is different between two versions |

The two routes that save and the one that makes a project take an `Idempotency-Key`: the same request again gets the same answer and makes
nothing twice. A page takes a new key for each change, also when it saves again after a 409. A page that sends no key is safe too: a save
whose content already stands in the newest version makes no version and answers `saved: false`.

## What is different between two versions

`compare` takes any two versions of a project, also an older one as `to`: then it says what would change by going back. Without `from`, `to` is
compared with nothing. The changes are those of [`describeChanges`](changes.md): keys and values, no sentences. The answer adds what only the
server knows:

- **`by`**: the versions that made the change, the newest first, and `versions` has who made each of them, when, and whether by hand or with
  the assistant. When a file was changed several times between the two, each of these steps is compared by itself, and only the versions that
  touched this value are named. `sure: false` means that it was one or more of them: the file could not be read in between, or there are
  more than 2 MB of older texts to look into.
- **`touches`**: which agents, workflows and tests use what is different, also through something else. For a policy it is those that it names.
- **`line`**: the line in the file, on each side.
- **`words`**: of a long text the words that are different, with a little around them, instead of the two texts.
- **`quotes`**: for the source of an entry of the business map. When the source is a document in the organisation's Knowledge that the person
  may not open, `text` is null. It is found by its name (`ref`). The files of a project themselves are open to everybody who may see the
  project, and so is a quote in them: this only keeps it out of the sentences.

`changes` has at most 2,000 entries, the riskier ones first, and a value has at most 4,000 characters (`cut: true` when it was longer). `total`
counts all. A package of an older format is raised first, so that only what a person changed is a change (`format`). A comparison that takes
more than 20 seconds is stopped with 422 `limit_reached`; that needs several MB of YAML. 200 files take less than a second.

## How it is stored

`studio_files` has each content of a file once, with the versions in which it stood (`from_version`, and `to_version` when another content
took its place). Version *n* is every row with `from_version <= n` and no `to_version` up to *n*. A save of one changed file in a package of
200 writes one row. A save holds the row of its project, so two saves never get the same number.

When versions are put together, their rows move to the version that stays, and a content that stood only between two that stay is deleted.
`kept_for` of a version says that a comparison or a merged pull request points to it, because nothing else would know.

Every content has a SHA-256, which is also how a save finds out what changed: the server reads the text of a file only when two people
changed it.

## Limits

500 projects in an organisation, 5,000 versions of a project ([room for more](#room-for-new-versions)), 2,000 files and 20 MB in a package, 1 MB in a file, and 500 MB for all versions
of a project together. [Limits](../cloud/limits.md#studio) has the answers. Each message says what a person can do: delete files that nobody needs, go
on in [a new project from this one](#a-new-project-from-this-one), or [delete](#deleting) one of 500 projects.

## Deleting

A project with a published [release](studio-releases.md) stays until somebody takes the release back. Any other one can be deleted by anybody
who may edit, and brought back for 30 days. A project that only some people see is deleted and brought back by whoever manages it. A request to a deleted project answers 404 with `reason: project_deleted`, by whom and when, so
an open page can offer to bring it back.

What it has running in a Runtime is stopped: tries, test rounds and attempts at a better version. Nobody could see them any more, and they would go on costing money. The same happens when a branch is deleted. Judges of the library that are measured with a
project go on, because they belong to the organisation.

Then the daily job `studio.projects.purge` deletes it with all its versions, from an hour after the last moment at which somebody can bring it
back. Years of work are too much for one statement, so it goes in parts, each in a transaction of its own
(`apps/platform-api/src/studio/projects/purge.ts`). After a stop the next run goes on where it was. A project that cannot be deleted keeps no
other one from it: the job goes on with the others and fails at the end, with a line in the log for each (`studio.projects.purge.failed`). When
an organisation is deleted, the step `studio.org` empties its Studio in the same way. A new table that hangs on a project needs a part there:
`purge.integration.ts` finds it.

The audit log has a row for each of these changes, with numbers only: never a title, a path or a text of the package.

## Taking everything along

One project goes along as [a file](package-as-file.md).

An Owner or an Admin makes a zip file of the whole organisation under **Settings → Data → Export data**. In its folder `studio/` is, as files that other programs
take: of every project the newest version, each signed release, and the test sets; the public keys of your signatures; and the skills, judges and decision tables of the
library. [Go on without our cloud service](../cloud/leaving.md) says what takes which file.

All of Studio is in the zip too as one file for each table with one row a line (`tables/studio_….jsonl`). From these a program gets what was before:

| What you want | How to get it from the export |
| --- | --- |
| The files of a version | the rows of `studio_files` of this project with `from_version` ≤ the version, and `to_version` greater than it or null. `content` is the text of the file |
| A release, as the file that was signed | the files of its `project_version`, packed with its `statement` (`studio_releases`) and its `report` (`studio_test_reports`, by `report_id`). `packPackage` of `@nexgile/agent-spec/release` makes the same bytes as Studio, so `file_digest` and the signature hold |
| The key that proves it | `public_key` in `studio_signing_keys`, by `signed_with`. A private key is in no export |
| The business map with every decision | `studio_map_entries` and `studio_map_decisions` |
| The settled cases and the sets of real runs | `studio_test_sets` and `studio_test_cases`, also the locked ones. `run` has the whole test of a real run |

These texts stand in the export exactly as they are in Studio, because a checksum, an approval or a signature is about them. In all other
texts, such as descriptions and notes, whatever looks like a secret is replaced by `[REDACTED]`: also a harmless word after `password:`.
