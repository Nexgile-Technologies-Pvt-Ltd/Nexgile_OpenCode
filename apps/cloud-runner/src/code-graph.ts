/**
 * The runner's code graphs (the agent's `nxgraph_*` tools; `@nexgile/server-core/services/code-graph` does the work,
 * docs/cloud/code-graph.md):
 *
 * - **What.** One graph per connected repository, of its default branch, built from the code index's worktree
 *   (`.index/<owner>__<repo>`), where no session works. Every thread and Specs job on the repository asks that one
 *   graph; source is read from the thread's own checkout.
 * - **When.** Each time the code index brought the worktree to a commit: the first graph at once, later ones only while
 *   somebody asks (`CodeGraphs.follow`).
 * - **Where.** `${NEXGILE_WORKSPACE_ROOT}/.code-graph` on the workspace's volume, so a runner that wakes answers at once.
 * - **Limits.** One build at a time, at low priority, with the memory the machine has free less a reserve for the
 *   agent. It waits up to 10 minutes for that memory, and is stopped when the agent needs it.
 * - **Off.** `cloud.code_graph` (OPS-16) or the workspace's own setting: the tools are not offered and the graphs are
 *   deleted.
 */
import { existsSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  CODE_GRAPH_ENGINE,
  CodeGraphs,
  graphFolderOf,
  resolveCodeGraphRuntime,
  runnerLimits,
  runnerMemoryShort,
  setCodeGraphAccess,
  type CodeGraphAccess,
  type CodeGraphRuntimeResult,
  type CodeGraphsOptions,
} from '@nexgile/server-core/services/code-graph'
import type { CodeIndexRoot } from '@nexgile/server-core/services/code-index'
import { getCodeGraphEnabled, invalidateToolLists, setCodeGraphHost } from '@nexgile/shared/code-graph'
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
  dispose(): Promise<void>
}

function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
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
    limits: () => runnerLimits(),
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
  const locate: CodeGraphAccess['locate'] = folder => {
    const place = graphFolderOf(folder)
    const index = place && opts.roots().find(root => real(root.mountPath) === place.root)
    if (!place || !index) return null
    if (!existsSync(join(index.path, '.git'))) return 'preparing'
    // No commit until the code index's first job of this process ended: a graph of an earlier run answers as it is
    const commit = opts.commitOf(index.repository)
    return { root: { path: index.path, label: index.repository, ...(commit ? { commit } : {}) }, view: place.view }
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
    synced: () => graphs.retain(opts.roots().map(root => root.path)),
    async dispose() {
      stopListening()
      setCodeGraphHost(null)
      setCodeGraphAccess(null)
      await graphs.dispose()
    },
  }
}
