/**
 * Splits a file into chunks for the codebase index. Chunks start at symbol definitions where
 * possible, so a search hit tends to be a whole function or class, not half of two.
 */

import type { CodeSymbol } from './symbols.ts'

export interface ChunkRange {
  /** 1-based, inclusive. */
  start: number
  /** 1-based, inclusive. */
  end: number
}

export const CHUNK_MIN_LINES = 12
export const CHUNK_MAX_LINES = 80
const CHUNK_SPLIT_LINES = 60

export function chunkLines(lineCount: number, symbols: readonly CodeSymbol[]): ChunkRange[] {
  if (lineCount <= 0) return []
  if (lineCount <= CHUNK_MAX_LINES && symbols.length <= 1) return [{ start: 1, end: lineCount }]

  // Segments between definitions
  const boundaries = [...new Set(symbols.map(s => s.line).filter(l => l > 1 && l <= lineCount))].sort((a, b) => a - b)
  const segments: ChunkRange[] = []
  let start = 1
  for (const line of boundaries) {
    segments.push({ start, end: line - 1 })
    start = line
  }
  segments.push({ start, end: lineCount })

  // Merge short segments forward (a short preamble joins the definition after it)
  const merged: ChunkRange[] = []
  for (const segment of segments) {
    const last = merged[merged.length - 1]
    if (last && last.end - last.start + 1 < CHUNK_MIN_LINES && segment.end - last.start + 1 <= CHUNK_MAX_LINES) {
      last.end = segment.end
    } else {
      merged.push({ ...segment })
    }
  }
  // A short tail joins the chunk before it
  if (merged.length > 1) {
    const tail = merged[merged.length - 1]!
    const prev = merged[merged.length - 2]!
    if (tail.end - tail.start + 1 < CHUNK_MIN_LINES && tail.end - prev.start + 1 <= CHUNK_MAX_LINES) {
      prev.end = tail.end
      merged.pop()
    }
  }

  // Split long segments into fixed windows
  const out: ChunkRange[] = []
  for (const segment of merged) {
    let s = segment.start
    while (segment.end - s + 1 > CHUNK_MAX_LINES) {
      out.push({ start: s, end: s + CHUNK_SPLIT_LINES - 1 })
      s += CHUNK_SPLIT_LINES
    }
    out.push({ start: s, end: segment.end })
  }
  return out
}
