# New code against public code

An agent has read much open source code, and now and then it writes a passage of it down again. Whoever ships such a passage has to keep to its licence: some ask only that the
authors are named, others that the whole program becomes open. Before a thread opens a pull request, its new lines are compared with open source projects. What is like one of
them is named with its project and its licence, and the organisation says what happens then (SCN-7).

The switch is `cloud.public_code_check`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudpublic_code_check)). With the switch on, an owner or an admin
turns the check on for the organisation: **Cowork**, **Overviews**, **Searches**, then **All checks and the rules**, **Settings**, and **Compare new code with public code**.

## For the person who uses it

Open **Cowork**, **Overviews**, **Searches**. The card **Copied from public code?** shows the newest passage that was found: which pull request, how many lines of which file, under which
licence, and your rule for it. **All checks and the rules** leads to the page with everything. Where the organisation has none of the other searches, **Searches** opens that page at once.

### What happens with it

In **Settings** of that page, one rule stands for each kind of licence:

| Kind of licence | Examples | At first |
| --- | --- | --- |
| Licences that ask to be named | MIT, BSD, Apache | Name it in the pull request |
| Licences whose own code stays open | LGPL, MPL, EPL | Name it in the pull request |
| Licences that open the whole program | GPL, AGPL | Write it anew |
| Another licence, or none | a licence of its own, code without one | Name it in the pull request |

- **Do nothing**: it stands in the list of checks and nowhere else.
- **Name it in the pull request**: the description of the pull request gets a section with file, lines, project and licence. When the lines go away later, so does the section.
- **Write it anew**: the pull request is not opened. The thread reads which lines these are and which project they are like, writes them anew from what they have to do, and
  opens the pull request then. After three times on one branch it stops and says so, and a person decides.

A project with a choice of licences (`MIT OR GPL-2.0-only`) counts with the mildest of them; one that asks for several (`MIT AND GPL-2.0-only`) with the strictest. When the
same passage stands in several projects, the one with the mildest licence decides, because the code may be taken from there, and the others are named too.

**Projects that may be used** are named one on a line, as their registry calls them. Your own open projects belong there: your code is like itself.

### While nobody can compare

It is never said that nothing was found when nobody looked. Without a set and without an answer of the outside service the check is **Not checked**, and the pull request says so.
With **Wait while nobody can compare** the pull request is not opened as long as that is so. The runner asks for this choice ahead, at each push and every ten minutes, and keeps it on the
workspace's disk, so that it holds also when platform-api is away at that moment. Only a new workspace that never reached platform-api since the switch went on does not know it;
its pull request is looked at once it is there. When only a part could be compared, because there were too many new lines or one of two sources gave no answer, the check says
**Only a part was checked** and why.

### The list, and a file for the legal department

Each check stays in the list for three years: when, which branch and pull request, what was found, what it was compared with, and what the rule was at that moment. It can be
searched for a branch, a file, a project or a licence. **Save as a table** gives a file with one line for each passage, up to 10,000 checks. Who saved it is in the
[audit log](audit-log.md), and so is each change of the rules. A check goes with its repository, and it stays when its workspace is deleted.

Where the organisation lets the Git host decide who opens a repository, a person sees the checks of those repositories only, also in the numbers.

### What it does not find

Say this to whoever relies on it:

- **Short passages.** Below about eight lines many people write the same, and nothing is said.
- **What is not in the set.** Our own set holds the projects of its list and no others. An outside service knows many more.
- **Code that was translated** into another language, or that does the same in another way. Names, comments and formatting may differ; the structure may not.
- **A copy in which many lines were changed.** Of pieces with some lines changed about two thirds are found.
- **What is no code**: texts, pictures, configuration, tables of data, and files that a program wrote.

It gives no legal advice. It shows where to look.

## Who may do what

| | Viewer | Editor | Owner, Admin |
| --- | --- | --- | --- |
| See the checks and save them as a table | yes | yes | yes |
| Change the rules, the projects that may be used, and whether pull requests wait | no | no | yes |
| Enter or remove an outside service | no | no | yes, signed in just now |

A [token](api-tokens.md) with `security:read` reads the same (`GET …/public-code`, `…/public-code/checks`, `…/public-code/checks/file`). None changes the rules.

## What leaves the workspace

1. The runner reads what is new on the branch: the lines since it left the branch that it goes into, with what is not committed yet. What stood somewhere in the repository
   before is not new, also when it was moved.
2. It makes **fingerprints** of these lines: numbers of 53 bits from which nobody gets the code back. These go to platform-api, with the paths and the numbers of the lines.
   The code itself does not.
3. platform-api compares them with its own set. Nothing leaves the installation for that.
4. For each passage that was found, the runner sends its first two lines, so that the list can show them. Keys and passwords in them are blacked out first.

It uses no AI model and costs nothing. 1,000 new lines take a few seconds.

### An outside service

An owner or an admin can enter a service that is asked too. It has to speak the open SCANOSS interface (`POST <address>/scan/direct` with a WFP file) over HTTPS. One in the
company's own network is reached when whoever runs the server allows its addresses (`PLATFORM_ALLOW_PRIVATE_GIT_HOSTS`, [platform-api.md](platform-api.md)). The dialog says what
goes there and asks for a yes:

- for each file with new lines a number in place of its name, the ending of its name, its length, the MD5 of its new lines, and hashes of 30 letters each;
- the key of the service, if it needs one. It is kept with the organisation's own encryption key and never shown again. When the address changes, it has to be entered anew.

No code goes there, and no name of a file, a repository, an organisation or a person. But whoever has the same code can recognise it by the hashes: that is what they are for.

