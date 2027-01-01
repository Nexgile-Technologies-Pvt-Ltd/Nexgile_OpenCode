/** Reads a file for what stands beside its changed lines: their numbers and the rest of a line. */
import { readFileSync, statSync } from 'node:fs'

const READABLE_FILE = 2_000_000

/** For the numbers of changed lines. A large or strange file goes without them. */
const known = new Map<string, { key: string; text: string | null }>()
export function readSmall(path: string): string | null {
  try {
    const stat = statSync(path)
    if (!stat.isFile() || stat.size > READABLE_FILE) return null
    const key = `${stat.mtimeMs}:${stat.size}`
    const before = known.get(path)
    if (before?.key === key) return before.text
    const text = readFileSync(path, 'utf8')
    if (known.size > 50) known.clear()
    known.set(path, { key, text })
    return text
  } catch {
    return null
  }
}
