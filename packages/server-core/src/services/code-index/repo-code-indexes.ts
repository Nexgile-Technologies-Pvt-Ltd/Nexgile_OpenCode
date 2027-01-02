/**
 * The hosted code index of a cloud workspace (SAG-07 steps 1 and 3): one `CodebaseIndex` per connected repository,
 * over a detached worktree of the repository's default branch that no session works in.
 *
 * - **Worktree.** Each root's `path` is a worktree of the clone at `mountPath` (`git worktree add --detach`), made
 *   when missing. Hooks are off for every command (`core.hooksPath=/dev/null`, `core.fsmonitor=false`).
 *   A repository that is opened on demand (RPO-5.1, `ownClone`) is indexed in its clone itself: nobody works in those
 *   files, and a second copy would only take the disk.
 * - **Jobs.** A job moves the worktree to a commit and brings the index in line. The commit is the default branch's
 *   head (`catchUp`, at start and after a sync: pushes made while the runner slept are applied at wake) or a pushed
 *   commit (`refresh`), which must be on the default branch once fetched (`git fetch origin <default>` only when it
 *   is not already there). Changed paths come from `git diff --name-only --no-renames -z <old> <new>`, so they never
 *   depend on a webhook's list: at most 1,000 → `applyChanges`, more (or an old commit that is gone or not an
 *   ancestor: a force push) → `refresh()` of the whole tree; `full` → `rebuild()` (every file read again). The first
 *   job of a process loads the persisted index and re-reads only files whose size or time changed. Then `save()`.
 * - **What was left out** (CIX-1). After a job that changed something, the commit's files (`git ls-tree -r -l -z`) are
 *   compared with the index and those it did not take are counted by reason (`CodebaseIndex.leftOut`): counts,
 *   extensions and folder names, never a path. A listing that fails leaves the counts out; the index stays ready.
 * - **Whose code it is** (CIX-5). Copied libraries and generated files are left out by the repository's own shape, its
 *   rule files and the project's folder choices (`CodeIndexRoot.codeRules`). Choices that changed are applied by the
 *   next job, without reading again what stays. `onContentRead` hands out what only the files' content said.
 * - **Room** (RPO-6). The indexes of a workspace share a part of its memory and disk (`room.ts`); at least 20,000 files of
 *   each repository are indexed. A repository with more starts with the folders its project chose
 *   (`CodeIndexRoot.areas`), and a run's folders are added while it works. Which folders people change is read from the
 *   clone's history, once a day, for what the project is proposed (`folder-changes.ts`).
 * - **Order.** One job per repository at a time; a newer job replaces a queued one (its callers get the newer one's
 *   answer). Jobs of different repositories share `concurrency` slots, run behind `shouldPause` (RUN-09: the
 *   workspace near its memory limit) and, with `lowPriority`, under `nice`.
 * - **Failures** keep the previous index and commit and set `lastError` to a code and a fixed sentence: never Git's
 *   message, which names files (OPS-07: no repository paths in stored errors).
 * - **Search** waits for the repository's running or queued job at most `searchWaitMs` (30 s), then answers from the
 *   index as it is with `stale: true`. Every hit's text passes `redactSecretsInText`: hits go into prompts.
 *   `searchHeld` (RPO-5.2) answers without a job and without waiting, for a repository that is not open too: from the
 *   index in memory, else from its kept copy, which stays when the repository is closed and its clone is removed.
 * - **`#codebase`** (RPO-6) searches the session's own folder; a folder of a repository with more files than that index
 *   takes is also searched here (`firstFolders`, `beside`), from what is there now, without waiting for a job. The
 *   session's index reads the files as this one does (`reading`, CIX-9).
 *
 * - **A release** (RPO-10, `CodeIndexRoot.pinned`) stays at its commit. Its first index begins with the kept copy of the
 *   default branch's (`startFrom`): only files that differ between the two commits are read.
 *
 * Every `git` argument is passed as an array, never through a shell; callers check requests first
 * (`checkCodeIndexRefreshRequest`), and the default branch is checked here before it reaches `git`.
 */
import { spawn } from 'node:child_process'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { constants, setPriority } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { CodebaseIndex, indexCacheFileName, searchKeptIndex, type CodebaseSearchHit, type CodeRules, type IndexAreas, type IndexBudget, type ContentReport, type LeftOut, type IndexStart, type TrackedFile, type WalkLimits } from '@nexgile/shared/codebase-index'
import type { Submodule } from '@nexgile/shared/codebase-index/git-pointers'
import {
  CODE_INDEX_LIMITS,
  type ApiCallsAnswer,
  type ApiCallsRequest,
  type CodeIndexErrorCode,
  type CodeIndexRefreshRequest,
  type CodeIndexRepoStatus,
  type CodeIndexSearchResult,
} from '@nexgile/shared/protocol'
import { endGroup } from '@nexgile/shared/utils/end-group'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { HostedFolderIndex } from '../chat-context/hosted-code.ts'
import { apiCallsIn, type ApiCallsOptions } from './api-calls.ts'
import { CHANGES_MAX_STDOUT_BYTES, changesLogArgs, foldersOfChanges, type FolderChanges } from './folder-changes.ts'
import { budgetOf, FIXED_BUDGET, type CodeIndexRoom } from './room.ts'

/** A connected repository's index (the runner's `codeIndexRootsOf`). */
export interface CodeIndexRoot {
  /** `owner/repo`. */
  repository: string
  /** The index worktree (`${NEXGILE_WORKSPACE_ROOT}/.index/<owner>__<repo>` on the runner). */
  path: string
  defaultBranch: string
  /** The repository's clone (RUN-03's checkout). */
  mountPath: string
  /** What the project says of the repository's folders (CIX-5). */
  codeRules?: CodeRules
  /** The folders that are indexed before the others: the project's choice, and those a run works on now. */
  areas?: IndexAreas
  /** `path` is the clone itself (`mountPath`): nobody works in its files, so a job may move them. */
  ownClone?: boolean
  /** RPO-11: the submodules of the checkout, for the status. */
  submodules?: readonly Submodule[]
  /** The clone failed, so there are no files. The next sync tries again. */
  failed?: boolean
  /** Why the clone, or its newest fetch, failed (`CloudRepositoryErrorCode`). */
  failedCode?: string
  /** The newest fetch of the clone failed: its default branch may not have what was pushed since. */
  behind?: boolean
  /** RPO-10: the commit to index instead of the default branch's head; the files of `path` are at it. */
  pinned?: string
  /** With `pinned`: the folder of the repository's own index, which this one starts from. */
  startFrom?: string
}

