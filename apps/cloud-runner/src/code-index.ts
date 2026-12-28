/**
 * The runner's hosted code index (SAG-07, #397; `@nexgile/server-core/services/code-index` does the work):
 *
 * - **Where.** One detached worktree per connected repository at `${NEXGILE_WORKSPACE_ROOT}/.index/<owner>__<repo>`,
 *   made from RUN-03's clone at the repository's `mountPath` (`git worktree add --detach`, hooks off). No session uses
 *   it as its working folder. The persisted indexes live in `<config>/code-index` on the same volume (RUN-04), so a
 *   restart re-reads only the files that changed while the runner slept.
 * - **When.** After each sync of the checkouts (the first one at start, then every 10 minutes and when the connected
 *   list changes) every repository moves to `origin/<default>`: pushes made while the runner slept are applied at
 *   wake without any call from platform-api. platform-api's `code-index` service refreshes it after each push to the
 *   default branch (`codebaseIndex:refresh`) and searches it for agent jobs (`codebaseIndex:search`).
 * - **Whose code** (CIX-5). Each repository's folder choices come with the connected list (`codeFolders`), and
 *   platform-api's switch `specs.code_rules` with the heartbeat; a change of either is applied by the next job, which a
 *   change starts. What only the files' content says is reported to platform-api (code-index-report.ts).
 * - **Which files** (CIX-9). Source files up to 4 MB, every other file up to 512 KB. The character set of a file is
 *   worked out from its bytes; the EBCDIC code page of a repository comes with the connected list (`codePage`). The
 *   switch `specs.code_files` comes with the heartbeat: while it is off, 512 KB is the limit of every file, and all are
 *   read as UTF-8.
 * - **How much** (RPO-6). The indexes may need a share of the workspace's memory, and 20,000 files of each repository are
 *   indexed whatever they need (`room.ts`). A larger repository starts with the folders its project chose, and with those
 *   a run works on now: both come with the connected list (`codeAreas`, `openAreas`). Which folders people change is
 *   reported once a day, for what the project is proposed. The switch `specs.code_areas` comes with the heartbeat: while
 *   it is off, the first 20,000 files are indexed, the ones nearest the root. `#codebase` in a session has an index of the
 *   session's own folder beside it: the same folders come first there, and what it has no room for is found in this one
 *   (`serveSessions`).
 * - **Releases** (RPO-10, github/releases.ts) have indexes of their own beside these, in the same folder
 *   (`releaseIndexes`): one is made when a chat opens a release, and then searched on the disk.
 * - **How hard.** One repository's job at a time, `git` under `nice`, and a job waits while the runner's cgroup is at
 *   90% of its memory limit (RUN-09), at most 10 minutes.
 * - **Logs and metrics.** `code_index.refresh` (repository, short commit, mode, result, code, files, seconds; never a
 *   file path), from which `runner_code_index_build_seconds`, `runner_code_index_refresh_seconds` and
 *   `runner_code_index_errors_total{code}` are counted (`telemetry/metrics.ts`); `runner_code_index_files` is read
 *   from the indexes.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  indexMustStop,
  RepoCodeIndexes,
  runnerIndexRoom,
  type CodeIndexContentRead,
  type CodeIndexGit,
  type CodeIndexRoom,
  type CodeIndexRoot,
  type RepoCodeIndexesOptions,
} from '@nexgile/server-core/services/code-index'
import { provideHostedCode } from '@nexgile/server-core/services/chat-context'
import { cgroupFreeMb, cgroupLimitMb } from '@nexgile/server-core/services/code-graph'
import { configureCodebaseIndexes, indexCacheFileName, type FolderChoice, type WalkLimits } from '@nexgile/shared/codebase-index'
import type { CodePage } from '@nexgile/shared/codebase-index/charset'
import type { Submodule } from '@nexgile/shared/codebase-index/git-pointers'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { logEvent } from './log.ts'
import { CGROUP_ROOT } from './telemetry/metrics.ts'

/** The folder of the index worktrees, inside the workspace root. */
export const CODE_INDEX_FOLDER = '.index'
/** A job waits while the cgroup's memory use is at least this share of its limit. */
export const CODE_INDEX_MEMORY_PAUSE_RATIO = 0.9

