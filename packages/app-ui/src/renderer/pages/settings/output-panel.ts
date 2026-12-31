/**
 * Pure helpers for the Output panel (Settings → Output): merging live lines,
 * filtering and turning lines into text for Copy.
 */

import { matchesSearchSubstring } from '@nexgile/shared/search'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { OutputLogEntry } from '@nexgile/shared/output-logs'

/** Lines the panel keeps per channel (the main process keeps the same). */
export const OUTPUT_PANEL_MAX_LINES = 2000

/** Add new lines to a channel's list: no duplicates (by seq), oldest first, capped. */
export function mergeOutputLines(current: OutputLogEntry[], incoming: OutputLogEntry[], max = OUTPUT_PANEL_MAX_LINES): OutputLogEntry[] {
  if (incoming.length === 0) return current
  const lastSeq = current.length > 0 ? current[current.length - 1]!.seq : 0
  const fresh = incoming.filter(e => e.seq > lastSeq)
  if (fresh.length === 0) return current
  const merged = current.concat(fresh)
  return merged.length > max ? merged.slice(merged.length - max) : merged
}

export interface OutputFilter {
  /** Only this source ('' = all) */
  source: string
  /** Case-insensitive text in the message or source ('' = all) */
  query: string
  /** Hide info/debug lines */
  problemsOnly: boolean
}

export function filterOutputLines(lines: OutputLogEntry[], filter: OutputFilter): OutputLogEntry[] {
  const query = filter.query.trim().toLowerCase()
  return lines.filter(line => {
    if (filter.source && line.source !== filter.source) return false
    if (filter.problemsOnly && line.level !== 'warn' && line.level !== 'error') return false
    if (!matchesSearchSubstring(query, line.message, line.source)) return false
    return true
  })
}

/** Distinct sources, sorted, for the source filter. */
export function outputSources(lines: OutputLogEntry[]): string[] {
  return [...new Set(lines.map(l => l.source))].sort((a, b) => a.localeCompare(b, shownLocale()))
}

/** `HH:MM:SS.mmm` in local time. */
export function formatOutputTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

/** One line as text, the way the panel shows it (used by Copy). */
export function formatOutputLine(line: OutputLogEntry): string {
  const date = new Date(line.ts)
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return `${day} ${formatOutputTime(line.ts)} [${line.level}] [${line.source}] ${line.message}`
}

/** Human-readable size: 512 B, 1.5 KB, 2.0 MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
