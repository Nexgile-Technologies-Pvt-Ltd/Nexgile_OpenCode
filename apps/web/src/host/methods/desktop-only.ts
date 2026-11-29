/**
 * Desktop features the shared app calls on its way to the first chat without catching a failure
 * (WEB-01). Their handlers live in the desktop's main process, not in the headless server, so the
 * call would reject with "No handler for: <channel>" and the browser would log an uncaught error.
 * Each answers as the desktop does with the feature off. WEB-02's disposition table replaces this
 * file with an answer for every channel.
 *
 * - `getUpdateInfo` (`update:getInfo`, `useUpdateChecker`): no update; the web app is updated by
 *   its deploy, never inside the page;
 * - `setExtensionWorkspaceFolders` (`extensions:setWorkspaceFolders`, `lib/extensions.ts`): there
 *   is no editor extension host in the browser to tell;
 * - `setTrafficLightsVisible` (`window:setTrafficLights`, `App.tsx`): a browser tab has no macOS
 *   window buttons to show or hide.
 */
import type { UpdateInfo } from '@nexgile/app-ui/shared/types'
import type { WebHostMethods } from './types'

/** The version the update question answers with: the web build's release, as crash reports name it. */
function webRelease(): string {
  const env = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? {}
  const release = env.NEXGILE_WEB_PUBLIC_RELEASE
  return typeof release === 'string' && release.trim() ? release.trim() : 'dev'
}

export const NO_UPDATE: Readonly<Omit<UpdateInfo, 'currentVersion'>> = {
  available: false,
  latestVersion: null,
  downloadState: 'idle',
  downloadProgress: 0,
}

export const desktopOnlyMethods: WebHostMethods = () => ({
  getUpdateInfo: async () => ({ ...NO_UPDATE, currentVersion: webRelease() }),
  setExtensionWorkspaceFolders: async () => {},
  setTrafficLightsVisible: async () => {},
})
