/**
 * Line diff and hunk operations for reviewing the agent's file changes.
 *
 * A "hunk" here is one contiguous block of changed lines (no context lines),
 * so each one can be accepted or rejected on its own. Lines keep their line
 * terminators, which makes every operation an exact, lossless splice: joining
 * the lines back gives the original text byte for byte (CRLF, missing final
 * newline and all).
 */

export interface ReviewHunk {
  /** Stable for a given (baseline, current) pair; changes when either side changes. */
  id: string
  /** 0-based index of the first replaced line in the baseline. */
  oldStart: number
  /** Baseline lines this hunk replaces (with terminators). Empty for a pure addition. */
  oldLines: string[]
  /** 0-based index of the first line in the current file. */
  newStart: number
  /** Current lines (with terminators). Empty for a pure deletion. */
  newLines: string[]
}

/** Split text into lines, keeping each line's terminator. '' → []. */
export function splitLines(text: string): string[] {
  if (!text) return []
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/** FNV-1a 32-bit, hex. Enough to tell hunks apart; not a security hash. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function hunkId(oldStart: number, newStart: number, oldLines: string[], newLines: string[]): string {
  return `h${oldStart}-${newStart}-${fnv1a(oldLines.join('') + '\u0000' + newLines.join(''))}`
}

type EditOp = 'equal' | 'delete' | 'insert'

/**
 * Myers' O((N+M)·D) shortest edit script over two line arrays.
 * Returns the operations in order (equal / delete from a / insert from b).
 */
function myersOps(a: string[], b: string[]): EditOp[] {
  const n = a.length
  const m = b.length
  const max = n + m
  if (max === 0) return []
  const offset = max
  let v = new Int32Array(2 * max + 2)
  const trace: Int32Array[] = []

  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice())
    const next = v.slice()
    for (let k = -d; k <= d; k += 2) {
      let x: number
      if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) {
        x = v[offset + k + 1]! // move down (insertion)
      } else {
        x = v[offset + k - 1]! + 1 // move right (deletion)
      }
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) { x++; y++ }
      next[offset + k] = x
      if (x >= n && y >= m) {
        trace.push(next)
        v = next
        break outer
      }
    }
    v = next
  }

  // Backtrack through the saved frontiers.
  const ops: EditOp[] = []
  let x = n
  let y = m
  for (let d = trace.length - 2; d >= 0 && (x > 0 || y > 0); d--) {
    const frontier = trace[d]!
    const k = x - y
    let prevK: number
    if (k === -d || (k !== d && frontier[offset + k - 1]! < frontier[offset + k + 1]!)) {
      prevK = k + 1
    } else {
      prevK = k - 1
    }
    const prevX = d === 0 ? 0 : frontier[offset + prevK]!
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      ops.push('equal')
      x--
      y--
    }
    if (d === 0) break
    if (x === prevX) {
      ops.push('insert')
      y--
    } else {
      ops.push('delete')
      x--
    }
  }
  while (x > 0 && y > 0) { ops.push('equal'); x--; y-- }
  while (x > 0) { ops.push('delete'); x-- }
  while (y > 0) { ops.push('insert'); y-- }
  return ops.reverse()
}

/** Compute the change blocks that turn `before` into `after`. */
export function computeHunks(before: string, after: string): ReviewHunk[] {
  if (before === after) return []
  const a = splitLines(before)
  const b = splitLines(after)

  // Trim the common prefix and suffix first; agent edits are usually small.
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) suffix++

  const midA = a.slice(prefix, a.length - suffix)
  const midB = b.slice(prefix, b.length - suffix)
  const ops = myersOps(midA, midB)

  const hunks: ReviewHunk[] = []
  let i = 0 // index into midA
  let j = 0 // index into midB
  let current: { oldStart: number; newStart: number; oldLines: string[]; newLines: string[] } | null = null
  const flush = () => {
    if (!current) return
    hunks.push({ ...current, id: hunkId(current.oldStart, current.newStart, current.oldLines, current.newLines) })
    current = null
  }
  for (const op of ops) {
    if (op === 'equal') {
      flush()
      i++
      j++
      continue
    }
    if (!current) current = { oldStart: prefix + i, newStart: prefix + j, oldLines: [], newLines: [] }
    if (op === 'delete') {
      current.oldLines.push(midA[i]!)
      i++
    } else {
      current.newLines.push(midB[j]!)
      j++
    }
  }
  flush()
  return hunks
}

export class HunkConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HunkConflictError'
  }
}

function sameLines(actual: string[], expected: string[]): boolean {
  if (actual.length !== expected.length) return false
  for (let i = 0; i < actual.length; i++) if (actual[i] !== expected[i]) return false
  return true
}

/** Undo one hunk in the current text: put the baseline lines back. */
export function revertHunk(current: string, hunk: ReviewHunk): string {
  const lines = splitLines(current)
  const actual = lines.slice(hunk.newStart, hunk.newStart + hunk.newLines.length)
  if (!sameLines(actual, hunk.newLines)) {
    throw new HunkConflictError('The file changed since this diff was computed.')
  }
  lines.splice(hunk.newStart, hunk.newLines.length, ...hunk.oldLines)
  return lines.join('')
}

/** Fold one hunk into the baseline, so it no longer shows as a pending change. */
export function acceptHunk(baseline: string, hunk: ReviewHunk): string {
  const lines = splitLines(baseline)
  const actual = lines.slice(hunk.oldStart, hunk.oldStart + hunk.oldLines.length)
  if (!sameLines(actual, hunk.oldLines)) {
    throw new HunkConflictError('The review baseline changed since this diff was computed.')
  }
  lines.splice(hunk.oldStart, hunk.oldLines.length, ...hunk.newLines)
  return lines.join('')
}

/** Count added and removed lines across hunks. */
export function hunkStats(hunks: ReviewHunk[]): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const hunk of hunks) {
    additions += hunk.newLines.length
    deletions += hunk.oldLines.length
  }
  return { additions, deletions }
}
