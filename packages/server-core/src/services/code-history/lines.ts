/**
 * Where lines of a file were in the version before it (DBR-3.1, pure). The words decide, not the line numbers: white
 * space and line breaks never do.
 */
import { codeFinder, codeSigns, type CodeRange } from '@nexgile/spec-model/code-evidence'

/** One version of a file. */
export interface FileVersion {
  readonly lines: readonly string[]
  /** Each line without white space. */
  readonly signs: readonly string[]
  find(words: string, max?: number): CodeRange[]
}

export type LinesBefore =
  /** The same words: at another place, or with other white space, line breaks or quotes. */
  | { state: 'same' | 'formatted'; range: CodeRange }
  /** Other words stood there. */
  | { state: 'changed'; range: CodeRange }
  /** The lines were not there. `replaced`: what they took the place of, when it is about as much. */
  | { state: 'new'; replaced: CodeRange | null }

export function fileVersion(text: string): FileVersion {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  let find: ReturnType<typeof codeFinder> | null = null
  return { lines, signs: lines.map(codeSigns), find: (words, max) => (find ??= codeFinder(lines))(words, max) }
}

/** The words as a formatter leaves them: it changes white space, the kind of quotes, and commas and semicolons at an end. */
export const formatted = (lines: readonly string[]): string => codeSigns(lines.join('\n')).replace(/["`]/g, "'").replace(/,(?=[)\]}])/g, '').replace(/;/g, '')

const part = (version: FileVersion, range: CodeRange) => version.lines.slice(range.from - 1, range.to)
/** Lines of the newer version from `b` to `bTo` (0-based, `bTo` not in it) that took the place of `a` to `aTo`. */
interface Block {
  a: number
  aTo: number
  b: number
  bTo: number
}

/** Where `range` of `newer` was in `older`, the version before it. */
export function linesBefore(newer: FileVersion, older: FileVersion, range: CodeRange): LinesBefore {
  const { pairs, blocks } = align(newer.signs, older.signs)
  const was: number[] = []
  let replaced: Block | null = null
  for (let line = range.from - 1; line < range.to; line++) if (pairs[line]! >= 0 && newer.signs[line]) was.push(pairs[line]!)
  for (const block of blocks) {
    const from = Math.max(block.b, range.from - 1)
    const to = Math.min(block.bTo, range.to)
    if (from >= to || block.a === block.aTo) continue
    const found = insideBlock(newer, older, block, from, to)
    if (found.length === 0) replaced = block
    was.push(...found)
  }
  if (was.length === 0) return { state: 'new', replaced: replaced && replaced.aTo - replaced.a <= 3 * (range.to - range.from + 1) + 3 ? { from: replaced.a + 1, to: replaced.aTo } : null }
  const before = { from: min(was) + 1, to: max(was) + 1 }
  const [now, then] = [part(newer, range), part(older, before)]
  const state = now.join('\n') === then.join('\n') ? 'same' : formatted(now) === formatted(then) ? 'formatted' : 'changed'
  return { state, range: before }
}

const min = (values: readonly number[]) => values.reduce((a, b) => Math.min(a, b))
const max = (values: readonly number[]) => values.reduce((a, b) => Math.max(a, b))

/** The lines of the block's old side that the lines `from` to `to` of its new side come from. */
function insideBlock(newer: FileVersion, older: FileVersion, block: Block, from: number, to: number): number[] {
  // a formatter's work only: count the signs
  const [now, then] = [newer.signs.slice(block.b, block.bTo).map(plain), older.signs.slice(block.a, block.aTo).map(plain)]
  if (now.join('') === then.join('')) {
    const start = now.slice(0, from - block.b).join('').length
    const end = now.slice(0, to - block.b).join('').length
    const out: number[] = []
    let at = 0
    then.forEach((signs, i) => {
      if (signs && at < end && at + signs.length > start) out.push(block.a + i)
      at += signs.length
    })
    return out
  }
  // the most alike lines, in their order
  const [a, b] = [older.lines.slice(block.a, block.aTo), newer.lines.slice(from, to)]
  if (a.length * b.length > 250_000) return []
  const found = alike(a.map(wordsOf), b.map(wordsOf))
  return (found.length > 0 ? found : wordByWord(a, newer.lines.slice(block.b, block.bTo), from - block.b, to - block.b)).map((i) => block.a + i)
}

/** The signs of a line as a formatter does not change them. */
const plain = (signs: string) => signs.replace(/["`]/g, "'").replace(/[,;]/g, '')

/**
 * The lines of `a` that the lines `from` to `to` of `b` come from where line breaks and words changed together: a line of
 * now is then only a part of one of then. Nothing when the two have little in common.
 */
function wordByWord(a: readonly string[], b: readonly string[], from: number, to: number): number[] {
  if (likeness(wordsOf(a.join('\n')), wordsOf(b.join('\n'))) < ALIKE) return []
  const split = (lines: readonly string[]) => lines.flatMap((line, at) => tokens(line).map((word) => ({ word, at })))
  const [old, now] = [split(a), split(b)]
  const { pairs, blocks } = align(now.map((t) => t.word), old.map((t) => t.word))
  const out = new Set<number>()
  now.forEach((token, i) => {
    if (token.at >= from && token.at < to && pairs[i]! >= 0) out.add(old[pairs[i]!]!.at)
  })
  // and those whose words were others
  for (const block of blocks) {
    if (block.b < block.bTo && now[block.b]!.at < to && now[block.bTo - 1]!.at >= from) for (let i = block.a; i < block.aTo; i++) out.add(old[i]!.at)
  }
  return [...out]
}

/** The words of a line, and its signs one by one. */
const tokens = (line: string): string[] => line.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []
type Words = Map<string, number>
function wordsOf(line: string): Words {
  const words: Words = new Map()
  for (const word of tokens(line)) words.set(word, (words.get(word) ?? 0) + 1)
  return words
}
/** How much two lines have in common, 0 to 1; a word counts by its letters, a sign little. */
function likeness(a: Words, b: Words): number {
  let [both, all] = [0, 0]
  const weight = (word: string) => (/[\p{L}\p{N}_]/u.test(word) ? 1 + Math.min(word.length, 8) / 4 : 0.25)
  for (const [word, n] of a) {
    all += n * weight(word)
    both += 2 * Math.min(n, b.get(word) ?? 0) * weight(word)
  }
  for (const [word, n] of b) all += n * weight(word)
  return all === 0 ? 0 : both / all
}
const ALIKE = 0.5

/** The rows of `a` that go with a row of `b`, both in order, with the most likeness in all. */
function alike(a: readonly Words[], b: readonly Words[]): number[] {
  const [n, m] = [a.length, b.length]
  const score: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  const like: Float64Array[] = Array.from({ length: n }, (_, i) => Float64Array.from(b, (words) => { const l = likeness(a[i]!, words); return l >= ALIKE ? l : 0 }))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) score[i]![j] = Math.max(score[i + 1]![j]!, score[i]![j + 1]!, like[i]![j]! ? like[i]![j]! + score[i + 1]![j + 1]! : 0)
  const out: number[] = []
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (like[i]![j]! && score[i]![j]! === like[i]![j]! + score[i + 1]![j + 1]!) {
      out.push(i++)
      j++
    } else if (score[i + 1]![j]! >= score[i]![j + 1]!) i++
    else j++
  }
  return out
}

/** How many differences of a stretch are looked at one by one; past that its lines count as changed. */
const MAX_DIFFERENCES = 1_000

/** For each line of `b` its line in `a`, or -1, and the stretches between. */
export function align(b: readonly string[], a: readonly string[]): { pairs: Int32Array; blocks: Block[] } {
  const pairs = new Int32Array(b.length).fill(-1)
  const stack: Block[] = [{ a: 0, aTo: a.length, b: 0, bTo: b.length }]
  while (stack.length > 0) {
    let { a: a0, aTo, b: b0, bTo } = stack.pop()!
    while (a0 < aTo && b0 < bTo && a[a0] === b[b0]) pairs[b0++] = a0++
    while (a0 < aTo && b0 < bTo && a[aTo - 1] === b[bTo - 1]) pairs[--bTo] = --aTo
    if (a0 === aTo || b0 === bTo) continue
    const anchors = uniqueAnchors(a, b, a0, aTo, b0, bTo)
    if (anchors.length === 0) {
      shortest(a, b, a0, aTo, b0, bTo, pairs)
      continue
    }
    let [fromA, fromB] = [a0, b0]
    for (const [i, j] of anchors) {
      pairs[j] = i
      stack.push({ a: fromA, aTo: i, b: fromB, bTo: j })
      ;[fromA, fromB] = [i + 1, j + 1]
    }
    stack.push({ a: fromA, aTo, b: fromB, bTo })
  }
  const blocks: Block[] = []
  let lastA = 0
  let start = 0
  for (let j = 0; j <= b.length; j++) {
    const i = j === b.length ? a.length : pairs[j]!
    if (i < 0) continue
    if (start < j || lastA < i) blocks.push({ a: lastA, aTo: i, b: start, bTo: j })
    ;[lastA, start] = [i + 1, j + 1]
  }
  return { pairs, blocks }
}

/** Lines that stand once in both stretches, as many as keep one order (patience diff). */
function uniqueAnchors(a: readonly string[], b: readonly string[], a0: number, aTo: number, b0: number, bTo: number): Array<[number, number]> {
  const once = new Map<string, { i: number; j: number }>()
  for (let i = a0; i < aTo; i++) if (a[i]) once.set(a[i]!, once.has(a[i]!) ? { i: -1, j: -1 } : { i, j: -1 })
  for (let j = b0; j < bTo; j++) {
    const entry = once.get(b[j]!)
    if (entry && entry.i >= 0) entry.j = entry.j === -1 ? j : -2
  }
  const both = [...once.values()].filter((x) => x.i >= 0 && x.j >= 0).sort((x, y) => x.j - y.j)
  // the longest run with rising `i`
  const tails: number[] = []
  const back = new Int32Array(both.length).fill(-1)
  both.forEach((x, k) => {
    let [low, high] = [0, tails.length]
    while (low < high) {
      const mid = (low + high) >> 1
      if (both[tails[mid]!]!.i < x.i) low = mid + 1
      else high = mid
    }
    if (low > 0) back[k] = tails[low - 1]!
    tails[low] = k
  })
  const out: Array<[number, number]> = []
  for (let k = tails.at(-1) ?? -1; k >= 0; k = back[k]!) out.push([both[k]!.i, both[k]!.j])
  return out.reverse()
}

/** Pairs a stretch whose lines all stand more than once, by the shortest list of differences (Myers). */
function shortest(a: readonly string[], b: readonly string[], a0: number, aTo: number, b0: number, bTo: number, pairs: Int32Array): void {
  const [n, m] = [aTo - a0, bTo - b0]
  const most = Math.min(n + m, MAX_DIFFERENCES)
  const at = most + 1
  const v = new Int32Array(2 * most + 3)
  const trace: Int32Array[] = []
  for (let d = 0; d <= most; d++) {
    trace.push(v.slice(at - d - 1, at + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[at + k - 1]! < v[at + k + 1]!) ? v[at + k + 1]! : v[at + k - 1]! + 1
      while (x < n && x - k < m && a[a0 + x] === b[b0 + x - k]) x++
      v[at + k] = x
      if (x < n || x - k < m) continue
      let y = m
      x = n
      for (let e = d; e >= 0; e--) {
        const row = trace[e]!
        const of = (q: number) => row[q + e + 1]!
        const q = x - y
        const from = e === 0 ? 0 : q === -e || (q !== e && of(q - 1) < of(q + 1)) ? q + 1 : q - 1
        const startX = e === 0 ? 0 : of(from)
        const startY = e === 0 ? 0 : startX - from
        while (x > startX && y > startY) pairs[b0 + --y] = a0 + --x
        ;[x, y] = [startX, startY]
      }
      return
    }
  }
}
