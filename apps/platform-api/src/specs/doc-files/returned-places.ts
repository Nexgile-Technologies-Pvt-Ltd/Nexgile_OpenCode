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
import { alignBlocks, LIKE, likeness, type Counterpart } from '../../doc-files/align.ts'
import type { ReturnedBlock, ReturnedChange, ReturnedFile, ReturnedItem, ReturnedMark, ReturnedSpan } from '../../doc-files/word-returned.ts'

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

  /** A change in what a suggestion added, once that was accepted: the same text between the same words. Null for one that is not in the text. */
  accepted(change: ReturnedChange): Placed | null {
    if (!change.inside) return null
    const [before, after] = [change.inside.before.slice(-AROUND), change.inside.after.slice(0, AROUND)]
    const whole = before + change.words + after
    const hits = this.live.flatMap((live) => {
      const at = live.textual && (whole.length >= LONG_WORDS || live.text === whole) ? live.text.indexOf(whole) : -1
      return at < 0 ? [] : [{ live, from: at + before.length, again: live.text.includes(whole, at + 1) }]
    })
    const hit = hits.length === 1 && !hits[0]!.again ? hits[0]! : null
    if (!hit) return null
    const { live, from } = hit
    const to = from + change.words.length
    return { place: 'found', range: to === from ? { from: live.positions[from]!, to: live.positions[from]! } : rangeOf(live, from, to), words: true, block: live }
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
