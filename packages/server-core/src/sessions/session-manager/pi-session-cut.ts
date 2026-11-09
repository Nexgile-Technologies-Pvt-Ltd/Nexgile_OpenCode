/**
 * Find where to cut a Pi session file so its context ends just before a given prompt.
 *
 * Restore (KR-107) forks the Pi session at a turn anchor. The anchor sidecar (turn-anchors.ts) only
 * has entries when the provider gives assistant messages an id, which OpenAI-compatible endpoints
 * often don't. This reads the Pi session file instead: it walks the active branch (leaf back to
 * root), finds the user entry that carried the prompt, and returns that entry's parent, the leaf
 * the conversation had right before the prompt.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'

interface PiEntry {
  type?: string
  id?: string
  parentId?: string | null
  message?: { role?: string; content?: unknown }
}

/** The session file Pi resumes: the most recently written `.jsonl` (as pi-agent-server picks it). */
export function findMostRecentPiSessionFile(piSessionsDir: string): string | null {
  if (!existsSync(piSessionsDir)) return null
  let best: { path: string; mtime: number } | null = null
  for (const name of readdirSync(piSessionsDir)) {
    if (!name.endsWith('.jsonl')) continue
    const path = join(piSessionsDir, name)
    const mtime = statSync(path).mtimeMs
    if (!best || mtime > best.mtime) best = { path, mtime }
  }
  return best?.path ?? null
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map(part => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') ? (part as { text: string }).text : '')
      .join('\n')
  }
  return ''
}

/**
 * The entry id to cut at so the context ends right before the prompt, `null` when the prompt was
 * the first message of the context, or `undefined` when it cannot be found.
 *
 * @param prompt the prompt's text as the user wrote it (Pi's entry wraps it with context)
 * @param occurrenceFromEnd 1 for the latest user entry holding that text, 2 for the one before, …
 *   (the same text can be sent more than once; later copies are dropped too)
 */
export function findPiCutBeforePrompt(piSessionsDir: string, prompt: string, occurrenceFromEnd: number): string | null | undefined {
  const needle = prompt.trim()
  if (!needle || occurrenceFromEnd < 1) return undefined
  const file = findMostRecentPiSessionFile(piSessionsDir)
  if (!file) return undefined

  const byId = new Map<string, PiEntry>()
  let leafId: string | undefined
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue
    let entry: PiEntry
    try {
      entry = JSON.parse(line) as PiEntry
    } catch {
      continue
    }
    if (entry.type === 'session' || !entry.id) continue
    byId.set(entry.id, entry)
    leafId = entry.id // Pi's leaf is the last entry in the file
  }

  let seen = 0
  const visited = new Set<string>()
  for (let id = leafId; id && !visited.has(id); id = byId.get(id)?.parentId ?? undefined) {
    visited.add(id)
    const entry = byId.get(id)
    if (!entry) return undefined
    if (entry.type !== 'message' || entry.message?.role !== 'user') continue
    if (!textOf(entry.message.content).includes(needle)) continue
    seen++
    if (seen === occurrenceFromEnd) return entry.parentId ?? null
  }
  return undefined
}
