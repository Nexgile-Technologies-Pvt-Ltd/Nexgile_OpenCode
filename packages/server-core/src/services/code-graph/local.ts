/**
 * Code graphs where a person's own folders are: the desktop app and a self-hosted server. A graph is made at the
 * first question about a repository and compared with the folder again when it is asked about later, so a machine
 * whose agent never asks does no work.
 */
import { join } from 'node:path'
import { ENGINE } from '@nexgile/code-graph'
import { getCodeGraphEnabled, setCodeGraphHost } from '@nexgile/shared/code-graph'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { setCodeGraphAccess } from './answers.ts'
import { CodeGraphs, type CodeGraphsOptions } from './code-graphs.ts'
import { graphFolderOf } from './folders.ts'
import { desktopLimits } from './limits.ts'
import { resolveCodeGraphRuntime } from './runtime.ts'

/** A folder is compared with its graph again when it is asked about this long after the last time. */
const UPDATE_AFTER_MS = 2 * 60_000
/** Old graphs are looked for once the app has started up. */
const SWEEP_AFTER_MS = 2 * 60_000

export interface LocalCodeGraphOptions {
  /** Folders to look for the helper from, upwards. */
  starts?: readonly string[]
  storeDir?: string
  log(message: string, fields: Record<string, unknown>, level: 'info' | 'warn'): void
  /** Tests. */
  overrides?: Partial<CodeGraphsOptions>
}

/** Starts the code graphs of this process; null (and the tools are not offered) when the machine cannot run them. */
export function startLocalCodeGraphs(options: LocalCodeGraphOptions): { graphs: CodeGraphs; dispose(): Promise<void> } | null {
  const found = resolveCodeGraphRuntime(options.starts ? { starts: options.starts } : {})
  if (!found.ok) {
    options.log('code_graph.unavailable', { reason: found.reason }, 'info')
    return null
  }
  if (!desktopLimits()) {
    options.log('code_graph.unavailable', { reason: 'no_memory' }, 'info')
    return null
  }
  const graphs = new CodeGraphs({
    storeDir: options.storeDir ?? join(CONFIG_DIR, 'code-graph'),
    runtime: found.runtime,
    limits: () => desktopLimits(),
    updateAfterMs: UPDATE_AFTER_MS,
    log: options.log,
    ...options.overrides,
  })
  setCodeGraphAccess({
    graphs,
    locate: folder => {
      const place = graphFolderOf(folder)
      return place && { root: { path: place.root }, view: place.view }
    },
  })
  setCodeGraphHost(() => true)
  options.log('code_graph.ready', { engine: ENGINE.version, commit: ENGINE.commit?.slice(0, 12) }, 'info')
  const sweep = setTimeout(() => {
    try {
      // Off: also what could not be deleted when it was switched off, because the app was closed right after
      if (getCodeGraphEnabled()) graphs.sweep()
      else graphs.clear()
    } catch (error) {
      options.log('code_graph.sweep_failed', { error: error instanceof Error ? error.message : String(error) }, 'warn')
    }
  }, SWEEP_AFTER_MS)
  sweep.unref?.()
  return {
    graphs,
    async dispose() {
      clearTimeout(sweep)
      setCodeGraphHost(null)
      setCodeGraphAccess(null)
      await graphs.dispose()
    },
  }
}
