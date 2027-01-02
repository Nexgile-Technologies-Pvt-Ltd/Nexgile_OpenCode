/**
 * What a page only reads from its workspace is asked for again when the connection broke before the answer came (#2305).
 *
 * A connection to a workspace in the cloud breaks for a second or two every day: another network, a laptop that slept, a
 * new version of the gateway. The client is back by itself, but each call that was under way had failed, and the screens
 * drew what a failed read looks like to them: "Its file is missing" under a creation, "No hooks yet", half a page of
 * settings. That stayed until somebody loaded the page again. Asking once more does nothing twice, so it is done here, for
 * every screen: as long as a connection usually needs to come back. After that the call fails as it did, and the screen
 * says so.
 *
 * Only for what somebody who may just look can call, and of that only what reads. Everything else may have been done
 * already when the connection broke: whoever asked for it has to decide.
 */
import { isConnectionLoss, isNeverSent } from '@/lib/file-error'
import type { TransportConnectionState } from '@nexgile/app-ui/transport/client'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'

/** For how long after the break: the first four tries of the client to connect. */
export const READ_PATIENCE_MS = 15_000
/** A connection that breaks at each answer is not asked without a pause. */
const PAUSE_MS = 250

const READS = /:(?:get|list|read|search|check|status|state)(?![a-z])/
/** Those whose names do not say that they read. */
export const ALSO_READS: ReadonlySet<string> = new Set([
  'artifacts:threadTitles', 'browser-pane:diagnostics', 'browser-pane:steps', 'chatContext:names', 'credentials:healthCheck', 'file:exists', 'file:stat',
  'mcpConfig:marketplaceInfo', 'mcpConfig:marketplaceInstalled', 'mcpConfig:projectList', 'mcpConfig:serverDetail', 'mcpConfig:serversList',
  'modes:rulesHasContent', 'modes:systemPrompt', 'plugins:commandsList', 'projects:libraryList', 'projects:runStatus', 'server:homeDir',
  'setupImport:look',
  'skills:marketplaceDetail', 'skills:marketplaceInstalled', 'skills:marketplaceSearch', 'skills:mcpList', 'sourceControl:branches', 'sourceControl:fileDiff',
  'system:homeDir', 'system:versions', 'threads:compareThreads', 'threads:measureWorktrees', 'threads:recordingPreview', 'trust:refusal', 'workbench:explorerStatus',
  // Names the workspace that the page looks at, which is the same the second time
  'window:switchWorkspace',
])

export function mayAskAgain(channel: string): boolean {
  return (READS.test(channel) || ALSO_READS.has(channel)) && cloudChannel(channel)?.minRole === 'viewer'
}

/** What is asked of the runner's client here. */
export interface ConnectionWatch {
  getConnectionState(): TransportConnectionState
  onConnectionStateChanged(callback: (state: TransportConnectionState) => void): () => void
}

/** True once there is a connection, false when there is none at `until`. */
function isBack(client: ConnectionWatch, until: number): Promise<boolean> {
  return new Promise(resolve => {
    let pausing = true
    const look = () => { if (!pausing && client.getConnectionState().status === 'connected') end(true) }
    const end = (back: boolean) => {
      clearTimeout(pause)
      clearTimeout(last)
      off()
      resolve(back)
    }
    const off = client.onConnectionStateChanged(look)
    const pause = setTimeout(() => { pausing = false; look() }, PAUSE_MS)
    const last = setTimeout(() => end(false), Math.max(0, until - Date.now()))
  })
}

/**
 * The answer to `ask`, which waits for the connection until `patienceMs` after the first break. A call that was under way
 * when the connection broke is asked once more only: an answer that is too large for a connection breaks it each time, and
 * everything else on the page with it.
 */
export async function askOverBreaks<T>(ask: () => Promise<T>, client: ConnectionWatch, patienceMs: number = READ_PATIENCE_MS): Promise<T> {
  let until: number | null = null
  let broken = 0
  for (;;) {
    try {
      return await ask()
    } catch (error) {
      if (!isConnectionLoss(error) || (!isNeverSent(error) && ++broken > 1)) throw error
      until ??= Date.now() + patienceMs
      if (Date.now() >= until || !(await isBack(client, until))) throw error
    }
  }
}
