/**
 * TRC-2: what became of a quoted passage in a new text of its file (pure).
 *
 * A text is compared by its blocks: a paragraph, a list item, a table row, a heading, each without the marks, spaces and
 * capitals that a converter writes one way today and another way tomorrow (`textKey` of `@nexgile/spec-model`). Letters,
 * digits and signs count, so a number that changed anywhere in a paragraph is always seen.
 *
 * - **same**: the block with the quote is there, word for word, wherever it moved to. Of two equal sentences in two chapters
 *   each keeps its own: when the first one changes, the second is not taken for it.
 * - **changed**: the block says something else now, or the quote stands in another paragraph. The answer has the block and
 *   the words that stand in the quote's place.
 * - **gone**: no block says enough of the same. A block that is what became of another passage does not count: in a
 *   tariff of like lines, the line of another class is not what a line that was taken out says now.
 *
 * With the text before, blocks are followed through the diff of the two texts. Without it (a note, a file that is only read
 * better now, a version whose text is no longer kept) the passage that was kept with the source has to do.
 */
import { quoteIndex, quoteKey, quoteProblem, sentencePieces, SOURCE_QUOTE_MAX_CHARS, textBlocks, textKey, type QuotePassage } from '@nexgile/spec-model'
import { joinLongParagraphs } from '../../knowledge/chunker.ts'
import { blockScript } from '../versions/compare.ts'

/** The longest passage that is kept and shown. */
export const PASSAGE_MAX_CHARS = 3_000
/** Places of the same words that are looked at in one text. */
const PLACES = 50
/** Signs that words need to be followed to another chapter: short ones stand anywhere. */
const TELLING_SIGNS = 24
/** How much of a passage another block has to share: where the passage was, under its heading, and anywhere. */
const ALIKE = { inPlace: 0.3, underHeading: 0.4, anywhere: 0.6 } as const
/** Blocks that share the most words with a passage and are compared with it. */
const CANDIDATES = 40
/** Words in more blocks than this say nothing about where to look. */
const COMMON = 2_000

const ITEM = /^\s*(?:[-*+]|(\p{N}{1,4})[.)])\s+/u
/** "More than" and "less than" at the start of a line, which would pass for a mark of Markdown. */
const COMPARES = /^[\s|]*\\?([<>])=?\s*\p{N}/u
const WORDS = /[\p{L}\p{M}]+|\p{N}+(?:[.,]\p{N}+)*/gu
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const DIGIT = /\p{N}/u

export interface TextBlock {
  headingPath: readonly string[]
  text: string
  /** What it is compared by; the number of a list's item is left out, since a new item before it changes that. */
  key: string
  /** The same with the item's number. */
  full: string
}

const pathKey = (path: readonly string[]) => path.map((h) => h.replace(/\s+/g, ' ').trim().toLowerCase()).join('\n')

function blocksOfPassages(passages: readonly QuotePassage[]): TextBlock[] {
  const read = passages.flatMap((p) => textBlocks(joinLongParagraphs(p.text)).map((text) => ({ headingPath: p.headingPath, text, item: ITEM.exec(text) })))
  const numberOf = (i: number) => (read[i]?.item?.[1] ? Number(read[i]!.item![1]) : null)
  const follows = (i: number, j: number) => numberOf(i) !== null && numberOf(j) === numberOf(i)! + 1 && pathKey(read[i]!.headingPath) === pathKey(read[j]!.headingPath)
  return read.flatMap(({ headingPath, text, item }, i) => {
    const sign = COMPARES.exec(item ? text.slice(item[0].length) : text)?.[1] ?? ''
    const full = sign + textKey(text)
    const counted = item && (item[1] === undefined || follows(i, i + 1) || (i > 0 && follows(i - 1, i)))
    const key = counted ? sign + textKey(text.slice(item[0].length)) : full
    return key ? [{ headingPath, text, key, full }] : []
  })
}

type Words = ReadonlyMap<string, number>

function wordsOf(text: string): Words {
  const out = new Map<string, number>()
  const add = (word: string) => out.set(word, (out.get(word) ?? 0) + 1)
  for (const [word] of text.normalize('NFKC').toLowerCase().matchAll(WORDS)) UNSPACED.test(word) ? Array.from(word).forEach(add) : add(word)
  return out
}
const size = (words: Words) => [...words.values()].reduce((n, c) => n + c, 0)
function shared(a: Words, b: Words): number {
  let n = 0
  for (const [word, count] of a) n += Math.min(count, b.get(word) ?? 0)
  return n
}
/** Two texts of which one shares half of its words with the other: 0.5. */
const alike = (a: Words, b: Words) => (2 * shared(a, b)) / Math.max(1, size(a) + size(b))
/** Whether `other` shares with `block` every word that `passage` shares with it, and more. */
function sharesMore(other: Words, passage: Words, block: Words): boolean {
  let more = false
  for (const [word, count] of block) {
    const [mine, theirs] = [Math.min(count, passage.get(word) ?? 0), Math.min(count, other.get(word) ?? 0)]
    if (theirs < mine) return false
    more ||= theirs > mine
  }
  return more
}

