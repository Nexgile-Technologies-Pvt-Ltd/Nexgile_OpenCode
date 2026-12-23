/**
 * What somebody changed in the text of a page of Confluence (SRC-18): two versions of its storage format, the one that was
 * published and the one that is there now, read with the same code and compared word by word.
 *
 * - Only text counts. A paragraph that was moved, split, joined, made bold or put into a panel says the same as before;
 *   pictures, macros and white space are no text.
 * - A change is told at the paragraph, the line of a list or the cell of a table that it was in, with the characters that it
 *   replaced. Changes in one paragraph are told one by one, unless only a word or two lie between them.
 * - What two versions have in common is found block by block first (`alignBlocks`), and word by word in what is left.
 *
 * It runs in the file maker's process (`maker.ts`): the page is somebody else's.
 */
import { MACRO_ELEMENT } from '../knowledge/convert/html-markdown.ts'
import { readConfluence, readableStorage } from '../knowledge/convert/confluence.ts'
import { childrenOf, isBlock, isElement, isText, parseHtml, type HtmlElement } from '../knowledge/convert/html-dom.ts'
import { alignBlocks, LIKE, likeness } from './align.ts'

export const PAGE_EDIT_LIMITS = {
  /** Changes that are told; the rest is counted. */
  edits: 200,
  /** Characters of the text that a change adds. */
  textChars: 20_000,
  /** Changes in one paragraph that are told one by one: with more, they are told as one. */
  perBlock: 6,
  /** Words of what was there times words of what is there now that are compared in one piece. */
  words: 4_000_000,
  /** Pairs of paragraphs that are looked at for one that was moved and changed. */
  moved: 40_000,
} as const

/** Words between two changes that make one of them. */
const NEAR = 2
/** From this likeness on, a paragraph somewhere else is the one that is missing here. */
const MOVED = 0.7

export interface PageBlock {
  text: string
  /** Stands in the page itself, not in a list, a table or a quote. */
  top: boolean
  /** 1 to 6 for a heading. */
  level: number
}

export interface PageEdit {
  /**
   * `change`: characters `from`..`to` of a block are `text` now; `removed`: the whole block is gone; `added`: a new block
   * stands behind it (`block` -1: before all of them).
   */
  kind: 'change' | 'removed' | 'added'
  /** The block's number in `PageEdits.blocks`. */
  block: number
  from: number
  to: number
  text: string
  /** Of `added`: what kind of block it is. */
  as?: Pick<PageBlock, 'top' | 'level'>
}

export interface PageEdits {
  /** The text of each block of the page as it was published. */
  blocks: string[]
  /** In the order of the text. */
  edits: PageEdit[]
  /** Changes that are not among them. */
  more: number
}

