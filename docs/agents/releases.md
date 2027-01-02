# Releases in a Runtime

A package reaches an area as a [signed release](release.md). It is installed, somebody activates it, and from then on new runs of the package take it. A run keeps the release that it began with until its end: a refund that waited under the old limit ends under the old limit.

## What happens to a release

| Step | Who | What it does |
| --- | --- | --- |
| Install | `operator`, an access key with this role, or the watched folder | Checks the signature, every file and the package, and keeps the release. **It does not become active** |
| Activate | `operator` or an access key, with a reason | [Asks its tests](#its-tests). New runs of the package take this release. Open runs stay with theirs. One release of a package is active in an area |
| Step back | the same | Is to activate an older release. There is no other way, so the record is the same |
| Retire | the same | No new run takes it. Its open runs go on to their end. Activate it to have it back |
| Delete | the same | Only a release that is not active and of which the record has no run. Its record needs the names of its steps and rules |

Each step is an event of the area, with who did it, when, and why: `release.installed`, `release.refused`, `release.activated`, `release.retired`, `release.deleted`.

**A release that others use counts as one in use**, although another one of its package is active: a package that is written for `^3.2` keeps 3.2.0 when 4.0.0 is activated. The answer names it in `stay`, and the page of each release says who uses it ([other packages](other-packages.md#whoever-changes-a-release-hears-who-uses-it)).

Two people can press the button at the same moment. One wins, and the other reads which release is active now. A page sends the id of the release that it showed as active (`instead`), so nobody replaces a release that they have not seen.

## The settings

```yaml
releases:
  keys:
    - { name: Finance, publicKey: { file: /etc/nexgile-agents/finance.pub } }
    - { name: Build server 2025, publicKey: { file: /etc/nexgile-agents/build-2025.pub }, state: revoked }

areas:
  finance:
    releasesFolder: /srv/releases/finance
  trying-out:
    forTests: true
```

| Setting | Meaning |
| --- | --- |
| `releases.keys` | Whose signature counts. Without a key, nothing can be installed. `publicKey` is the text of a public key or a `file`. It is no secret. With `studio.onPages: true`, two administrators can trust one more on [the page **Studio**](connect-studio.md#the-page-studio) |
| `state` | `active` or `revoked` |
| `validFrom`, `validUntil` | Optional, with a zone: `"2027-01-31T00:00:00Z"`. Outside of this time nothing new is installed with the key. What is installed stays. The operators hear of the end [14 days before](#when-the-time-of-a-key-ends) |
| `areas.<id>.releasesFolder` | A folder whose releases are installed by themselves |
| `areas.<id>.forTests` | `true`: the area takes a release without a test report too, and activates one whatever its report says. An agent there needs [no identity](identities.md#where-nothing-is-real) |

The settings are read when the program starts.

## Four ways to install

**With a program**, such as a build server, with an access key that has the role `operator`:

```sh
curl --fail-with-body -H "Authorization: Bearer $KEY" -H 'content-type: application/gzip' \
  --data-binary @refund-1.2.0.release.tar.gz https://tools.example.com/agents/api/v1/areas/finance/releases
```

It answers 201 for a new release, and 200 when exactly this release was there, so it can be sent again after a failure. When the object store has [lost its file](restore.md#the-object-store-is-another-one), that brings it back.

**With the folder.** Copy the file into the folder of the area. The program looks every five seconds and takes a file whose name ends in `.tar.gz` once it has not changed between two looks. A file that is still being copied waits, also when the copy hangs: only a file that cannot be unpacked and did not change for two minutes is refused. The files stay where they are, and the program only needs to read them. A name that begins with a dot is left alone, so a copy can use one until it is whole. What is refused stands in the list of problems of the area (`release.refused`), once for each file.

**From Studio**, when the Runtime is [connected with it](connect-studio.md) and `studio.orders` has `releases`. The list of the organisation's releases comes by itself; an operator installs one of them. The file is checked like every other, so Studio alone brings nothing in: a key of the settings has to have signed it. A release that was **taken back in Studio** is retired here within seconds: no new run takes it, and its open runs go on. The list of problems says so (`release.taken_back`) when it was the active one. An operator can activate it again all the same, with a reason, because what runs in an area is decided there. When its key is [revoked](#when-a-key-is-revoked) as well, it stays revoked, and nobody can activate it.

**With a person**, in the console.

## When a release is refused

`error.reason` has a word for programs, beside the sentence for people. The nine reasons of the signature are in [release.md](release.md#why-a-release-is-refused). These come on top:

| `reason` | Status | What it means |
| --- | --- | --- |
| `package_invalid` | 400 | Signed, and it cannot run here all the same. The Runtime checks every package [again](checks.md), because the check on the machine of its builder could be missing or old. `fields` names the files with their lines. A package that nobody can check [in time](#how-long-the-check-may-take) is refused with it too |
| `version_taken` | 409 | This version is installed with other files. A version never changes: give the new one a new number |
| `code_not_allowed` | 409, also when it is activated | It has [scripts](scripts.md), and no code runs in this area: the settings do not turn the part `sealed_box` on or name no service for it, or no administrator has [allowed it](sealed-box.md#allow-it-in-an-area). The message says which. A file in the folder is tried again each minute |
| `missing_connections` | 409, when it is activated | The area has no connection of a name in `connections.yaml`, or has it as another `kind`. The message says which |
| `missing_models` | 409, when it is activated | The settings of the area name no model for a role that an agent uses |
| `missing_labels` | 409, when it is activated | An agent asks for models with a label (`model_labels` in its file), and the first model of its role lacks it in this area. The message says which, and `missingLabels` of its page and of the installation too. [Models](models.md#labels) says where a label is written |
| `missing_tools` | 409, when it is activated | An agent has tools, and a model of its role calls none, [as its maker says](models.md#a-model-that-calls-no-tools). The message says which, and `missingTools` of its page and of the installation too. A good test of that model here counts more, and without the part `models` of the area nobody looks. Send `isConfirmed: true` to activate it all the same |
| `missing_features` | 409, when it is activated | It uses a [part of the Runtime](runtime.md#new-parts-of-an-area) that is switched off in this area. The message says which, and `missingFeatures` of its page and of the installation too |
| `packages_later` | 409, when it is activated | It uses a [package](other-packages.md) that has no fitting release here yet. Send `isConfirmed: true` to activate it all the same |
| `missing_packages` | 409, when it is activated | A package that it uses is here and does not give what it expects. `missingPackages` says what does not fit |
| `breaks_others` | 409, when it is activated | Active packages use this one, and the new release does not give them what they expect. `fields` names each of them |
| `used_by_others` | 409, when it is retired | Active packages use this release and would get none then. Send `isConfirmed: true` to retire it all the same |
| `tests_not_passed` | 409, when it is activated | [Its tests](#its-tests) are no proof here and now. `fields` has a line `tests.<reason>` for each reason |
| `another_is_active` | 409, when it is activated | Somebody else was faster. The message says which release is active |
| `release_revoked` | 409 | Nobody trusts its key any more |
| `release_unusable` | 409 | Its file in the object store is gone or damaged |
| `comparison_too_large` | 409, when it is compared | What is different between two releases took [too long](#how-long-the-check-may-take) or too much memory |
| `in_use` | 409, when it is deleted | It is active, another package uses it, it has open runs, or the record has runs of it |
| `reason_unusable` | 400 | The reason is empty or has more than 1,000 characters |

Of a release that is refused, nothing is kept except the refusal: its digest, its size and the reason, and its name and version when a trusted key has signed it.

Connections and models are asked when a release is **activated**, so it can be installed first and its connections set up after. A role of a model that only stands in for another one (`reserve`) may be missing: the answer names it in `missingReserves`. This also holds for a step back to an old release whose reserve model is gone: it works, and nothing answers when its first model is away.

**Who may not use a system yet** stops nobody from activating a release: the access is given to [agents and workflows](identities.md), and an administrator does that when the release is active. Until then each of their calls is refused, and a case goes the way that its workflow has for a failure. So `missingAccess` names them, on the page of the release, in the answers of the API and in the command line. In an area with `forTests` it is empty.

**A ready connection without a working account** stops nobody either: no account is connected yet, it is over, or it lacks a right that this release needs. The settings of a connection can also leave out an action that the release takes, or lead to another system. The answer names it in `missingAccounts` with the page where an administrator gives the right, and so do the command and the page of the release ([ready connections](ready-connections.md#what-is-missing-before-the-first-run)). The steps that need it fail until then, and the operators have an entry.

**What its emails want to say, and whom it asks outside,** stops nobody either. `missingAsks` names the [kinds of values and the domains](outside-answers.md#allow-it) that the area does not allow yet, and says when the part `flows` is off. Until an administrator allows them, an email says only that something waits, and people of the area are asked. `designs` has the [designs for emails](mail-designs.md) that it names and that are not in the Runtime.

### How long the check may take

A package comes from somebody else, and it could be made so that a check of it never ends, or by mistake have become so. So the Runtime checks each package in a process of its own, one after the other, beside its work. The process gets the file and nothing else, no setting and no secret. It is ended after 30 seconds, when it has more than 1 GB of memory, or when the machine or the container has [no memory left](sizing.md#a-package-or-a-document-that-needs-much-memory) for it. The release is refused then, or the try of a draft, and the message says why: "The check of this package was ended, because it took more than 30 seconds or too much memory." When only the container is too small, it says "This Runtime has too little memory for the check of this package, which may be right." The runs, the inbox and the health check go on meanwhile.

The check of the example `refund` takes 0.3 seconds. A package at the limits of the [format](package-format.md), with 1,874 files and 19.5 MB, takes 13 seconds and 700 MB. The Runtime remembers the answers for the last 100 files, so the same file is not checked again until the program starts anew.

What a release does that another one does not is found out in such a process too, because both packages are read for it. It may take twice as much: a minute and 1.5 GB of memory. When that is not enough, the page of the release says so, and `nexgile-agents diff` compares the two files on another machine. The example takes 0.3 seconds, and the largest packages that pass the check take 7 to 13: a file that is the same in both is read once. Whatever passes the check can be compared.

To run a package, the Runtime also has to read its files: when it arrives, when it becomes active, for each look at its tests, and after a start of the program. It reads the same file once for all areas, as long as one of them uses it. A package of more than 512 KB is read in a process of its own too, with the same limits, so the largest one takes the Runtime itself 0.1 seconds, and everybody else goes on with their work. When such a process ends before it is done, the Runtime reads the package itself: then nobody else gets an answer for 0.25 seconds for each million characters. Who has signed the release is asked each time, before anything is read.

Measured with 1,874 files, 13 MB and 735 tests: the release arrives in 16 seconds, and in a second area in 0.02. It becomes active in 0.04. The longest wait of somebody else was 0.09 seconds.

## When an agent is gone

A new version may give an agent another name or leave it out, and somebody may retire a package. Settings of the area can still name that agent. None of them fails then, so the operators read it on the page [Problems](console.md#problems), one entry for each setting, as soon as the release changes:

| Code | What does not hold any more |
| --- | --- |
| `budget.agent_gone` | A [budget](budgets.md) for this agent or this package stops nobody. **The agent that has taken over the work runs without this limit** |
| `alert.agent_gone` | An [alert](alerts.md) about this agent or this package never comes |
| `quality.agent_gone` | Nobody [judges](quality.md) the work of this agent |
| `channel.agent_gone` | The agent answers nobody in this [chat program](channels.md) |
| `public.agent_gone` | An agent that is [open to people without an account](public-agents.md) gives its visitors no answer |
| `a2a.agent_gone` | [Agents of other platforms](other-agents.md) ask for an agent or a workflow that is offered to them, and find nothing |

`alert.subject_gone` says the same of an alert about a connection or a budget that is not there any more.

**It is said before, too.** The dialogs **Activate** and **Retire it** list what stands still then: schedules, addresses for events, limits, alerts, the judging, chat programs, agents for visitors and what agents of other platforms ask for. They name only what this release changes, not what stands still already. They keep nobody from it. A program reads the same at `GET …/releases/<id>/stands-still?by=activate` (or `by=retire`), with at most 100 of them and the number of all.

The entry goes away by itself when the setting names an agent that is there, or when a release has the agent again. A package of which there has never been an active release is no problem: somebody may write the settings before the first release comes. For a workflow that is gone, see [schedules](schedules.md) and [addresses for events](event-addresses.md).

## A case that waits for months

A case goes on with the release that it began with, whatever is active in the meantime. When it waits for a day, an event, an answer or a yes for a whole year, look after these things. Most of them only hold the case up when nobody does, and it goes on when somebody has:

| What can end or change meanwhile | What to do | Who hears of it |
| --- | --- | --- |
| Its workflow | Give it a `deadline` that is longer than the wait: [when it is over](package-format.md), the run ends | |
| Its release | Nothing. Nobody can delete a release as long as a run of it is open: 409 `in_use` | |
| The last day of its agents and workflows, which is at most a year away | Somebody gives a later one. Else the case pauses, and goes on when there is one ([identities](identities.md)) | The operators, 14 days before (`identity.ends_soon`) |
| The people who have to answer | Ask a role and not one person. Whoever gets the role later finds the question in the inbox | The operators by email, when [too few are here](approvals.md) who can answer |
| The name of a connection | Keep the old name beside the new one in the settings, with the same address, until no run needs it. A new version of the package takes the new name | The operators (`release.lacks`) |
| The key that encrypts | Keep the old one behind the new one until [`keys renew`](change-secrets.md) says that nothing needs it | |
| The access key of the program that tells the event, which ends after a year at the latest | Give the program a new one | The operators, 14 days before (`key.ends_soon`) |

Another name of the model needs nothing: the case takes the one that the settings have when its agent works. A test lets four such cases wait for a year and does each of these things in between (`apps/agent-runtime/src/__tests__/a-year.integration.ts`).

## Its tests

Every release carries the [report of its tests](test-report.md). When somebody activates it, the Runtime works the decision out again from the runs in the report, and refuses the release when they do not allow it, when a file was changed after the tests, when the tests ran with other models than this area has now, when they are older than 90 days, or when the last day of an exception is over. [All reasons](test-report.md#is-this-report-a-proof-here-and-now) have a word and a sentence. Installing asks only that there is a report.

- **Stepping back is easier.** A release that was active in this area before is activated again although its tests are too old by now or its exception has ended. The answer says so in `warnings`, and the event `release.activated` has the words in `tests`. Every other reason holds for it too: with another model it is another agent.
- **The active release goes on.** When its tests get too old, its exception ends, or somebody gives the area another model, nothing stops. The Runtime looks once an hour, and the list of problems says so once for each reason (`release.tests`). A person lets the tests run again, and the entry goes away by itself ([which do](problems.md)).
- **The reserve model** answers only for a release whose report has a [passed part with exactly this model](test-report.md#a-reserve-model).
- An area with `forTests` asks none of this, except for the reserve model.

When the tests of a version that is installed here are too old, let them run again, [sign the same files again](#sign-the-same-files-again) with the new report, and install that file. It needs no new version.

Two things the Runtime cannot see: a case that was added after the release was made, and a new model that the vendor gives out under the old name. The second is why tests count for 90 days only.

## Sign the same files again

The files of a version never change, and its signature can. Install a release with the same files and another signature, in any of the four ways. It takes the place of the one that is there when it was signed later, or when nobody trusts the key of the old one any more. The release keeps its id, its place as the active one, its state and its runs, and the record has the event `release.signed_again`. An earlier file that comes once more, for example from the watched folder after a start of the program, changes nothing.

A release of Studio is [signed again there](studio-releases.md#sign-the-same-files-again). A connected Runtime hears of it, and the page **Releases** of the Console offers it under **New in Studio**. In the answer of `GET /studio/releases` such a release has `isSignedAgain: true`.

There are two reasons to do it. One is a report of new tests. The other is a new key. In this order, no run stops:

1. Write the new key into `releases.keys`, and leave the old one as it is. Start each program of the Runtime again. On [the page **Studio**](connect-studio.md#the-page-studio), two people do the same without a start. A program that does not know the new key yet cannot open what is signed with it.
2. Sign each release that is active, that has open runs, or that you may step back to, with the new key, and install these files. `GET /releases` shows the `signer` of each one.
3. Write `state: revoked` to the old key, and start the programs again. One that was trusted on the page is taken back there. What nobody has signed with the new key stops now, as the next section says.

## When a key is revoked

Write `state: revoked` to the key, or take it out of the settings, and start the program again. A key of [the page **Studio**](connect-studio.md#the-page-studio) is taken back there, and every running program hears of it within a few seconds. Before any run goes on, it compares every installed release with the keys:

- A release with no trusted key left takes no new runs from this moment, also when it is the active one. The list of problems says so (`release.revoked`) with the number of its open runs, and the record has the event. The entry goes away when the key is trusted again.
- **Its open runs stop** before their next step, and an operator decides. All operators of the area get an email at once. The program sets one [stop](stops.md) of the release, so there is one decision for all of its runs: take the stop away (`DELETE /stops/<stop>` with a reason) and they go on to their end with the release that they began with, or end them with a stop of the form `end`, `{ "covers": "release", "id": "<release>", "form": "end", "reason": "…" }`. To end only some, cancel these first. What a run has done can be [taken back](gateway.md#taking-an-action-back) meanwhile.
- **A run that had failed before** is not open, so it asks nobody. When an operator lets its step [try again](console.md#trying-a-failed-step-again), it is an open one again and stops in the same way, unless an operator has let the runs of this release go on since the key was revoked. When the last word was to end them, or the stop ended by itself with the last open run, an operator decides again.
- With several signatures, one trusted key is enough.
- **[The same files, signed with another key](#sign-the-same-files-again),** bring the release back with everything that belongs to it, and the program takes its stop away. So a stolen key costs one more signature, and not a new version.
- A key that is trusted again brings its releases back (`release.trusted_again`), and their runs go on. Each is what it was before: one that was retired is a retired one. A stop that a person has set stays.
- A key whose `validUntil` is over takes nothing back.

Pages and records of old runs stay readable: the names of their steps come from the release that was installed, whose files are held to its digest.

## When the time of a key ends

14 days before the `validUntil` of a key, the operators read it on the page [Problems](console.md#problems) (`release.key_ends_soon`), with the packages that nobody else signs: those with an active release, whose newest version no other trusted key has signed that is valid for longer. When the time is over, the same entry says so and is new again. Until then nobody would notice, because everything that is installed goes on, and the next version is refused with `key_expired` on the day on which somebody needs it.

The entry goes away by itself when one of these is done:

- The next version of each package is signed with another key, or [the same files again](#sign-the-same-files-again). That key has to stand in the settings of the Runtime first.
- The key has a later `validUntil` in the settings, or none, and the program was started again.
- The key is revoked, or taken out of the settings. Then [its releases stop](#when-a-key-is-revoked).

A key that signs nothing in use any more ends without a word.

## Routes

Below `/api/v1/areas/<area>`, described in [runtime-openapi.json](runtime-openapi.json):

| Route | Who | Answers |
| --- | --- | --- |
| `GET /releases` | every role | The releases, the newest first, each with `isActive` and `openRuns`, and `space`: how many there are and how many bytes they take. An active one has in `before` the release that it replaced. `package` narrows it, `only=active` too, and `before` takes `next` of the page before |
| `GET /releases/<release>` | every role | One release, with the connections and models that the area does not have for it now, and `tests`: what its report says, and the reasons why it is no proof here |
| `GET /releases/<release>/report` | every role | `{ markdown }`: the test report in the words of a person who was not there |
| `GET /releases/<release>/changes` | `builder`, `operator`, `auditor`, `administrator` | What it does that the active release of its package does not, or that the one `from` does not: `changes` as [changes.md](changes.md) describes them, at most 300, with what lets it do more first, and `total` for each risk. For the active one it compares with the release that it replaced. The words of a source of the business map are left out |
| `GET /studio/releases` | every role | `connection`: how the Runtime is known in Studio and when it answered last, or null. `releases`: those that Studio has, each with its `state` there and with the same one of this area (`installed`) |
| `POST /studio/releases/<digest>/install` | `operator` | Fetches it from Studio and installs it; answers like `POST /releases`. 503 with `studio_away`: the file did not arrive. 409 with `taken_back`: it was taken back |
| `POST /releases` | `operator` | `{ release, missingConnections, missingModels, missingReserves, missingAccess, missingAsks, missingLabels?, missingFeatures?, missingAccounts? }` |
| `POST /releases/<release>/activate` | `operator` | Takes `{ reason, instead? }`, answers `{ release, before, missingReserves, missingAccess, missingAsks, missingAccounts?, warnings }` |
| `POST /releases/<release>/retire` | `operator` | Takes `{ reason }`, answers `{ release, openRuns }` |
| `POST /releases/<release>/delete` | `operator` | Takes `{ reason }`, answers 204 |

## For developers

`StoredReleases` in `packages/agent-runtime/src/releases` does all of this. Whatever changes a release takes `lockReleases` first, so there is one after the other in each area; a start holds only the rows of the release that it takes. `any-order.integration.ts` does all of this in random order and holds it against `plain-releases.ts`, which says what this page says. A run opens its package with `open(areaId, digest)`, which checks the archive against its digests each time that a process reads it, keeps it, and waits while the database or the object store is away. The gateway and the pages take `load`, which answers null in place of an error for people. `releaseForNewRun` of the store says which release a new run takes, and holds it until the transaction ends.