interface Place {
  from: number
  to: number
}

/** A text prepared for many quotes. */
export class IndexedText {
  readonly blocks: readonly TextBlock[]
  private readonly signs: string
  private readonly starts: number[] = []
  private readonly words = new Map<number, Words>()
  private posts?: Map<string, number[]>

  constructor(passages: readonly QuotePassage[]) {
    this.blocks = blocksOfPassages(passages)
    const parts: string[] = []
    let at = 0
    let last = ''
    for (const { full } of this.blocks) {
      // as `textKey` writes two numbers that something stands between
      if (DIGIT.test(last) && DIGIT.test(full[0]!)) {
        parts.push('\u0001')
        at++
      }
      this.starts.push(at)
      parts.push(full)
      at += full.length
      last = full.at(-1)!
    }
    this.signs = parts.join('')
  }

  private blockAt(offset: number): number {
    let [lo, hi] = [0, this.starts.length - 1]
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.starts[mid]! <= offset) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  /** The blocks that hold a quote, whole words of it only. */
  places(quote: string): Place[] {
    const want = quoteKey(quote)
    if (!want) return []
    const out: Place[] = []
    for (let at = this.signs.indexOf(want); at !== -1 && out.length < PLACES; at = this.signs.indexOf(want, at + 1)) {
      const place = { from: this.blockAt(at), to: this.blockAt(at + want.length - 1) }
      if (out.at(-1)?.from === place.from) continue
      if (typeof quoteIndex(this.blocks.slice(place.from, place.to + 1)).find(quote) !== 'string') out.push(place)
    }
    return out
  }

  keyOf = (p: Place) => this.blocks.slice(p.from, p.to + 1).map((b) => b.key).join('\n')
  textOf = (p: Place) => this.blocks.slice(p.from, p.to + 1).map((b) => b.text.trim()).join('\n\n')
  pathOf = (p: Place) => this.blocks[p.from]!.headingPath

  wordsAt(i: number): Words {
    let words = this.words.get(i)
    if (!words) this.words.set(i, (words = wordsOf(this.blocks[i]!.text)))
    return words
  }

