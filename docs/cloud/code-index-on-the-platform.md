# The code index on the platform

> Behind the switch `cloud.platform_code_index`, off by default
> ([how the owner turns it on](../runbooks/kill-switches.md#cloudplatform_code_index)).

A runner keeps an index of each repository of its workspace ([code-index.md](code-index.md)) and a graph of who uses what
([code-graph.md](code-graph.md)). Both can be asked only while the workspace runs. This page is about their second home: two files for
each repository that the platform keeps and searches itself.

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
platform-api hears of a push from the Git host's webhook (`code_index.hosted_pushes`) and asks a machine of its own for the files:

- **Only a hidden machine makes them.** An organisation has one hidden workspace of the kind `code_index` for each 200 repositories: nobody
  can open it, it has no secret and no AI connection, and it reaches the Git host and nothing else. It works on two repositories at a time.
  **The workspace of a person or of an agent is never asked**: what is made here answers everybody, so nobody may be able to change it on
  the way.
- **People come first.** The machine takes a place like every machine that runs. It starts only when nobody waits for one, and where the
  plan has several it leaves the last one free. It sleeps when there is nothing to do and keeps its clones, so the next push costs a fetch.
- **The words first.** The file `index` is stored as soon as it is there, and `graph` after it. The files of the commit before stay until
  the new ones are complete, so a question never meets half an index.
- **Many pushes, one build.** Pushes that come while a build runs are answered by one more build of the newest commit.
- **Nothing depends on a process.** Each step stands in a row of the database. When platform-api or the machine goes away, another worker
  goes on a minute later from the same step, and nothing is stored twice.

When a build fails, the files of the commit before stay and are searched. It is tried again after 2 minutes, 10 minutes, 1 hour,
6 hours, and then each day. The errors of the table above stand on the page, and these of the platform's own:

| Error | Why |
| --- | --- |
| `kept_out` | a rule of the organisation keeps the repository on a machine of its own, out of our cloud |
| `machine_failed` | the machine could not start |
| `machine_lost` | the machine has said nothing for ten minutes |
| `runner_too_old` | the runner of the machine does not know the question; a newer image is needed |
| `not_stored` | the storage did not take the file |

For `auth_failed`, `not_found`, `too_large`, `empty`, `kept_out` and `runner_too_old` a second try soon would change nothing: the next push,
**Build now** or the next day tries again.

## Which repositories

An organisation has all its connected repositories, or only the ones that somebody adds (`scope`: `all` or `picked`). **Remove** takes a
repository out in both cases, and **Build now** puts it back. The plan can limit the number (`code_index.repositories.max`; no limit by
default): then the ones that somebody added come first, after them the ones that were connected first, and the others are shown as over
the limit.

A repository that is disconnected, removed or given to nobody loses its files within a minute, and an organisation that is deleted loses
all of them.

## How they are kept

Each file is sealed with a key of its own (AES-256-GCM, in pieces of 64 KB, so that a question can open the pieces that it needs). The key
stands in the database, itself sealed with the key ring of the service. The storage holds only sealed bytes, and the row says which file
belongs to which commit: a file that no row names is deleted. The files do not count towards the storage of the organisation. They are
not in the backups of the workspaces: after a loss they are made again.

## Addresses

| Address | What | Scope of a token |
| --- | --- | --- |
| `GET /api/v1/orgs/{org}/code-index` | the list with states, and the settings (`query`, `state`, `cursor`, `limit`) | `code_index:read` |
| `PATCH /api/v1/orgs/{org}/code-index` | `{"scope": "all"}` or `{"scope": "picked"}` | `code_index:write` |
| `GET /api/v1/orgs/{org}/code-index/repositories/{id}` | one repository | `code_index:read` |
| `POST /api/v1/orgs/{org}/code-index/repositories/{id}/build` | builds it now, and adds it when it was not in | `code_index:write` |
| `DELETE /api/v1/orgs/{org}/code-index/repositories/{id}` | takes it out and deletes its files | `code_index:write` |

- Every member reads; owners and administrators change (`git.installation.manage`). Each change is in the audit log.
- **Everybody sees only what they may read.** Where the organisation lets the Git host decide (Settings, Git), a repository that the
  person cannot open there is missing in the list, and its address answers 404, for owners too. A service token is nobody at the Git
  host, so it sees none of them.

## For whoever runs the service

- `hosted_code_builds_total` counts the builds by how they ended, `hosted_code_build_seconds` measures them, and
  `hosted_code_age_seconds` measures the time from the push to the file that can be searched.
- The log lines `hosted_code.*` name ids, sizes, short commits and codes, never a name, a path or a word of the code.