/** White space as one space, without the signs that nobody sees. */
export const squashed = (text: string): string => text.replace(/[\u200B\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim()

/** The text blocks of a page in the order that people read them. */
export function pageBlocks(storage: string): PageBlock[] {
  const root = parseHtml(readableStorage(storage))
  readConfluence(root)
  const blocks: PageBlock[] = []
  let text = ''
  const end = (top: boolean, level: number) => {
    const words = squashed(text)
    if (words) blocks.push({ text: words, top, level })
    text = ''
  }
  // no deeper than `parseHtml` lets elements stand
  const read = (el: HtmlElement, top: boolean, level: number) => {
    for (const node of childrenOf(el)) {
      if (isText(node)) text += node.textContent
      if (!isElement(node) || node.localName === MACRO_ELEMENT) continue
      if (node.localName === 'br') text += ' '
      else if (!isBlock(node)) read(node, top, level)
      else {
        end(top, level)
        const inside = top && !['li', 'td', 'th', 'blockquote', 'dd', 'dt'].includes(node.localName)
        const heading = /^h([1-6])$/.exec(node.localName)
        const [, own = level] = heading ? [0, Number(heading[1])] : []
        read(node, inside, own)
        end(inside, own)
      }
    }
  }
  read(root, true, 0)
  end(true, 0)
  return blocks
}

/** A word, or a letter of a script that puts no spaces between words. */
const WORD = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]|[^\s\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]+/gu

interface Word {
  text: string
  block: number
  from: number
  to: number
  /** The first, and the last, of its block. */
  first: boolean
  last: boolean
}

function wordsOf(blocks: readonly { index: number; text: string }[]): Word[] {
  return blocks.flatMap(({ index, text }) => {
    const found = [...text.matchAll(WORD)]
    return found.map((m, i): Word => ({ text: m[0], block: index, from: m.index, to: m.index + m[0].length, first: i === 0, last: i === found.length - 1 }))
  })
}

/** Words `i1`..`i2` of the one text became words `j1`..`j2` of the other. */
type Hunk = [i1: number, i2: number, j1: number, j2: number]

/** What is different between two lists of words, by their longest common part; null when they are too long for that. */
function hunksOf(a: readonly Word[], b: readonly Word[]): Hunk[] | null {
  let start = 0
  while (start < a.length && start < b.length && a[start]!.text === b[start]!.text) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end]!.text === b[b.length - 1 - end]!.text) end++
  const [n, m] = [a.length - start - end, b.length - start - end]
  if (n === 0 && m === 0) return []
  if (n === 0 || m === 0) return [[start, start + n, start, start + m]]
  if (n * m > PAGE_EDIT_LIMITS.words) return null

  const numbers = new Map<string, number>()
  const numberOf = (w: Word) => numbers.get(w.text) ?? (numbers.set(w.text, numbers.size), numbers.size - 1)
  const [left, right] = [a.slice(start, start + n).map(numberOf), b.slice(start, start + m).map(numberOf)]
  // common[i][j]: how many words the ends from i and from j on have in common
  const row = m + 1
  const common = new Uint32Array((n + 1) * row)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) common[i * row + j] = left[i] === right[j] ? common[(i + 1) * row + j + 1]! + 1 : Math.max(common[(i + 1) * row + j]!, common[i * row + j + 1]!)
  const hunks: Hunk[] = []
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && left[i] === right[j]) {
      i++
      j++
      continue
    }
    const [i1, j1] = [i, j]
    while ((i < n || j < m) && !(i < n && j < m && left[i] === right[j])) {
      if (j >= m || (i < n && common[(i + 1) * row + j]! >= common[i * row + j + 1]!)) i++
      else j++
    }
    hunks.push([start + i1, start + i, start + j1, start + j])
  }
  return hunks
}

/**
 * Two paragraphs that share only a few words here and there are two different paragraphs: those words do not count as
 * unchanged. A paragraph that was cut short, split or joined keeps most of its words in one of the two texts.
 */
function plain(a: readonly Word[], b: readonly Word[], hunks: readonly Hunk[]): Hunk[] {
  const kept: Array<[i: number, j: number]> = []
  let [i, j] = [0, 0]
  for (const [i1, i2, , j2] of [...hunks, [a.length, a.length, b.length, b.length] as const]) {
    for (; i < i1; i++, j++) kept.push([i, j])
    ;[i, j] = [i2, j2]
  }
  const count = (blocks: readonly number[]) => blocks.reduce((n, block) => n.set(block, (n.get(block) ?? 0) + 1), new Map<number, number>())
  const [allA, allB] = [count(a.map((w) => w.block)), count(b.map((w) => w.block))]
  const [keptA, keptB] = [count(kept.map(([x]) => a[x]!.block)), count(kept.map(([, y]) => b[y]!.block))]
  const share = (part: Map<number, number>, all: Map<number, number>, block: number) => part.get(block)! / all.get(block)!
  const out: Hunk[] = []
  let [x, y] = [0, 0]
  for (const [i1, j1] of [...kept.filter(([p, q]) => Math.max(share(keptA, allA, a[p]!.block), share(keptB, allB, b[q]!.block)) >= LIKE), [a.length, b.length] as const]) {
    if (i1 > x || j1 > y) out.push([x, i1, y, j1])
    ;[x, y] = [i1 + 1, j1 + 1]
  }
  return out
}

/** Whether two changes, and what lies between them, are in one block of each text. */
function together(a: readonly Word[], b: readonly Word[], x: Hunk, y: Hunk): boolean {
  const same = (words: readonly Word[], from: number, to: number) => words[from]!.block === words[to - 1]!.block
  return same(a, Math.min(x[0], x[1]), y[1]) && same(b, Math.min(x[2], x[3]), y[3])
}