  /** The blocks that share the most words with `words`. */
  candidates(words: Words): number[] {
    if (!this.posts) {
      this.posts = new Map()
      for (let i = 0; i < this.blocks.length; i++) for (const word of this.wordsAt(i).keys()) {
        const post = this.posts.get(word)
        if (post) post.push(i)
        else this.posts.set(word, [i])
      }
    }
    const counts = new Map<number, number>()
    for (const word of words.keys()) {
      const post = this.posts.get(word) ?? []
      if (post.length <= COMMON) for (const i of post) counts.set(i, (counts.get(i) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, CANDIDATES).map(([i]) => i)
  }
}

/** A source as it was named, or as somebody last looked at it. */
export interface QuotedPassage {
  quote: string
  headingPath: readonly string[]
  /** The passage the quote stood in, and what it is compared by; null when it was never kept. */
  passage: string | null
  passageKey: string | null
}

export interface KeptPassage {
  headingPath: readonly string[]
  /** At most PASSAGE_MAX_CHARS, around the quote. */
  passage: string
  passageKey: string
}

export type Followed =
  | ({ state: 'same' } & KeptPassage)
  /** `was`: the passage before, when it is known; `quote`: the words that stand in the place of the quote (the same ones when only the text around them changed). */
  | { state: 'changed'; was: string | null; now: KeptPassage; quote: string }
  | { state: 'gone'; was: string | null }

const digest = (key: string) => new Bun.CryptoHasher('sha256').update(key).digest('hex')

/** The part of a passage around some of its words. */
function cutAround(text: string, words: string, max = PASSAGE_MAX_CHARS): string {
  if (text.length <= max) return text
  const at = Math.max(0, text.indexOf(words.slice(0, 40)))
  const from = Math.max(0, Math.min(at - Math.floor(max / 4), text.length - max + 2))
  const to = Math.min(text.length, from + max - 2)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).toWellFormed().replace(/^\uFFFD|\uFFFD$/g, '')}${to < text.length ? '…' : ''}`
}

/** Two long passages around the first place where they differ, when what is around the quote looks the same in both. */
function cutBoth(was: string, now: string, quote: string, nowQuote: string): [string, string] {
  const [a, b] = [cutAround(was, quote), cutAround(now, nowQuote)]
  if (a !== b || was === now) return [a, b]
  let at = 0
  while (at < was.length && was[at] === now[at]) at++
  const start = Math.max(0, was.lastIndexOf(' ', at - 40))
  return [cutAround(was.slice(start), ''), cutAround(now.slice(start), '')]
}

const kept = (text: IndexedText, place: Place, words: string): KeptPassage => ({ headingPath: text.pathOf(place), passage: cutAround(text.textOf(place), words), passageKey: digest(text.keyOf(place)) })

/** The place whose heading is the source's, else the first one. */
const nearest = (text: IndexedText, places: readonly Place[], path: readonly string[]): Place | undefined => {
  const want = pathKey(path)
  const last = pathKey(path.slice(-1))
  return places.find((p) => pathKey(text.pathOf(p)) === want) ?? places.find((p) => pathKey(text.pathOf(p).slice(-1)) === last) ?? places[0]
}

/** The passage a quote stands in, to keep it with its source; null when the text does not hold the quote. */
export function passageOf(text: IndexedText, source: Pick<QuotedPassage, 'quote' | 'headingPath'>): KeptPassage | null {
  const place = nearest(text, text.places(source.quote), source.headingPath)
  return place ? kept(text, place, source.quote) : null
}

/** The words of a passage that say what the quote said: as many sentences as it has, one more or one less. */
function quoteIn(passage: string, quote: string): string {
  const want = wordsOf(quote)
  const count = Math.max(1, sentencePieces(quote).length)
  let best = { score: -1, words: '' }
  for (const block of textBlocks(passage)) {
    const sentences = sentencePieces(block)
    for (let i = 0; i < sentences.length; i++) {
      for (let n = Math.max(1, count - 1); n <= count + 1 && i + n <= sentences.length; n++) {
        const words = sentences.slice(i, i + n).join(' ')
        if (words.length > SOURCE_QUOTE_MAX_CHARS || quoteProblem(words) !== null) continue
        const score = alike(want, wordsOf(words))
        if (score > best.score) best = { score, words }
      }
    }
  }
  const whole = passage.replace(/^\s*(?:[-*+]|\p{N}{1,4}[.)])\s+/u, '').replace(/\s+/g, ' ').trim()
  const words = best.words || (whole.length <= SOURCE_QUOTE_MAX_CHARS ? whole : whole.slice(0, whole.lastIndexOf(' ', SOURCE_QUOTE_MAX_CHARS)))
  const found = quoteIndex([{ headingPath: [], text: passage }]).find(words)
  return typeof found === 'string' ? words : found.exact
}

/** One new text of a file, and the one before when it is there. */
export class TextChange {
  /** For each block of before where it is now, or -1. */
  private readonly moved: Int32Array | null
  /** For each block of now whether it is one of before that stayed. */
  private readonly stayed: Uint8Array
  private alone?: TextChange

  constructor(
    readonly before: IndexedText | null,
    readonly after: IndexedText,
  ) {
    this.stayed = new Uint8Array(after.blocks.length)
    this.moved = before && new Int32Array(before.blocks.length).fill(-1)
    if (!before || !this.moved) return
    for (const op of blockScript(before.blocks.map((b) => b.key), after.blocks.map((b) => b.key))) {
      if (op.kind !== 'same') continue
      this.moved[op.a] = op.b
      this.stayed[op.b] = 1
    }
  }

  follow(source: QuotedPassage): Followed {
    const { before, after, moved } = this
    const at = before && nearest(before, this.kept(before, source), source.headingPath)
    // the text before does not hold the quote (it was read again meanwhile): what stayed in it says nothing about the passage
    if (!before || !moved || !at) return (before ? (this.alone ??= new TextChange(null, after)) : this).byPassage(source)
    const first = moved[at.from]!
    if (first >= 0) {
      let same = true
      for (let i = at.from; i <= at.to; i++) same &&= moved[i] === first + i - at.from
      if (same) return { state: 'same', ...kept(after, { from: first, to: first + at.to - at.from }, source.quote) }
    }
    const was = before.textOf(at)
    const key = before.keyOf(at)
    const region = this.regionOf(at)
    const isFree = (p: Place) => {
      for (let i = p.from; i <= p.to; i++) if (this.stayed[i] && !(first >= 0 && i >= first && i <= first + at.to - at.from)) return false
      return true
    }
    const free = after.places(source.quote).filter(isFree)
    const telling = quoteKey(source.quote).length >= TELLING_SIGNS
    const here = free.filter((p) => (p.to >= region.from && p.from <= region.to) || telling || this.sameHeading(p, source))
    const whole = nearest(after, here.filter((p) => after.keyOf(p) === key), source.headingPath)
    if (whole) return { state: 'same', ...kept(after, whole, source.quote) }
    const place = here.find((p) => p.to >= region.from && p.from <= region.to) ?? nearest(after, here, source.headingPath)
    if (place) return this.changed(source, was, place)
    const inPlace = this.closest(source, was, range(region), ALIKE.inPlace, at)
    return this.elsewhere(source, was, inPlace, at)
  }

  /** The places of the quote in the text before; of several those that are the passage that was kept. */
  private kept(before: IndexedText, source: QuotedPassage): Place[] {
    const places = before.places(source.quote)
    const own = source.passageKey === null ? [] : places.filter((p) => digest(before.keyOf(p)) === source.passageKey)
    return own.length > 0 ? own : places
  }

  /** Without the text before: what the source itself knows of its passage. */
  private byPassage(source: QuotedPassage): Followed {
    const { after } = this
    const places = after.places(source.quote)
    const whole = nearest(after, source.passageKey === null ? places : places.filter((p) => digest(after.keyOf(p)) === source.passageKey), source.headingPath)
    if (whole && (this.sameHeading(whole, source) || this.closest(source, source.passage, this.under(source), ALIKE.underHeading) === null)) return { state: 'same', ...kept(after, whole, source.quote) }
    const place = nearest(after, places.filter((p) => this.sameHeading(p, source)), source.headingPath) ?? (whole ? undefined : places[0])
    return place ? this.changed(source, source.passage, place) : this.elsewhere(source, source.passage, null)
  }

  private sameHeading = (p: Place, source: QuotedPassage) => pathKey(this.after.pathOf(p).slice(-1)) === pathKey(source.headingPath.slice(-1))

  private *under(source: QuotedPassage): Generator<number> {
    const want = pathKey(source.headingPath)
    for (let i = 0; i < this.after.blocks.length; i++) if (pathKey(this.after.blocks[i]!.headingPath) === want) yield i
  }

  /** What stands between the blocks around `at` that stayed. */
  private regionOf(at: Place): Place {
    const moved = this.moved!
    let above = at.from - 1
    while (above >= 0 && moved[above]! < 0) above--
    let below = at.to + 1
    while (below < moved.length && moved[below]! < 0) below++
    return { from: above < 0 ? 0 : moved[above]! + 1, to: below >= moved.length ? this.after.blocks.length - 1 : moved[below]! - 1 }
  }

  /**
   * The block most like the passage among some, when it shares enough. A block of before that stayed is another passage,
   * and so is one that is what became of another passage that went (`own`: where this one stood before).
   */
  private closest(source: QuotedPassage, was: string | null, among: Iterable<number>, least: number, own: Place | null = null): number | null {
    const passage = wordsOf(was ?? source.quote)
    const quote = wordsOf(source.quote)
    const asked = size(quote)
    const enough: { i: number; score: number }[] = []
    for (const i of among) {
      if (this.stayed[i]) continue
      const words = this.after.wordsAt(i)
      // a quote of a few words is in many blocks; the more of it a block holds, the likelier it is the place
      const score = Math.max(alike(passage, words), asked >= 4 ? (0.9 * shared(quote, words)) / asked : 0)
      if (score >= least) enough.push({ i, score })
    }
    // the most alike first, of equal ones the first that was looked at
    return enough.sort((a, b) => b.score - a.score).find(({ i }) => !this.isAnothers(i, passage, own))?.i ?? null
  }

  /**
   * Whether a block of now is what became of another passage that went: one that shares with it every word this passage
   * shares, and more. Known only with the text before.
   */
  private isAnothers(i: number, passage: Words, own: Place | null): boolean {
    const { before, moved, after } = this
    if (!before || !moved || !own) return false
    const words = after.wordsAt(i)
    return before.candidates(words).some((b) => moved[b]! < 0 && (b < own.from || b > own.to) && sharesMore(before.wordsAt(b), passage, words))
  }

  private elsewhere(source: QuotedPassage, was: string | null, inPlace: number | null, own: Place | null = null): Followed {
    const passage = wordsOf(was ?? source.quote)
    const at = inPlace ?? this.closest(source, was, this.under(source), ALIKE.underHeading, own) ?? this.closest(source, was, this.after.candidates(passage), ALIKE.anywhere, own)
    if (at === null) return { state: 'gone', was: was && cutAround(was, source.quote) }
    return this.changed(source, was, { from: at, to: at })
  }

  private changed(source: QuotedPassage, was: string | null, place: Place): Followed {
    const { after } = this
    const text = after.textOf(place)
    const isThere = typeof quoteIndex([{ headingPath: [], text }]).find(source.quote) !== 'string'
    const quote = isThere ? source.quote : quoteIn(text, source.quote)
    const now = kept(after, place, quote)
    if (was === null) return { state: 'changed', was, now, quote }
    const [before, passage] = cutBoth(was, text, source.quote, quote)
    return { state: 'changed', was: before, now: { ...now, passage }, quote }
  }
}

function* range(p: Place): Generator<number> {
  for (let i = p.from; i <= p.to; i++) yield i
}