/** What the content of a commit's files said, for whoever counts them without reading them (CIX-5). */
export interface CodeIndexContentRead {
  commit: string
  report: ContentReport
  /** Some rows did not fit. */
  cut: boolean
  /** How often the files of each folder changed in the last year; only when that was counted now (once a day). */
  changes?: FolderChanges[]
}

export interface CodeIndexGitRun {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  /** stdout went past `maxStdoutBytes` and was cut. */
  cut: boolean
}

/** Runs `git` with these arguments (no shell). Tests wrap it to count processes. */
export type CodeIndexGit = (args: readonly string[], options: { timeoutMs: number; maxStdoutBytes?: number }) => Promise<CodeIndexGitRun>

export interface RepoCodeIndexesOptions {
  roots: () => CodeIndexRoot[]
  /** Where the persisted indexes live (on the workspace volume); null keeps them in memory. */
  cacheDir: string | null
  /** Replaces the spawned `git` (tests). */
  git?: CodeIndexGit
  /** Arguments put before every command, after the fixed ones: the runner's credential helper and transports. */
  gitConfigArgs?: () => string[]
  env?: () => NodeJS.ProcessEnv
  /** Run `git` under `nice -n 10`. */
  lowPriority?: boolean
  /** The file watcher stays on as a backstop (default true). */
  watch?: boolean
  limits?: Partial<WalkLimits>
  /** What the indexes may need together; null (and without this) is 20,000 files for each. */
  room?: () => CodeIndexRoom | null
  /** The machine has no memory left: an index stops where it is, and the repository's next job goes on. */
  mustStop?: () => boolean
  searchWaitMs?: number
  gitTimeoutMs?: number
  /** Jobs running at once across repositories (default 1). */
  concurrency?: number
  /** A job waits while this says so, re-checked every `pauseCheckMs`, at most `maxPauseMs`. */
  shouldPause?: () => boolean
  pauseCheckMs?: number
  maxPauseMs?: number
  now?: () => number
  log?: (event: string, fields: Record<string, unknown>, level?: 'info' | 'warn' | 'error') => void
  /** The worktree is at `commit` and the index follows it (after each job, also one that found nothing new). */
  onIndexed?: (root: CodeIndexRoot, commit: string) => void
  /** After each job that counted what was left out: what the files' content said, at most `contentRows` rows. */
  onContentRead?: (root: CodeIndexRoot, read: CodeIndexContentRead) => void
  contentRows?: number
  /** The `root` the status shows instead of the worktree's path. */
  displayRoot?: (root: CodeIndexRoot) => string
}

/** What `searchHeld` found, and how much of the repository its index holds. */
export interface HeldSearch {
  hits: CodebaseSearchHit[]
  files: number
  truncated: boolean
}

/** An index while no job of its repository runs: its kept copy, and the files as the copy has them. */
export interface StillIndex {
  copy: string
  root: string
  commit: string
  /** The files that it would hold with room for all. */
  total: number
  codeRules?: Pick<CodeRules, 'codePage' | 'plainFiles'>
}

export type CodeIndexJobMode = 'build' | 'incremental' | 'full' | 'rebuild' | 'none'

interface Job {
  /** null: the default branch's head (catch-up). */
  commit: string | null
  paths?: string[]
  full: boolean
  waiters: Array<(status: CodeIndexRepoStatus) => void>
}

interface Repo {
  name: string
  index: CodebaseIndex | null
  /** The worktree the index was made for (a root that moved gets a new index). */
  indexPath: string | null
  /** The commit the index answers from ('' before the first build). */
  commit: string
  /** The folder choices, code page and folders to begin with that the index follows (`rulesKey`). */
  rules: string
  queued: Job | null
  running: Job | null
  /** Somebody reads its files as they are (`still`), until this resolves: no job begins. */
  held: Promise<void> | null
  idleWaiters: Array<() => void>
  lastError?: CodeIndexRepoStatus['lastError']
  /** The files of `commit` the index did not take; undefined until counted, null when they could not be. */
  leftOut?: LeftOut | null
  /** When the changes of its folders were read last. */
  changesAt: number
  /** Order in which repositories with a queued job get a slot. */
  queuedAt: number
}

const DEFAULT_GIT_TIMEOUT_MS = 10 * 60 * 1000
const DEFAULT_CONTENT_ROWS = 5_000
/** What the folders' changes are worth another look after. */
const CHANGES_EVERY_MS = 24 * 60 * 60 * 1000
/** A repository is listed whole: its room says how many of its files are indexed. */
const HOSTED_LIMITS: Partial<WalkLimits> = { maxFiles: 500_000, maxDirs: 200_000 }
const NO_AREAS: IndexAreas = { first: [], open: [] }

