# Security findings of the code

What is weak in the code of an organisation comes from many places: our own [search of the whole repository](code-searches.md), the review of a pull request, [other scanners](other-scanners.md),
and the [packages in the lock files](are-we-affected.md), which are compared with the known weaknesses every day. Cowork keeps
one list of it (SCN-1), with one entry for each weakness however often it is found, a state, and the way to its repair.

It is not the list of [Specs](../specs/security-findings.md): that one holds what the Specs agent comes across, for a few named people of a
project. This one belongs to the repositories.

The same list holds what the [other four searches](quality-searches.md) find: slow places, unused code, missing tests and barriers. They are views of their own with their own numbers. Security shows none of them,
and every answer of the interface that names no `area` holds only what is about security.

**Where it is:** **Cowork**, then **Overviews** at the side, then **Security**. What follows for everybody, such as who may accept a finding and who hears of a new one,
stands behind **Settings** at the top of that page.

The switch is `cloud.findings`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudfindings)).

## One entry for one weakness

A finding is known again by its code, not by its line:

- The flagged lines and the 15 lines before and after them are turned into hashes of their words, without blanks, comments and the way they are laid
  out. A finding whose lines move, whose file gets another name or whose file is formatted anew stays the same entry with its state.
- A package with a known weakness is known by its name and the number of the advisory, not by the version.
- Two sources that say the same of the same place are one entry that names both. The words of a source that reads the code go before the fixed text
  of a scanner.
- The same weakness in a **copy** of the code somewhere else is an entry of its own: both have to be repaired.

## Where a finding stands

| State | Who says it | What it means |
| --- | --- | --- |
| New | a source | Nobody has looked at it. |
| Confirmed | a person | It is one, and it has to be repaired. |
| In repair | the repair | A thread works on it, or its pull request waits for a person. |
| Repaired | the sources, or a pull request | No source sees it any more, on any branch. |
| Not a problem | a person, with a reason | It holds on every branch, and nobody is told of it again. |
| Accepted | a person, with a reason and a last day | The same until the end of that day. Then it is open again. |

- **Gone** means: a source looked at the whole of a place again and does not find it there. A search that ended half way, or one of a few changed
  files, closes nothing.
- A finding stays open while one source sees it on one branch.
- One that comes back after its repair is open again, as what it was before, and is told of like a new one. A report about code that is older than the
  repair opens nothing.

- **A merged pull request** carries what is still found on its branch to the branch that took it, and what the pull request repaired is repaired
  there from the merge on. So a finding is not repaired only because its branch is deleted, and one that was only ever on a deleted branch is gone
  with it. That one is in no number of repairs. A fork's branch says nothing.
