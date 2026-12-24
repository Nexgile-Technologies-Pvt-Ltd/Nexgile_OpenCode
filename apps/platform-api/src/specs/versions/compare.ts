/**
 * Compare two texts of one document (SPC-06 step 3, `specs.versions.compare`): split both into top-level blocks with
 * SPC-15's `splitSpecBlocks`, pair equal blocks by their text without the line breaks after it (Myers' shortest edit
 * script over the blocks), and run the line diff (`diffLines` of `@nexgile/shared/artifacts/version-diff`) only inside
 * each run of blocks that differ. So the line diff's `LCS_MAX_CELLS` applies to one changed region, never to the whole document, and two edits
 * far apart are two hunks.
 *
 * Pure. Line numbers are those of the whole texts (1-based), as the side-by-side view shows them.
 */
import { diffLines, sideBySideRows, type DiffLine } from '@nexgile/shared/artifacts/version-diff'
import { splitSpecBlocks, type SpecDocumentKind } from '@nexgile/spec-editor'

export interface CompareRange {
  startLine: number
  lineCount: number
  blocks: string[]
}

export interface CompareHunk {
  from: CompareRange
  to: CompareRange
  lines: DiffLine[]
}

export interface CompareStats {
  addedLines: number
  removedLines: number
  changedLines: number
  changedBlocks: number
}

export interface CompareResult {
  hunks: CompareHunk[]
  stats: CompareStats
  fromLines: number
  toLines: number
}

/** Past this many block edits `blockScript` anchors on the blocks unique on both sides instead (memory grows with its square). */
export const MAX_BLOCK_EDITS = 2000

/** Lines of a text as the line diff counts them (a final newline ends the last line; it does not start another). */
export function lineCount(text: string): number {
  if (text === '') return 0
  let n = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++
  return text.endsWith('\n') ? n : n + 1
}

/** One step of a script: `a` and `b` index the two sides (for `removed`, `b` is where it happens, and the other way round). */
export type Op = { kind: 'same' | 'removed' | 'added'; a: number; b: number }

/**
 * Myers' O((N+M)D) shortest edit script of `a` → `b` (equal when `===`), as `same`, `removed` and `added` steps in
 * order; null when it needs more than `maxEdits` edits.
 */
export function editScript(a: readonly string[], b: readonly string[], maxEdits = MAX_BLOCK_EDITS): Op[] | null {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, maxEdits)
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  let found = -1
  outer: for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        trace.push(v.slice(offset - d, offset + d + 1))
        found = d
        break outer
      }
    }
    trace.push(v.slice(offset - d, offset + d + 1))
  }
  if (found < 0) return null
  // walk back through the trace: trace[d][k + d] is the furthest x on diagonal k after d edits
  const ops: Op[] = []
  let x = n
  let y = m
  for (let d = found; d > 0; d--) {
    const prev = trace[d - 1]!
    const at = (k: number) => prev[k + (d - 1)]!
    const k = x - y
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1))
    const prevK = down ? k + 1 : k - 1
    const prevX = at(prevK)
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) ops.push({ kind: 'same', a: --x, b: --y })
    if (down) ops.push({ kind: 'added', a: x, b: --y })
    else ops.push({ kind: 'removed', a: --x, b: y })
  }
  while (x > 0 && y > 0) ops.push({ kind: 'same', a: --x, b: --y })
  return ops.reverse()
}

/**
 * Blocks unique on both sides, in an order both share (the longest increasing run of their positions in `b`, by
 * patience sorting): the anchors of a script too long for `editScript`.
 */
function uniqueAnchors(a: readonly string[], a0: number, a1: number, b: readonly string[], b0: number, b1: number): Array<[number, number]> {
  const count = new Map<string, { na: number; nb: number; ia: number; ib: number }>()
  for (let i = a0; i < a1; i++) {
    const c = count.get(a[i]!) ?? { na: 0, nb: 0, ia: i, ib: -1 }
    c.na++
    count.set(a[i]!, c)
  }
  for (let j = b0; j < b1; j++) {
    const c = count.get(b[j]!)
    if (!c) continue
    c.nb++
    c.ib = j
  }
  const pairs: Array<[number, number]> = []
  for (const c of count.values()) if (c.na === 1 && c.nb === 1) pairs.push([c.ia, c.ib])
  pairs.sort((x, y) => x[0] - y[0])
  // longest increasing subsequence of the `b` positions
  const tails: number[] = []
  const prev = new Array<number>(pairs.length).fill(-1)
  for (let i = 0; i < pairs.length; i++) {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (pairs[tails[mid]!]![1] < pairs[i]![1]) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1]!
    tails[lo] = i
  }
  const out: Array<[number, number]> = []
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) out.push(pairs[i]!)
  return out.reverse()
}

/**
 * The script of `a` → `b` with indices into the whole arrays: the shortest one (`editScript`) when it has at most
 * MAX_BLOCK_EDITS edits; else anchored on the blocks unique on both sides, with the shortest script between anchors,
 * and a run with neither as all removed then all added.
 */