const rulesKey = (root: CodeIndexRoot): string => JSON.stringify([root.codeRules?.choices ?? [], root.codeRules?.off === true, root.codeRules?.codePage ?? null, root.codeRules?.plainFiles === true, root.areas?.first ?? [], root.areas?.open ?? []])
const DIFF_MAX_STDOUT_BYTES = 8 * 1024 * 1024
/** A commit's file list: about 100 bytes a file, so some 600,000 files. */
const TREE_MAX_STDOUT_BYTES = 64 * 1024 * 1024
/** What Git takes for a branch, letters of every writing among them, minus anything that could read as an option or a range. */
const BRANCH_RE = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\.lock(?:\/|$))[^\s~^:?*[\\\p{Cc}]{1,255}(?<![./])$/u

/** The fixed sentence of each failure code (what `lastError.message` holds). */
/** How long the question who calls an API waits for a job of the repository; a longer one has the caller ask again. */
const API_CALLS_WAIT_MS = 5_000

export const CODE_INDEX_ERROR_MESSAGES: Record<CodeIndexErrorCode, string> = {
  unknown_repository: 'The repository is not connected to this workspace.',
  invalid_commit: 'The commit is not a full commit id.',
  invalid_argument: 'The request has a value out of range.',
  no_checkout: 'The repository is not checked out on the runner yet.',
  worktree_failed: 'The index checkout could not be made.',
  fetch_failed: 'The default branch could not be fetched.',
  commit_not_found: 'The commit is not on the default branch.',
  checkout_failed: 'The index checkout could not be moved to the commit.',
  index_failed: 'The index could not be built.',
}

/** Where an index starts, and whether its files are still at the commit they were compared at. */
interface IndexStartAt extends IndexStart {
  stands(): Promise<boolean>
}

class JobFailure extends Error {
  constructor(readonly code: CodeIndexErrorCode, readonly detail: string) {
    super(code)
  }
}

/** Git's last stderr line as a short code-like detail for logs (never stored): letters only, no names or paths. */
function gitDetail(run: CodeIndexGitRun): string {
  if (run.timedOut) return 'timeout'
  if (/No space left|ENOSPC|Disk quota/i.test(run.stderr)) return 'disk_full'
  if (/Authentication failed|could not read Username|terminal prompts disabled|returned error: 40[134]/i.test(run.stderr)) return 'auth_failed'
  if (/Could not resolve host|unable to access|Connection refused|timed out/i.test(run.stderr)) return 'unreachable'
  if (/unable to unlink|Permission denied/i.test(run.stderr)) return 'permission'
  if (/already exists/i.test(run.stderr)) return 'exists'
  return run.code === null ? 'spawn_failed' : `exit_${run.code}`
}

function shortCommit(commit: string): string {
  return commit.slice(0, 12)
}

/** The default `git`: spawned with an argument array (no shell), killed with its children at the timeout. */
export function spawnCodeIndexGit(options: { gitConfigArgs?: () => string[]; env?: () => NodeJS.ProcessEnv; lowPriority?: boolean } = {}): CodeIndexGit {
  return (args, { timeoutMs, maxStdoutBytes }) => new Promise(done => {
    const env = {
      ...(options.env?.() ?? process.env),
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      GIT_ASKPASS: '',
      SSH_ASKPASS: '',
      GIT_OPTIONAL_LOCKS: '0',
      LC_ALL: 'C',
    }
    const gitArgs = [
      '-c', 'core.hooksPath=/dev/null',
      '-c', 'core.fsmonitor=false',
      '-c', 'advice.detachedHead=false',
      '-c', 'core.quotePath=false',
      ...(options.gitConfigArgs?.() ?? []),
      ...args,
    ]
    // Windows has no `nice`: there the process is put back once it runs (MCH-11)
    const [command, argv] = options.lowPriority && process.platform !== 'win32' ? ['nice', ['-n', '10', 'git', ...gitArgs]] as const : [programOnPath('git'), gitArgs] as const
    let stdout = ''
    let stdoutBytes = 0
    // a path in another script can lie across two chunks: its bytes are decoded together
    const decoder = new StringDecoder('utf8')
    let stderr = ''
    let timedOut = false
    let cut = false
    const limit = maxStdoutBytes ?? 1024 * 1024
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command, argv as string[], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    } catch (error) {
      done({ code: null, stdout: '', stderr: error instanceof Error ? error.message : String(error), timedOut: false, cut: false })
      return
    }
    if (options.lowPriority && process.platform === 'win32' && child.pid) {
      try { setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* it has ended already */ }
    }
    const timer = setTimeout(() => {
      timedOut = true
      endGroup(child.pid)
    }, timeoutMs)
    child.stdout!.on('data', (chunk: Buffer) => {
      if (cut) return
      stdoutBytes += chunk.length
      if (stdoutBytes > limit) {
        cut = true
        return
      }
      stdout += decoder.write(chunk)
    })
    child.stderr!.setEncoding('utf8').on('data', (text: string) => {
      stderr = (stderr + text).slice(-8_192)
    })
    child.on('error', error => {
      clearTimeout(timer)
      done({ code: null, stdout, stderr: error.message, timedOut, cut })
    })
    child.on('close', code => {
      clearTimeout(timer)
      done({ code, stdout, stderr, timedOut, cut })
    })
  })
}

export class RepoCodeIndexes {
  private readonly repos = new Map<string, Repo>()
  private readonly git: CodeIndexGit
  private readonly now: () => number
  private readonly searchWaitMs: number
  private readonly gitTimeoutMs: number
  private readonly concurrency: number
  private active = 0
  private order = 0
  private disposed = false

  constructor(private readonly opts: RepoCodeIndexesOptions) {
    this.git = opts.git ?? spawnCodeIndexGit(opts)
    this.now = opts.now ?? Date.now
    this.searchWaitMs = opts.searchWaitMs ?? CODE_INDEX_LIMITS.searchWaitMs
    this.gitTimeoutMs = opts.gitTimeoutMs ?? DEFAULT_GIT_TIMEOUT_MS
    this.concurrency = Math.max(1, opts.concurrency ?? 1)
  }

  /** The connected repositories' names, as the input checks compare them. */
  repositories(): string[] {
    return this.opts.roots().map(r => r.repository)
  }

  /** The commit a repository's worktree was last brought to; '' before the first job of this process ended. */
  commitOf(repository: string): string {
    return this.repos.get(repository)?.commit ?? ''
  }

  /** Nobody ever pushed to it: its clone knows no branch at all. False as well where that cannot be said. */
  async hasNoCommit(repository: string): Promise<boolean> {
    const root = this.rootOf(repository)
    if (!root || !existsSync(join(root.mountPath, '.git'))) return false
    const run = await this.runGit(['-C', root.mountPath, 'for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes/origin', 'refs/heads'])
    return run.code === 0 && run.stdout.trim() === ''
  }

  /** One status per connected repository. */
  status(): CodeIndexRepoStatus[] {
    return this.opts.roots().map(root => this.statusOf(this.repo(root.repository), root))
  }

  /** Moves a repository's index to `commit` (checked by the caller); resolves with its status when that job ends. */
  refresh(request: CodeIndexRefreshRequest): Promise<CodeIndexRepoStatus> {
    return new Promise(resolve => this.enqueue(this.repo(request.repository), {
      commit: request.commit,
      ...(request.paths ? { paths: request.paths } : {}),
      full: request.full === true,
      waiters: [resolve],
    }))
  }

  /**
   * Moves every connected repository's index to its default branch's head (at start once the checkouts are ready,
   * and after each sync), and lets go of repositories no longer connected. Resolves when those jobs ended.
   */
  catchUp(): Promise<void> {
    const roots = this.opts.roots()
    const names = new Set(roots.map(r => r.repository))
    for (const [name, repo] of this.repos) {
      if (names.has(name) || repo.running || repo.queued) continue
      repo.index?.dispose()
      this.repos.delete(name)
    }
    return Promise.all(roots.map(root => new Promise<CodeIndexRepoStatus>(resolve => {
      this.enqueue(this.repo(root.repository), { commit: null, full: false, waiters: [resolve] })
    }))).then(() => undefined)
  }

  /** Lets go of a repository that is no longer connected, once its running job ended, so that nothing of it is written any more. */
  async forget(repository: string): Promise<void> {
    const repo = this.repos.get(repository)
    if (!repo || this.rootOf(repository)) return
    await this.waitStill(repo)
    await repo.index?.saved()
    repo.index?.dispose()
    this.repos.delete(repository)
  }

