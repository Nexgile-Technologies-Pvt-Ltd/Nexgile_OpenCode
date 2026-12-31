# The code index on the platform

> Behind the switch `cloud.platform_code_index`, off by default.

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
| `too_large`, `low_disk`, `memory` | the machine has no room for the clone, the file or the graph |
| `not_available` | the runner makes no code graph, or `cloud.code_graph` is off |
| `index_failed` | anything else; the runner's log line `code_index.pack` says what |