/** Changes with only a word or two between them are one, and so are many of one paragraph. */
function joined(a: readonly Word[], b: readonly Word[], hunks: readonly Hunk[]): Hunk[] {
  const join = (list: readonly Hunk[], near: (x: Hunk, y: Hunk) => boolean) =>
    list.reduce<Hunk[]>((out, y) => {
      const x = out.at(-1)
      if (x && near(x, y)) out[out.length - 1] = [x[0], y[1], x[2], y[3]]
      else out.push(y)
      return out
    }, [])
  if (hunks.length < 2) return [...hunks]
  const once = join(hunks, (x, y) => y[0] - x[1] <= NEAR && together(a, b, x, y))
  // the block that a change is in; of new words, the one that they follow
  const blockOf = ([i1, i2]: Hunk) => a[i1 < i2 ? i1 : Math.max(0, i1 - 1)]!.block
  const perBlock = new Map<number, number>()
  for (const hunk of once) perBlock.set(blockOf(hunk), (perBlock.get(blockOf(hunk)) ?? 0) + 1)
  return join(once, (x, y) => together(a, b, x, y) && perBlock.get(blockOf(y))! > PAGE_EDIT_LIMITS.perBlock)
}

/** The part of a change that is in one block. */
interface Part {
  block: number
  from: number
  to: number
  /** It begins, and ends, inside the block. */
  begins: boolean
  ends: boolean
}

function partsOf(words: readonly Word[], from: number, to: number): Part[] {
  const parts: Part[] = []
  for (const w of words.slice(from, to)) {
    const part = parts.at(-1)
    if (part?.block === w.block) Object.assign(part, { to: w.to, ends: !w.last })
    else parts.push({ block: w.block, from: w.from, to: w.to, begins: !w.first, ends: !w.last })
  }
  return parts
}

class Comparison {
  readonly edits: PageEdit[] = []
  more = 0

  constructor(
    private readonly before: readonly PageBlock[],
    private readonly after: readonly PageBlock[],
  ) {}

  /** Compares blocks that stand between the same neighbours; `behind`: the block of the page before them. */
  gap(before: readonly number[], after: readonly number[], behind: number): void {
    const [a, b] = [wordsOf(before.map((index) => ({ index, text: this.before[index]!.text }))), wordsOf(after.map((index) => ({ index, text: this.after[index]!.text })))]
    const hunks = hunksOf(a, b)
    if (hunks === null) {
      this.more += Math.max(before.length, after.length)
      return
    }
    for (const hunk of joined(a, b, plain(a, b, hunks))) this.hunk(a, b, hunk, behind)
  }

  private hunk(a: readonly Word[], b: readonly Word[], [i1, i2, j1, j2]: Hunk, behind: number): void {
    const out = partsOf(a, i1, i2)
    const into: Array<Part | undefined> = partsOf(b, j1, j2)
    const [last, next] = [a[i1 - 1], a[i2]]
    // what goes on in a paragraph that began before, or that goes on behind, belongs to it
    const headOut = out[0]?.begins ? out.shift()! : null
    const headIn = into[0]?.begins ? into.shift()! : null
    const tailOut = out.at(-1)?.ends ? out.pop()! : null
    const tailIn = into.at(-1)?.ends ? into.pop()! : null
    let at = last?.block ?? behind
    if (headOut) this.change(headOut, headIn)
    else if (headIn && last) this.insert(last, headIn, 'behind')
    else if (headIn) into.unshift(headIn)
    if (headOut) at = headOut.block
    // whole paragraphs, one for one, and what is left of either; the cells of a table that is gone are no paragraphs
    const other = out.findIndex((x, i) => into[i] && this.before[x.block]!.top !== this.after[into[i].block]!.top)
    if (other >= 0) into.splice(other, 0, ...Array<undefined>(out.length - other))
    for (let i = 0; i < Math.max(out.length, into.length); i++) {
      const [x, y] = [out[i], into[i]]
      if (x) {
        at = x.block
        if (y) this.push({ kind: 'change', block: x.block, from: x.from, to: x.to, text: this.textOf(y) })
        else this.push({ kind: 'removed', block: x.block, from: x.from, to: x.to, text: '' })
      } else if (y) this.push({ kind: 'added', block: at, from: 0, to: 0, text: this.textOf(y), as: { top: this.after[y.block]!.top, level: this.after[y.block]!.level } })
    }
    if (tailOut) this.change(tailOut, tailIn)
    else if (tailIn && next) this.insert(next, tailIn, 'before')
  }

  private textOf = ({ block, from, to }: Part) => this.after[block]!.text.slice(from, to)

  private change(x: Part, y: Part | null): void {
    if (y) return this.push({ kind: 'change', block: x.block, from: x.from, to: x.to, text: this.textOf(y) })
    // with the space beside it
    const { text } = this.before[x.block]!
    const from = x.begins && text[x.from - 1] === ' ' ? x.from - 1 : x.from
    this.push({ kind: 'change', block: x.block, from, to: from === x.from && text[x.to] === ' ' ? x.to + 1 : x.to, text: '' })
  }

