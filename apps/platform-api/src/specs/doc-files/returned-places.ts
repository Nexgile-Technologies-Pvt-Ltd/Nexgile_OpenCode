/**
 * Where the comments and changes of a returned Word file (`doc-files/word-returned.ts`) are in the document as it is now
 * (SGN-3.3). The document is its text blocks without what open suggestions insert, as the file had them (`placedTexts`).
 *
 * - The blocks of the file and of the document are laid side by side by their fingerprints (`alignBlocks`), so that a
 *   block that says the same is found wherever it moved to, also among several that say the same, such as "1 EUR".
 * - A block that changed is one beside the same neighbour that shares most of its words.
 * - Inside a block the words are found by the text around them.
 *
 * `found` is said only of what cannot be mistaken: the same block, or the same words with the same text around them. A
 * tracked change is `found` only in a block that did not change since. Everything else is `unsure`, and what has no block
 * any more is `gone`.
 */
import type { PlacedText } from '@nexgile/spec-editor'
import type { ReturnedBlock, ReturnedFile, ReturnedItem, ReturnedMark, ReturnedSpan } from '../../doc-files/word-returned.ts'

export type ReturnedPlace = 'found' | 'unsure' | 'gone'

export interface Placed {
  place: ReturnedPlace
  /** Positions in the document; null when there is no text to name. */
  range: { from: number; to: number } | null
  /** Whether the item's own words are there, and not only the block they were in. */
  words: boolean
  /** The block the range begins in. */
  block: PlacedText | null
}
const GONE: Placed = { place: 'gone', range: null, words: false, block: null }

/** Where a block of the file is now: the block that says the same, or the gaps of the document it can only be in. */
type Counterpart = { same: number } | { between: [number, number][] }

/**
 * Lays the file's blocks beside the document's. A fingerprint that is once in both is a fixed point, wherever it moved
 * to; from each, equal neighbours are paired both ways. What is left is in the gap behind the block before it, or in the
 * one before the block behind it.
 */
export function alignBlocks(file: readonly string[], live: readonly string[]): Counterpart[] {
  const placesOf = (list: readonly string[]) => {
    const places = new Map<string, number[]>()
    for (const [i, print] of list.entries()) {
      const known = places.get(print)
      if (known) known.push(i)
      else places.set(print, [i])
    }
    return places
  }
  const [inFile, inLive] = [placesOf(file), placesOf(live)]
  const pairs = new Array<number>(file.length).fill(-1)
  const taken = new Array<boolean>(live.length).fill(false)
  const pair = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= file.length || j >= live.length || pairs[i] !== -1 || taken[j] || file[i] !== live[j]) return false
    pairs[i] = j
    return (taken[j] = true)
  }
  for (const [print, [i, more]] of inFile) {
    const there = inLive.get(print)
    if (more === undefined && there?.length === 1) pair(i!, there[0]!)
  }
  const fixed = pairs.flatMap((j, i) => (j >= 0 ? [i] : []))
  for (const i of fixed) for (let n = 1; pair(i + n, pairs[i]! + n); ) n++
  for (const i of fixed) for (let n = 1; pair(i - n, pairs[i]! - n); ) n++
  // the ends hold on to the ends of the document
  for (let i = 0; pair(i, i); ) i++
  for (let n = 1; pair(file.length - n, live.length - n); ) n++

  // the next and the previous taken block of the document, for each of its places
  const [next, previous] = [new Array<number>(live.length + 1).fill(live.length), new Array<number>(live.length + 1).fill(-1)]
  for (let j = live.length - 1; j >= 0; j--) next[j] = taken[j] ? j : next[j + 1]!
  for (let j = 1; j <= live.length; j++) previous[j] = taken[j - 1] ? j - 1 : previous[j - 1]!
  const behind = new Array<number>(file.length)
  for (let i = file.length - 1, j = live.length; i >= 0; i--) {
    behind[i] = j
    if (pairs[i]! >= 0) j = pairs[i]!
  }
  let before = -1
  return pairs.map((j, i): Counterpart => {
    if (j >= 0) {
      before = j
      return { same: j }
    }
    const gap = (from: number, to: number): [number, number][] => (from < to ? [[from, to]] : [])
    const between = gap(before + 1, next[before + 1]!)
    const other = gap(previous[behind[i]!]! + 1, behind[i]!)
    if (other[0] && other[0][1] !== between[0]?.[1]) between.push(...other)
    // the first there that says the same, in their order
    const same = inLive.get(file[i]!)?.find((k) => !taken[k] && between.some(([from, to]) => k >= from && k < to))
    if (same === undefined) return { between }
    taken[same] = true
    before = same
    return { same }
  })
}

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]|[\p{L}\p{N}]+/gu) ?? []