  /**
   * RPO-5.1: moves one repository's index to its default branch's head as it was fetched, building or loading it first;
   * resolves when that job ended.
   */
  open(repository: string): Promise<CodeIndexRepoStatus> {
    return new Promise(resolve => this.enqueue(this.repo(repository), { commit: null, full: false, waiters: [resolve] }))
  }

  /** RPO-5.1: lets go of one repository's index once its running job ended. Its file in `cacheDir` stays. */
  async close(repository: string): Promise<void> {
    const repo = this.repos.get(repository)
    if (!repo) return
    await this.waitStill(repo)
    // Written before this resolves, so that nothing writes the copy again once it is deleted (`dropCopy`)
    await repo.index?.saved()
    if (this.repos.get(repository) !== repo || repo.running || repo.queued) return
    repo.index?.dispose()
    this.repos.delete(repository)
  }

  async search(request: { repository: string; query: string; maxHits: number; maxChars: number }): Promise<CodeIndexSearchResult> {
    const repo = this.repo(request.repository)
    // A repository no job has touched yet (a search before the start's catch-up) gets one now.
    if (!repo.index && !repo.running && !repo.queued) this.enqueue(repo, { commit: null, full: false, waiters: [] })
    const settled = await this.waitIdle(repo, this.searchWaitMs)
    const index = repo.index
    const empty: CodeIndexSearchResult = { hits: [], otherFiles: [], terms: [], repository: repo.name, commit: repo.commit }
    if (!index) return { ...empty, stale: true }
    const result = await index.searchNow(request.query, { maxHits: request.maxHits, maxChars: request.maxChars })
    const stale = !settled || index.status().state !== 'ready'
    return {
      ...result,
      hits: result.hits.map(hit => ({ ...hit, text: redactSecretsInText(hit.text) })),
      repository: repo.name,
      commit: repo.commit,
      ...(stale ? { stale: true } : {}),
    }
  }

  /**
   * IMP-4: who calls an API, from the files of the repository's index (`api-calls.ts`). A repository that is not there yet
   * gets its job and answers `building`, and one whose clone failed `failed`. A job that moves the files meanwhile has them read once more, from its commit.
   */
  async apiCalls({ repository, ...asked }: ApiCallsRequest, options: ApiCallsOptions = {}): Promise<ApiCallsAnswer> {
    const repo = this.repo(repository)
    if (!repo.index && !repo.running && !repo.queued) this.enqueue(repo, { commit: null, full: false, waiters: [] })
    const root = this.rootOf(repository)
    for (let again = 0; ; again++) {
      const settled = await this.waitIdle(repo, API_CALLS_WAIT_MS)
      const { commit } = repo
      if (!root || !repo.index || commit === '') return root?.failed ? { state: 'failed', code: 'fetch_failed' } : { state: 'building' }
      const got = await apiCallsIn({ path: root.path, codeRules: root.codeRules, areas: root.areas?.first }, asked, this.now, options)
      if (repo.commit !== commit && again === 0) continue
      return { state: 'answered', commit, files: got.files, isCut: got.isCut, newer: !settled || repo.commit !== commit, calls: got.calls, more: got.more, readers: got.readers }
    }
  }

  /**
   * RPO-5.2: searches the index of `repository` as it is now, without a job and without waiting: the one in memory, else
   * the copy kept of an index over `path` (absent: the connected repository's). Each hit has the line that matched and
   * `excerpt` lines of text from the one before it, none where the files are not on the disk. Null without an index.
   */
  async searchHeld(at: { repository: string; path?: string }, query: string, limits: { maxHits: number; excerpt: number }): Promise<HeldSearch | null> {
    const path = at.path ?? this.rootOf(at.repository)?.path
    if (path === undefined) return null
    const repo = this.repos.get(at.repository)
    const live = repo?.index && repo.indexPath === path && repo.index.status().state === 'ready' ? repo.index : null
    const { fileCount: files, truncated } = live?.status() ?? { fileCount: 0, truncated: false }
    const found = live
      ? { ...(await live.searchNow(query, limits)), files, truncated }
      : this.opts.cacheDir ? await searchKeptIndex(this.opts.cacheDir, path, query, limits) : null
    return found && { files: found.files, truncated: found.truncated, hits: found.hits.map(hit => ({ ...hit, text: redactSecretsInText(hit.text) })) }
  }

  /**
   * WIS-1: `work` with the repository's index and files as they are now, once its jobs ended; none begins before it did. Null
   * without a finished index that is kept. One at a time for each repository.
   */
  async still<T>(repository: string, work: (at: StillIndex) => Promise<T>): Promise<T | null> {
    const repo = this.repo(repository)
    await this.waitStill(repo)
    let release!: () => void
    repo.held = new Promise(done => { release = done })
    try {
      await repo.index?.saved()
      const root = this.rootOf(repository)
      const status = repo.index?.status()
      const copy = root && this.opts.cacheDir ? join(this.opts.cacheDir, indexCacheFileName(root.path)) : null
      if (!root || !copy || !status || status.state !== 'ready' || !repo.commit || repo.indexPath !== root.path || !existsSync(copy)) return null
      const { codePage, plainFiles } = root.codeRules ?? {}
      return await work({
        copy,
        root: root.path,
        commit: repo.commit,
        total: this.statusOf(repo, root).fileTotal ?? status.fileCount,
        ...(codePage || plainFiles ? { codeRules: { ...(codePage ? { codePage } : {}), ...(plainFiles ? { plainFiles } : {}) } } : {}),
      })
    } finally {
      repo.held = null
      release()
      this.pump()
    }
  }

  /** RPO-5.2: the bytes of the copy kept of an index over `path`; null without one. */
  copyBytes(path: string): number | null {
    if (!this.opts.cacheDir) return null
    return statSync(join(this.opts.cacheDir, indexCacheFileName(path)), { throwIfNoEntry: false })?.size ?? null
  }

  /** RPO-5.2: deletes the copy kept of an index over `path`, once no index over it is in memory (`close`). */
  dropCopy(path: string): void {
    if (this.opts.cacheDir) rmSync(join(this.opts.cacheDir, indexCacheFileName(path)), { force: true })
  }