  private insert(word: Word, y: Part, where: 'behind' | 'before'): void {
    const at = where === 'behind' ? word.to : word.from
    const { text } = this.after[y.block]!
    const space = where === 'behind' ? text[y.from - 1] === ' ' : text[y.to] === ' '
    const words = this.textOf(y)
    this.push({ kind: 'change', block: word.block, from: at, to: at, text: !space ? words : where === 'behind' ? ` ${words}` : `${words} ` })
  }

  private push(edit: PageEdit): void {
    if (this.edits.length >= PAGE_EDIT_LIMITS.edits || edit.text.length > PAGE_EDIT_LIMITS.textChars) this.more++
    else this.edits.push(edit)
  }
}

/** The longest run of numbers that grows: the blocks that did not move. */
function growing(pairs: ReadonlyArray<readonly [number, number]>): Array<readonly [number, number]> {
  const ends: number[] = []
  const before = new Array<number>(pairs.length).fill(-1)
  for (const [i, [, there]] of pairs.entries()) {
    let [low, high] = [0, ends.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (pairs[ends[middle]!]![1] < there) low = middle + 1
      else high = middle
    }
    if (low > 0) before[i] = ends[low - 1]!
    ends[low] = i
  }
  const out: Array<readonly [number, number]> = []
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]!) out.push(pairs[i]!)
  return out.reverse()
}

interface Gap {
  before: number[]
  after: number[]
  behind: number
}

/** Paragraphs that were moved and changed: the one that is missing here is much like a new one somewhere else. */
function movedAndChanged(before: readonly PageBlock[], after: readonly PageBlock[], gaps: readonly Gap[]): Array<[number, number]> {
  const [missing, fresh] = [gaps.reduce((n, g) => n + g.before.length, 0), gaps.reduce((n, g) => n + g.after.length, 0)]
  if (missing * fresh > PAGE_EDIT_LIMITS.moved) return []
  const like = (i: number, j: number) => likeness(before[i]!.text, after[j]!.text)
  const found: Array<[number, number]> = []
  for (const gap of gaps) {
    for (const i of [...gap.before]) {
      if (gap.after.some((j) => like(i, j) >= LIKE)) continue
      let best = { gap, j: -1, like: MOVED }
      for (const other of gaps) for (const j of other === gap ? [] : other.after) if (like(i, j) >= best.like) best = { gap: other, j, like: like(i, j) }
      if (best.j < 0 || best.gap.before.some((k) => like(k, best.j) >= best.like)) continue
      gap.before.splice(gap.before.indexOf(i), 1)
      best.gap.after.splice(best.gap.after.indexOf(best.j), 1)
      found.push([i, best.j])
    }
  }
  return found
}

/** Compares a page as it was published with the page as it is now, both in storage format. */
export function pageEdits(published: string, now: string): PageEdits {
  const [before, after] = [pageBlocks(published), pageBlocks(now)]
  const aligned = alignBlocks(before.map((b) => b.text), after.map((b) => b.text))
  const pairs = aligned.flatMap((c, i) => ('same' in c ? [[i, c.same] as const] : []))
  const known = { before: new Set(pairs.map(([i]) => i)), after: new Set(pairs.map(([, j]) => j)) }
  // between two blocks that stayed: those that are not somewhere else
  const gaps: Gap[] = []
  let [i, j, behind] = [0, 0, -1]
  for (const [toI, toJ] of [...growing(pairs), [before.length, after.length] as const]) {
    const gap: Gap = { before: [], after: [], behind }
    for (; i < toI; i++) if (!known.before.has(i)) gap.before.push(i)
    for (; j < toJ; j++) if (!known.after.has(j)) gap.after.push(j)
    gaps.push(gap)
    behind = toI
    ;[i, j] = [toI + 1, toJ + 1]
  }
  const comparison = new Comparison(before, after)
  for (const [from, to] of movedAndChanged(before, after, gaps)) comparison.gap([from], [to], from - 1)
  for (const gap of gaps) if (gap.before.length + gap.after.length > 0) comparison.gap(gap.before, gap.after, gap.behind)
  const place = (e: PageEdit) => [e.block, e.kind === 'added' ? 1 : 0, e.from] as const
  const edits = comparison.edits.map((e, n) => ({ e, n })).sort((x, y) => {
    const [p, q] = [place(x.e), place(y.e)]
    return p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || x.n - y.n
  })
  return { blocks: before.map((b) => b.text), edits: edits.map(({ e }) => e), more: comparison.more }
}
