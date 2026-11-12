import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Session data folders under a profile's config dir (each has a session.jsonl), the most recently
 * written first: `[0]` is the chat a test just used, not an empty one the app has yet to remove.
 */
export function findSessionDirs(root: string): string[] {
  const found: string[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return
    let entries: string[] = []
    try { entries = readdirSync(dir) } catch { return }
    if (entries.includes('session.jsonl')) found.push(dir)
    for (const entry of entries) {
      const full = join(dir, entry)
      try { if (statSync(full).isDirectory()) walk(full, depth + 1) } catch { /* ignore */ }
    }
  }
  walk(root, 0)
  const written = (dir: string) => { try { return statSync(join(dir, 'session.jsonl')).mtimeMs } catch { return 0 } }
  return found.sort((a, b) => written(b) - written(a))
}
