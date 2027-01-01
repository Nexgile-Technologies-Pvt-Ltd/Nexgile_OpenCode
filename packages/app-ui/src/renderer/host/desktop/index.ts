/**
 * The desktop app's host (FND-03): the client API the preload exposed as `window.electronAPI`
 * (apps/electron/src/preload/bootstrap.ts), electron-log, Sentry's Electron SDK and every
 * capability. The desktop entry (main.tsx) mounts the app with it.
 *
 * Only files under host/desktop/ may import Electron modules (packages/app-ui/README.md, "Hosts").
 */
import type { ElectronAPI } from '../../../shared/types'
import type { AppHost } from '../types'
import { createDesktopCapabilities, desktopFilesPlatform } from './capabilities'
import { createDesktopCompanyMap } from './company-map'
import { createDesktopCrashReporter } from './crash'
import { createDesktopDictation } from './dictation'
import { createDesktopLogger } from './logger'
import { createDesktopMember } from './member'

export { CLOUD_LIVE_VIEW_METHODS, DESKTOP_CAPABILITIES, createDesktopCapabilities, desktopFilesPlatform, isMethodOfferedInCloud } from './capabilities'
export { createDesktopCrashReporter } from './crash'
export { createDesktopLogger } from './logger'
export { createDesktopMember } from './member'

export function createDesktopHost(): AppHost {
  const api = (window as unknown as { electronAPI?: ElectronAPI }).electronAPI
  if (!api) throw new Error('The desktop preload did not expose window.electronAPI')
  const person = createDesktopMember(api)
  const dictation = createDesktopDictation(api)
  return {
    api,
    // HND-05: they follow the window's workspace (a cloud workspace offers what RUN-10's table puts on the runner)
    capabilities: createDesktopCapabilities(() => api.getActiveCloudWorkspace?.() ?? null),
    logger: createDesktopLogger(),
    crash: createDesktopCrashReporter(),
    filesPlatform: desktopFilesPlatform(),
    // USE-2: what the chats of this computer asked the company map, and the way to it
    ...createDesktopCompanyMap(api),
    ...(dictation ? { dictation } : {}),
    // HND-05: who the person is in a cloud workspace, and their role there
    get workspaceAccess() { return person.workspaceAccess },
    get workspaceRights() { return person.workspaceRights },
    get memberId() { return person.memberId },
    minRoleOf: person.minRoleOf,
    onMemberChanged: person.onMemberChanged,
    // No hotkeyDefaults: each action's defaultHotkey applies, as before
  }
}
