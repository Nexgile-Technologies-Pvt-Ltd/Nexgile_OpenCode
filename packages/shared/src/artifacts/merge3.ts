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
  /**
   * The text is a Markdown document: the markers are bold lines between blank lines. Git's own would change what stands
   * beside them, as `=======` makes the paragraph above it a heading, and `>>>>>>>` is a quote in a quote.
   */
  markdown?: boolean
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

/**
 * The most cells the exact line comparison fills (64 MB of numbers): the changed part of two texts of about 4,000 lines
 * each. A larger part is cut first at lines that occur once on each side (as patience diff does), so a long file, such
 * as an API contract of 60,000 lines, takes neither the memory nor the minutes of a table of all its line pairs.
 */
const MAX_TABLE_CELLS = 16_000_000

/** Matched pairs of `a[aLo, aHi)` and `b[bLo, bHi)` from the classic table, appended to `pairs`. */
function tablePairs(a: Int32Array, b: Int32Array, aLo: number, aHi: number, bLo: number, bHi: number, pairs: Array<[number, number]>): void {
  const n = aHi - aLo
  const m = bHi - bLo
  const width = m + 1
  const table = new Uint32Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[aLo + i] === b[bLo + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    }
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[aLo + i] === b[bLo + j]) {
      pairs.push([aLo + i, bLo + j])
      i += 1
      j += 1
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i += 1
    else j += 1
  }
}

/** The lines that occur once in `a[aLo, aHi)` and once in `b[bLo, bHi)`, as the longest run of pairs in order on both sides. */
function anchorsOf(a: Int32Array, b: Int32Array, aLo: number, aHi: number, bLo: number, bHi: number): Array<[number, number]> {
  const once = (line: Int32Array, lo: number, hi: number) => {
    const at = new Map<number, number>()
    for (let i = lo; i < hi; i += 1) at.set(line[i]!, at.has(line[i]!) ? -1 : i)
    return at
  }
  const inA = once(a, aLo, aHi)
  const inB = once(b, bLo, bHi)
  const shared: Array<[number, number]> = []
  for (const [line, i] of inA) {
    const j = i < 0 ? undefined : inB.get(line)
    if (j !== undefined && j >= 0) shared.push([i, j])
  }
  // `shared` is in the order of `a`: the longest increasing run of its `b` places
  const tails: number[] = []
  const before = new Int32Array(shared.length)
  for (let k = 0; k < shared.length; k += 1) {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (shared[tails[mid]!]![1] < shared[k]![1]) lo = mid + 1
      else hi = mid
    }
    before[k] = lo > 0 ? tails[lo - 1]! : -1
    tails[lo] = k
  }
  const out: Array<[number, number]> = []
  for (let k = tails.length > 0 ? tails[tails.length - 1]! : -1; k >= 0; k = before[k]!) out.push(shared[k]!)
  return out.reverse()
}

/** Matched line pairs (base index, side index), in order: a longest common subsequence, or close to one for a long change. */
function lcsPairs(base: string[], side: string[]): Array<[number, number]> {
  // Lines as small integers.
  const ids = new Map<string, number>()
  const numbered = (lines: string[]) =>
    Int32Array.from(lines, (line) => {
      let v = ids.get(line)
      if (v === undefined) {
        v = ids.size
        ids.set(line, v)
      }
      return v
    })
  const a = numbered(base)
  const b = numbered(side)
  const pairs: Array<[number, number]> = []

  // The parts still to compare, the first on top; a part is `[aLo, aHi, bLo, bHi]`.
  const parts: Array<[number, number, number, number]> = [[0, a.length, 0, b.length]]
  while (parts.length > 0) {
    let [aLo, aHi, bLo, bHi] = parts.pop()!
    while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) pairs.push([aLo++, bLo++])
    let same = 0
    while (aHi > aLo && bHi > bLo && a[aHi - 1] === b[bHi - 1]) {
      aHi -= 1
      bHi -= 1
      same += 1
    }
    if (same > 0 && aLo < aHi && bLo < bHi) {
      // the equal end comes after what is between: compared as a part of its own
      parts.push([aHi, aHi + same, bHi, bHi + same])
      same = 0
    }
    if (aLo < aHi && bLo < bHi) {
      if ((aHi - aLo + 1) * (bHi - bLo + 1) <= MAX_TABLE_CELLS) tablePairs(a, b, aLo, aHi, bLo, bHi, pairs)
      else {
        // without a shared line that occurs once, the whole part counts as changed
        const anchors = anchorsOf(a, b, aLo, aHi, bLo, bHi)
        if (anchors.length > 0) {
          const between: Array<[number, number, number, number]> = []
          let [i, j] = [aLo, bLo]
          for (const [x, y] of anchors) {
            between.push([i, x + 1, j, y + 1])
            i = x + 1
            j = y + 1
          }
          between.push([i, aHi, j, bHi])
          for (let k = between.length - 1; k >= 0; k -= 1) parts.push(between[k]!)
        }
      }
    }
    for (let k = 0; k < same; k += 1) pairs.push([aHi + k, bHi + k])
  }
  return pairs
}

