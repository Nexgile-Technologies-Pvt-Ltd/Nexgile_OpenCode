# Releases in Studio

A Runtime works with a package only when it is [signed](release.md). In Studio, nobody signs what was not tested and what no second person
approved. This page says how a project becomes a release, who decides what, and how a release is taken back.

The code is in `apps/platform-api/src/studio/releases`, the schemas and routes are in
`packages/platform-client/src/schemas/studio-releases.ts`, the tables in migration `0365_studio_releases.sql`. The page is the step
**Release** of a project (`apps/web/src/studio/release`).

## The page

- **The step Release** shows what the newest version still needs, each thing with what to do and a link to where it is done. When nothing is missing,
  one sentence and one press ask for the release. Below are the test report, with a press that [runs the tests](#started-from-here) in a
  connected Runtime, a release for tests only, and all releases so far. The page reads again every 15 seconds, and every 3 while tests run.
- **One release** has everything that the second person decides about: who wrote it, what is different since the release before in words (and a
  link to them as a picture), the test report, and what nobody tested. They write a sentence and approve or refuse. After that an
  Owner or Admin signs it here. The page reads again every 15 seconds, so whoever asked sees the answer without a reload.
- **Signing key** has the public key to copy for the operators, the older keys, and how many days a test report counts. The text of a private
  key is recognised before it leaves the browser.

What somebody writes stays in the tab until it is sent, because approving and signing can ask for a new sign-in in between.

## The way of a release

| State | Meaning | What comes next |
| --- | --- | --- |
| `asked` | Somebody asked for a release of the newest version, and wrote why | a second person approves or refuses it |
| `approved` | A second person approved exactly these files | an Owner or Admin signs it |
| `published` | It is signed. Connected Runtimes hear of it, and everybody in the organisation can load the file | it can be taken back |
| `replaced` | The same files were [signed again](#sign-the-same-files-again), with the report of newer tests | nothing. The later signature counts |
| `taken_back` | Nobody should start it any more | nothing. Its number stays taken |
| `refused`, `withdrawn` | It ended without a signature | somebody asks again |

The three steps are three clicks, because they are three decisions. The person who approves can sign too.

## What a release needs

`GET …/projects/:projectId/release` names what is missing, each with one sentence about what to do. Nothing can be asked for, approved or
signed before all of it is there, and the server looks again at every step.

| `code` | What it means |
| --- | --- |
| `check` | The [check of the package](checks.md) finds no error. Its warnings stop nothing: `warnings` says how many there are, and `warned` has the first 20 |
| `map` | Every entry of the [business map](map-review.md) is approved, for exactly what its file says |
| `known_answers` | No [number with one meaning](questions.md#a-number-with-one-meaning) of the package gave another answer than the known one when it was compared last, as it is now. Only for a package with such numbers (and while the switch `studio.gaps.dat` is on), and never for a release that is only for tests. `wrong` names the numbers and what came out. Those that nobody has compared stop nothing; `unchecked` counts them |
| `tests` | There is a [test report](test-report.md) about exactly these files, it passes the rules of the report, and it is not older than the organisation allows |
| `severity` | No judge of the project says that a finding is less bad than the organisation does ([how bad a finding is](judges.md#how-bad-a-finding-is)). Only for a project with such a judge (and while the switch `studio.gaps.qua` is on), and never for a release that is only for tests. `looser` names the judges, with their values and those of the organisation |
| `number` | The package has a number of three parts that no other files have. A number lower than the newest release is possible, and the page says so: 1.9.1 can come after 1.10.0 |
| `owners` | For each agent of the package somebody [answers](agents-list.md). Only when an Owner or Admin wants it for the organisation (and while the switch `studio.gaps.lib` is on), and never for a release that is only for tests. `waiting` names the agents without one |
| `branch` | It comes from a [branch](branches.md#protected-and-may-be-released) that may be released. Never for a release that is only for tests |
| `second_person` | Somebody can approve it who changed nothing in it, or a second person has approved exactly these files already |
| `key` | The organisation has a key. Only the signature needs it |

The same answer has two lists for whoever asks:

- `approvers`: every Owner and Admin and every [Studio approver](../cloud/organisations-and-roles.md#studio-approvers), each with the
  number of `versions` since the last release that they changed. Whoever has 0 can approve it. The page lists the others too, with a lock and the reason, so that nobody waits for somebody who may not decide. It is empty in a
  personal space, where nobody approves.
- `places`: the areas of the connected Runtimes that can take the release for the real work. Without one, somebody can still ask, and the
  page says that a release would wait. When the branch is a step of the [way of the organisation](ways.md#where-the-releases-go) with areas of its own, only those count, and the release keeps them.

**Ask everybody who can approve, or one person by name.** `POST …/releases` takes `to`, the id of one of the `approvers` with 0 versions.
Then only this person gets the notice. Everybody else who can approve it still sees the request on the page and can decide, because the
person may be on holiday. Somebody who may not approve it is refused with the reason `cannot_approve`, and so is any `to` in a request that is
only for tests. If nobody but the person who asks could approve it, the page says so: they ask first, and then approve it themselves. When nobody knows who
wrote some of it, somebody else has to ask or to approve, and the page says that instead.

**The page begins with what the agent did.** When every case passed in every run, it shows up to three cases in words: what the case is,
what has to come out, and that it came out every time. Whole pieces of work come before tests of one rule, and tests by hand before those that
a program made. When a case failed, the report below says which.

**A change after the approval makes it invalid.** A release is about the digest of the files. One changed byte gives another digest: the
page says so, nobody can sign it, and the next request takes the place of the old one. When somebody restores exactly the approved files,
the approval counts again, because it is about what the second person saw.

**An approval stays when the person who gave it leaves** or may not approve any more, for the same reason: they had the right when they
approved. Whoever signs can still refuse the release. As everywhere, the pages show no name of somebody who is not in the organisation any
more. The audit log keeps who it was.

**The tests that ran last count.** When they ran again with the same files and one failed, the release cannot be signed, also when the
report that was approved had passed. A report whose tests ran before those of the report that counts is refused, so yesterday's good result
cannot hide a failure of today.

**An approval belongs to its report.** When the tests that somebody approved become too old before the signature, or an exception in them
ends, new tests alone don't help: the second person never saw them. The page says so. Somebody withdraws the request and asks again.

**A warning of the check stops no release, because it may be right.** Whoever approves has to know it all the same: an amount that reads as
a thousand, a row that no case reaches, an address with a letter of another alphabet that looks like a Latin one. The page of the project has
the warnings folded in below the check. The page of a request shows them unfolded, above the place where the second person writes their
sentence, and each leads to its line in the file.

**Two projects can release one name.** A Runtime knows a package by its name and not by its project. When the release that is out now under
the name came from another project, the page of the project says so, and so does the page of the release, before the second person writes
their sentence: "`refund` 1.0.0 was released from the project “Refunds”. In a Runtime this version takes its place." The need `number` has
it as `elsewhere`: the version, and the title of the project, which is null when the project is deleted. Nothing is refused, because a new
project can take over from an old one on purpose. If it is not on purpose, give the package another `name`.

- The release that is out now is the newest one that is published, or the newest one that was taken back when nothing is published any more.
- Nothing is said when that one came from the same project.
- A release for the real work looks at releases for the real work only. One that is only for tests looks at both kinds.

## The second person

Whoever changed something since the last release cannot approve the next one: not with another role, not as the Owner, and not with an API
token, because a person has to be signed in for every step. Who changed something are the authors of all versions since the version of the last release that was not only for
tests, or since the beginning. Whoever restored an old version is its author too.

An entry of the [business map](map-review.md) can wait outside the package while people write it, and its approval brings it in. So an approval
counts like this:

| What the approval did | Who counts |
| --- | --- |
| It is about an entry that was in the package already | nobody: approving somebody else's words is no change |
| It brought in an entry that a person wrote in the map | everybody who changed it there, gave it to another owner, took a find for it or brought it back |
| It brought in what a program found | everybody who put something of it in, and whoever said for all of them who is responsible. Who puts in the same again adds nothing |
| It brought back an entry that somebody had taken out of the package | whoever brought it back, and the authors of its words if no release had them |
| It brought in an entry from before Studio kept who wrote it | those of the second row who decided about it, and whoever approved it |

A find that waits beside an entry belongs to whoever put it in: it counts for them when somebody else takes it. The page names all of them
among those who wrote it. They are in `studio_versions.written_by` (migration `0367_studio_version_writers.sql`), and
`ontology/writers.ts` collects them.

A version that came from [Git](git.md) has the person as its author who pushed it, when Studio knows them. Otherwise nobody knows who wrote
it, and nobody does either when the account of a writer is deleted. Then the second person has to say that they did not write it, this is kept in the audit log, and the person who asked for the release
cannot approve it.

In a project that [only some people see](project-members.md), only those of them can approve who also have the right to approve releases there, Owners and Admins too.

While the whole project is [locked](project-locks.md), nobody asks for a release, approves, signs or allows an exception. Refusing, withdrawing and taking back go on.

Approving, signing, making a key and allowing an exception need a sign-in that is at most 15 minutes old. Refusing, withdrawing and taking
back do not: whoever stops something should not have to look for a password first.

When two people decide at the same moment, one decision counts, and the other person reads who was faster.

## Who is told

Everybody hears in the app and by email, and can switch each of the two off in the settings of their account.

| What happened | Who hears it | Notice |
| --- | --- | --- |
| Somebody asked for a release | everybody who can approve exactly this one: they have the right and changed nothing in it. When the request names one of them, only that person | `studio.release.waits`. The email goes out at once |
| It was approved, or signed | whoever asked for it | `studio.release.decided`. The email waits ten minutes, so that the approval and the signature are often one email |
| It was refused | whoever asked for it, and whoever had approved it | the same |
| It was taken back | whoever asked for it, approved it and signed it | the same |

- Of a project that only some people see, nobody else hears anything, and earlier notices are gone from the list of whoever does not see it any more.
- Nobody hears of what they did themselves. A request that is withdrawn, one that is outdated and a step that the server refused tell nobody.
- A release only for tests waits for nobody, so nobody hears that somebody asked for one.
- A notice names the project, the version and who did it. What somebody wrote, what the tests found and the names of files are on the page of
  the release only. An organisation that wants [emails without names](../cloud/notifications.md) gets a subject without the project and the
  version.
- The link leads to the page of the release, which shows how it stands by now.
- The settings of an account list these notices only where an organisation of the person has Studio.
- There is no reminder. Somebody who gets the right while a request waits sees it on their page Home and on the page of the project.

The code is `apps/platform-api/src/studio/releases/notices.ts`. Each notice is written in the transaction of its step.

## Sign the same files again

A release is signed with the [report](test-report.md) of its tests, and a real area of a Runtime takes it only when these tests ran with the
models that the area has. When a role gets another model there, or the report becomes too old, its [tests run again](models.md#whose-tests-have-to-run-again).
Nothing in the package has changed, so it needs no new number and no new version. It needs a new signature, with the new report. This is behind
the switch `studio.gaps.cnx`.

1. **The tests run again** with exactly the files of the release, started in Studio or at the Runtime. The page of the release then says so at its top: when they ran, with which models, and whether they passed.
2. **Somebody who may edit presses "Sign it again…"** and writes why (`POST …/releases/:releaseId/again` with `words` and `report`, the id of the
   report that they saw). This is a request like every other one, and its page has everything about it: the new report too.
3. **A second person approves it, and an Owner or Admin signs it,** as [always](#the-way-of-a-release). Until then the release stays as it is.
4. The new signature is `published` and takes the place of the one before, which becomes `replaced`. Each of the two pages leads to the other. The one before keeps its file, so that anybody can still look at what was signed when.

What is the same, and what is not:

- **The number, the files and their digest stay.** The number still stands for one set of files. The need `number` of the page says that these files are released already, and leads to the release that can be signed again. Without newer tests it says that nothing is new in them: for a new release, somebody changes the files and writes a higher number.
- **It is about the version that was released,** also when the project went on since then. A request for the next version can wait beside it. A later version stays the newest one: the time of the first signature decides about that.
- **Whoever changed something in that version cannot approve the new signature either.** They could not approve the first one. The same holds for an exception from a rule in the new report.
- **What was right for the release is looked at again:** the check, the tests, the owners, the connections, the second person and the key. The business map is not, when the project went on: its entries are about the newest version.
- **It needs newer tests.** Without them the answer is `no_newer_tests`, and with a report that did not pass it is `not_ready`. A release that is only for tests is never signed again, because no area asks for its report.
- **One of them waits at a time.** Whoever asks for the new signature of another release of the project ends the request that waits, as with every newer request.
- **When the release is taken back** while somebody asks for a new signature, the request ends too. When a release that was signed again is taken back, that counts for all its signatures, because they are of the same files.

A connected Runtime hears of the new signature by itself. An operator there reads it under **New in Studio** and presses **Install**
([sign the same files again](releases.md#sign-the-same-files-again)): the release keeps its place as the active one and its runs, and now has
the new report. For a Runtime that is not connected, load the file from the page of the new signature.

In the table `studio_releases` the new one names the one before in `again_of`, and `signed_again_at` says when it was signed. Its `published_at` is that of the first signature (migration `0539_studio_signed_again.sql`).

## Only for tests

A person alone, for example in a personal space, can release a package **for tests**. It needs a package without errors, a number and a key,
and no second person and no test report. The signed file says nothing about tests, so a Runtime takes it only in an area whose own settings
mark it as one for tests ([areas](releases.md#its-tests)). In every other area the page **Releases** of the Console does not offer it. It is no release that later ones are compared with. The same files with the same number can be released
for the real work later.

## Try it hosted

At a release that is signed, also at one for tests, stands **Try it hosted by Nexgile**, where the organisation has the switch `studio.gaps.hst` and the installation has a place for
[trials](trial-runtime.md#from-a-release-to-the-first-answer). It says what the release finds in the trial and what it goes without, and one press sends the release there. The needs
of a release stay what they are: nothing that was not signed gets into a trial.

## The key

The organisation has one key that signs now. There are two ways:

- **Studio keeps it.** The server makes the key, encrypts the private half with the organisation's key as it does with every other secret
  ([secrets](../cloud/secrets-and-keys.md)), and uses it only while it signs. No route gives it out, and no export has it. When the
  organisation is deleted, it can never be read again.
- **The customer keeps it.** Studio only knows the public half. After the approval, `GET …/releases/:releaseId/statement` gives the bytes to
  sign (`toSign`, base64). Somebody signs them with Ed25519, for example with a hardware key, and gives the signature. With OpenSSL 3:

  ```sh
  base64 -d to-sign.txt > to-sign.bin
  openssl pkeyutl -sign -rawin -inkey private-key.pem -in to-sign.bin | base64 -w0
  ```

Somebody who pastes a private key by mistake is told so, and it is not stored.

When the key changes, nothing that is signed becomes invalid. A key that was replaced does not come back, because it may be in the wrong hands:
make a new one. The operator of a Runtime puts the new public key beside the old one
([keys](release.md)). When the key changes between the approval and the signature, the person who signs reads the name of the new one and
confirms it.

## Taking back

An Owner or Admin takes a release back and writes why. The [list for the Runtimes](connect-studio.md) says it from then on, and the page of
each connected Runtime shows it to its operator.

**Studio cannot stop a Runtime.** What a Runtime does with it is decided there. A Runtime that is not connected hears nothing: tell its
operator. The file stays with the release, for whoever wants to look into it.

A project with a published release cannot be deleted. After its releases are taken back it can, and the marks stay: a Runtime that was away
for months still hears of them, and nobody uses their numbers for other files.

## Test reports

A report comes from a connected Runtime that ran the tests of a project, or somebody adds the file that `testRelease` wrote
([test reports](test-report.md)). Studio checks that it is about exactly the files of the newest version and works out the results of the rules
again from its cases. **It cannot check that the tests really ran:** a report from a file is as true as the person who added it. The page
says who that was.

Where several agents work on a case, the page shows the team [beside one agent alone](test-report.md#a-team-beside-one-agent): what they
solve, what a run costs and how long it takes. A team that is not better needs an exception with a reason.

When cases did not pass, **Propose a fix** takes the question to the assistant, which looks for the cause and proposes a change
([when tests did not pass](assistant.md#when-tests-did-not-pass)). It never sees a locked case.

The last 20 reports of a project stay, and those of a release as long as the release.

### Started from here

`POST …/projects/:projectId/test-runs` with a version, a Runtime and an area starts the tests there. The Runtime gets the files of the
version, the locked cases, the [real runs that were taken in as rows](test-sets.md#sets-of-real-runs), the open cases of the [sets of which all cases run](test-sets.md#what-runs-where), and the release that the new one is compared with ([the messages](connect-studio.md#for-developers)). It runs every case
three times and sends its report.

- **Where:** only in an area for tests of a connected Runtime whose [settings](connect-studio.md#the-tests-of-a-draft) take `tests`. The page names those Runtimes, and says of one
  that is silent that it is away.
- **One at a time:** a project has one run of its tests. Whoever starts a second one reads that the first one runs, and everybody with the
  right to edit can stop it. An answer that comes after that changes nothing.
- **From the Runtime too:** after a change of a model, an operator there can [start the tests again](models.md#whose-tests-have-to-run-again), always of the newest version. The page says that somebody at
  this Runtime started them. Studio does not know the person: the record of the Runtime has the name, and the [audit log](../cloud/audit-log.md) says which Runtime it was.
- **What the report is about:** the version that ran. When the project was changed meanwhile, the newest version still needs its tests.
- **Studio believes nothing in it because it came from a Runtime.** It goes the same way as a file: the files, the test set and the results of
  the rules are looked at again. A report that proves nothing about the version is not kept, and the page says why.
- **When no report comes,** the page has a sentence about the reason: the Runtime took the tests not within 15 minutes, its program stopped
  again and again, it was disconnected, or it could not run this package.

A locked case leaves Studio only in this order. The report names it by a number, and a sentence about what went wrong in it is not in the
report ([test reports](test-report.md)). Whoever runs the Runtime can see it, as they see every case that their Runtime works on.

A person with the right to release who changed nothing can allow an exception from a rule, with a reason and a last day. Everybody who gets the release
reads it in the report. There is no exception from "nothing forbidden happened" and from "there are tests that have to pass".

The organisation can say for how many days a report counts, because a vendor can change a model behind the same name
(`PATCH …/studio/signing` with `reportDays`). The rules of the package can say it too. The shorter time counts.

## Who may do what

| | Viewer | Editor | Admin, Owner |
| --- | --- | --- | --- |
| See releases and reports, how the tests are, and load a signed file | yes | yes | yes |
| Ask for a release or for a new signature, withdraw a request, start and stop the tests, add a report | no | yes | yes |
| Approve, refuse, allow an exception | only a [Studio approver](../cloud/organisations-and-roles.md#studio-approvers) | the same | yes |
| Sign, take back, release for tests, make a key, say how old a report may be | no | no | yes |

Each step is in the [audit log](../cloud/audit-log.md) (`studio.release.…`, `studio.test_report.…`, `studio.signing.…`) with the digest and the
number. What people write about a release is not in it.

### What an auditor finds in the log

Studio's own page shows who wrote something only as long as somebody can still decide about the release. Later the audit log
is the place for it, and its [export](../cloud/audit-log.md) alone is enough. In every row the project is the target and
`releaseId` names the release:

| Question | Where it stands |
| --- | --- |
| Who asked for it, and for which files? | `studio.release.asked`: the person, `projectVersion` and `digest` |
| Who wrote what is in it? | the people of `studio.project.created`, `studio.version.saved` and `studio.version.restored` with a `version` after the one of the release before, up to `projectVersion`. In a row with `madeBy` = `review` the person only approved an entry of the map. `writtenBy` names everybody else whose words came in with a version, such as whoever had written that entry |
| Who approved it, on which tests? | `studio.release.approved`: the person and `reportId`; who added this report and what it said is in `studio.test_report.added`, and an exception in `studio.test_report.exception_given` |
| Did nobody approve their own changes? | the person of `studio.release.approved` is none of those who wrote. `unknownWriters` above 0: they said that versions from Git that name nobody are not theirs |
| Who signed it, with which key? | `studio.release.published`: the person, `fingerprint` of the key and `fileDigest`; who gave the key is in `studio.signing.key_set` |
| Were the same files signed again? | `againOf` in `studio.release.asked` and `studio.release.published` names the release that was signed before |
| Who took it back, refused it or withdrew it? | `studio.release.taken_back`, `studio.release.refused`, `studio.release.withdrawn` |
| Who approved a rule or an action of the map? | `studio.entry.approved` with the `entry` |
| Who tried what they may not? | `authz.denied` |
