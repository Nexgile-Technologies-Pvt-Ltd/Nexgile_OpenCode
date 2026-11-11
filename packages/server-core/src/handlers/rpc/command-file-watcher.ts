/**
 * Live updates for command files (MSH-10): watches the command folders of each project the `/`
 * menu listed (and the global folder) and tells that workspace's clients when a file is added,
 * changed or removed, so the menu lists them again.
 */

import { existsSync, watch, type FSWatcher } from 'fs'
import { commandFolders } from '@nexgile/shared/slash-commands/commands'

const MAX_WATCHED_PROJECTS = 20
const DEBOUNCE_MS = 200

interface Entry {
  folders: string[]
  watchers: FSWatcher[]
  timer?: ReturnType<typeof setTimeout>
}

const watched = new Map<string, Entry>()

function close(entry: Entry): void {
  if (entry.timer) clearTimeout(entry.timer)
  for (const watcher of entry.watchers) {
    try {
      watcher.close()
    } catch {
      // already closed
    }
  }
}

/**
 * Watch a project's command folders for a workspace (again when a folder appeared since).
 * `notify` runs once per burst of changes.
 */
export function watchCommandFolders(workspaceId: string, projectRoot: string | null, notify: () => void): void {
  const key = `${workspaceId}\u0000${projectRoot ?? ''}`
  const folders = commandFolders(projectRoot).filter(folder => existsSync(folder))
  const current = watched.get(key)
  if (current && current.folders.join('\n') === folders.join('\n')) return
  if (current) close(current)
  const entry: Entry = { folders, watchers: [] }
  const fire = () => {
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      entry.timer = undefined
      notify()
    }, DEBOUNCE_MS)
  }
  for (const folder of folders) {
    try {
      const watcher = watch(folder, { recursive: true }, fire)
      watcher.on('error', () => {})
      entry.watchers.push(watcher)
    } catch {
      // A folder that cannot be watched still updates when the window regains focus
    }
  }
  watched.delete(key)
  watched.set(key, entry)
  // Keep the most recently listed projects
  while (watched.size > MAX_WATCHED_PROJECTS) {
    const [oldestKey, oldest] = watched.entries().next().value as [string, Entry]
    close(oldest)
    watched.delete(oldestKey)
  }
}

/** For tests */
export function stopWatchingCommandFolders(): void {
  for (const entry of watched.values()) close(entry)
  watched.clear()
}
