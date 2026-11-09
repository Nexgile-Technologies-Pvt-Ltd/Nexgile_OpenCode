import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Session data folders under a profile's config dir (each has a session.jsonl). */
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
  return found
}