/** How much of their words two texts share, from 0 to 1. */
export function likeness(a: string, b: string): number {
  const [left, right] = [wordsOf(a), wordsOf(b)]
  if (left.length === 0 || right.length === 0) return 0
  const count = new Map<string, number>()
  for (const word of left) count.set(word, (count.get(word) ?? 0) + 1)
  let shared = 0
  for (const word of right) {
    const n = count.get(word) ?? 0
    if (n === 0) continue
    count.set(word, n - 1)
    shared++
  }
  return (2 * shared) / (left.length + right.length)
}

/** Below this, two blocks at the same place are different ones. */
const LIKE = 0.4
/** Blocks of one gap that a changed block is looked for in. */
const GAP_BLOCKS = 200
/** Characters of text on each side that tell equal words apart. */
const AROUND = 32
/** Words this long are found without the text around them. */
const LONG_WORDS = 16

const sharedEnd = (a: string, b: string) => {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}
const sharedStart = (a: string, b: string) => {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

/** Finds `source`'s characters `from`..`to` in `target`; `sure` says that the text around them is the same as well. */
export function findWords(target: string, source: string, from: number, to: number): { from: number; to: number; sure: boolean } | null {
  const words = source.slice(from, to)
  const [before, after] = [source.slice(Math.max(0, from - AROUND), from), source.slice(to, to + AROUND)]
  const starts: number[] = []
  if (words) for (let at = target.indexOf(words); at !== -1; at = target.indexOf(words, at + 1)) starts.push(at)
  else for (let at = 0; at <= target.length; at++) starts.push(at)
  let best = { at: -1, kept: -1 }
  let second = -1
  for (const at of starts) {
    const kept = sharedEnd(target.slice(Math.max(0, at - AROUND), at), before) + sharedStart(target.slice(at + words.length, at + words.length + AROUND), after)
    if (kept > best.kept) {
      second = best.kept
      best = { at, kept }
    } else if (kept > second) second = kept
  }
  if (best.at < 0 || best.kept === second) return null
  const around = before.length + after.length
  const alone = second < 0 && words.length >= LONG_WORDS
  if (!alone && best.kept < Math.min(8, around)) return null
  return { from: best.at, to: best.at + words.length, sure: best.kept >= Math.min(AROUND, around) }
}

/** The document beside the file: finds the place of each of its items. */
export class Places {
  private readonly counterparts = new Map<number, Counterpart>()
  /** How many of the file's blocks are not in the document any more as they were. */
  readonly changed: number
  readonly total: number

  constructor(
    private readonly live: readonly PlacedText[],
    file: Pick<ReturnedFile, 'marks'>,
    /** The document's number in the file. */
    private readonly document: number,
  ) {
    const marks = file.marks.filter((m) => m.document === document)
    const aligned = alignBlocks(
      marks.map((m) => m.fingerprint),
      live.map((b) => b.fingerprint),
    )
    for (const [i, mark] of marks.entries()) this.counterparts.set(mark.place, aligned[i]!)
    this.total = marks.length
    this.changed = aligned.filter((c) => !('same' in c)).length
  }

  /** The block of the document that `block` is now, and whether it says the same. */
  private find(block: ReturnedBlock): { live: PlacedText; same: boolean } | null {
    const near: ReturnedMark | null = block.mark ?? block.after
    const now = near && near.document === this.document ? this.counterparts.get(near.place) : undefined
    if (now && 'same' in now) return { live: this.live[now.same]!, same: block.mark !== null }
    // text without a mark is next to the block before it
    let best: { live: PlacedText; like: number } | null = null
    for (const [from, to] of now ? now.between : []) {
      for (const live of this.live.slice(from, Math.min(to, from + GAP_BLOCKS))) {
        const like = likeness(block.text, live.text)
        if (like >= LIKE && like > (best?.like ?? 0)) best = { live, like }
      }
    }
    return best && { live: best.live, same: false }
  }

  place(item: ReturnedItem, blocks: readonly ReturnedBlock[]): Placed {
    if (!item.span) return GONE
    const first = blocks[item.span.block]!
    const last = blocks[item.span.endBlock]!
    if (item.kind !== 'comment') return this.change(item.span, first, item.paragraph)
    if (first === last) return this.comment(first, item.span.from, item.span.to)
    // words over several blocks: from the first one's to the last one's, or what is left of them
    const start = this.comment(first, item.span.from, first.text.length)
    const end = this.comment(last, 0, item.span.to)
    if (!start.range || !end.range || end.range.to < start.range.from) return start.range ? { ...start, place: 'unsure' } : end.range ? { ...end, place: 'unsure' } : GONE
    return { place: start.place === 'found' && end.place === 'found' ? 'found' : 'unsure', range: { from: start.range.from, to: end.range.to }, words: start.words && end.words, block: start.block }
  }

  private comment(block: ReturnedBlock, from: number, to: number): Placed {
    const now = this.find(block)
    if (!now) return this.anywhere(block.text.slice(from, to))
    const { live, same } = now
    if (!live.textual) return { place: same ? 'found' : 'unsure', range: null, words: true, block: live }
    // a comment on nothing is on the block it stands in
    const whole = from === to || (from === 0 && to === block.text.length && same)
    const at = whole ? { from: 0, to: live.text.length, sure: same } : same && live.text === block.text ? { from, to, sure: true } : findWords(live.text, block.text, from, to)
    if (!at) return block.mark ? { place: 'unsure', range: rangeOf(live, 0, live.text.length), words: false, block: live } : this.anywhere(block.text.slice(from, to))
    return { place: at.sure ? 'found' : 'unsure', range: rangeOf(live, at.from, at.to), words: true, block: live }
  }

  private change(span: ReturnedSpan, block: ReturnedBlock, paragraph: 'after' | 'before' | 'whole' | null): Placed {
    const now = this.find(block)
    if (!now) return this.anywhere(block.text.slice(span.from, span.to))
    const { live, same } = now
    const untouched = same && live.text === block.text
    const place = untouched ? 'found' : 'unsure'
    if (!live.textual) return { place, range: null, words: false, block: live }
    if (paragraph === 'after' || paragraph === 'before') return { place: same ? 'found' : 'unsure', range: rangeOf(live, 0, live.text.length), words: true, block: live }
    const at = untouched ? { from: span.from, to: span.to } : findWords(live.text, block.text, span.from, span.to)
    if (!at) return { place: 'unsure', range: rangeOf(live, 0, live.text.length), words: false, block: live }
    // an insertion's place has no words of its own
    return { place, range: at.from === at.to ? { from: live.positions[at.from]!, to: live.positions[at.from]! } : rangeOf(live, at.from, at.to), words: true, block: live }
  }

  /** Words whose block is gone, or that stand in the contents: where they are the only ones like it in the document. */
  private anywhere(text: string): Placed {
    const words = text.trim()
    if (!words) return GONE
    const hits = this.live.flatMap((live) => {
      const at = live.textual && (words.length >= LONG_WORDS || live.text.trim() === words) ? live.text.indexOf(words) : -1
      return at < 0 ? [] : [{ live, at, again: live.text.includes(words, at + 1) }]
    })
    const hit = hits.length === 1 && !hits[0]!.again ? hits[0]! : null
    return hit ? { place: 'unsure', range: rangeOf(hit.live, hit.at, hit.at + words.length), words: true, block: hit.live } : GONE
  }
}

/** Null for an empty block, which has no words to stand on. */
const rangeOf = (live: PlacedText, from: number, to: number) => (to > from ? { from: live.positions[from]!, to: live.positions[to - 1]! + 1 } : null)
