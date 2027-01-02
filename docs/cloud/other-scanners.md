# Findings of other scanners, and their repair in groups

A company often has a scanner already, and a list with 2,000 entries that nobody works on. Cowork reads that list, puts it beside its own
[security findings](security-findings.md), and lets agents repair what goes together (SCN-3).

The switch is `cloud.findings`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudfindings)). To start repairs, `cloud.start_outside` has to be on too.

## Connect a scanner

An Owner or an Admin opens **Cowork**, **Overviews**, **Security**, then **Scanners**, and presses **Connect a scanner**.

| Scanner | What it asks for | What is read |
| --- | --- | --- |
| GitHub | nothing: the repositories are connected already | alerts about code, secrets and packages, as far as the app may read them |
| GitLab | nothing: the token of the connection reads it (`read_api`; to write states back `api`) | the vulnerability report of each project (GitLab Ultimate) |
| SonarQube | the address of your server, or the key of your organisation in the cloud; a token | weaknesses, and the places that a person should look at (hotspots) |
| Snyk | the region, the ID of the organisation there; a token | issues of packages and of code |
| Another scanner | the name of an artifact at GitHub Actions, or of a job at GitLab CI | the SARIF 2.1.0 files in the newest result on the default branch |

A server of your own must be reachable from the internet over `https`. The key is tried before it is kept, is kept encrypted, and is never shown again.

