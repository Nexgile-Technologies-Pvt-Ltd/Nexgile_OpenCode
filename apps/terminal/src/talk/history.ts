/** What a person wrote in a folder, for the up key. One line for each message, so that two programs can write at the same time. */
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { overwriteFileSync } from '@nexgile/shared/utils/overwrite'

const KEPT = 500
const MOST_BYTES = 2_000_000

export interface History {
  entries: string[]
  add(text: string): void
}

export function openHistory(configDir: string, folder: string): History {
  const file = join(configDir, 'terminal', `history-${createHash('sha256').update(folder).digest('hex').slice(0, 16)}.jsonl`)
  let entries: string[] = []
  try {
    entries = readFileSync(file, 'utf8').split('\n').flatMap((line) => {
      try {
        const text: unknown = line ? JSON.parse(line) : null
        return typeof text === 'string' ? [text] : []
      } catch {
        return []
      }
    }).slice(-KEPT)
    if (statSync(file).size > MOST_BYTES) overwriteFileSync(file, entries.map((text) => `${JSON.stringify(text)}\n`).join(''), { mode: 0o600 })
  } catch { /* none yet */ }
  return {
    entries,
    add(text) {
      if (entries.at(-1) === text) return
      entries.push(text)
      try {
        mkdirSync(join(configDir, 'terminal'), { recursive: true, mode: 0o700 })
        appendFileSync(file, `${JSON.stringify(text)}\n`, { mode: 0o600 })
      } catch { /* a folder that cannot be written: the up key works for this run */ }
    },
  }
}
