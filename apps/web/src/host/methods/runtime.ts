/**
 * Methods the desktop preload answers itself (no IPC), with their browser values (WEB-01):
 * the runtime, system warnings, window material, language sync, file paths and zoom. Setting the
 * default zoom is hidden (the browser's own zoom applies). `debugLog` writes to this browser's
 * console: the desktop sends renderer lines to its log file, and the runner's logs are RUN-12's.
 */
import type { WebHostMethods } from './types'

export const runtimeMethods: WebHostMethods = () => ({
  getRuntimeEnvironment: () => 'web',
  // The Visual C++ runtime warning is a Windows desktop install's
  getSystemWarnings: async () => ({ vcredistMissing: false }),
  // A browser page has no native window material
  getWindowVibrancy: () => null,
  // The desktop tells its main process (native menus); the web has nothing to tell
  changeLanguage: async () => {},
  // A browser `File` has no path: attachments go by content (FreeFormInput handles null)
  getFilePath: () => null,
  // The browser's own zoom applies; there is no per-device default to keep
  getDefaultZoomLevel: async () => 0,
  debugLog: (...args: unknown[]) => {
    console.debug('[renderer]', ...args)
  },
  // A value, not a method: only a desktop session popup window has a name
  sessionPopupName: undefined,
})
