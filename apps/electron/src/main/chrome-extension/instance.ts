/** The app's one ChromeBrowserBridge (issue #75), set at start-up and read by the RPC handlers. */

import type { ChromeBrowserBridge } from './index'

let bridge: ChromeBrowserBridge | null = null

export function setChromeBrowserBridge(instance: ChromeBrowserBridge | null): void {
  bridge = instance
}

export function getChromeBrowserBridge(): ChromeBrowserBridge | null {
  return bridge
}
