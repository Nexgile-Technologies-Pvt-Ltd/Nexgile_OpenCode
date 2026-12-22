/**
 * The text of an API contract (DSI-1) as an editor document: one `specSource` block that holds the whole file, and back
 * byte for byte.
 *
 * An editor's text has `\n` between lines and nothing before the first one, so what a file has beside that is in the
 * block's attributes: a byte order mark (`bom`), the line ending (`eol`), and for a file that mixes line endings the
 * file as it was written (`written`), used as long as its text is the same (`writtenHash`). After an edit such a file
 * is written with the ending most of its lines had.
 */
import type { JSONContent } from '@tiptap/core'
import { specHash } from './hash.ts'
import { N } from './nodes.ts'

const BOM = '\uFEFF'

export function isSourceDoc(doc: JSONContent): boolean {
  return doc.content?.[0]?.type === N.specSource
}

/** The text as the block holds it: `\n` between lines, no byte order mark. */
export function sourceBlockText(text: string): string {
  return (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n?/g, '\n')
}

function endingsOf(text: string): { crlf: number; cr: number; lf: number } {
  let crlf = 0
  let cr = 0
  let lf = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 10) lf++
    else if (code === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf++
        i++
      } else cr++
    }
  }
  return { crlf, cr, lf }
}

/** The document of a contract's text. */
export function parseSourceText(text: string): JSONContent {
  const bom = text.startsWith(BOM)
  const inner = sourceBlockText(text)
  const { crlf, cr, lf } = endingsOf(text)
  const eol = crlf > 0 && crlf >= lf ? '\r\n' : '\n'
  const uniform = cr === 0 && (crlf === 0 || lf === 0)
  const attrs = { bom, eol, written: uniform ? null : text, writtenHash: uniform ? null : specHash(inner) }
  return { type: N.doc, content: [{ type: N.specSource, attrs, ...(inner === '' ? {} : { content: [{ type: N.text, text: inner }] }) }] }
}

/** The text of the block without what a pending suggestion would insert, as the serializer leaves it out of a Markdown document. */
function settledText(doc: JSONContent): string {
  let text = ''
  for (const node of doc.content?.[0]?.content ?? []) {
    if (node.marks?.some((mark) => mark.type === N.suggestionInsert)) continue
    text += node.text ?? ''
  }
  return text
}

/** The file of a contract's document. */
export function writeSourceText(doc: JSONContent): string {
  const attrs = (doc.content?.[0]?.attrs ?? {}) as { bom?: unknown; eol?: unknown; written?: unknown; writtenHash?: unknown }
  // a carriage return can only come from a paste or another editor: the block's text has none
  const text = settledText(doc).replace(/\r\n?/g, '\n')
  if (typeof attrs.written === 'string' && attrs.writtenHash === specHash(text)) return attrs.written
  return (attrs.bom === true ? BOM : '') + (attrs.eol === '\r\n' ? text.replaceAll('\n', '\r\n') : text)
}

export function sourceMetaOf(doc: JSONContent): { eol: '\n' | '\r\n'; finalNewline: boolean } {
  return { eol: doc.content?.[0]?.attrs?.eol === '\r\n' ? '\r\n' : '\n', finalNewline: settledText(doc).endsWith('\n') }
}

/** The lines of a file, each with its line ending; joined they are the file. An empty file has none. */
export function sourceLines(text: string): string[] {
  return text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? []
}

/** One change of a text: `remove` characters at `at` give way to `insert`. */
export interface TextChange {
  at: number
  remove: number
  insert: string
}

/** Whether the first half of a character of two halves stands at `at`: a change never cuts one. */
const isHigh = (text: string, at: number) => at >= 0 && text.charCodeAt(at) >= 0xd800 && text.charCodeAt(at) <= 0xdbff

/** Runs of lines longer than this are changed as one: finding what they share would take longer than it is worth. */
const MAX_COMPARED_LINES = 2000

/**
 * The changes that make `after` of `before`, line by line, from the end of the text to its start (so each can be made
 * without moving the next). Lines that stay are never touched: a comment on one of them keeps its place.
 */
