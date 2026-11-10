/**
 * Live updates for mode files (MSH-06): watches the files and folders custom modes are read from
 * for each folder whose modes were listed, and tells that workspace's clients when one changes,
 * so the mode picker, the `/` menu and Settings → Modes list them again without a restart.
 *
 * - the folder: `.nexgilemodes`, `.roomodes`, `.kilocodemodes` (the folder itself, not its subfolders)
 * - `<folder>/.nexgile/`: `agents/*.md`, `rules/` and `rules-<slug>/`
 * - the config folder: `custom_modes.yaml`, `mode-prompts.json`, `agents/`, `rules/`, `rules-<slug>/`
 */

import { existsSync, watch, type FSWatcher } from 'fs'
import { join } from 'path'

const MAX_WATCHED_FOLDERS = 20
const DEBOUNCE_MS = 200

/** Files in a folder or the config folder whose change can change the modes. */
const ROOT_FILES = new Set(['.nexgilemodes', '.roomodes', '.kilocodemodes', '.nexgile'])
const CONFIG_FILES = new Set(['custom_modes.yaml', 'mode-prompts.json', 'agents', 'rules'])

/** True for a change under `.nexgile/` or the config folder that can change the modes. */
function isModesPath(relative: string): boolean {
  const first = relative.split(/[\\/]/)[0] ?? ''
  return first === 'agents' || first === 'rules' || first.startsWith('rules-')
}

interface Target {
  path: string
  recursive: boolean
  /** Whether a change to this file name (relative to the watched path) matters */
  matters(name: string): boolean
}

interface Entry {
  key: string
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

function targets(projectRoot: string | null, configDir: string): Target[] {
  const list: Target[] = [
    { path: configDir, recursive: false, matters: name => CONFIG_FILES.has(name) || name.startsWith('rules-') },
    { path: join(configDir, 'agents'), recursive: false, matters: () => true },
  ]
  if (projectRoot) {
    list.push({ path: projectRoot, recursive: false, matters: name => ROOT_FILES.has(name) })
    list.push({ path: join(projectRoot, '.nexgile'), recursive: true, matters: isModesPath })
  }
  return list.filter(target => existsSync(target.path))
}

/**
 * Watch the mode files of a folder for a workspace (again when a watched folder appeared since).
 * `notify` runs once per burst of changes.
 */
export function watchModeFiles(workspaceId: string, projectRoot: string | null, configDir: string, notify: () => void): void {
  const list = targets(projectRoot, configDir)
  const key = list.map(target => target.path).join('\n')
  const id = `${workspaceId}\u0000${projectRoot ?? ''}`
  const current = watched.get(id)
  if (current && current.key === key) return
  if (current) close(current)
  const entry: Entry = { key, watchers: [] }
  const fire = () => {
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      entry.timer = undefined
      notify()
    }, DEBOUNCE_MS)
  }
  for (const target of list) {
    try {
      const watcher = watch(target.path, { recursive: target.recursive }, (_event, name) => {
        // Without a name the platform could not say which file changed: list the modes again
        if (!name || target.matters(String(name))) fire()
      })
      watcher.on('error', () => {})
      entry.watchers.push(watcher)
    } catch {
      // A folder that cannot be watched still updates when the window regains focus
    }
  }
  watched.delete(id)
  watched.set(id, entry)
  // Keep the most recently listed folders
  while (watched.size > MAX_WATCHED_FOLDERS) {
    const [oldestId, oldest] = watched.entries().next().value as [string, Entry]
    close(oldest)
    watched.delete(oldestId)
  }
}

/** For tests */
export function stopWatchingModeFiles(): void {
  for (const entry of watched.values()) close(entry)
  watched.clear()
}
