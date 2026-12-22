/**
 * The code graphs of the folders people work in (the `nxgraph_*` tools; `@nexgile/server-core/services/code-graph`).
 * Built and read by helper processes of the app's own Electron, run as Node, so nothing has to be installed.
 */

import { app } from 'electron'
import { startLocalCodeGraphs } from '@nexgile/server-core/services/code-graph'
import { mainLog } from './logger'

let running: ReturnType<typeof startLocalCodeGraphs> = null

export function startCodeGraphs(): void {
  try {
    running = startLocalCodeGraphs({
      // Packaged: resources/code-graph beside the app's files; in development: the repository above apps/electron
      starts: [app.getAppPath(), __dirname],
      log: (message, fields, level) => mainLog[level](`[code-graph] ${message}`, fields),
    })
  } catch (error) {
    // The agent then has no code graph tools; everything else works
    mainLog.warn('[code-graph] could not start:', error)
  }
}

/** App quit: ends a build and the process that answers. */
export async function stopCodeGraphs(): Promise<void> {
  const stopping = running
  running = null
  await stopping?.dispose()
}