  /** For `#codebase` in a session (`chat-context/hosted-code.ts`): the folders its own index of `folder` starts with. */
  firstFolders(folder: string): string[] | null {
    const place = this.placeOf(folder)
    if (!place) return null
    const { first, open } = place.root.areas ?? NO_AREAS
    // A run's folders come before the project's: the session's index has no room beside the 20,000 files
    const folders = [...open, ...first].flatMap(area => (area.startsWith(place.prefix) ? [area.slice(place.prefix.length)] : []))
    return [...new Set(folders)].filter(Boolean)
  }

  /** For the same: how the session's index reads the files of `folder`. */
  reading(folder: string): Pick<CodeRules, 'codePage' | 'plainFiles'> | null {
    const place = this.placeOf(folder)
    if (!place) return null
    const { codePage, plainFiles }: Pick<CodeRules, 'codePage' | 'plainFiles'> = place.root.codeRules ?? {}
    return { ...(codePage ? { codePage } : {}), ...(plainFiles ? { plainFiles } : {}) }
  }

  /** For the same: this repository's index, with paths as `folder` has them; null while it is not ready. */
  beside(folder: string): HostedFolderIndex | null {
    const place = this.placeOf(folder)
    const index = place ? this.repos.get(place.root.repository)?.index : null
    if (!place || !index || index.status().state !== 'ready') return null
    const { root, prefix } = place
    const inFolder = (only: (path: string) => boolean) => (path: string) => path.startsWith(prefix) && only(path.slice(prefix.length))
    const here = <T extends { path: string }>(at: T): T => ({ ...at, path: at.path.slice(prefix.length) })
    const { fileCount, fileTotal } = this.statusOf(this.repo(root.repository), root)
    return {
      root: join(root.path, prefix),
      held: prefix === '' ? { files: fileCount, total: fileTotal, areas: [...(root.areas?.first ?? [])] } : null,
      search: async (query, { only, ...limits }) => {
        const found = await index.searchNow(query, { ...limits, only: inFolder(only) })
        return {
          ...found,
          hits: found.hits.map(hit => ({ ...here(hit), text: redactSecretsInText(hit.text), ...(hit.related ? { related: hit.related.filter(r => r.path.startsWith(prefix)).map(here) } : {}) })),
          otherFiles: found.otherFiles.map(path => path.slice(prefix.length)),
        }
      },
      symbols: (text, limit, only) => index.symbolsNow(text, limit, inFolder(only)).map(here),
    }
  }

  /**
   * The connected repository `folder` is in, by its clone or a worktree of it (a thread works in one of its own), and
   * the folder's path in it with a slash at its end, '' for the repository itself.
   */
  private placeOf(folder: string): { root: CodeIndexRoot; prefix: string } | null {
    const at = realPathOf(resolve(folder))
    const prefixIn = (top: string) => (at === top ? '' : `${relative(top, at).split(sep).join('/')}/`)
    let top: string | null = at
    while (top !== null && !existsSync(join(top, '.git'))) top = dirname(top) === top ? null : dirname(top)
    if (top === null) return null
    const gitdir = this.worktreeGitDir(top)
    for (const root of this.opts.roots()) {
      const clone = realPathOf(resolve(root.mountPath))
      if (top === clone || (gitdir !== null && isInside(realPathOf(gitdir), join(clone, '.git', 'worktrees')))) return { root, prefix: prefixIn(top) }
    }
    return null
  }

  /** Files the repository's index read since this process made it (tests: a restart re-reads only changed files). */
  filesRead(repository: string): number {
    return this.repos.get(repository)?.index?.filesRead ?? 0
  }

  /** Total indexed files across repositories (the runner's `runner_code_index_files`). */
  fileCount(): number {
    let n = 0
    for (const repo of this.repos.values()) n += repo.index?.status().fileCount ?? 0
    return n
  }

  /** Resolves once no job of the repository runs or waits (tests, shutdown). */
  async settled(repository?: string): Promise<void> {
    const repos = repository ? [this.repo(repository)] : [...this.repos.values()]
    await Promise.all(repos.map(r => this.waitIdle(r, Number.POSITIVE_INFINITY)))
  }

  dispose(): void {
    this.disposed = true
    for (const repo of this.repos.values()) repo.index?.dispose()
  }

  // ---------------------------------------------------------------------------

  private repo(name: string): Repo {
    let repo = this.repos.get(name)
    if (!repo) {
      repo = { name, index: null, indexPath: null, commit: '', rules: '', queued: null, running: null, held: null, idleWaiters: [], changesAt: 0, queuedAt: 0 }
      this.repos.set(name, repo)
    }
    return repo
  }

  private rootOf(name: string): CodeIndexRoot | undefined {
    return this.opts.roots().find(r => r.repository === name)
  }

  private statusOf(repo: Repo, root: CodeIndexRoot | undefined = this.rootOf(repo.name)): CodeIndexRepoStatus {
    const shownRoot = root ? (this.opts.displayRoot?.(root) ?? root.path) : ''
    const base = repo.index?.status()
    const busy = repo.running !== null || repo.queued !== null
    let state = base?.state ?? 'idle'
    // Not built yet: a job on its way reads as indexing, a failed one as an error
    if (state === 'idle') state = busy ? 'indexing' : repo.lastError ? 'error' : 'idle'
    // Built, and what was left out is still counted: of which commit it is stands at the end of the job. A page that read "ready" here asked no more, and showed no commit
    if (state === 'ready' && !repo.commit && busy) state = 'indexing'
    const pending = repo.queued?.commit ?? undefined
    // Counted from Git's list where it was, which knows the files that are too large as well
    const counted = repo.leftOut?.groups.filter(g => g.reason === 'over_limit').reduce((n, g) => n + g.files, 0)
    const overLimit = base ? (counted ?? base.fileTotal - base.fileCount) : 0
    return {
      root: shownRoot,
      state,
      fileCount: base?.fileCount ?? 0,
      chunkCount: base?.chunkCount ?? 0,
      symbolCount: base?.symbolCount ?? 0,
      truncated: base?.truncated ?? false,
      fileTotal: base ? base.fileCount + overLimit : 0,
      ...(state === 'indexing' && base?.progress ? { progress: base.progress } : {}),
      ...(root?.failedCode ? { checkoutError: root.failedCode } : {}),
      ...(base?.areas ? { areas: base.areas } : {}),
      watching: base?.watching ?? false,
      ...(base?.updatedAt ? { updatedAt: base.updatedAt } : {}),
      repository: repo.name,
      commit: repo.commit,
      ...(pending && pending !== repo.commit ? { pendingCommit: pending } : {}),
      ...(repo.lastError ? { lastError: { ...repo.lastError } } : {}),
      ...(root?.submodules?.length ? { submodules: root.submodules.map(s => ({ ...s })) } : {}),
      ...(repo.leftOut ? { leftOut: { ...repo.leftOut, groups: repo.leftOut.groups.map(g => ({ ...g })) } } : {}),
    }
  }