export function lineChanges(before: string, after: string): TextChange[] {
  if (before === after) return []
  const a = sourceLines(before)
  const b = sourceLines(after)
  const starts = [0]
  for (const line of a) starts.push(starts.at(-1)! + line.length)
  const changes: TextChange[] = []
  const change = (from: number, to: number, lines: string[]) => {
    if (from === to && lines.length === 0) return
    const old = before.slice(starts[from]!, starts[to]!)
    const now = lines.join('')
    // what the first and last of these lines share stays too (a last line that only gets a line ending)
    let start = 0
    while (start < old.length && start < now.length && old[start] === now[start]) start++
    if (isHigh(old, start - 1)) start--
    let end = 0
    while (end < old.length - start && end < now.length - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++
    if (end > 0 && isHigh(old, old.length - end - 1)) end--
    changes.push({ at: starts[from]! + start, remove: old.length - start - end, insert: now.slice(start, now.length - end) })
  }

  const compare = (aFrom: number, aTo: number, bFrom: number, bTo: number): void => {
    while (aFrom < aTo && bFrom < bTo && a[aFrom] === b[bFrom]) {
      aFrom++
      bFrom++
    }
    while (aTo > aFrom && bTo > bFrom && a[aTo - 1] === b[bTo - 1]) {
      aTo--
      bTo--
    }
    if (aFrom === aTo || bFrom === bTo) {
      change(aFrom, aTo, b.slice(bFrom, bTo))
      return
    }
    // lines that are in both only once, in the longest row they keep: the text between two of them is compared again
    const once = new Map<string, { a: number; b: number }>()
    const twice = new Set<string>()
    for (let i = aFrom; i < aTo; i++) {
      const line = a[i]!
      if (once.has(line)) twice.add(line)
      else once.set(line, { a: i, b: -1 })
    }
    for (let j = bFrom; j < bTo; j++) {
      const known = once.get(b[j]!)
      if (!known) continue
      if (known.b !== -1) twice.add(b[j]!)
      known.b = j
    }
    const pairs = [...once].filter(([line, at]) => at.b !== -1 && !twice.has(line)).map(([, at]) => at)
    const kept = longestRow(pairs)
    if (kept.length > 0) {
      let lastA = aFrom
      let lastB = bFrom
      for (const at of kept) {
        compare(lastA, at.a, lastB, at.b)
        lastA = at.a + 1
        lastB = at.b + 1
      }
      compare(lastA, aTo, lastB, bTo)
      return
    }
    if ((aTo - aFrom) * (bTo - bFrom) > MAX_COMPARED_LINES * MAX_COMPARED_LINES) {
      change(aFrom, aTo, b.slice(bFrom, bTo))
      return
    }
    commonLines(aFrom, aTo, bFrom, bTo)
  }

  /** The longest common row of lines, where every line is there more than once. */
  const commonLines = (aFrom: number, aTo: number, bFrom: number, bTo: number): void => {
    const n = aTo - aFrom
    const m = bTo - bFrom
    const width = m + 1
    const table = new Uint16Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = a[aFrom + i] === b[bFrom + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
      }
    }
    let i = 0
    let j = 0
    let fromA = 0
    let fromB = 0
    const flush = () => change(aFrom + fromA, aFrom + i, b.slice(bFrom + fromB, bFrom + j))
    while (i < n && j < m) {
      if (a[aFrom + i] === b[bFrom + j]) {
        flush()
        i++
        j++
        fromA = i
        fromB = j
      } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++
      else j++
    }
    i = n
    j = m
    flush()
  }

  compare(0, a.length, 0, b.length)
  return changes.sort((x, y) => y.at - x.at)
}

/** The longest run of pairs whose places rise in both texts (the pairs come in the order of the first). */
function longestRow(pairs: ReadonlyArray<{ a: number; b: number }>): Array<{ a: number; b: number }> {
  const tails: number[] = []
  const before = new Array<number>(pairs.length).fill(-1)
  pairs.forEach((pair, index) => {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (pairs[tails[mid]!]!.b < pair.b) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) before[index] = tails[lo - 1]!
    tails[lo] = index
  })
  const row: Array<{ a: number; b: number }> = []
  for (let at = tails.at(-1) ?? -1; at !== -1; at = before[at]!) row.unshift(pairs[at]!)
  return row
}