export function blockScript(a: readonly string[], b: readonly string[], maxEdits = MAX_BLOCK_EDITS): Op[] {
  const ops: Op[] = []
  const range = (a0: number, a1: number, b0: number, b1: number, anchored: boolean): void => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) ops.push({ kind: 'same', a: a0++, b: b0++ })
    const tail: Op[] = []
    while (a1 > a0 && b1 > b0 && a[a1 - 1] === b[b1 - 1]) tail.push({ kind: 'same', a: --a1, b: --b1 })
    if (a0 < a1 || b0 < b1) {
      const script = editScript(a.slice(a0, a1), b.slice(b0, b1), maxEdits)
      if (script) for (const o of script) ops.push({ kind: o.kind, a: o.a + a0, b: o.b + b0 })
      else {
        const anchors = anchored ? [] : uniqueAnchors(a, a0, a1, b, b0, b1)
        if (anchors.length === 0) {
          for (let i = a0; i < a1; i++) ops.push({ kind: 'removed', a: i, b: b0 })
          for (let j = b0; j < b1; j++) ops.push({ kind: 'added', a: a1, b: j })
        } else {
          let ia = a0
          let ib = b0
          for (const [x, y] of anchors) {
            range(ia, x, ib, y, true)
            ops.push({ kind: 'same', a: x, b: y })
            ia = x + 1
            ib = y + 1
          }
          range(ia, a1, ib, b1, true)
        }
      }
    }
    for (let i = tail.length - 1; i >= 0; i--) ops.push(tail[i]!)
  }
  range(0, a.length, 0, b.length, false)
  return ops
}

/** A block without the line breaks after it: the last block of a text has fewer of them than the same block with others below it. */
function blockWords(block: string): string {
  let end = block.length
  while (end > 0 && block.charCodeAt(end - 1) === 10) end--
  return block.slice(0, end)
}

/** The hunks and stats of `from` → `to` for a document of `kind`. Blank lines more or fewer between two blocks are no change. */
export function compareMarkdown(from: string, to: string, kind: SpecDocumentKind): CompareResult {
  const a = from === '' ? [] : splitSpecBlocks(from, kind)
  const b = to === '' ? [] : splitSpecBlocks(to, kind)
  // the line each block starts on, and one past the last line at the end
  const starts = (blocks: string[], text: string) => {
    const out = new Array<number>(blocks.length + 1)
    let line = 1
    for (let i = 0; i < blocks.length; i++) {
      out[i] = line
      const block = blocks[i]!
      for (let at = block.indexOf('\n'); at >= 0; at = block.indexOf('\n', at + 1)) line++
    }
    out[blocks.length] = lineCount(text) + 1
    return out
  }
  const startA = starts(a, from)
  const startB = starts(b, to)
  // regions of changed blocks: [a0, a1) of `from` and [b0, b1) of `to`
  const regions: Array<{ a0: number; a1: number; b0: number; b1: number }> = []
  let open: { a0: number; a1: number; b0: number; b1: number } | null = null
  let ai = 0
  let bi = 0
  for (const op of blockScript(a.map(blockWords), b.map(blockWords))) {
    if (op.kind === 'same') {
      if (open) regions.push(open)
      open = null
      ai = op.a + 1
      bi = op.b + 1
      continue
    }
    open ??= { a0: ai, a1: ai, b0: bi, b1: bi }
    if (op.kind === 'removed') open.a1 = ai = op.a + 1
    else open.b1 = bi = op.b + 1
  }
  if (open) regions.push(open)
  const stats: CompareStats = { addedLines: 0, removedLines: 0, changedLines: 0, changedBlocks: 0 }
  const hunks = regions.map((r): CompareHunk => {
    const fromBlocks = a.slice(r.a0, r.a1)
    const toBlocks = b.slice(r.b0, r.b1)
    const fromStart = startA[r.a0]!
    const toStart = startB[r.b0]!
    const lines = diffLines(fromBlocks.join(''), toBlocks.join('')).map((l) => ({
      ...l,
      ...(l.oldNo !== undefined ? { oldNo: l.oldNo + fromStart - 1 } : {}),
      ...(l.newNo !== undefined ? { newNo: l.newNo + toStart - 1 } : {}),
    }))
    for (const row of sideBySideRows(lines)) {
      if (row.kind === 'added') stats.addedLines++
      else if (row.kind === 'removed') stats.removedLines++
      else if (row.kind === 'changed') stats.changedLines++
    }
    stats.changedBlocks += Math.max(fromBlocks.length, toBlocks.length)
    return {
      from: { startLine: fromStart, lineCount: startA[r.a1]! - fromStart, blocks: fromBlocks },
      to: { startLine: toStart, lineCount: startB[r.b1]! - toStart, blocks: toBlocks },
      lines,
    }
  })
  return { hunks, stats, fromLines: lineCount(from), toLines: lineCount(to) }
}
