/**
 * Run and Debug (issue #22): the desktop app's debug sessions, in the main process.
 */

import { createAdapter } from './adapters'
import { DebugManager } from './debug-manager'

export { DebugManager } from './debug-manager'
export { readLaunchConfigs } from './launch-configs'

let manager: DebugManager | null = null

export function getDebugManager(): DebugManager {
  if (!manager) manager = new DebugManager(createAdapter)
  return manager
}

/** Ends every debug session (app quit). */
export function stopAllDebugSessions(): void {
  void manager?.stopAll()
}
