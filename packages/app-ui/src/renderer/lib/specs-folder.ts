/**
 * Which project folder the Specs navigator shows (QA 2026-11-10, item 14).
 *
 * The panel used to read the focused chat's folder every time, so focusing a chat without a
 * folder emptied it and pointed at the workspace's own config folder. It now keeps a folder of
 * its own:
 *
 *   1. the folder the user chose in the panel (remembered per workspace), else
 *   2. the focused chat's folder, else
 *   3. the last folder a focused chat had (remembered per workspace: a chat without a folder, and a page loaded
 *      again, keep the panel where it was), else
 *   4. nothing: the server picks the workspace's default folder, or the workspace folder.
 */

export type SpecsFolderSource = 'chosen' | 'chat' | 'lastChat' | 'default'

export interface SpecsFolderInput {
  chosen?: string | null
  /** Working directory of the focused chat */
  sessionFolder?: string | null
  /** Working directory of the last focused chat that had one */
  lastSessionFolder?: string | null
}

export function resolveSpecsFolder({ chosen, sessionFolder, lastSessionFolder }: SpecsFolderInput): { folder?: string; source: SpecsFolderSource } {
  const clean = (value?: string | null) => (value && value.trim() ? value : undefined)
  const pick = clean(chosen)
  if (pick) return { folder: pick, source: 'chosen' }
  const chat = clean(sessionFolder)
  if (chat) return { folder: chat, source: 'chat' }
  const last = clean(lastSessionFolder)
  if (last) return { folder: last, source: 'lastChat' }
  return { source: 'default' }
}

/** Last path segment of a folder, POSIX or Windows (`C:\dev\app` → `app`). */
export function folderName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || trimmed || path
}

/**
 * The specs folder of a project root for display, in the root's own separator style, for an
 * older server that does not send `specsDir`. Never mixes `\` and `/`.
 */
export function specsDirFor(projectRoot: string): string {
  const windows = /^[a-zA-Z]:[\\/]/.test(projectRoot) || projectRoot.startsWith('\\\\') || (projectRoot.includes('\\') && !projectRoot.includes('/'))
  const sep = windows ? '\\' : '/'
  const root = windows ? projectRoot.replace(/\//g, '\\') : projectRoot
  return `${root.replace(/[\\/]+$/, '')}${sep}.nexgile${sep}specs`
}
