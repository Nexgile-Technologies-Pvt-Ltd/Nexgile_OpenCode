/**
 * Multi-root sessions (E2-10, KR-20): a session works in its working directory (the primary
 * folder) and, optionally, more folders the user added to it (`additionalDirectories`).
 *
 * Pure string helpers, usable in the renderer and the server. Folders are absolute paths; a
 * folder inside another folder of the session adds nothing (its files are already there), so it
 * is left out, and so is a repeat.
 */

/** Most extra folders one session can have. */
export const MAX_SESSION_ADDITIONAL_DIRECTORIES = 20

function trimSeparators(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  if (!trimmed) return path.slice(0, 1)
  return /^[a-zA-Z]:$/.test(trimmed) ? `${trimmed}\\` : trimmed
}

function comparable(path: string): string {
  const slashed = trimSeparators(path).replace(/\\/g, '/')
  // Windows paths compare without case
  return /^[a-zA-Z]:\//.test(slashed) || slashed.startsWith('//') ? slashed.toLowerCase() : slashed
}

/** Whether `path` is `folder` or inside it (string comparison; both absolute). */
export function isPathWithinFolder(folder: string, path: string): boolean {
  const base = comparable(folder)
  const target = comparable(path)
  if (target === base) return true
  return target.startsWith(base.endsWith('/') ? base : `${base}/`)
}

/**
 * The extra folders worth keeping: absolute, not the primary folder or inside it, not inside an
 * earlier extra folder, no repeats, at most MAX_SESSION_ADDITIONAL_DIRECTORIES.
 */
export function normalizeAdditionalDirectories(primary: string | undefined, dirs: readonly unknown[] | undefined): string[] {
  const kept: string[] = []
  for (const raw of dirs ?? []) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const dir = trimSeparators(raw.trim())
    if (!isAbsoluteFolderPath(dir)) continue
    if (primary && isPathWithinFolder(primary, dir)) continue
    if (kept.some(folder => isPathWithinFolder(folder, dir))) continue
    kept.push(dir)
    if (kept.length >= MAX_SESSION_ADDITIONAL_DIRECTORIES) break
  }
  return kept
}

/** Every folder of a session, primary first. Empty when it has no working directory. */
export function sessionFolders(workingDirectory: string | undefined, additionalDirectories: readonly string[] | undefined): string[] {
  if (!workingDirectory) return normalizeAdditionalDirectories(undefined, additionalDirectories)
  return [workingDirectory, ...normalizeAdditionalDirectories(workingDirectory, additionalDirectories)]
}

/** The session folder that contains `path`, or null. The innermost wins. */
export function sessionFolderOf(folders: readonly string[], path: string): string | null {
  let best: string | null = null
  for (const folder of folders) {
    if (isPathWithinFolder(folder, path) && (!best || comparable(folder).length > comparable(best).length)) best = folder
  }
  return best
}

function isAbsoluteFolderPath(path: string): boolean {
  return path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\')
}