  private enqueue(repo: Repo, job: Job): void {
    if (this.disposed) {
      for (const done of job.waiters) done(this.statusOf(repo))
      return
    }
    const queued = repo.queued
    if (queued) {
      // The newer job replaces the queued one; both callers get its answer.
      repo.queued = {
        commit: job.commit,
        full: queued.full || job.full,
        ...(queued.paths && job.paths ? { paths: [...new Set([...queued.paths, ...job.paths])] } : {}),
        waiters: [...queued.waiters, ...job.waiters],
      }
    } else {
      repo.queued = job
      repo.queuedAt = ++this.order
    }
    this.pump()
  }

  private pump(): void {
    while (this.active < this.concurrency) {
      const next = [...this.repos.values()]
        .filter(r => r.queued && !r.running && !r.held)
        .sort((a, b) => a.queuedAt - b.queuedAt)[0]
      if (!next) return
      const job = next.queued!
      next.queued = null
      next.running = job
      this.active++
      void this.run(next, job).finally(() => {
        this.active--
        next.running = null
        const status = this.statusOf(next)
        for (const done of job.waiters) done(status)
        if (!next.queued) {
          const waiters = next.idleWaiters.splice(0)
          for (const wake of waiters) wake()
        }
        this.pump()
      })
    }
  }

  private waitIdle(repo: Repo, maxMs: number): Promise<boolean> {
    if (!repo.running && !repo.queued) return Promise.resolve(true)
    return new Promise(resolve => {
      let timer: ReturnType<typeof setTimeout> | null = null
      const wake = () => {
        if (timer) clearTimeout(timer)
        resolve(true)
      }
      repo.idleWaiters.push(wake)
      // Not unref'd: while a job waits on something that is no event loop handle (a test's gate), this timer may be the
      // only thing alive, and the Windows unit run stalled for 49 minutes in that test. It lasts at most the wait.
      if (Number.isFinite(maxMs)) {
        timer = setTimeout(() => {
          const i = repo.idleWaiters.indexOf(wake)
          if (i >= 0) repo.idleWaiters.splice(i, 1)
          resolve(false)
        }, maxMs)
      }
    })
  }

  /** Resolves when no job of the repository runs or waits, and nobody reads its files (`still`). */
  private async waitStill(repo: Repo): Promise<void> {
    while (repo.running || repo.queued || repo.held) {
      if (repo.held) await repo.held
      else await this.waitIdle(repo, Number.POSITIVE_INFINITY)
    }
  }

  private async pauseIfAsked(): Promise<void> {
    if (!this.opts.shouldPause) return
    const until = this.now() + (this.opts.maxPauseMs ?? 10 * 60 * 1000)
    while (this.opts.shouldPause() && this.now() < until && !this.disposed) {
      await new Promise(r => setTimeout(r, this.opts.pauseCheckMs ?? 5_000))
    }
  }

  private runGit(args: string[], maxStdoutBytes?: number): Promise<CodeIndexGitRun> {
    return this.git(args, { timeoutMs: this.gitTimeoutMs, ...(maxStdoutBytes ? { maxStdoutBytes } : {}) })
  }

  /** `<commit>^{commit}` resolves in the clone. */
  private async hasCommit(root: CodeIndexRoot, commit: string): Promise<boolean> {
    return (await this.runGit(['-C', root.mountPath, 'cat-file', '-e', `${commit}^{commit}`])).code === 0
  }

  private async isAncestor(root: CodeIndexRoot, older: string, newer: string): Promise<boolean> {
    return (await this.runGit(['-C', root.mountPath, 'merge-base', '--is-ancestor', older, newer])).code === 0
  }