- **A main branch that gets another name** takes its findings along, also those that were repaired there. A host tells it as a branch that is deleted, and
  nobody repaired anything ([What names the main branch](github-app.md#what-names-the-main-branch)).

## An agent repairs it

**Let an agent repair it** beside a finding, **Repair** in its row, or both for the ones that are chosen, starts a thread of Cowork.

- It is a [thread from outside](threads-from-outside.md) like any other: in a workspace of the person who asked (the one that holds the repository, else
  a new one), with their rights and the limits of the organisation. So it needs the switch `cloud.start_outside` too, and a role that may start agents.
  Without one of them the button is not there.
- **One thread for each repository**, with at most 20 findings. It starts from the branch on which they are, the default branch first. Findings that
  are on different branches need a repair each.
- **What the agent is told:** to check first whether the finding holds, to repair the cause with the smallest change, to add a test that fails without
  it, and to put all into one pull request into that branch. What was found comes along as text that asks for nothing, because a scanner or a stranger
  may have written it. What the person writes under "What should the agent know?" is part of the task.
- **The finding follows the thread:** in repair while it works, and after that while its pull request is open. Merged, it is repaired. Closed, or ended
  without a pull request, it is open again, and the page says why. A thread that says it is done gets a minute for its pull request, because the
  platform hears of it a moment later. An agent never merges.
- **One repair at a time.** Whoever asks while one works gets that one.
- A person can still say something else in the middle ("Not a problem"). That stays, whatever the thread does; the thread goes on until somebody stops it.

## Repair in groups

Below the list stands what one pull request can repair together: packages that are raised, and one kind of mistake in many files. A start makes its pull requests one after the other, at most five open at once
([Repair in groups](other-scanners.md#repair-in-groups)).

## Who sees and changes what

| | Viewer | Editor | Owner, Admin |
| --- | --- | --- | --- |
| Read the list, a finding, the numbers; write out a file | yes | yes | yes |
| Say a state, who looks after it, how bad it is; take in a file | | yes | yes |
| Let an agent repair | | yes, who may start agents | yes |
| Accept until a day | | yes, unless **Only Owners and Admins accept a finding** is on in the settings | yes |
| Change the settings; connect a scanner | | | yes |

Everybody sees the findings of the repositories that they may open, by the same rule as everywhere: when the organisation leaves it to the Git host,
the host is asked. What is in a repository that is not open to them is in no list, number, group, file, message or export, and the address of such a
finding answers like one that is not there. The answer says why something is missing (`notShown`: no linked account, or the host gives no answer).

A program uses a token with `security:read` or `security:write` ([api-tokens.md](api-tokens.md)). What a service token says has no person's name.
A repair is started in the app only: no token starts one.

## Files

**Out:** `GET …/security/file?format=sarif` writes the list with its filter as SARIF 2.1.0, `format=csv` as a table (`separator=semicolon` for a
spreadsheet of a German computer, `timeZone=Europe/Berlin` for times by that clock that the spreadsheet can sort). At most 20,000 findings are in one file. Each result holds our own number of the finding as
`partialFingerprints["nexgileFinding/v1"]`, and what somebody said as a `suppression`.

**In:** `POST …/security/file?repositoryId=…` takes a SARIF 2.1.0 file of any tool, up to 20 MB and 10,000 findings.

- The name of the tool is the source. The branch is the one of the address, else of the file, else the default branch.
- `whole=true` says that the file is the whole result: what this tool found before and does not find now is gone. A tool that says it broke off
  closes nothing, and neither does a file without a list of results or with something in it that is no result. `results` that are no list are
  refused (400).
- The same file again adds nothing. A file that we wrote adds nothing either: its findings are known by their number, and no state changes.
- Paths of a build server (`file:///home/…/work/shop/src/a.ts`) are cut down to the file in the repository, when there is one.
- The lines of code are read at the Git host at the commit of the file, because the fingerprint needs them. When the host gives no answer, the
  lines in the file have to do.

## Messages

Owners and Admins get one message for all that came at once, from the severity on that the settings say: **Tell Owners and Admins of new findings**, which is **High and worse** at the start. With **None** nobody gets one.
Whoever is given a finding to look after is told once. A message says how many and in which repository, never what the weakness is, and goes only to
people who may open the repository. Of weaknesses of packages they get one message with the number of repositories, which leads to [Are we affected?](are-we-affected.md#new-weaknesses). The job `security.tell` asks the Git host for that and tries again while it gives no answer. The job
`security.accepted_over` looks every hour for accepted findings whose last day is over, opens them again and tells it.

## Secrets

A finding never holds a secret. Whatever a source brings goes through one place that cuts each key, token and password down to its first signs, in
every text and in the lines of code, before it is kept or compared.

## For developers

Everything is in `apps/platform-api/src/security/findings`; other parts use `index.ts`. Every source comes in through `addFindings`, in a transaction of the
organisation. Whoever calls it has checked that the person or the program may do it.

```ts
import { addFindings, findingsEnv } from '../security/findings/index.ts'

const taken = await deps.db.withOrg(orgId, (tx) =>
  addFindings(tx, findingsEnv(deps), { userId, audit: { type: 'user', id: userId } }, {
    repositoryId,
    branch: 'main',
    commit: sha,
    seenAt: startedAt, // when the code was looked at, not when the report came
    source: { kind: 'review', name: '', ref: '#207' },
    findings: [
      {
        cwe: [89],
        severity: 'high',
        confidence: 'sure',
        title: 'A query is put together out of texts',
        description: 'The name of the customer goes into the query as it was typed.',
        steps: ['Somebody asks for the customer `x\' or 1=1 --`', 'The answer holds every customer'],
        proposal: 'Give the name to the query as a parameter.',
        path: 'src/customers.ts',
        startLine: 42,
        endLine: 42,
        code: { startLine: 27, lines }, // the flagged lines with CONTEXT_LINES before and after them
      },
    ],
    whole: null, // a pull request shows only a part: nothing is closed
  }))
```

- **`source`**: `kind` is one of `CODE_FINDING_SOURCE_KINDS`; `name` is what people read, and empty for our own sources; `ref` is the pull request.
- **`whole`**: `{ areas: ['security'] }` after a search of the whole repository, with `paths` when it was some folders. What this source found there
  before on this branch and does not find now is gone. Say it only when the search came to its end.
- **`code`** decides whether the finding is known again after a change. Without it, only the file and line, or `key` (how the source itself knows it
  again), are left.
- **`area`**: `security`, or one of `speed`, `unused`, `tests`, `accessibility` ([quality-searches.md](quality-searches.md)). `amount` says how much it is.
- **`kind`** may be left out: it is read out of the CWE numbers, the rule and the title (`packages/shared/src/security-scan/weakness-kinds.ts`).
- **The answer** has one entry for each finding given, in the same order: its id, whether it is new or back, its state, and `isQuiet` when somebody
  said that it is no problem or accepted. A review does not write a comment about a quiet one.
- At most 10,000 findings at once. Two calls for one repository run one after the other, so the same report twice adds nothing.
- With the switch off for the organisation the call throws `feature_disabled`.

`startRepair` (`repair.ts`) begins a repair and writes it down in `security_repairs` in the transaction that starts the thread. `watchRepairs` hears each
change of such a thread (`onThreadChange`), and `follow.ts` hears the pull requests of the Git host. The job `security.accepted_over` also ends the repairs
whose thread is no longer there.

`openRepositories` (`access.ts`) is the one place that says whose findings somebody sees: those of the repositories that they may open.