/** The switch that turns the rules about copied and generated code off (platform-api's flag). */
export const CODE_RULES_FEATURE = 'specs.code_rules'

/** The switch that turns the areas, and an index larger than 20,000 files of a repository, off (platform-api's flag). */
export const CODE_AREAS_FEATURE = 'specs.code_areas'

/** The switch that turns source files over 512 KB and every character set but UTF-8 off (platform-api's flag). */
export const CODE_FILES_FEATURE = 'specs.code_files'

/** A connected checkout as the index needs it. */
export interface IndexedCheckout {
  nameWithOwner: string
  path: string
  defaultBranch: string
  codeFolders?: readonly FolderChoice[]
  codeAreas?: readonly string[]
  openAreas?: readonly string[]
  codePage?: CodePage
  /** RPO-5.1: opened on demand: its clone is indexed where it is, without a worktree of its own. */
  reading?: boolean
  /** RPO-11: its submodules, with what became of each. */
  submodules?: readonly Submodule[]
  /** Its clone failed. */
  failed?: boolean
  /** Its newest fetch failed. */
  behind?: boolean
  /** Why its clone, or that fetch, failed. */
  failedCode?: string
}

/** `${workspaceRoot}/.index/<owner>__<repo>`. */
export function codeIndexPath(workspaceRoot: string, fullName: string): string {
  return join(workspaceRoot, CODE_INDEX_FOLDER, fullName.replace('/', '__'))
}

/** The index roots of the connected checkouts (RUN-03's `Checkouts.connected()`). */
export function codeIndexRootsOf(
  workspaceRoot: string,
  connected: ReadonlyArray<IndexedCheckout>,
  rulesOff = false,
  areasOff = false,
  filesOff = false,
): CodeIndexRoot[] {
  return connected.map(c => ({
    repository: c.nameWithOwner,
    path: c.reading ? c.path : codeIndexPath(workspaceRoot, c.nameWithOwner),
    defaultBranch: c.defaultBranch,
    mountPath: c.path,
    ...(c.reading ? { ownClone: true } : {}),
    ...(c.submodules ? { submodules: c.submodules } : {}),
    ...(c.failed ? { failed: true } : {}),
    ...(c.behind ? { behind: true } : {}),
    ...(c.failedCode ? { failedCode: c.failedCode } : {}),
    codeRules: {
      choices: c.codeFolders ?? [],
      ...(rulesOff ? { off: true } : {}),
      ...(filesOff ? { plainFiles: true } : c.codePage ? { codePage: c.codePage } : {}),
    },
    areas: areasOff ? { first: [], open: [] } : { first: c.codeAreas ?? [], open: c.openAreas ?? [] },
  }))
}

/**
 * Whether the runner's cgroup is near its memory limit (false where there is no limit). Files that the kernel keeps in memory
 * do not count: it drops them when it needs the room, and after the clone of a large repository they fill all there is.
 */
export function memoryNearLimit(cgroupRoot = CGROUP_ROOT, read?: (path: string) => string): boolean {
  const free = cgroupFreeMb(cgroupRoot, read)
  const max = cgroupLimitMb(cgroupRoot, read)
  return free !== null && max !== null && max > 0 && 1 - free / max >= CODE_INDEX_MEMORY_PAUSE_RATIO
}

export interface RunnerCodeIndexOptions {
  workspaceRoot: string
  /** The persisted indexes' folder (`<config>/code-index`). */
  cacheDir: string | null
  /** RUN-03's connected checkouts. */
  checkouts: () => ReadonlyArray<IndexedCheckout>
  /** The runner's Git credential and transport settings (`runnerGitTransportArgs`). */
  gitTransportArgs?: () => string[]
  env?: () => NodeJS.ProcessEnv
  /** A repository's worktree reached a commit of its default branch (the code graph follows it). */
  onIndexed?: (root: CodeIndexRoot, commit: string) => void
  /** What the files' content said after a job (code-index-report.ts). */
  onContentRead?: (root: CodeIndexRoot, read: CodeIndexContentRead) => void
  /** Tests: replaces the spawned `git`, the watcher, the pause, the wait and the walk limits. */
  git?: CodeIndexGit
  watch?: boolean
  lowPriority?: boolean
  shouldPause?: () => boolean
  searchWaitMs?: number
  limits?: Partial<WalkLimits>
  /** Tests: the memory the indexes may need, and whether the machine has none left. */
  room?: () => CodeIndexRoom
  mustStop?: () => boolean
}

