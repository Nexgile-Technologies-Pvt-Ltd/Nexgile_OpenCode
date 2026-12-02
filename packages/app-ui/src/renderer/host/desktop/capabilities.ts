/**
 * The desktop host's capabilities (FND-03): the desktop app offers everything, so every flag is
 * true and no method or settings page is hidden. A flag added to `HostCapabilities` gets its
 * desktop value here.
 */
import type { FilesPlatform, HostCapabilities } from '../types'

export const DESKTOP_CAPABILITIES: HostCapabilities = Object.freeze({
  kind: 'desktop',
  localFolders: true,
  nativeDialogs: true,
  browserPane: true,
  terminal: true,
  languageServers: true,
  debugger: true,
  editorExtensions: true,
  officeAddins: true,
  windowControls: true,
  appUpdates: true,
  osNotifications: true,
  computerUse: true,
  localOAuthCallback: true,
  localSpeechModel: true,
  providerHost: 'desktop',
  isMethodAvailable: () => true,
  isSettingsPageAvailable: () => true,
})

/**
 * Where the desktop app's files live: the computer it runs on. `navigator.platform` read the way
 * `isWindows` in lib/platform.ts reads it ("Win32" → win32; "MacIntel", "Linux x86_64" → posix).
 */
export function desktopFilesPlatform(
  // Read when the host is created, not once when lib/platform.ts loads, so a test can set it
  // eslint-disable-next-line craft-platform/no-direct-platform-check -- the same check as isWindows, read later
  platform: string | undefined = typeof navigator !== 'undefined' ? navigator.platform : undefined,
): FilesPlatform {
  return platform?.toLowerCase().includes('win') ? 'win32' : 'posix'
}
