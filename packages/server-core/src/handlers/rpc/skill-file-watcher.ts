/**
 * Live updates for skill folders (SKL-10): watches the global skill folders (`~/.agents/skills`,
 * `~/.nexgile-opencode/skills`) and, for each folder whose skills were listed, its `.agents/skills` and
 * `.nexgile/skills`, and tells that workspace's clients when a skill there changes, as the Coding
 * Agent's SkillsManager does. The workspace's own `skills/` folder is watched by ConfigWatcher.
 *
 * A skills folder that does not exist yet is waited for in its parent (`.nexgile`, `.agents`), and
 * where that is missing too in the folder above it, so that the first skill of a repository shows
 * without a restart; once it appears, the next listing watches it. A watched folder that is taken away, or
 * replaced by another one of the same name (a checkout of another branch does both), is looked for every two
 * seconds: Windows and macOS do not tell whoever watches it.
 */

import { existsSync, statSync, watch, type FSWatcher, type Stats } from 'fs'
import { stat } from 'fs/promises'
import { basename, dirname } from 'path'

const MAX_WATCHED_FOLDERS = 20
const DEBOUNCE_MS = 200
const LOOK_MS = 2_000

interface Target {
  path: string
  recursive: boolean
  /** Whether a change to this name (relative to the watched path) matters */
  matters(name: string): boolean
}

interface Entry {
  key: string
  watchers: FSWatcher[]
  timer?: ReturnType<typeof setTimeout>
  look?: ReturnType<typeof setInterval>
}

const watched = new Map<string, Entry>()

function close(entry: Entry): void {
  if (entry.timer) clearTimeout(entry.timer)
  clearInterval(entry.look)
  for (const watcher of entry.watchers) {
    try {
      watcher.close()
    } catch {
      // already closed
    }
  }
}

/**
 * The skills folder itself (everything under it), else its parent for the folder appearing, else the
 * folder above for the parent appearing. Each folder is waited in once, for all the names it matters for.
 */
export function skillFolderTargets(skillsDirs: readonly string[]): Target[] {
  const list: Target[] = []
  const awaited = new Map<string, Set<string>>()
  const waitFor = (folder: string, name: string) => {
    const names = awaited.get(folder)
    if (names) {
      names.add(name)
      return
    }
    const wanted = new Set([name])
    awaited.set(folder, wanted)
    list.push({ path: folder, recursive: false, matters: changed => wanted.has(changed) })
  }
  for (const dir of skillsDirs) {
    const parent = dirname(dir)
    const above = dirname(parent)
    if (existsSync(dir)) list.push({ path: dir, recursive: true, matters: () => true })
    else if (existsSync(parent)) waitFor(parent, basename(dir))
    else if (existsSync(above)) waitFor(above, basename(parent))
  }
  return list
}

/** Which folder it is: one that was made anew has another mark, also under the same name. */
const markOf = ({ ino, birthtimeMs }: Stats): string => `${ino}:${birthtimeMs}`
const GONE = 'gone'

function markNow(path: string): string {
  try {
    return markOf(statSync(path))
  } catch {
    return GONE
  }
}

/**
 * Watch the skill folders of a workspace's listing (`skillsDirs`: the global ones and the
 * folder's). `notify` runs once per burst of changes. Called again with the same folders, it
 * keeps the watchers it has.
 */
export function watchSkillFolders(workspaceId: string, projectRoot: string | null, skillsDirs: readonly string[], notify: () => void): void {
  const list = skillFolderTargets(skillsDirs)
  let marks = list.map(target => markNow(target.path))
  const key = list.map((target, i) => `${target.path}:${target.recursive}:${marks[i]}`).join('\n')
  const id = `${workspaceId}\u0000${projectRoot ?? ''}`
  const current = watched.get(id)
  if (current && current.key === key) {
    // Most recently listed last
    watched.delete(id)
    watched.set(id, current)
    return
  }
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
        // Without a name the platform could not say what changed: list the skills again
        if (!name || target.matters(String(name))) fire()
      })
      // Windows says with an error, and with nothing else, that the watched folder itself was taken away
      watcher.on('error', fire)
      entry.watchers.push(watcher)
    } catch {
      // A folder that cannot be watched still updates when the chat's folder changes
    }
  }
  entry.look = setInterval(() => {
    void Promise.all(list.map(target => stat(target.path).then(markOf, () => GONE))).then(now => {
      if (watched.get(id) !== entry || now.every((mark, i) => mark === marks[i])) return
      marks = now
      fire()
    })
  }, LOOK_MS)
  entry.look.unref()
  watched.delete(id)
  watched.set(id, entry)
  while (watched.size > MAX_WATCHED_FOLDERS) {
    const [oldestId, oldest] = watched.entries().next().value as [string, Entry]
    close(oldest)
    watched.delete(oldestId)
  }
}

/** For tests */
export function stopWatchingSkillFolders(): void {
  for (const entry of watched.values()) close(entry)
  watched.clear()
}
