/**
 * Three-way merge of an artifact's text (ART-39, #272): the person's unsaved edits ("mine") and
 * a version the agent saved meanwhile ("theirs"), both made from the version the person started
 * editing ("base"). Line based, as diff3: a region only one side changed takes that side; a
 * region both changed the same way is taken once; a region both changed differently is a
 * conflict, written with both texts between markers so no text is lost.
 *
 * Changes that touch different lines merge cleanly, even when the lines are next to each other
 * (two paragraphs of a document are two regions). Two insertions at the same place are a
 * conflict unless they are the same text.
 *
 * Pure and browser-safe.
 */

export interface MergeConflictLabels {
  mine: string
  theirs: string
}

export interface Merge3Result {
  text: string
  /** Number of conflicting regions written with markers */
  conflicts: number
}

/** A side's change: base lines [baseStart, baseEnd) became side lines [sideStart, sideEnd). */
interface Hunk {
  baseStart: number
  baseEnd: number
  sideStart: number
  sideEnd: number
}

function splitLines(text: string): string[] {
  if (text === '') return []
  // Keep each line's own ending, so a merge writes back exactly what each side had.
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/** Matched line pairs (base index, side index), in order: a longest common subsequence. */
function lcsPairs(base: string[], side: string[]): Array<[number, number]> {
  let start = 0
  while (start < base.length && start < side.length && base[start] === side[start]) start += 1
  let endBase = base.length
  let endSide = side.length
  while (endBase > start && endSide > start && base[endBase - 1] === side[endSide - 1]) {
    endBase -= 1
    endSide -= 1
  }
  const pairs: Array<[number, number]> = []
  for (let i = 0; i < start; i += 1) pairs.push([i, i])

  const n = endBase - start
  const m = endSide - start
  if (n > 0 && m > 0) {
    // Lines as small integers, then the classic table on the middle part only.
    const ids = new Map<string, number>()
    const id = (line: string) => {
      let v = ids.get(line)
      if (v === undefined) {
        v = ids.size
        ids.set(line, v)
      }
      return v
    }
    const a = Int32Array.from({ length: n }, (_, i) => id(base[start + i]!))
    const b = Int32Array.from({ length: m }, (_, j) => id(side[start + j]!))
    const width = m + 1
    const table = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        pairs.push([start + i, start + j])
        i += 1
        j += 1
      } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i += 1
      else j += 1
    }
  }

  for (let k = 0; k < base.length - endBase; k += 1) pairs.push([endBase + k, endSide + k])
  return pairs
}

function hunksOf(base: string[], side: string[]): Hunk[] {
  const hunks: Hunk[] = []
  let b = 0
  let s = 0
  for (const [pb, ps] of [...lcsPairs(base, side), [base.length, side.length] as [number, number]]) {
    if (pb > b || ps > s) hunks.push({ baseStart: b, baseEnd: pb, sideStart: s, sideEnd: ps })
    b = pb + 1
    s = ps + 1
  }
  return hunks
}

function overlaps(a: { baseStart: number; baseEnd: number }, b: { baseStart: number; baseEnd: number }): boolean {
  if (a.baseStart === a.baseEnd && b.baseStart === b.baseEnd) return a.baseStart === b.baseStart
  if (a.baseStart === a.baseEnd) return b.baseStart < a.baseStart && a.baseStart < b.baseEnd
  if (b.baseStart === b.baseEnd) return a.baseStart < b.baseStart && b.baseStart < a.baseEnd
  return a.baseStart < b.baseEnd && b.baseStart < a.baseEnd
}

/** The side's lines for base range [lo, hi): the base lines, with the side's hunks in that range applied. */
function sideText(base: string[], side: string[], hunks: Hunk[], lo: number, hi: number): string[] {
  const out: string[] = []
  let p = lo
  for (const h of hunks) {
    while (p < h.baseStart) out.push(base[p++]!)
    out.push(...side.slice(h.sideStart, h.sideEnd))
    p = h.baseEnd
  }
  while (p < hi) out.push(base[p++]!)
  return out
}

