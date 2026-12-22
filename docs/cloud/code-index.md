# Code index

Status: SAG-07 (#397). The runner side is in `apps/cloud-runner/src/code-index.ts` and
`packages/server-core/src/services/code-index/`; the platform side in `apps/platform-api/src/code-index/`.

Each cloud workspace keeps a search index of the default branch of every repository it checks out, so that platform
features (today: agent drafts of a spec's design) and `#codebase` in a cloud session can quote the project's real code.

## What is indexed

- The default branch of each repository the workspace checks out (PLT-07's `workspace_repositories`), in a checkout of
  its own on the workspace volume (`<workspace root>/.index/<owner>__<repo>`, detached, hooks off). No session works
  in that folder, so what an agent or a person changes in their working copy is not in the index.
- The same files the desktop's `#codebase` indexes (`walkIndexableFiles`): text files, without the folders and files
  Git ignores, binaries, lock files and generated folders. At most 20,000 files a repository (breadth first; the status
  says "Only the first 20,000 files are indexed" past that). The rules that need only a path (the folders always
  skipped, the text formats, the generated files, 512 KB) are `@nexgile/shared/codebase-index/file-rules`; Specs' code
  coverage (BRN-2, [design-documents.md](../specs/design-documents.md#code-coverage)) counts a repository's files with
  them. The formats are one table, `FILE_TYPES` (`file-types.ts`): each with its extensions and names, its language, its
  group (source, page, data, build or document) and whether the index and the code graph read it. A test compares it
  with the code graph's own list. A new format is a row there.
- Every file has one answer (CIX-1, `classifyPath`): the index takes it, or it is left out for one reason
  ([what is left out](#what-is-left-out)).
- The index is lexical: words, identifiers split at camelCase and snake_case, and symbol names. Indexing never sends
  code anywhere, and no model is involved.

### What is left out

| reason | which files |
|---|---|
| `unknown_type` | a type not in the table, counted by extension (`.xyz`) |
| `dependency` | a folder of downloaded libraries (`node_modules`, `bower_components`, `Pods`, `.venv` …), counted by folder |
| `generated` | minified files, source maps and snapshots, and a build tool's folder (`.next`, `.turbo` …) |
| `binary` | pictures, fonts, archives, office files and other known binary types, and a file whose first bytes are not text |
| `lock_file` | a package manager's lock file |
| `too_large` | over 512 KB |
| `ignored` | named by a `.gitignore` or `.nexgileignore`, a tool's own folder or settings (`.git`, `.idea`, `.nexgile` …), ignore files and keys |
| `over_limit` | past the first 20,000 files |

The first reason that holds counts, in the order folder, name, type, size, so the numbers of a repository add up to its
files. Symbolic links and submodules are no files. The runner counts them from Git's own list of the commit after each
refresh, and the status has them as `leftOut`: `files`, and `groups` with a `reason`, a `label` (an extension or a
folder) and `files`, the most first, at most 40 rows; what does not fit is added up per reason (`label` null). Only
numbers, extensions and folder names leave the runner, never a file's path. `leftOut` is null until a runner that
counts has reported.

The index is kept in `<config folder>/code-index` on the workspace volume (RUN-04). It is deleted with the workspace.

## Freshness

- **A push to the default branch** reaches PLT-05's webhook route; platform-api enqueues one `code_index.refresh` job per
  workspace that checks the repository out (`code-index:<workspace>:<repository>:<commit>`, so a webhook delivered again
  adds nothing). A running workspace's runner fetches the branch, reads only the files changed since its index commit
  (`git diff`; more than 1,000 changed files, or a commit no longer in the history after a force push, reads them all),
  and answers its new status. A refresh usually finishes within seconds; a search waits at most 30 seconds for one,
  then answers from the index as it was (`stale`).
- **A stopped workspace is never woken** for its index. platform-api keeps the newest pushed commit as pending and
  counts the pushes; at its next start the runner moves every index to `origin/<default>` by itself, and the first
  status after that clears the pending commit.
- Pushes to other branches, tags and branch deletions change nothing.
- **Rebuild index** (`POST /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index/rebuild`, `{ repositoryId }`) reads
  every file of one repository again at the commit the index has. It needs the workspace's owner or an organisation
  owner or admin, a running workspace (`409 workspace_not_running` otherwise), at most 6 an hour per person, and is
  audited as `code_index.rebuild_requested`.

## Status

`GET /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index` answers, for anyone who can see the workspace, one entry per
repository: `state` (`unknown`, `idle`, `indexing`, `ready`, `error`), the file, chunk and symbol counts, `truncated`,
`leftOut` ([what is left out](#what-is-left-out)), the index `commit`, the `pendingCommit` and `pendingPushes` of a stopped workspace, `lastError` (a code and a fixed
sentence, never a path), `indexedAt` and `updatedAt`. While the workspace runs it asks the runner (5 seconds at most);
otherwise, or when the runner does not answer, it answers what it kept with `cached: true`. At most 60 a minute per
person.

The agent reads the same states for a project through the Specs MCP tool `get_code_index_status` (BRN-1.1,
[mcp.md](../specs/mcp.md#get_code_index_status)): one entry per repository connected to the project, `not_indexed` for
one the project's agent workspace does not check out yet, and `ready` when at least one is connected and every one is
indexed. Reverse engineering ([reverse-engineering.md](../specs/reverse-engineering.md)) reads it before it starts.

In the web app, **Settings > Workspaces** has a **Code index** button on each workspace that checks out a repository,
for everyone who sees the workspace there (specs agent workspaces included). Its dialog has one line per repository,
in a polite live region, read again every 10 seconds while something changes and every 30 seconds otherwise:

| status | line |
|---|---|
| a push while the workspace was stopped | Waiting for the workspace to start (2 pushes since) |
| `indexing` | Indexing… |
| `ready` | Ready, 12,345 files, at a1b2c3d, updated 3 minutes ago |
| `error` | The last update failed: the default branch could not be fetched (one fixed reason per error code) |
| `idle` / `unknown` | Waiting to be indexed / Not indexed yet: the workspace indexes it when it starts |

A failure beside a usable index adds "The previous index still answers.", and `truncated` adds "Only the first 20,000
files are indexed." Under the line, "412 files are not indexed:" lists what was left out by reason and extension or
folder, such as "300 .xyz (unknown type)": the six largest, then **Show more reasons** (CIX-1). The runner's own message is never shown. **Rebuild index** (per repository) is offered to the
workspace's owner and to organisation owners and admins while the workspace runs; a stopped workspace's dialog says to
start it first, and says that the lines are the last status the workspace reported.

## Who sees code

Search hits leave the runner only for the same organisation's features:

- **Agent jobs (SAG-01):** a design draft or refine on a spec project with connected repositories adds up to 5 hits (at
  most 6,000 characters) to the prompt, searched with the spec's name and the headings of its documents. The hits are
  sent to the organisation's model provider inside the prompt, labelled with repository, file and lines, as data. Every
  member who may run agent jobs on the project gets snippets from the repositories connected to it, whether or not
  they can open that repository on GitHub: the project's admin chose to connect it.
- **`#codebase` in a cloud session** reads the session's own working folder, as on the desktop.

Every hit's text passes `redactSecretsInText` on the runner and again in platform-api, so key-shaped values (cloud keys,
tokens, `password=` values) are masked before any prompt has them. When the workspace is asleep, the index is still
building, the runner does not answer or the switch below is off, a job goes on without snippets.

## Limits

| Limit | Value |
|---|---|
| Files a repository | 20,000 (the rest are not indexed; `truncated`) |
| Search query | 1 to 500 characters |
| Hits a search | 1 to 20 (5 by default); 1 to 20,000 characters (6,000 by default) |
| Snippets in an agent prompt | 5 hits, 6,000 characters |
| Changed files applied one by one | 1,000 (more: every file is read again) |
| Status reads | 60 a minute per person |
| Rebuilds | 6 an hour per person |

## Operations

- Kill switch: OPS-16's `specs.code_index` ([kill-switches.md](../runbooks/kill-switches.md#specscode_index)). While
  it is off no push enqueues a refresh, a queued refresh does nothing, Rebuild index answers 403 `feature_disabled`
  and searches answer nothing; runners keep their index.
- Runbook: [code-index.md](../runbooks/code-index.md). Alert `CodeIndexSearchesFailing`
  (`infra/observability/alerts/code-index.yaml`).
- Logs (platform-api): `code_index.refresh_requested`, `code_index.refresh_deferred`, `code_index.refresh_skipped`,
  `code_index.refresh_job` (`result`), `code_index.search` (`result`, `hits`, `duration_ms`), `code_index.status_cached`,
  `code_index.rebuild_requested`. They carry ids and a 12-character commit; never a path, a query, a branch or code.
- Metrics (platform-api): `code_index_refresh_jobs_total{result}`, `code_index_search_total{result}`,
  `code_index_search_seconds`. Runner: `runner_code_index_build_seconds`, `runner_code_index_files`,
  `runner_code_index_refresh_seconds`, `runner_code_index_errors_total{code}`.
- Stored: `workspace_repositories.index_commit`, `index_pending_commit`, `index_pending_pushes`, `index_status` and
  `index_updated_at` (migration `0047_code_index.sql`): operational, deleted with the workspace.