/**
 * The same pairs, each moved to the first line that is equal to it after the pair before. A paragraph added between two
 * blank lines came with the blank line before it or with the one after it, whichever the comparison met first. Without
 * one rule for both sides, two paragraphs added at one place would count as added at two, and both would be kept
 * without a word; a paragraph that both sides added would be there twice.
 */
function asEarlyAsPossible(base: string[], side: string[], pairs: Array<[number, number]>): Array<[number, number]> {
  let b = 0
  let s = 0
  // each line is looked at once: the lines passed over are part of the change before the pair
  return pairs.map(([pb, ps]) => {
    while (base[b] !== side[ps]) b += 1
    while (side[s] !== base[b]) s += 1
    return [b++, s++]
  })
}

function hunksOf(base: string[], side: string[]): Hunk[] {
  const hunks: Hunk[] = []
  let b = 0
  let s = 0
  const pairs = asEarlyAsPossible(base, side, lcsPairs(base, side))
  pairs.push([base.length, side.length])
  for (const [pb, ps] of pairs) {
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
    for (let i = h.sideStart; i < h.sideEnd; i += 1) out.push(side[i]!)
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
  // one by one: a spread of a long file's lines is more arguments than a call takes
  const keep = (lines: string[]) => {
    for (const line of lines) merged.push(line)
  }
  const flush = () => {
    if (merged.length > 0) chunks.push({ kind: 'merged', text: merged.join('') })
    merged = []
  }
  let p = 0
  for (const group of groups) {
    const lo = group[0]!.baseStart // sorted by it
    const hi = group.reduce((end, h) => Math.max(end, h.baseEnd), lo)
    while (p < lo) merged.push(b[p++]!)
    const mineIn = group.filter((h) => h.side === 'mine')
    const theirsIn = group.filter((h) => h.side === 'theirs')
    const mineLines = sideText(b, m, mineIn, lo, hi)
    const theirLines = sideText(b, t, theirsIn, lo, hi)
    if (theirsIn.length === 0) keep(mineLines)
    else if (mineIn.length === 0) keep(theirLines)
    else if (mineLines.join('') === theirLines.join('')) keep(mineLines)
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
      // A blank line below the last marker of a Markdown document, unless the text begins with one
      out.push(labels.markdown && conflicts > 0 && !/^\r?\n/.test(chunk.text) ? `\n${chunk.text}` : chunk.text)
      continue
    }
    conflicts += 1
    if (out.length > 0) out[out.length - 1] = withNewline(out[out.length - 1]!)
    if (labels.markdown) {
      const before = out.length > 0 && !/(^|\n)\r?\n$/.test(out.at(-1)!) ? '\n' : ''
      out.push(`${before}**▼ ${labels.mine}**\n\n`, withNewline(chunk.mine), `\n**▼ ${labels.theirs}**\n\n`, withNewline(chunk.theirs), `\n**▲ ${labels.mine} / ${labels.theirs}**\n`)
      continue
    }
    out.push(`<<<<<<< ${labels.mine}\n`, withNewline(chunk.mine), '=======\n', withNewline(chunk.theirs), `>>>>>>> ${labels.theirs}\n`)
  }
  return { text: out.join(''), conflicts }
}

/**
 * Whether a text still holds a conflict marker of a merge. The first or the last line of one is enough: a person who
 * resolves a conflict by hand forgets one of the three more often than all of them. A `=======` alone is not, because
 * Markdown underlines a heading with it.
 */
export function hasConflictMarkers(text: string): boolean {
  return /^(?:<{7}|>{7}) .*$/m.test(text)
}
