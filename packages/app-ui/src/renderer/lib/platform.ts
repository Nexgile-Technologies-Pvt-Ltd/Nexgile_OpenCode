/**
 * Platform Detection Utilities
 *
 * Centralized platform detection for the renderer process.
 * Use these instead of accessing navigator.platform directly.
 *
 * Two operating systems, which differ in the web app (WEB-12 step 4):
 * - the person's: `isMac`, `isWindows`, `isLinux`, `PATH_SEP` and `getFileManagerName`, for what
 *   they press and see on their own computer (⌘ or Ctrl in a shortcut's label);
 * - the host's, where the workspace's files live and its commands run (FND-03's `filesPlatform`):
 *   `hostIsWindows`, `HOST_PATH_SEP` and `getPathBasename`, for paths and shell commands. On desktop
 *   the two are one computer; in a browser the runner is a Linux container whatever the browser
 *   runs on. `installAppHost` sets them; until a host is installed (tests, the playground, a shell
 *   page that loads this early) they are the person's OS, as on desktop.
 *
 * @example
 * import { isMac, isWindows, HOST_PATH_SEP, getPathBasename } from '@/lib/platform'
 *
 * // Platform checks
 * const modifier = isMac ? '⌘' : 'Ctrl'
 *
 * // Path handling
 * const folderName = getPathBasename('/Users/alice/projects') // 'projects'
 */

/** True if running on macOS */
export const isMac =
  typeof navigator !== 'undefined' &&
  navigator.platform.toLowerCase().includes('mac')

/** True if running on Windows */
export const isWindows =
  typeof navigator !== 'undefined' &&
  navigator.platform.toLowerCase().includes('win')

/** True if running on Linux */
export const isLinux =
  typeof navigator !== 'undefined' &&
  navigator.platform.toLowerCase().includes('linux')

/**
 * Get the platform-specific file manager name.
 * macOS → "Finder", Windows → "Explorer", Linux → "File Manager"
 */
export function getFileManagerName(): string {
  if (isMac) return 'Finder'
  if (isWindows) return 'Explorer'
  return 'File Manager'
}

/** Native path separator for the person's OS (the host's paths use HOST_PATH_SEP) */
export const PATH_SEP = isWindows ? '\\' : '/'

/** True when the workspace's files live and its commands run on Windows (the host's filesPlatform) */
export let hostIsWindows = isWindows

/** Path separator of the host's paths */
export let HOST_PATH_SEP = PATH_SEP

/**
 * Called by installAppHost with the host's filesPlatform, and by its test reset with undefined
 * (back to the person's OS). The two exports above are live bindings: importers see the new values.
 */
export function setHostFilesPlatform(filesPlatform: 'posix' | 'win32' | undefined): void {
  hostIsWindows = filesPlatform === undefined ? isWindows : filesPlatform === 'win32'
  HOST_PATH_SEP = hostIsWindows ? '\\' : '/'
}

/**
 * Get the last segment of a host path (folder/file name).
 * On a Windows host either separator ends a segment (git and many tools print C:/Users/me/x.ts);
 * elsewhere only / does, since \ can be part of a name.
 */
export function getPathBasename(path: string): string {
  return (hostIsWindows ? path.split(/[\\/]/) : path.split('/')).pop() || ''
}