Any other pipeline sends its file itself: `POST /api/v1/orgs/:orgId/security/file` with a token that has `security:write`
([Files](security-findings.md#files)).

**Projects.** Each scanner has its own projects. At GitHub, GitLab and in a pipeline they are the repositories. A project of SonarQube or Snyk belongs to a repository by its address or its name. Where
that does not say it, it stands under **Without a repository** and is not read until somebody chooses one. Each project can be turned off.

## What the list shows

- An entry of a scanner is a finding like any other, with the number that it has there and a link to it, under **At other scanners**. When two scanners, or a scanner and our own search, say the same of the same
  place, it is one finding with two entries.
- Each scanner is read every hour, and at once with **Read now**. The page says when it was read last.
- **When a scanner is away, refuses its key or asks to wait**, the list stays as it was read last, and the page says so. Half a reading changes nothing: the list changes only when the last page is there.
- **An entry that is not in the answer any more** is asked for by its name. Only when the scanner says that it is repaired, or knows it no more, it is closed here.
- When a scanner is removed, what it found stays in the list. Nothing changes at the scanner.

## States in both directions

With **Write states back**, what is said here is written there, and what is said there holds here. It is off until somebody turns it on. Whoever spoke last is right.

| Said here | GitHub | GitLab | SonarQube | Snyk |
| --- | --- | --- | --- | --- |
| Not a problem | dismissed: false positive (packages: inaccurate) | dismissed: false positive | false positive; a hotspot: safe | ignored: not vulnerable |
| Accepted | dismissed: won't fix (packages: tolerable risk) | dismissed: acceptable risk | accepted; a hotspot: acknowledged | ignored, until the day |
| Open again | open | detected | reopened; a hotspot: to review | the ignore is taken away |

- **A repair is never written.** The scanner sees it itself when it looks at the code again after the merge, and then the entry is closed here too.
- When the scanner does not take a state, the finding says why (**At other scanners**), and the state here stays. It is tried again when somebody says something about it or enters another key.
- What a pipeline leaves can only be read.
- An entry whose state is not switched to go back is never changed there.

## Repair in groups

Below the list stands what one start can repair:

- **Raise packages**: every package with a known weakness, in the smallest version that repairs all of its entries. The packages of one repository go into one pull request, up to 30. A step that may change how a
  package is used (the first number of its version) gets a pull request of its own, so that the others do not wait for it.
- **One rule**: the same mistake in many files, up to 30 files in a pull request.

**Start** asks from which severity on, and for how many pull requests at most. The worst come first. It shows each package with the version that is there, the one it goes to, how large the step is, and the files that name it.

What the [searches for speed, unused code, tests and barriers](quality-searches.md) found has groups of its own, in its own view: one kind of finding, in pull requests of at most five findings in at most five files.

Then the pull requests are made one after the other:

- At most five are open at once (Settings of the page: 1 to 20). The next one begins when one is merged or closed. This number holds for the organisation, not for each group.
- When three fail after one another, the others of that start do not begin: what keeps those from being done, such as an AI provider without credit, would keep the others from it too. Nothing is lost; start the group again.
- Each one is made by a thread of Cowork in a workspace of whoever started it, with their rights and the limits of the organisation, like [any other repair](security-findings.md#an-agent-repairs-it).
- The agent raises the package with the tool of its ecosystem and the registry that the repository is set up with, also a private one, reads what changed, repairs what breaks and runs the tests.
- **The pull request names the entries that it closes**, with their links. The platform adds this list itself, not the agent.
- **When an agent needs an answer**, its line says so (**The agent has a question**) and leads to its thread. The others go on.
- **When its workspace did not start again**, its line says that (**Its workspace did not start**). Open the thread and start the
  workspace: the agent goes on from there.
- **When tests fail**, the pull request stays a draft, says so, and stands on the page as **Tests fail: not finished**. It is never offered as finished.
- **A package that nobody can raise** stands under the groups with a sentence why: no version without the weakness is known.
- **Stop the rest** lets no further one begin. Those that are open stay.

An agent never merges. Two people who start the same group get the same one.

## Does the program get there?

Beside a finding stands whether the program reaches the weak place: said by the scanner, when it says so, or looked up in the [code graph](code-graph.md) of a workspace that runs. The code graph says
it for functions of your own code and for packages that the code loads by their name: exactly for npm, Go and Cargo, and only whether something loads them at all for Python, Ruby and NuGet. For Maven and Composer it says nothing.

This is a **hint**. Nothing is hidden, closed or put behind others because of it: a name that is made at run time, a file of settings or another program can reach what nobody saw.

## Who may do what

| | Viewer | Editor | Owner, Admin |
| --- | --- | --- | --- |
| See the scanners, their projects, the groups and the repairs | yes | yes | yes |
| Read a scanner now; start and stop a group | | yes | yes |
| Connect, change, pause or remove a scanner; place its projects | | | yes |

Everybody sees the projects and pull requests of the repositories that they may open, and numbers of those alone. A token with `security:read` reads all of it, one with `security:write` can have a scanner read. Scanners are
connected and groups are started by a person who is signed in, never by a token. Each change stands in the [audit log](audit-log.md) (`security.source_*`, `security.batch_*`), without a key.

## Limits

- 10 scanners in an organisation, 10,000 entries in one project of a scanner, 20 groups in repair at the same time, 100 pull requests in one group.
- SonarQube shows at most 10,000 rows of one search. A larger project says so.
- Files of a pipeline: 50 MB packed, 50 files, 20 MB each and 10,000 findings in all.
- A scanner that says "too many calls" is asked again when it says so, not before.

## For whoever runs the platform

- **GitHub**: the app needs the rights "Code scanning alerts", "Secret scanning alerts" and "Dependabot alerts" (read; write to give states back), and "Actions" (read) for the files of a pipeline. They are optional:
  what the app may not read is left out ([github-app.md](github-app.md)). Each organisation accepts new rights on GitHub.
- **Jobs**: `security.sources_due` looks every minute what is due, `security.source_read` reads one scanner, `security.source_write` writes states, `security.batch_next` begins the next pull request, `security.reach_due` asks the
  code graph every five minutes. Each may run twice, on two copies of the platform too. A reading that is broken off goes on where it stood.
- **Nothing to see at a scanner?** `security_sources.problem` and `security_source_projects.problem` hold the word that the page explains; the log has `security.source.*` with the status that the scanner answered, never a key or an answer.
- **Requests** to a server of a customer go through the same guard as every address that a person types: no private network, and no redirect to one.
- **What was tried**: everything was built from the public documents and the interface descriptions of the products, and tried against made-up services that refuse what the real ones refuse
  ([local-stack.md](local-stack.md#made-up-scanners)). No account at a real scanner was used so far.

## For developers

`apps/platform-api/src/security/sources` reads and writes the scanners; one file per scanner makes a `ScannerReader` (`scanner.ts`), and `read.ts` does the rest: pages, half readings, what is gone. `apps/platform-api/src/security/batches` has the groups
(`groups.ts`, without a database) and their pull requests (`run.ts`). SARIF files of five real tools are the test material of the reader
(`apps/platform-api/src/security/findings/__tests__/fixtures`, with their sources and licences).

A new scanner needs a file with a reader, a word in `FINDING_SOURCE_KINDS`, its place in `readers.ts`, and a made-up service in `infra/dev/fake-scanners.ts` that refuses what the real one refuses.