export interface RunnerCodeIndex {
  indexes: RepoCodeIndexes
  /** RPO-10: indexes over the releases that `roots` lists, beside `indexes`. */
  releaseIndexes(roots: () => CodeIndexRoot[]): RepoCodeIndexes
  roots(): CodeIndexRoot[]
  /** Moves every repository's index to its default branch's head (after each sync). */
  catchUp(): Promise<void>
  /** DBR-1.2: deletes the index's worktree and stored index of a repository that is no longer connected. */
  removeFiles(repository: string): Promise<void>
}

export function createRunnerCodeIndex(opts: RunnerCodeIndexOptions): RunnerCodeIndex {
  const switches = () => [CODE_RULES_FEATURE, CODE_AREAS_FEATURE, CODE_FILES_FEATURE].map(isFeatureDisabled)
  const roots = () => {
    const [rulesOff, areasOff, filesOff] = switches()
    return codeIndexRootsOf(opts.workspaceRoot, opts.checkouts(), rulesOff, areasOff, filesOff)
  }
  const room = opts.room ?? (() => runnerIndexRoom(opts.cacheDir))
  const shared: Omit<RepoCodeIndexesOptions, 'roots'> = {
    cacheDir: opts.cacheDir,
    ...(opts.git ? { git: opts.git } : {}),
    ...(opts.gitTransportArgs ? { gitConfigArgs: opts.gitTransportArgs } : {}),
    ...(opts.env ? { env: opts.env } : {}),
    lowPriority: opts.lowPriority ?? true,
    shouldPause: opts.shouldPause ?? (() => memoryNearLimit()),
    ...(opts.searchWaitMs !== undefined ? { searchWaitMs: opts.searchWaitMs } : {}),
    ...(opts.limits ? { limits: opts.limits } : {}),
    room: () => (isFeatureDisabled(CODE_AREAS_FEATURE) ? null : room()),
    mustStop: opts.mustStop ?? (() => indexMustStop()),
    concurrency: 1,
    log: (event, fields, level) => logEvent(event as 'code_index.refresh', fields, level ?? 'info'),
  }
  const indexes = new RepoCodeIndexes({
    ...shared,
    roots,
    ...(opts.onIndexed ? { onIndexed: opts.onIndexed } : {}),
    ...(opts.onContentRead ? { onContentRead: opts.onContentRead } : {}),
    watch: opts.watch ?? true,
    // The status names the worktree by its place in the workspace, never the runner's own folders
    displayRoot: root => `${CODE_INDEX_FOLDER}/${root.repository.replace('/', '__')}`,
  })
  let known = String(switches())
  onDisabledFeaturesChanged(() => {
    if (known === String(switches())) return
    known = String(switches())
    void indexes.catchUp()
  })
  return {
    indexes,
    // Nobody changes the files of a release, so nothing watches them
    releaseIndexes: releases => new RepoCodeIndexes({ ...shared, roots: releases, watch: false }),
    roots,
    catchUp: () => indexes.catchUp(),
    async removeFiles(repository) {
      if (roots().some(r => r.repository === repository)) return
      await indexes.forget(repository)
      const path = codeIndexPath(opts.workspaceRoot, repository)
      rmSync(path, { recursive: true, force: true })
      if (opts.cacheDir) rmSync(join(opts.cacheDir, indexCacheFileName(path)), { force: true })
    },
  }
}

/** Gives the sessions of this runner its indexes, and their own ones the same end when the memory is short. */
export function serveSessions(index: Pick<RunnerCodeIndex, 'indexes'>, mustStop: () => boolean = () => indexMustStop()): void {
  provideHostedCode(index.indexes)
  configureCodebaseIndexes({ mustStop })
}
