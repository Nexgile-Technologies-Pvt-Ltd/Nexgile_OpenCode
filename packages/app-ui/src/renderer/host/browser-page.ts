/**
 * The host of the desktop app's pages that open in the person's own browser (FND-03), such as
 * Open in browser for a creation (artifact-web.tsx): a plain browser talking to the app over its
 * local server. Nothing is reported (those pages never set up crash reporting) and logs go to the
 * browser's console. No desktop-only feature is offered, as a browser has none of them; no method
 * or settings page is hidden, as before the host seam. Files live on this same computer.
 */
import type { ElectronAPI } from '../../shared/types'
import { createConsoleLogger, NOOP_CRASH_REPORTER } from './console'
import { desktopFilesPlatform } from './desktop/capabilities'
import type { AppHost, HostCapabilities } from './types'

export const BROWSER_PAGE_CAPABILITIES: HostCapabilities = Object.freeze({
  kind: 'web',
  localFolders: false,
  nativeDialogs: false,
  browserPane: false,
  terminal: false,
  languageServers: false,
  debugger: false,
  editorExtensions: false,
  officeAddins: false,
  windowControls: false,
  appUpdates: false,
  osNotifications: false,
  computerUse: false,
  localOAuthCallback: false,
  localSpeechModel: false,
  providerHost: 'desktop',
  browserPageView: 'native',
  isMethodAvailable: () => true,
  isSettingsPageAvailable: () => true,
})

export function createBrowserPageHost(api: ElectronAPI): AppHost {
  return {
    api,
    capabilities: BROWSER_PAGE_CAPABILITIES,
    logger: createConsoleLogger(),
    crash: NOOP_CRASH_REPORTER,
    filesPlatform: desktopFilesPlatform(),
  }
}
