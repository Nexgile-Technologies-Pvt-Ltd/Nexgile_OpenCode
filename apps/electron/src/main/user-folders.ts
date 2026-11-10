/**
 * The user's Documents and Downloads folders, for save dialogs and exports.
 *
 * `app.getPath('documents' | 'downloads')` throws ("Failed to get 'documents' path") when the
 * OS can't resolve the folder: on Windows a known folder that points at a missing location
 * (a redirected or deleted Documents, a profile whose folders were never created, a changed
 * %USERPROFILE%). An export must still work then, so fall back to `<home>/Documents` or
 * `<home>/Downloads`; the caller creates the folder if it writes there.
 */

import { homedir } from 'node:os'
import { join } from 'node:path'

export type UserFolder = 'documents' | 'downloads'

const FALLBACK_NAME: Record<UserFolder, string> = { documents: 'Documents', downloads: 'Downloads' }

interface PathSource {
  getPath(name: 'documents' | 'downloads' | 'home'): string
}

/** The home folder (Electron's, else the OS account's). Never throws. */
export function userHomePath(source: PathSource): string {
  try {
    const home = source.getPath('home')
    if (home) return home
  } catch {
    // fall through
  }
  return homedir()
}

/** The OS folder, or `<home>/Documents` / `<home>/Downloads` when the OS can't say. Never throws. */
export function userFolderPath(source: PathSource, name: UserFolder): string {
  try {
    const path = source.getPath(name)
    if (path) return path
  } catch {
    // fall through
  }
  return join(userHomePath(source), FALLBACK_NAME[name])
}

