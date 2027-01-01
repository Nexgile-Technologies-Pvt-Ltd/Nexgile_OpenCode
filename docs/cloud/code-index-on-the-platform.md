# The code index on the platform

> Behind the switch `cloud.platform_code_index`, off by default
> ([how the owner turns it on](../runbooks/kill-switches.md#cloudplatform_code_index)).

A runner keeps an index of each repository of its workspace ([code-index.md](code-index.md)) and a graph of who uses what
([code-graph.md](code-graph.md)). Both can be asked only while the workspace runs. This page is about their second home: two files for
each repository that the platform keeps and searches itself.

## The page: Settings, Git, Index of your code

Every member sees the card **Index of your code**: each repository that they may open with the commit that is searched now, how old and how
large the index is, and why one is missing.

| It says | What it means |
| --- | --- |
| a commit, an age and a size | the index is ready; the commit is a link to the Git host |
| **Waiting**, **Getting the code**, **Reading the code** and so on | it is being built; the card reads itself again every few seconds |
| **Failed: too large**, **Failed: no access** and so on | why it failed, what to do, and when it is tried again. The commit beside it is still searched |
| **Empty** | nothing was pushed to the repository yet; the first push builds its index |
| **No room in the plan** | the plan limits how many repositories are in the index |

Owners and admins tick one or more repositories and press:

- **Build now**: reads the newest commit at once. A repository that was not in the index is added.
- **Remove**: after a question the index is deleted, and pushes build no new one. To bring one back, choose **Not in the index** above the
  table, tick it and press **Build now**.
- **Change** at the foot of the card: every connected repository, or only those that somebody adds. With the second one the others lose
  their index at once.

## The two files

| File | Made of | Answers |
| --- | --- | --- |
| `index` | the index of the default branch at one commit (`packages/shared/src/codebase-index/portable`) | words, names, the text of a file |
| `graph` | the code graph of the same branch (`packages/code-graph/host/portable.cjs`) | who uses a function, a table or a program |

- **Same answers.** The search takes the scores apart and gives the last step to the code that searches in a workspace. The tests ask
  both the same questions: the order is the same down to the last hit.
- **Small pieces.** A question reads the few pieces of the index that it needs. Of 20,000 files 0.8 MB stay in memory.
- **No passwords.** What looks like a credential is replaced by other letters before the file leaves the runner. In a line of code it shows
  as `[REDACTED]`, as in a workspace. Nothing of a file that the agent may not see (`.nexgileignore`, files of secrets) is in either file.

## Who makes them

The runner makes both files when platform-api asks (`codebaseIndex:pack`), in processes of their own at low priority, and gives them
in pieces of up to 4 MB (`codebaseIndex:packRead`). It brings the repository to the commit that is asked for first, and opens it when the workspace opens it
on demand. While a file is written no job moves the files of the repository; searches go on. A file that nobody reads from for half an
hour is deleted. A runner that is started again begins anew.

| Answer | Why |
| --- | --- |
| `fetch_failed`, `auth_failed`, `not_found` | the Git host did not give the repository |
| `commit_not_found` | the commit is not on the default branch any more |
| `empty` | nothing was pushed to the repository yet |
| `too_large`, `low_disk`, `memory` | the machine has no room for the clone, the file or the graph |
| `not_available` | the runner makes no code graph, or `cloud.code_graph` is off |
| `index_failed` | anything else; the runner's log line `code_index.pack` says what |

## When they are made

A repository gets its files when it is connected, after each push to its default branch, and when somebody presses **Build now**.
platform-api hears of a push from the Git host's webhook (`code_index.hosted_pushes`) and asks a machine of its own for the files. Where a GitLab, Azure DevOps
or Bitbucket has no webhook to us, it looks for pushes every 15 minutes, as long as the index is kept. Another default branch counts as a push.

- **Only a hidden machine makes them.** An organisation has one hidden workspace of the kind `code_index` for each 200 repositories: nobody
  can open it, it has no secret and no AI connection, and it reaches the Git host and nothing else. It works on two repositories at a time.
  **The workspace of a person or of an agent is never asked**: what is made here answers everybody, so nobody may be able to change it on
  the way.
- **People come first.** The machine takes a place like every machine that runs. It starts only when nobody waits for one, and where the
  plan has several it leaves the last one free. It sleeps when there is nothing to do and keeps its clones, so the next push costs a fetch.
- **The size follows the code.** The machine is a `medium` one, or a smaller one where the plan has no other. When a file does not fit into its
  memory, it becomes a larger one by itself, up to `large`, as far as the plan has one, and that build is made again. It keeps the size: it costs something only
  while it works. A graph needs about 0.4 MB for each source file ([code-graph.md](code-graph.md#memory-and-time)), so a `medium` machine is enough for
  some 5,000 files and a `large` one for some 15,000. A repository that is too large for that too has its index, for words and names, and the page
  says that it has no graph.
- **The words first.** The file `index` is stored as soon as it is there, and `graph` after it. The files of the commit before stay until
  the new ones are complete, so a question never meets half an index.
- **Many pushes, one build.** Pushes that come while a build runs are answered by one more build of the newest commit.
- **Nothing depends on a process.** Each step stands in a row of the database. When platform-api or the machine goes away, another worker
  goes on a minute later from the same step, and nothing is stored twice. What the one before had on its way into the storage is dropped
  (`hosted-code-kills.integration.ts` kills three copies of the program at random places while pushes come).

When a build fails, the files of the commit before stay and are searched. It is tried again after 2 minutes, 10 minutes, 1 hour,
6 hours, and then each day. The errors of the table above stand on the page, and these of the platform's own:

| Error | Why |
| --- | --- |
| `kept_out` | a rule of the organisation keeps the repository on [machines of its own](own-machines.md), out of our cloud. An index that was there before the rule goes within a minute, with its files; without the rule it is made again |
| `machine_failed` | the machine could not start |
| `machine_lost` | the machine has said nothing for ten minutes |
| `runner_too_old` | the runner of the machine does not know the question; a newer image is needed |
| `not_stored` | the storage did not take the file |

For `auth_failed`, `not_found`, `too_large`, `empty`, `kept_out` and `runner_too_old` a second try soon would change nothing: the next push,
**Build now** or the next day tries again. Only after the first `auth_failed` or `not_found` it is tried once more after 2 minutes, because a Git
host needs a moment until it knows a repository that was just opened to us.

A new release may read code in another way. The files of before are still answered from; within a day after the release they are made
again.

## How questions are answered

platform-api answers itself (`apps/platform-api/src/code-index/hosted/search`), in threads beside its other work:

- **Near the question.** A copy of platform-api keeps the sealed files that are in use on its disk (`CODE_INDEX_DIR`), and of the open
  ones the few pieces that questions need in memory. When there is no room (`CODE_INDEX_DISK_MB`, `CODE_INDEX_MEMORY_MB`), the one that was
  asked longest ago goes, and is fetched again when somebody asks for it. The disk may be empty after each start.
- **Copies share the repositories.** With several copies of platform-api each repository belongs to one of them, by a rule that every
  copy works out for itself from the list of copies in the database (`code_index_copies`). A question goes to all copies that have a part of it at
  the same time, over the internal port, with a token that lives for a minute. A copy that goes away is left out at once when it does not
  answer, and its repositories are answered by the others: each one can fetch every file. A copy that comes takes its part, and no other
  repository moves.
- **Rights for each question.** Which repositories a person may open is asked anew: what is searched rests on an answer of the Git host of the
  last ten minutes, and every name, path and line that is said on one of the last minute.
- **It never waits for a build.** A repository that cannot be searched is named with the reason: `building`, `failed`, `off`, `loading`
  (its file is on the way from the storage: ask again in a moment) or `not_available`.
- **When the storage is away**, what lies on a disk is answered on, the rest is `not_available`, and nothing is deleted. A file whose bytes are not what
  was sealed is not opened: it is fetched again, and made again when the storage has no better one.

Who asks here:

| Who | What changes with the index |
| --- | --- |
| Programs and pages: `POST .../code-index/search` ([addresses](#addresses)) | it is new |
| The chat without a workspace in Cowork ([home.md](home.md#ask-about-your-code)) | it can read code at all: a question is answered with lines to click on, and no machine starts |
| The tab **Code** of the search in Specs ([search.md](../specs/search.md)) | an answer while the machine of the project's agent sleeps |
| The agent of a project, `search_code_all` ([code-index.md](code-index.md#searching-all-repositories)) | no waiting for a first reading. What is open in its machine is searched there, because the agent may have changed it |
| **Who uses this** in Specs ([code-graph.md](code-graph.md)) | an answer while the machine sleeps, and for more than the five repositories that it keeps open |
| Drafts of a design, and **Ask several models** | passages of the code where the workspace has none |

A project that has said something of its own about a repository (which folders count, which come first, the code page) is still answered by
its machine alone: the platform's index is the same for everybody. After a push the machine is asked first while it runs, because it reads the
push at once.

## Which repositories

An organisation has all its connected repositories, or only the ones that somebody adds (`scope`: `all` or `picked`). **Remove** takes a
repository out in both cases, and **Build now** puts it back. The plan can limit the number (`code_index.repositories.max`; no limit by
default): then the ones that somebody added come first, after them the ones that were connected first, and the others are shown as over
the limit.

A repository that is disconnected, removed or given to nobody loses its files within a minute. An organisation that is deleted loses all of
them together with everything else that it has, when the days are over in which an owner can bring it back.

## How they are kept

Each file is sealed with a key of its own (AES-256-GCM, in pieces of 64 KB, so that a question can open the pieces that it needs). The key
stands in the database, itself sealed with the key ring of the service. The storage holds only sealed bytes, and the row says which file
belongs to which commit: a file that no row names is deleted. The files do not count towards the storage of the organisation. They are
not in the backups of the workspaces: after a loss they are made again.

## Addresses

| Address | What | Scope of a token |
| --- | --- | --- |
| `GET /api/v1/orgs/{org}/code-index` | the list with states, and the settings (`query`, `state`, `cursor`, `limit`; `state=wanted` is every state but `off`) | `code_index:read` |
| `PATCH /api/v1/orgs/{org}/code-index` | `{"scope": "all"}` or `{"scope": "picked"}` | `code_index:write` |
| `GET /api/v1/orgs/{org}/code-index/repositories/{id}` | one repository | `code_index:read` |
| `POST /api/v1/orgs/{org}/code-index/repositories/{id}/build` | builds it now, and adds it when it was not in | `code_index:write` |
| `DELETE /api/v1/orgs/{org}/code-index/repositories/{id}` | takes it out and deletes its files | `code_index:write` |
| `POST /api/v1/orgs/{org}/code-index/search` | a question, in the body | `code_index:read` |

A question is one of three, each over all repositories or over those in `repositoryIds`:

```json
{ "of": "words", "query": "where do we send mails", "limit": 30 }
{ "of": "names", "query": "sendMail" }
{ "of": "callers", "query": "sendMail", "steps": 2, "tests": false }
```

`words` gives passages with their lines, `names` what is defined under a name or a part of one, `callers` who calls or uses what has exactly this
name (without `repositoryIds` in the first five repositories that define it). Every answer has the address of the line on the Git host, the
commit and the age of each index, how many repositories were searched, and which were not and why. At most 60 questions a minute.

- Every member reads; owners and administrators change (`git.installation.manage`). Each change is in the audit log.
- **Everybody sees only what they may read.** Where the organisation lets the Git host decide (Settings, Git), a repository that the
  person cannot open there is missing in the list, and its address answers 404, for owners too. A service token is nobody at the Git
  host, so it sees none of them.

## For whoever runs the service

- `hosted_code_builds_total` counts the builds by how they ended, `hosted_code_build_seconds` measures them, and
  `hosted_code_age_seconds` measures the time from the push to the file that can be searched.
- `hosted_code_searches_total` and `hosted_code_search_seconds` do the same for questions, by kind (`words`, `names`, `uses`, `file`).
- How fast it is: `apps/platform-api/test/load/code-index-load.ts` measures it, and `scripts/perf-report.ts` prints the table. On 31 December 2026, on
  4 cores with the settings as they are: words over 200 repositories of 400 files in 0.12 s (p95), and the first question to an index of 43 MB that
  lay in the storage only in 0.7 s (p95).
- The first index of many: two repositories at a time, so 200 small ones that are connected together are ready after about 8 minutes. In the running
  application a question over 202 repositories took 0.06 s (p95), the very first one 0.4 s.
- How old it gets: a push to a repository of 12,000 files was found after 125 to 135 seconds, of which up to 120 are the pause between two builds of one
  repository (`apps/web/e2e/code-index-age.e2e.ts`, with a machine in Docker). The first index of it took 10 seconds, its graph 75 more.
- An index holds 20,000 files, and more where the machine has the memory ([code-index.md](code-index.md)). Of a larger repository the page says how many were read, and each
  answer that only a part is in it (`isPartly`). One with 500,000 files was read in 13 seconds that way.
- The log lines `hosted_code.*` name ids, sizes, short commits and codes, never a name, a path or a word of the code.