/**
 * A part of a three-way merge: text both sides agree on after the merge (`merged`), or a region both sides changed
 * differently (`conflict`), with each side's lines and the base's lines it replaced. Joining the `merged` texts and,
 * for each conflict, one side's text gives the merge with that side taken there (SPC-13's "Keep ours" and "Take
 * theirs" per region).
 */
export type Merge3Chunk = { kind: 'merged'; text: string } | { kind: 'conflict'; mine: string; theirs: string; base: string }

/** The merge as chunks (see `Merge3Chunk`); adjacent merged text is one chunk. */
export function merge3Chunks(base: string, mine: string, theirs: string): Merge3Chunk[] {
  const whole = (text: string): Merge3Chunk[] => (text === '' ? [] : [{ kind: 'merged', text }])
  if (mine === theirs) return whole(mine)
  if (mine === base) return whole(theirs)
  if (theirs === base) return whole(mine)

  const b = splitLines(base)
  const m = splitLines(mine)
  const t = splitLines(theirs)
  const mineHunks = hunksOf(b, m).map((h) => ({ ...h, side: 'mine' as const }))
  const theirHunks = hunksOf(b, t).map((h) => ({ ...h, side: 'theirs' as const }))
  const all = [...mineHunks, ...theirHunks].sort((x, y) => x.baseStart - y.baseStart || x.baseEnd - y.baseEnd)

  // Group hunks whose base ranges overlap (insertions at one point included).
  const groups: Array<typeof all> = []
  for (const h of all) {
    const last = groups[groups.length - 1]
    if (last && last.some((g) => overlaps(g, h))) last.push(h)
    else groups.push([h])
  }

  const chunks: Merge3Chunk[] = []
  let merged: string[] = []
  const flush = () => {
    if (merged.length > 0) chunks.push({ kind: 'merged', text: merged.join('') })
    merged = []
  }
  let p = 0
  for (const group of groups) {
    const lo = Math.min(...group.map((h) => h.baseStart))
    const hi = Math.max(...group.map((h) => h.baseEnd))
    while (p < lo) merged.push(b[p++]!)
    const mineIn = group.filter((h) => h.side === 'mine')
    const theirsIn = group.filter((h) => h.side === 'theirs')
    const mineLines = sideText(b, m, mineIn, lo, hi)
    const theirLines = sideText(b, t, theirsIn, lo, hi)
    if (theirsIn.length === 0) merged.push(...mineLines)
    else if (mineIn.length === 0) merged.push(...theirLines)
    else if (mineLines.join('') === theirLines.join('')) merged.push(...mineLines)
    else {
      flush()
      chunks.push({ kind: 'conflict', mine: mineLines.join(''), theirs: theirLines.join(''), base: b.slice(lo, hi).join('') })
    }
    p = hi
  }
  while (p < b.length) merged.push(b[p++]!)
  flush()
  return chunks
}

export function merge3(base: string, mine: string, theirs: string, labels: MergeConflictLabels = { mine: 'Your edits', theirs: 'Agent version' }): Merge3Result {
  if (mine === theirs) return { text: mine, conflicts: 0 }
  if (mine === base) return { text: theirs, conflicts: 0 }
  if (theirs === base) return { text: mine, conflicts: 0 }

  const out: string[] = []
  let conflicts = 0
  const withNewline = (text: string) => (text !== '' && !text.endsWith('\n') ? `${text}\n` : text)
  for (const chunk of merge3Chunks(base, mine, theirs)) {
    if (chunk.kind === 'merged') {
      out.push(chunk.text)
      continue
    }
    conflicts += 1
    if (out.length > 0) out[out.length - 1] = withNewline(out[out.length - 1]!)
    out.push(`<<<<<<< ${labels.mine}\n`, withNewline(chunk.mine), '=======\n', withNewline(chunk.theirs), `>>>>>>> ${labels.theirs}\n`)
  }
  return { text: out.join(''), conflicts }
}

/** Whether a text still holds conflict markers a merge wrote. */
export function hasConflictMarkers(text: string): boolean {
  return /^<<<<<<< .*\n[\s\S]*?^=======\n[\s\S]*?^>>>>>>> .*$/m.test(text)
}
