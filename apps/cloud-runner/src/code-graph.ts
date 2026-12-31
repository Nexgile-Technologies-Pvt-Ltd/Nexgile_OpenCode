/**
 * The runner's code graphs (the agent's `nxgraph_*` tools; `@nexgile/server-core/services/code-graph` does the work,
 * docs/cloud/code-graph.md):
 *
 * - **What.** One graph per connected repository, of its default branch, built from the code index's worktree
 *   (`.index/<owner>__<repo>`), where no session works. Every thread and Specs job on the repository asks that one
 *   graph; source is read from the thread's own checkout. A Specs question has no checkout: it works in the workspace
 *   root, above the repositories, and says which one it means when there are several.
 * - **When.** Each time the code index brought the worktree to a commit: the first graph at once, later ones only while
 *   somebody asks (`CodeGraphs.follow`).
 * - **For people.** `codeGraph:uses` (DBR-4), `codeGraph:reach` (IMP-1) and `codeGraph:settingTables` (DBR-2) answer from
 *   the same graphs as data, for platform-api's Uses page, impact reports and configuration tables.
 * - **Where.** `${NEXGILE_WORKSPACE_ROOT}/.code-graph` on the workspace's volume, so a runner that wakes answers at once.
 * - **Limits.** One build at a time, at low priority, with the memory the machine has free less a reserve for the
 *   agent. Chats that nobody works in give theirs back for it (`chats`). It waits up to 10 minutes for that memory, and
 *   is stopped when the agent needs it.
 * - **Off.** `cloud.code_graph` (OPS-16) or the workspace's own setting: the tools are not offered and the graphs are
 *   deleted.
 */