An answer is waited for 12 seconds at most. A service that is away or refuses the question never keeps a check from being made with our own set; the page and the check say what
was missing. What it answers is data: names and licences are cut and shown as text, and the rule for the licence decides, nothing that stands in the answer.

## For whoever runs the server: the set

The set of fingerprints is one file in the object storage, the same for all organisations. An installation has none until somebody makes one:

```sh
# on any machine with Bun and the internet; it fetches the projects from npm, PyPI, the Go proxy, Maven Central and crates.io
bun scripts/public-code/build-set.ts --out public-code.set

# from apps/platform-api, with the settings of the service; `-` reads the standard input
bun scripts/public-code-set.ts put public-code.set
bun scripts/public-code-set.ts show
bun scripts/public-code-set.ts remove
```

Each instance of platform-api uses the new set within five minutes. The set that was there before goes on being used while the storage does not answer. A file that is cut off or
changed is refused by its SHA-256, and the page says that the set could not be read.

**The list** is `scripts/public-code/projects.txt`: `<registry>:<name>[@<version>] [<licence>]`, one on a line. Give another one with `--list`. Add what your people work with, and
what must never be copied. The licence is what the registry says, else what the text of the `LICENSE` file is; a licence written behind the name wins over both. A project that
could not be fetched is named at the end, and the command ends with 1.

**Only published packages are read**; nothing of them is installed or run. Their tests, the libraries that they carry with them and files that a program wrote are left out
(`--tests` takes the tests in). A passage that stands in more than six projects is no sign of a copy and is left out too.

**How large it may be.** Each instance keeps the set in its memory: about 17 bytes for a fingerprint. The list of this repository gives 177 projects, 25,406 files and 57 MB. The
limit is 512 MB.

**Why a set of our own.** On 31 December 2026 no set of fingerprints with licences was found that may be downloaded and used without paying and without sending something away.
There are services that are asked, which is why one can be entered.

## How well it finds

`bun scripts/public-code/measure.ts --list scripts/public-code/projects.txt` takes 100 pieces of these projects, puts each between code of our own, changes it, and looks whether it
is found; then 200 pieces of our own code, none of which may be called copied. On 31 December 2026, with 177 projects, three different draws:

| | Found of 100 |
| --- | --- |
| Word for word | 96 to 100 |
| Other names | 96 to 100 |
| Other formatting | 95 to 100 |
| Other names and other formatting | 95 to 100 |
| Some lines changed | 63 to 67 |
| Our own pieces called copied, of 200 | 0 |

How it works: the code is cut into words of its language; names, numbers and texts are all the same; comments and formatting are gone. Each 20 words in a row give a number, and of
12 numbers in a row the smallest one is kept (winnowing). A copy is a chain of such numbers in the same order as in one file of the set, over 90 words and 6 lines at least, of
which 60% are there. Languages: JavaScript, TypeScript, Vue, Svelte, Java, Groovy, Kotlin, Scala, Go, Rust, C, C++, Objective-C, C#, Swift, Dart, PHP, CSS, Python, Ruby, Shell, Perl, R,
Elixir, Julia, SQL, Lua, Haskell and Elm. A file with another ending is not compared.

## Where it stands in the way

- **A command of a session** that opens a pull request (`gh pr create`, `glab mr create`, `az repos pr create`, a call to the API of the Git host, a tool of a source), or that pushes
  to a branch with an open one, waits for the check. Where the rule is **Write it anew**, it does not run and the thread reads why. This holds for all ways in which a session may
  work, also for one that asks a person before each step: nobody is asked about something that does not happen. The folder is compared, with what is not committed, and then what
  the Git server has of the branch when that is another commit: lines that were written anew and not pushed are still in the pull request.
- **Create PR** in the app makes the same check first.
- **A pull request that is there** is looked at again with each new commit. One that was opened in a way that the check does not see is found then: it gets its section, the thread
  is told, and it is not [merged by itself](working-in-a-workspace.md) while lines have to be written anew.
- A pull request that a person opens at the Git host, without a thread, is not looked at. Neither is a commit of somebody else that did not come into the workspace.

It is the same wherever runners run (Docker, Fly.io, Azure, AWS, Google Cloud, Kubernetes, [own machines](own-machines.md)): the check is a part of the runner and asks platform-api only.
The desktop app has no such check.

## For developers

- Fingerprints, comparison and licences: `packages/shared/src/public-code/`. They are used by the runner, by platform-api and by the scripts, so a change of how a fingerprint is made
  needs a new `PRINTS_VERSION` and a new set; platform-api refuses a set of another version.
- The runner: `apps/cloud-runner/src/public-code/`. The gate for tools is `packages/shared/src/agent/core/pull-request-gate.ts`; pull requests of threads are followed in
  `packages/server-core/src/threads/pr-watcher.ts`.
- platform-api: `apps/platform-api/src/security/public-code/`, with the tables `public_code_settings` and `public_code_checks` ([database.md](database.md)). The same question is one
  check: it is found again by the hash of what was asked, under which settings and which set.
- The pages: `apps/web/src/cloud/public-code/`.
- Tests: `bun run test:platform public-code`, `bun test ./apps/cloud-runner/src/public-code ./packages/shared/src/public-code ./apps/web/src/cloud/public-code`, and in the browser
  `bun run test:e2e:web -- cowork-public-code`. The outside service of the tests (`apps/platform-api/test/fakes/fake-public-code-service.ts`) refuses whatever does not keep to the format.
- Limits: [limits.md](limits.md).