  private async run(repo: Repo, job: Job): Promise<void> {
    const started = this.now()
    let mode: CodeIndexJobMode = 'none'
    let target = repo.commit
    try {
      await this.pauseIfAsked()
      const root = this.rootOf(repo.name)
      if (!root) throw new JobFailure('unknown_repository', 'not_connected')
      if (!existsSync(join(root.mountPath, '.git'))) throw new JobFailure('no_checkout', 'no_clone')
      if (!BRANCH_RE.test(root.defaultBranch)) throw new JobFailure('fetch_failed', 'branch_name')
      const remoteRef = `refs/remotes/origin/${root.defaultBranch}`
      target = job.commit ?? root.pinned ?? await this.defaultHead(root, remoteRef)
      if (job.commit) await this.ensureOnDefault(root, job.commit, remoteRef)
      // An older commit than the index's (a push delivered late, a retried job): the index stays where it is while its
      // commit is still on the default branch, fetched first, so a force push that moved the branch back still wins
      if (
        job.commit && !job.full && repo.commit && repo.commit !== job.commit && repo.index && repo.indexPath === root.path
        && repo.index.status().state === 'ready'
        && await this.isAncestor(root, job.commit, repo.commit)
        && await this.stillOnDefault(root, repo.commit, remoteRef)
      ) {
        target = repo.commit
        this.opts.log?.('code_index.refresh', {
          repository: repo.name,
          commit: shortCommit(job.commit),
          mode,
          result: 'ok',
          reason: 'older_commit',
          indexed: shortCommit(repo.commit),
          seconds: Math.round((this.now() - started) / 100) / 10,
        })
        // Folder choices that came with the job still have to be applied where the index is
        if (repo.rules === rulesKey(root)) return
      }

      const created = await this.ensureWorktree(root, target)
      const head = await this.headOf(root)
      if (!head) throw new JobFailure('worktree_failed', 'no_head')
      let start: IndexStartAt | null = null
      if (!repo.index || repo.indexPath !== root.path) {
        repo.index?.dispose()
        start = job.full ? null : await this.startOf(root, target)
        repo.index = new CodebaseIndex(root.path, {
          ...(start ? { startFrom: start } : {}),
          cacheDir: this.opts.cacheDir,
          watch: this.opts.watch ?? true,
          tracked: true,
          limits: { ...HOSTED_LIMITS, ...this.opts.limits },
          budget: FIXED_BUDGET,
          ...(this.opts.mustStop ? { mustStop: this.opts.mustStop } : {}),
        })
        repo.indexPath = root.path
      }
      const index = repo.index
      const built = index.status().state === 'ready'
      const rules = rulesKey(root)
      const newRoom = index.setBudget(this.budgetFor(repo))
      const newRules = built && (repo.rules !== rules || newRoom || index.isCutShort)
      index.setCodeRules(root.codeRules ?? { choices: [] })
      index.setAreas(root.areas ?? NO_AREAS)

      // What changed between the indexed commit and the target (only needed once the index is built)
      const old = built ? (repo.commit || head) : head
      let changed: string[] | null = null
      if (built && old !== target && !job.full && !newRules) {
        changed = job.paths ?? await this.changedPaths(root, old, target)
      }
      // The first job of a process also puts back files a runner stopped during a checkout left half written (those of a
      // release are put there by whoever pinned it)
      if (!built) this.removeStaleLock(root)
      if (head !== target || (!built && !root.pinned)) await this.checkout(root, target, head)

      if (!built) {
        // Rebuild index on an index never built in this process: no persisted copy, every file read
        if (job.full && this.opts.cacheDir) rmSync(join(this.opts.cacheDir, indexCacheFileName(root.path)), { force: true })
        mode = job.full ? 'rebuild' : 'build'
        await index.ensureReady()
        // The files it began with were moved to another commit meanwhile: what they say is not known
        if (start && !(await start.stands())) await index.rebuild()
      } else if (job.full) {
        mode = 'rebuild'
        await index.rebuild()
      } else if (old === target && !newRules) {
        if (job.paths?.length) {
          mode = 'incremental'
          await index.applyChanges(job.paths)
        }
      } else if (changed) {
        mode = 'incremental'
        await index.applyChanges(changed)
      } else {
        mode = 'full'
        await index.refresh()
      }
      if (index.status().state !== 'ready') throw new JobFailure('index_failed', 'state_error')
      // A catch-up that found nothing new writes nothing (it runs after every sync)
      if (mode !== 'none') await index.save()
      if (mode !== 'none' || repo.leftOut === undefined) repo.leftOut = await this.countLeftOut(root, index, target)
      repo.commit = target
      repo.rules = rules
      // The clone's own head says nothing of a push that could not be fetched: the index is as good as that clone is
      if (!job.commit && root.behind) repo.lastError = { code: 'fetch_failed', message: CODE_INDEX_ERROR_MESSAGES.fetch_failed, at: this.now() }
      else delete repo.lastError
      try { this.opts.onIndexed?.(root, target) } catch { /* what follows the index never fails it */ }
      this.opts.log?.('code_index.refresh', {
        repository: repo.name,
        commit: shortCommit(target),
        mode,
        result: 'ok',
        files: index.status().fileCount,
        truncated: index.status().truncated,
        worktree: created ? 'created' : 'kept',
        seconds: Math.round((this.now() - started) / 100) / 10,
      })
    } catch (error) {
      const failure = error instanceof JobFailure
        ? error
        : new JobFailure('index_failed', error instanceof Error ? error.name : 'error')
      repo.lastError = { code: failure.code, message: CODE_INDEX_ERROR_MESSAGES[failure.code], at: this.now() }
      this.opts.log?.('code_index.refresh', {
        repository: repo.name,
        commit: target ? shortCommit(target) : null,
        mode,
        result: 'error',
        code: failure.code,
        detail: failure.detail,
        seconds: Math.round((this.now() - started) / 100) / 10,
      }, 'warn')
    }
  }

  private async defaultHead(root: CodeIndexRoot, remoteRef: string): Promise<string> {
    const run = await this.runGit(['-C', root.mountPath, 'rev-parse', '--verify', '--quiet', `${remoteRef}^{commit}`])
    const commit = run.stdout.trim()
    if (run.code !== 0 || !/^[0-9a-f]{40,64}$/.test(commit)) throw new JobFailure('commit_not_found', 'no_default_branch')
    return commit
  }

  /** The pushed commit must be on the default branch; fetched first when it is not there yet. */
  private async ensureOnDefault(root: CodeIndexRoot, commit: string, remoteRef: string): Promise<void> {
    if (await this.hasCommit(root, commit) && await this.isAncestor(root, commit, remoteRef)) return
    const fetch = await this.runGit(['-C', root.mountPath, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${root.defaultBranch}:${remoteRef}`])
    if (fetch.code !== 0) throw new JobFailure('fetch_failed', gitDetail(fetch))
    if (!(await this.hasCommit(root, commit)) || !(await this.isAncestor(root, commit, remoteRef))) {
      throw new JobFailure('commit_not_found', 'not_on_default')
    }
  }

  /** Whether `commit` is still on the default branch after fetching it (false after a force push that dropped it). */
  private async stillOnDefault(root: CodeIndexRoot, commit: string, remoteRef: string): Promise<boolean> {
    const fetch = await this.runGit(['-C', root.mountPath, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${root.defaultBranch}:${remoteRef}`])
    if (fetch.code !== 0) throw new JobFailure('fetch_failed', gitDetail(fetch))
    return this.isAncestor(root, commit, remoteRef)
  }

  /** What the first index of a release starts from; null for any other, and where that cannot be said. */
  private async startOf({ path, mountPath, startFrom }: CodeIndexRoot, target: string): Promise<IndexStartAt | null> {
    if (!startFrom || !this.opts.cacheDir || existsSync(join(this.opts.cacheDir, indexCacheFileName(path)))) return null
    const commit = await this.headOf({ path: startFrom })
    if (!commit) return null
    const diff = await this.runGit(['-C', mountPath, 'diff', '--name-only', '--no-renames', '-z', commit, target, '--'], DIFF_MAX_STDOUT_BYTES)
    if (diff.code !== 0 || diff.cut) return null
    const differ = new Set(diff.stdout.split('\u0000'))
    return { root: startFrom, isSame: rel => !differ.has(rel), stands: async () => (await this.headOf({ path: startFrom })) === commit }
  }