import { existsSync, realpathSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import {
  answerCodeReach,
  answerCodeFlags,
  answerCodeUnused,
  answerCodeJobs,
  answerCodeSettings,
  answerCodeUses,
  cgroupFreeMb,
  CODE_GRAPH_ENGINE,
  CodeGraphs,
  graphFolderOf,
  hiddenFiles,
  resolveCodeGraphRuntime,
  RUNNER_RESERVE_MB,
  runnerLimits,
  runnerMemoryShort,
  setCodeGraphAccess,
  type AskedRoute,
  type CodeGraphAccess,
  type CodeGraphFailure,
  type CodeGraphRuntimeResult,
  type CodeGraphsOptions,
  type CodeUsesQuestion,
  type RouteTestCalls,
} from '@nexgile/server-core/services/code-graph'
import { CodePackFailure, type CodeIndexRoot, type GraphPacker } from '@nexgile/server-core/services/code-index'
import type { SessionManager } from '@nexgile/server-core/sessions'
import { isPathInside } from '@nexgile/shared/config/trusted-folders'
import { getCodeGraphEnabled, invalidateToolLists, setCodeGraphHost } from '@nexgile/shared/code-graph'
import { CODE_RELEASE_LIMITS, type CodeFlagsAnswer, type CodeFlagsRequest, type CodeJobsAnswer, type CodeJobsRequest, type CodePackError, type CodeReachAnswer, type CodeReachRequest, type CodeSettingsAnswer, type CodeSettingsRequest, type CodeUnusedAnswer, type CodeUnusedRequest, type CodeUsesAnswer } from '@nexgile/shared/protocol'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { logEvent } from './log.ts'

/** The folder of the graphs, inside the workspace root. */
export const CODE_GRAPH_FOLDER = '.code-graph'
/** OPS-16's switch. */
export const CODE_GRAPH_FEATURE = 'cloud.code_graph'

export interface RunnerCodeGraphOptions {
  workspaceRoot: string
  /** The code index's roots, and the commit each worktree is at. */
  roots: () => CodeIndexRoot[]
  commitOf: (repository: string) => string
  /** RPO-10: the releases whose code is on the disk. A graph of one is made when somebody asks, and goes after a week without a question. */
  releases?: () => CodeIndexRoot[]
  /** Who calls these routes in a repository's tests, from the code index's files (IMP-2). */
  testCalls?: (repository: string, routes: AskedRoute[], testsOf: number) => ReturnType<RouteTestCalls>
  /** The chats, once they are there: the memory that their idle agents hold is a build's as well. */
  chats?: () => Pick<SessionManager, 'releaseIdleAgents' | 'idleAgentsMb'> | null
  /** Tests. */
  runtime?: CodeGraphRuntimeResult
  isEnabled?: () => boolean
  overrides?: Partial<CodeGraphsOptions>
}

export interface RunnerCodeGraphs {
  graphs: CodeGraphs
  /** The code index brought `root` to `commit`. */
  indexed(root: CodeIndexRoot, commit: string): void
  /** After each sync: graphs of repositories no longer connected are deleted. */
  synced(): void
  /** What uses a table, a routine or a program, for people (DBR-4, `codeGraph:uses`). */
  uses(request: CodeUsesQuestion['request'], workspaceRootPath: string): Promise<CodeUsesAnswer>
  /** What a change reaches, for the impact report of a spec (IMP-1, `codeGraph:reach`). */
  reach(request: CodeReachRequest, workspaceRootPath: string): Promise<CodeReachAnswer>
  /** The tables that look like settings (DBR-2, `codeGraph:settingTables`). */
  settings(request: CodeSettingsRequest, workspaceRootPath: string): Promise<CodeSettingsAnswer>
  /** Where feature flags are read (DBR-5, `codeGraph:flagReads`). */
  flags(request: CodeFlagsRequest, workspaceRootPath: string): Promise<CodeFlagsAnswer>
  /** Code that is probably never used (DBR-8, `codeGraph:unused`). */
  unused(request: CodeUnusedRequest, workspaceRootPath: string): Promise<CodeUnusedAnswer>
  /** The batch jobs with the files they read and write (DBR-6, `codeGraph:jobs`). */
  jobs(request: CodeJobsRequest, workspaceRootPath: string): Promise<CodeJobsAnswer>
  /** The graph of a repository at a commit as one file that platform-api keeps (WIS-1); throws a `CodePackFailure`. */
  pack: GraphPacker
  dispose(): Promise<void>
}

/** What a graph that could not be made is to platform-api; anything else is `index_failed`. */
const PACK_ERRORS: Partial<Record<CodeGraphFailure, CodePackError>> = { memory: 'memory', no_memory: 'memory', too_large: 'memory', disk_full: 'low_disk', not_started: 'not_available' }

function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/**
 * For a chat that works above the repositories, as a Specs question does: the one it means by `repository`, the names to
 * choose from, or null when none is there.
 */
export function repositoryBelow(roots: readonly CodeIndexRoot[], folder: string, repository: string | undefined): CodeIndexRoot | { choose: string[] } | null {
  const above = real(folder)
  const inside = roots.filter(root => isPathInside(above, real(root.mountPath)))
  if (inside.length === 0) return null
  const wanted = repository?.toLowerCase()
  const named = wanted ? inside.filter(root => [root.repository.toLowerCase(), basename(root.repository).toLowerCase()].includes(wanted)) : inside
  return named.length === 1 ? named[0]! : { choose: inside.map(root => root.repository).sort() }
}

/** The runner's code graphs, or null (the tools are then not offered) where the image has no engine or no Node.js. */
export function startRunnerCodeGraphs(opts: RunnerCodeGraphOptions): RunnerCodeGraphs | null {
  const found = opts.runtime ?? resolveCodeGraphRuntime()
  if (!found.ok) {
    logEvent('code_graph.unavailable', { reason: found.reason }, 'warn')
    return null
  }
  const isOn = () => !isFeatureDisabled(CODE_GRAPH_FEATURE) && (opts.isEnabled ?? getCodeGraphEnabled)()
  const graphs = new CodeGraphs({
    storeDir: join(opts.workspaceRoot, CODE_GRAPH_FOLDER),
    runtime: found.runtime,
    limits: (moreMb = 0) => {
      const freeMb = cgroupFreeMb()
      return runnerLimits(freeMb === null ? null : freeMb + moreMb)
    },
    reclaimableMb: () => opts.chats?.()?.idleAgentsMb() ?? 0,
    makeRoom: async buildMb => ((await opts.chats?.()?.releaseIdleAgents({ roomMb: buildMb + RUNNER_RESERVE_MB })) ?? []).length > 0,
    // A build that has no room now may have it in a minute; one that takes the agent's room ends
    shouldPause: () => runnerLimits() === null,
    mustStop: () => runnerMemoryShort(),
    readerIdleMs: 2 * 60_000,
    readerHeapMb: 384,
    log: (event, fields, level) => logEvent(event, fields, level),
    ...opts.overrides,
  })

  /** The first graph of a repository, or the next one while somebody asks about it. */
  const indexed = (root: CodeIndexRoot, commit: string) => {
    if (commit && isOn()) graphs.follow({ path: root.path, label: root.repository, commit })
  }
  const graphOf = (index: CodeIndexRoot, view: string): ReturnType<CodeGraphAccess['locate']> => {
    if (!existsSync(join(index.path, '.git'))) return index.failed ? 'fetch_failed' : 'preparing'
    // No commit until the code index's first job of this process ended: a graph of an earlier run answers as it is
    const commit = index.pinned ?? opts.commitOf(index.repository)
    return { root: { path: index.path, label: index.repository, ...(commit ? { commit } : {}) }, view }
  }
  const releases = opts.releases ?? (() => [])
  const locate: CodeGraphAccess['locate'] = (folder, repository) => {
    const place = graphFolderOf(folder)
    // A release is only ever meant by its whole name, as in `acme/shop@v5`: its code is not today's
    const release = releases().find(root => (repository ? root.repository.toLowerCase() === repository.toLowerCase() && isPathInside(real(folder), real(root.path)) : place?.view === real(root.path)))
    if (release) return graphOf(release, real(release.path))
    const index = place && opts.roots().find(root => real(root.mountPath) === place.root)
    if (index) return graphOf(index, place.view)
    const below = repositoryBelow(opts.roots(), folder, repository)
    return below && 'mountPath' in below ? graphOf(below, real(below.mountPath)) : below
  }
  setCodeGraphAccess({ graphs, locate })
  setCodeGraphHost(() => !isFeatureDisabled(CODE_GRAPH_FEATURE))

  let wasOff = isFeatureDisabled(CODE_GRAPH_FEATURE)
  if (wasOff) graphs.clear()
  const stopListening = onDisabledFeaturesChanged(() => {
    const off = isFeatureDisabled(CODE_GRAPH_FEATURE)
    if (off === wasOff) return
    wasOff = off
    invalidateToolLists()
    if (off) graphs.clear()
    else for (const root of opts.roots()) indexed(root, opts.commitOf(root.repository))
  })
  logEvent('code_graph.ready', { engine: CODE_GRAPH_ENGINE.version, commit: CODE_GRAPH_ENGINE.commit?.slice(0, 12) })

  return {
    graphs,
    indexed,
    synced: () => graphs.retain([...opts.roots().map(root => root.path), ...releases().map(root => root.path).filter(path => !graphs.isUnused(path, CODE_RELEASE_LIMITS.unusedMs))]),
    async uses(request, workspaceRootPath) {
      if (!isOn()) return { state: 'failed', code: 'off' }
      return await answerCodeUses({ graphs, locate }, { request, folder: opts.workspaceRoot, workspaceRootPath })
    },
    async reach(request, workspaceRootPath) {
      if (!isOn()) return { state: 'failed', code: 'off' }
      const { testCalls } = opts
      return await answerCodeReach({ graphs, locate }, { request, folder: opts.workspaceRoot, workspaceRootPath, ...(testCalls ? { testCalls: (routes, testsOf) => testCalls(request.repository, routes, testsOf) } : {}) })
    },
    async settings(request, workspaceRootPath) {
      if (!isOn()) return { state: 'failed', code: 'off' }
      return await answerCodeSettings({ graphs, locate }, { request, folder: opts.workspaceRoot, workspaceRootPath })
    },
    async flags(request, workspaceRootPath) {
      if (!isOn()) return { state: 'failed', code: 'off' }
      return await answerCodeFlags({ graphs, locate }, { request, folder: opts.workspaceRoot, workspaceRootPath })
    },
    async unused(request, workspaceRootPath) {
      if (!isOn()) return { state: 'failed', code: 'off' }
      return await answerCodeUnused({ graphs, locate }, { request, folder: opts.workspaceRoot, workspaceRootPath })
    },
    async jobs(request, workspaceRootPath) {
      if (!isOn()) return { state: 'failed', code: 'off' }
      return await answerCodeJobs({ graphs, locate }, { request, folder: opts.workspaceRoot, workspaceRootPath })
    },
    async pack({ repository, path, commit, workspaceRootPath }, out) {
      if (!isOn()) throw new CodePackFailure('not_available', 'off')
      const made = await graphs.pack({ path, label: repository, commit }, out, (files, database) => hiddenFiles(files, database, path, { folder: opts.workspaceRoot, workspaceRootPath }))
      if (!made.ok) throw new CodePackFailure(PACK_ERRORS[made.code] ?? 'index_failed', made.code)
      return made
    },
    async dispose() {
      stopListening()
      setCodeGraphHost(null)
      setCodeGraphAccess(null)
      await graphs.dispose()
    },
  }
}