  private async headOf(root: Pick<CodeIndexRoot, 'path'>): Promise<string | null> {
    const run = await this.runGit(['-C', root.path, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
    const commit = run.stdout.trim()
    return run.code === 0 && /^[0-9a-f]{40,64}$/.test(commit) ? commit : null
  }

  /** The worktree at `root.path`, made at `commit` when missing or not a worktree of this clone. */
  private async ensureWorktree(root: CodeIndexRoot, commit: string): Promise<boolean> {
    const path = resolve(root.path)
    const clone = resolve(root.mountPath)
    if (root.ownClone && path === clone) {
      if (await this.headOf(root)) return false
      // A clone of a repository in which nothing was pushed yet stands on no commit: the first push is its first checkout
      const first = await this.runGit(['-C', path, 'checkout', '--detach', '--force', '--quiet', commit])
      if (first.code !== 0) throw new JobFailure('checkout_failed', gitDetail(first))
      return true
    }
    if (path === clone || isInside(path, clone) || isInside(clone, path)) throw new JobFailure('worktree_failed', 'overlaps_clone')
    if (this.isWorktreeOf(path, clone)) return false
    if (existsSync(path)) {
      let stat
      try {
        stat = lstatSync(path)
      } catch {
        throw new JobFailure('worktree_failed', 'stat')
      }
      // Only the runner writes here: an empty folder, or a worktree of an earlier clone (its `.git` file names a
      // folder that is gone), is made again; anything else is left alone.
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new JobFailure('worktree_failed', 'not_a_folder')
      if (readdirSync(path).length > 0 && !existsSync(join(path, '.git'))) throw new JobFailure('worktree_failed', 'not_a_worktree')
      rmSync(path, { recursive: true, force: true })
    }
    await this.runGit(['-C', clone, 'worktree', 'prune'])
    const add = await this.runGit(['-C', clone, 'worktree', 'add', '--detach', '--force', '--', path, commit])
    if (add.code !== 0) throw new JobFailure('worktree_failed', gitDetail(add))
    return true
  }

  /**
   * `<path>/.git` is a file naming a worktree folder of `<clone>/.git`. Git writes that folder's real path, so both are
   * compared as real paths: a workspace root reached through a link (macOS's `/var`, a mounted volume) would otherwise
   * never match, and every job would make the worktree again and read every file.
   */
  private isWorktreeOf(path: string, clone: string): boolean {
    const gitdir = this.worktreeGitDir(path)
    if (gitdir === null || !existsSync(gitdir)) return false
    return isInside(realPathOf(gitdir), realPathOf(join(clone, '.git', 'worktrees')))
  }

  private worktreeGitDir(path: string): string | null {
    try {
      const match = /^gitdir:\s*(.+)\s*$/m.exec(readFileSync(join(path, '.git'), 'utf8'))
      return match ? resolve(path, match[1]!.trim()) : null
    } catch {
      return null
    }
  }

  /**
   * The worktree's `index.lock` left by a runner stopped during a checkout. Only this process runs Git in the index
   * worktree, one job at a time, so a lock found before its first job is stale.
   */
  private removeStaleLock(root: CodeIndexRoot): void {
    const gitdir = root.ownClone ? join(root.path, '.git') : this.worktreeGitDir(root.path)
    if (gitdir) rmSync(join(gitdir, 'index.lock'), { force: true })
  }

  /** The paths changed from `old` to `target`, or null for a refresh of the whole tree. */
  private async changedPaths(root: CodeIndexRoot, old: string, target: string): Promise<string[] | null> {
    if (!(await this.hasCommit(root, old))) return null
    if (!(await this.isAncestor(root, old, target))) return null
    const diff = await this.runGit(['-C', root.mountPath, 'diff', '--name-only', '--no-renames', '-z', old, target, '--'], DIFF_MAX_STDOUT_BYTES)
    if (diff.code !== 0 || diff.cut) return null
    const paths = diff.stdout.split('\u0000').filter(Boolean)
    return paths.length > CODE_INDEX_LIMITS.maxPaths ? null : paths
  }

  /** What the index did not take of `commit`'s files; null when it could not be counted, which never fails the index. */
  private async countLeftOut(root: CodeIndexRoot, index: CodebaseIndex, commit: string): Promise<LeftOut | null> {
    try {
      const tracked = await this.trackedFiles(root, commit)
      if (!tracked) return null
      const leftOut = await index.leftOut(tracked)
      if (this.opts.onContentRead) {
        const changes = index.status().truncated ? await this.changesOf(root, commit) : null
        this.opts.onContentRead(root, { commit, ...index.contentReport(tracked, this.opts.contentRows ?? DEFAULT_CONTENT_ROWS), ...(changes ? { changes } : {}) })
      }
      return leftOut
    } catch {
      return null
    }
  }

  /** How often the files of each folder changed in the last year; null when that was read today, or cannot be. */
  private async changesOf(root: CodeIndexRoot, commit: string): Promise<FolderChanges[] | null> {
    const repo = this.repo(root.repository)
    if (repo.changesAt > 0 && this.now() - repo.changesAt < CHANGES_EVERY_MS) return null
    repo.changesAt = this.now()
    const run = await this.runGit(changesLogArgs(root.mountPath, commit), CHANGES_MAX_STDOUT_BYTES)
    // A list that was cut ends in the middle of a name, and has the newest changes
    if (run.code !== 0 && !run.cut) return null
    return foldersOfChanges(run.cut ? run.stdout.slice(0, run.stdout.lastIndexOf('\u0000') + 1) : run.stdout)
  }

  /** What the index of `repo` may need, beside those of the other connected repositories. */
  private budgetFor(repo: Repo): IndexBudget {
    const room = this.opts.room?.() ?? null
    if (!room) return FIXED_BUDGET
    const roots = this.opts.roots()
    const others = roots.filter(r => r.repository !== repo.name).map(r => {
      const index = this.repos.get(r.repository)?.index
      return index?.status().state === 'ready' ? index.memoryBytes : null
    })
    return budgetOf(room, roots.length, others, roots.filter(r => r.areas?.open.length).length)
  }

  /**
   * The files of a commit with their sizes, without submodules and symbolic links (no file of this repository is in
   * them); null when Git could not list them all.
   */
  private async trackedFiles(root: CodeIndexRoot, commit: string): Promise<TrackedFile[] | null> {
    const run = await this.runGit(['-C', root.mountPath, 'ls-tree', '-r', '-l', '-z', '--full-tree', commit], TREE_MAX_STDOUT_BYTES)
    if (run.code !== 0 || run.cut) return null
    const files: TrackedFile[] = []
    for (const line of run.stdout.split('\u0000')) {
      const entry = /^(\d{6}) blob [0-9a-f]+ +(\d+|-)\t([\s\S]+)$/.exec(line)
      if (entry && entry[1] !== '120000') files.push({ path: entry[3]!, size: entry[2] === '-' ? null : Number(entry[2]) })
    }
    return files
  }

  private async checkout(root: CodeIndexRoot, target: string, previous: string): Promise<void> {
    const run = await this.runGit(['-C', root.path, 'checkout', '--detach', '--force', '--quiet', target])
    if (run.code === 0) return
    // Put the files back where the index has them, so it keeps answering from the previous commit
    await this.runGit(['-C', root.path, 'checkout', '--detach', '--force', '--quiet', previous])
    throw new JobFailure('checkout_failed', gitDetail(run))
  }
}

function realPathOf(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
}
