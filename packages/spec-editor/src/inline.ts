/**
 * Inline Markdown: text with emphasis, strong, strike, highlights (`==text==`, EDT-5), code spans, links, images and line breaks, read
 * into the editor's inline JSON and written back. Runs on one block's text at a time and in time
 * linear in its length: code spans are matched through per-length queues, brackets through one stack,
 * emphasis through per-character delimiter stacks, and every look-ahead draws on one budget, so hostile
 * text (100,000 `*`, `[` or backticks) costs no more than plain text.
 *
 * A code reference (`#[[file:src/__tests__/a.ts]]`, `#[[folder:…]]`, spec-model's `code-reference.ts`) is text to its last
 * bracket: nothing in its path is emphasis or a link, and it is written back as it is, without escapes, since the
 * repository's readers (the desktop's steering files) read it from the Markdown.
 *
 * What it does not model (reference links, autolinks, inline HTML, entities) stays text as written; the
 * block keeps its source (`src`), so the round trip is byte for byte whatever is modelled.
 */

import type { JSONContent } from '@tiptap/core'
import { CODE_REFERENCE_PATTERN } from '@nexgile/spec-model/code-reference'
import { trimEndSpaces } from './lines.ts'
import { MARK_ATTRS, MARK_ORDER, N, NODE_ATTRS, type MarkJSON } from './nodes.ts'

/** A text node, image or hard break of the editor's inline content. */
export type InlineJSON = JSONContent

const ASCII_PUNCT = /[!-/:-@[-`{-~]/
const ESCAPED = /\\([!-/:-@[-`{-~])/g
const UNICODE_PUNCT = /[\p{P}\p{S}]/u
const WHITESPACE = /\s/u
/** A letter or a wide mark of Chinese, Japanese or Korean, which stand beside each other without a space. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3001-\u303f\u30fb\u30fc\uff01-\uffef]/u
/** A code reference at the regular expression's `lastIndex`. */
const REFERENCE_HERE = new RegExp(CODE_REFERENCE_PATTERN.source, 'y')

function isAsciiPunct(ch: string | undefined): boolean {
  return ch !== undefined && ch.length === 1 && ASCII_PUNCT.test(ch)
}

/** The code point before `i` (a whole surrogate pair), or a newline at the start. */
function charBefore(s: string, i: number): string {
  if (i <= 0) return '\n'
  const low = s.charCodeAt(i - 1)
  if (low >= 0xdc00 && low <= 0xdfff && i >= 2) {
    const high = s.charCodeAt(i - 2)
    if (high >= 0xd800 && high <= 0xdbff) return s.slice(i - 2, i)
  }
  return s[i - 1]!
}

function charAt(s: string, i: number): string {
  if (i >= s.length) return '\n'
  const cp = s.codePointAt(i)!
  return String.fromCodePoint(cp)
}

function isWhite(ch: string): boolean {
  return WHITESPACE.test(ch)
}

function isPunct(ch: string): boolean {
  return UNICODE_PUNCT.test(ch)
}

/**
 * Whether a run of `*`, `_`, `~` or `=` between two characters can open or close: CommonMark's flanking, with the
 * amendment for Chinese, Japanese and Korean (markdown-cjk-friendly, which the chat's Markdown follows too). CommonMark
 * expects a space where a bold passage begins or ends with a mark such as a quote or a colon. Chinese puts none there, so
 * `这是**“重点”**内容` and `**注意：**每人一张` would stay stars. Beside such a letter, a mark counts as it does beside a space;
 * a wide mark (`：`, `「`) counts as a letter.
 */
function flanking(before: string, after: string): { left: boolean; right: boolean } {
  const left = !isWhite(after) && (!isPunct(after) || CJK.test(after) || isWhite(before) || isPunct(before) || CJK.test(before))
  const right = !isWhite(before) && (!isPunct(before) || CJK.test(before) || isWhite(after) || isPunct(after) || CJK.test(after))
  return { left, right }
}

// ─────────────────────────────────────────────────────────────────────────────
// Tree built while parsing

type InlineTree =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'break'; marker: string }
  | { kind: 'image'; src: string; alt: string; title: string | null }
  | { kind: 'mark'; mark: MarkJSON; children: InlineTree[] }

interface Delim {
  kind: 'delim'
  ch: string
  count: number
  orig: number
  canOpen: boolean
  canClose: boolean
}

type Token = { kind: 'node'; node: InlineTree } | Delim

interface LinkRecord {
  /** Index of `[` (of `![` for images: the `!` is at `open - 1`). */
  open: number
  close: number
  /** Index just past the closing `)`. */
  end: number
  image: boolean
  href: string
  title: string | null
}

class InlineParser {
  private readonly codeEnd = new Map<number, { end: number; text: string }>()
  private readonly links = new Map<number, LinkRecord>()
  /** Where each code reference starts → the index just past it. */
  private readonly references = new Map<number, number>()
  private budget: number

  constructor(private readonly s: string) {
    this.budget = s.length * 2 + 4096
    this.findCodeSpans()
    this.findReferences()
    this.findLinks()
  }

  parse(): InlineTree[] {
    return this.parseRange(0, this.s.length)
  }

  // Escaped positions: a backslash before ASCII punctuation makes that character literal.
  private escapedAt(i: number): boolean {
    let n = 0
    for (let j = i - 1; j >= 0 && this.s[j] === '\\'; j--) {
      n++
      if (n > 64) break
    }
    return n % 2 === 1
  }

  private findCodeSpans(): void {
    const s = this.s
    const runs: { start: number; len: number }[] = []
    for (let i = 0; i < s.length; ) {
      if (s[i] !== '`') {
        i++
        continue
      }
      let j = i
      while (j < s.length && s[j] === '`') j++
      runs.push({ start: i, len: j - i })
      i = j
    }
    if (runs.length < 2) return
    // Queues of run indices by length, for the next run of the same length.
    const byLength = new Map<number, number[]>()
    runs.forEach((run, index) => {
      const list = byLength.get(run.len)
      if (list) list.push(index)
      else byLength.set(run.len, [index])
    })
    const cursor = new Map<number, number>()
    const nextOfLength = (len: number, after: number): number => {
      const list = byLength.get(len)
      if (!list) return -1
      let k = cursor.get(len) ?? 0
      while (k < list.length && list[k]! <= after) k++
      cursor.set(len, k)
      return k < list.length ? list[k]! : -1
    }
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r]!
      let start = run.start
      let len = run.len
      // A backslash before the run makes its first backtick literal: the rest opens.
      if (this.escapedAt(start)) {
        start++
        len--
        if (len === 0) continue
      }
      const closer = len === run.len ? nextOfLength(len, r) : this.nextRunOfLength(runs, len, r)
      if (closer === -1) continue
      const close = runs[closer]!
      let text = s.slice(start + len, close.start).replace(/\n/g, ' ')
      // One space is stripped from each side when both are spaces and the text is not all spaces.
      if (text.length >= 2 && text[0] === ' ' && text[text.length - 1] === ' ' && /[^ ]/.test(text)) text = text.slice(1, -1)
      this.codeEnd.set(start, { end: close.start + close.len, text })
      r = closer
    }
  }

  private nextRunOfLength(runs: { start: number; len: number }[], len: number, after: number): number {
    for (let k = after + 1; k < runs.length; k++) {
      if (--this.budget < 0) return -1
      if (runs[k]!.len === len) return k
    }
    return -1
  }

  private findReferences(): void {
    const s = this.s
    const spans = [...this.codeEnd].map(([start, { end }]) => [start, end] as const).sort((a, b) => a[0] - b[0])
    let span = 0
    let room = s.length * 2 + 4096
    for (let i = s.indexOf('#[['); i !== -1; i = s.indexOf('#[[', i)) {
      while (span < spans.length && spans[span]![1] <= i) span++
      const next = spans[span]
      if (next && next[0] <= i) {
        i = next[1]
        continue
      }
      // what a failed try reads: up to the first `]`
      const bracket = s.indexOf(']', i)
      if (bracket === -1 || (room -= bracket - i) < 0) return
      REFERENCE_HERE.lastIndex = i
      const end = this.escapedAt(i) || !REFERENCE_HERE.test(s) ? -1 : REFERENCE_HERE.lastIndex
      // a code span that opens inside it is read first, as everywhere
      if (end === -1 || (next && next[0] < end)) {
        i += 3
        continue
      }
      this.references.set(i, end)
      i = end
    }
  }

  private findLinks(): void {
    const s = this.s
    const stack: { pos: number; image: boolean; active: boolean }[] = []
    for (let i = 0; i < s.length; i++) {
      const code = this.codeEnd.get(i)
      if (code) {
        i = code.end - 1
        continue
      }
      const reference = this.references.get(i)
      if (reference !== undefined) {
        i = reference - 1
        continue
      }
      const ch = s[i]
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === '[') {
        const image = i > 0 && s[i - 1] === '!' && !this.escapedAt(i - 1)
        stack.push({ pos: i, image, active: true })
        continue
      }
      if (ch !== ']' || stack.length === 0) continue
      const opener = stack.pop()!
      if (!opener.active) continue
      const tail = s[i + 1] === '(' ? this.linkTail(i + 2) : null
      if (!tail) continue
      this.links.set(opener.image ? opener.pos - 1 : opener.pos, {
        open: opener.pos,
        close: i,
        end: tail.end,
        image: opener.image,
        href: tail.href,
        title: tail.title,
      })
      // Links do not contain links: every opener still open cannot make one now.
      if (!opener.image) for (const open of stack) if (!open.image) open.active = false
      i = tail.end - 1
    }
  }

  /** `dest "title")` after `(`: the destination and title as written, or null. */
  private linkTail(from: number): { end: number; href: string; title: string | null } | null {
    const s = this.s
    let i = from
    const spend = () => --this.budget >= 0
    const skipSpace = () => {
      let newlines = 0
      while (i < s.length && (s[i] === ' ' || s[i] === '\t' || s[i] === '\n')) {
        if (s[i] === '\n' && ++newlines > 1) return false
        if (!spend()) return false
        i++
      }
      return true
    }
    if (!skipSpace()) return null
    let href = ''
    if (s[i] === '<') {
      const start = ++i
      while (i < s.length && s[i] !== '>' && s[i] !== '\n' && s[i] !== '<') {
        if (!spend()) return null
        if (s[i] === '\\' && i + 1 < s.length) i++
        i++
      }
      if (s[i] !== '>') return null
      href = s.slice(start, i)
      i++
    } else {
      const start = i
      let depth = 0
      while (i < s.length) {
        if (!spend()) return null
        const ch = s[i]!
        if (ch === '\\' && i + 1 < s.length && isAsciiPunct(s[i + 1])) {
          i += 2
          continue
        }
        if (ch === '(') {
          if (++depth > 32) return null
        } else if (ch === ')') {
          if (depth === 0) break
          depth--
        } else if (ch === ' ' || ch === '\t' || ch === '\n' || ch < ' ') break
        i++
      }
      if (depth !== 0) return null
      href = s.slice(start, i)
    }
    const beforeTitle = i
    if (!skipSpace()) return null
    let title: string | null = null
    const quote = s[i]
    if ((quote === '"' || quote === "'" || quote === '(') && i > beforeTitle) {
      const close = quote === '(' ? ')' : quote
      const start = ++i
      while (i < s.length && s[i] !== close) {
        if (!spend()) return null
        if (s[i] === '\\' && i + 1 < s.length) i++
        else if (quote === '(' && s[i] === '(') return null
        i++
      }
      if (s[i] !== close) return null
      title = s.slice(start, i)
      i++
      if (!skipSpace()) return null
    }
    if (s[i] !== ')') return null
    return { end: i + 1, href, title }
  }

  private parseRange(start: number, end: number): InlineTree[] {
    const s = this.s
    const tokens: Token[] = []
    // `buf` is the line that is read, and `above` the lines of the same text before it: to look at the end of one long text at each line's
    // end copies all of it again and again
    let above = ''
    let buf = ''
    const flush = () => {
      if (above || buf) tokens.push({ kind: 'node', node: { kind: 'text', text: above + buf } })
      above = ''
      buf = ''
    }
    let i = start
    while (i < end) {
      const ch = s[i]!
      if (ch === '\\') {
        const next = s[i + 1]
        if (i + 1 < end && next === '\n') {
          flush()
          tokens.push({ kind: 'node', node: { kind: 'break', marker: '\\' } })
          i += 2
          while (i < end && (s[i] === ' ' || s[i] === '\t')) i++
          continue
        }
        if (i + 1 < end && isAsciiPunct(next)) {
          buf += next
          i += 2
          continue
        }
        buf += ch
        i++
        continue
      }
      if (ch === '`') {
        const code = this.codeEnd.get(i)
        if (code && code.end <= end) {
          flush()
          tokens.push({ kind: 'node', node: { kind: 'code', text: code.text } })
          i = code.end
          continue
        }
        let j = i
        while (j < end && s[j] === '`') j++
        buf += s.slice(i, j)
        i = j
        continue
      }
      if (ch === '#') {
        const reference = this.references.get(i)
        const past = reference !== undefined && reference <= end ? reference : i + 1
        // escapes in it are read as before, so a reference written with them names the same path
        buf += s.slice(i, past).replace(ESCAPED, '$1')
        i = past
        continue
      }
      if (ch === '[' || ch === '!') {
        const link = this.links.get(i)
        if (link && link.end <= end && (ch === '!') === link.image) {
          flush()
          if (link.image) {
            tokens.push({ kind: 'node', node: { kind: 'image', src: link.href, alt: s.slice(link.open + 1, link.close), title: link.title } })
          } else {
            const mark: MarkJSON = { type: N.link, attrs: { href: link.href, title: link.title } }
            tokens.push({ kind: 'node', node: { kind: 'mark', mark, children: this.parseRange(link.open + 1, link.close) } })
          }
          i = link.end
          continue
        }
        buf += ch
        i++
        continue
      }
      if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
        let j = i
        while (j < end && s[j] === ch) j++
        const count = j - i
        flush()
        // Strike (`~~`) and highlight (`==`) take a run of exactly two; any other run is text.
        if ((ch === '~' || ch === '=') && count !== 2) {
          buf += s.slice(i, j)
          i = j
          continue
        }
        const before = charBefore(s, i)
        const after = charAt(s, j)
        const { left: leftFlanking, right: rightFlanking } = flanking(before, after)
        let canOpen = leftFlanking
        let canClose = rightFlanking
        if (ch === '_') {
          canOpen = leftFlanking && (!rightFlanking || isPunct(before))
          canClose = rightFlanking && (!leftFlanking || isPunct(after))
        }
        tokens.push({ kind: 'delim', ch, count, orig: count, canOpen, canClose })
        i = j
        continue
      }
      if (ch === '\n') {
        let spaces = 0
        while (spaces < buf.length && buf.charCodeAt(buf.length - 1 - spaces) === 32) spaces++
        i++
        if (spaces >= 2) {
          buf = buf.slice(0, -spaces)
          flush()
          tokens.push({ kind: 'node', node: { kind: 'break', marker: '  ' } })
          while (i < end && (s[i] === ' ' || s[i] === '\t')) i++
        } else {
          // A wrapped line keeps its indentation: the grammar reads `   1.5 KB` after a criterion as
          // part of it, and `1.5 KB` at the margin as criterion 1.5.
          above += `${trimEndSpaces(buf)}\n`
          buf = ''
        }
        continue
      }
      buf += ch
      i++
    }
    flush()
    return processEmphasis(tokens)
  }
}

/**
 * CommonMark's "process emphasis" over the token list, with one opener stack per delimiter character
 * so a run of one character never scans the others' delimiters, and an "openers bottom" per
 * character, closer kind and run length modulo 3, so a closer never scans openers that failed before.
 */
function processEmphasis(tokens: Token[]): InlineTree[] {
  interface Cell {
    token: Token
    prev: Cell | null
    next: Cell | null
    /** Position in the original token list: stacks hold original cells only. */
    seq: number
  }
  let head: Cell | null = null
  let tail: Cell | null = null
  tokens.forEach((token, seq) => {
    const cell: Cell = { token, prev: tail, next: null, seq }
    if (tail) tail.next = cell
    else head = cell
    tail = cell
  })
  const unlink = (cell: Cell) => {
    if (cell.prev) cell.prev.next = cell.next
    else head = cell.next
    if (cell.next) cell.next.prev = cell.prev
    else tail = cell.prev
  }
  const toText = (cell: Cell) => {
    const d = cell.token as Delim
    cell.token = { kind: 'node', node: { kind: 'text', text: d.ch.repeat(d.count) } }
  }
  const stacks = new Map<string, Cell[]>()
  /** Openers at or before this position cannot close a closer of the key. */
  const bottoms = new Map<string, number>()
  for (let cell = head as Cell | null; cell; cell = cell.next) {
    const d = cell.token
    if (d.kind !== 'delim') continue
    if (d.canClose) {
      const stack = stacks.get(d.ch) ?? []
      const key = `${d.ch}${d.canOpen ? 1 : 0}${d.orig % 3}`
      while (d.count > 0) {
        const bottom = bottoms.get(key) ?? -1
        let found = -1
        for (let k = stack.length - 1; k >= 0 && stack[k]!.seq > bottom; k--) {
          const o = stack[k]!.token as Delim
          if (!pairedOnly(d.ch) && (o.canClose || d.canOpen) && (o.orig + d.orig) % 3 === 0 && !(o.orig % 3 === 0 && d.orig % 3 === 0)) continue
          found = k
          break
        }
        if (found === -1) {
          // up to the delimiter before this one: this one may open for a closer of the same kind (`a**b**c`)
          bottoms.set(key, cell.seq - 1)
          break
        }
        const openerCell = stack[found]!
        const o = openerCell.token as Delim
        // Openers between the opener and the closer stay text.
        for (let k = stack.length - 1; k > found; k--) toText(stack[k]!)
        stack.length = found + 1
        for (const [ch, other] of stacks) {
          if (ch === d.ch) continue
          while (other.length && other[other.length - 1]!.seq > openerCell.seq) toText(other.pop()!)
        }
        const use = pairedOnly(d.ch) ? 2 : o.count >= 2 && d.count >= 2 ? 2 : 1
        o.count -= use
        d.count -= use
        const children: InlineTree[] = []
        for (let c = openerCell.next; c && c !== cell; c = c.next) children.push(...treeOf(c.token))
        const type = d.ch === '~' ? N.strike : d.ch === '=' ? N.highlight : use === 2 ? N.bold : N.italic
        const mark: MarkJSON = pairedOnly(d.ch) ? { type } : { type, attrs: { delim: d.ch.repeat(use) } }
        const wrapped: Cell = { token: { kind: 'node', node: { kind: 'mark', mark, children } }, prev: openerCell, next: cell, seq: -1 }
        openerCell.next = wrapped
        cell.prev = wrapped
        if (o.count === 0) {
          stack.pop()
          unlink(openerCell)
        }
      }
      stacks.set(d.ch, stack)
    }
    if (d.count === 0) {
      // `unlink` keeps `cell.next`, so the loop goes on from the cell after it.
      unlink(cell)
      continue
    }
    if (d.canOpen) {
      const stack = stacks.get(d.ch) ?? []
      stack.push(cell)
      stacks.set(d.ch, stack)
    } else toText(cell)
  }
  const out: InlineTree[] = []
  for (let c = head as Cell | null; c; c = c.next) out.push(...treeOf(c.token))
  return out
}

/** Delimiters that open and close only in pairs of two (`~~` strike, `==` highlight): CommonMark's rule of 3 does not apply. */
function pairedOnly(ch: string): boolean {
  return ch === '~' || ch === '='
}

function treeOf(token: Token): InlineTree[] {
  if (token.kind === 'node') return [token.node]
  return token.count > 0 ? [{ kind: 'text', text: token.ch.repeat(token.count) }] : []
}

// ─────────────────────────────────────────────────────────────────────────────
// Tree → editor JSON

function flatten(tree: InlineTree[], marks: MarkJSON[], out: InlineJSON[]): void {
  for (const node of tree) {
    switch (node.kind) {
      case 'text':
        if (node.text) pushText(out, node.text, marks)
        break
      case 'code':
        if (node.text) pushText(out, node.text, [...marks, { type: N.code }])
        break
      case 'break':
        out.push(withMarks({ type: N.hardBreak, attrs: { marker: node.marker } }, marks))
        break
      case 'image':
        out.push(withMarks({ type: N.image, attrs: { src: node.src, alt: node.alt, title: node.title } }, marks))
        break
      case 'mark':
        flatten(node.children, [...marks, node.mark], out)
        break
    }
  }
}

function withMarks(node: InlineJSON, marks: MarkJSON[]): InlineJSON {
  if (marks.length) node.marks = sortMarks(marks)
  return node
}

function pushText(out: InlineJSON[], text: string, marks: MarkJSON[]): void {
  const sorted = sortMarks(marks)
  const last = out[out.length - 1]
  if (last && last.type === N.text && sameMarks(last.marks as MarkJSON[] | undefined, sorted)) {
    last.text += text
    return
  }
  const node: InlineJSON = { type: N.text, text }
  if (sorted.length) node.marks = sorted
  out.push(node)
}

export function sortMarks(marks: readonly MarkJSON[]): MarkJSON[] {
  const seen = new Set<string>()
  const unique: MarkJSON[] = []
  // The innermost mark of a type wins (a link inside a link cannot be written; the outer one is kept).
  for (const mark of marks) {
    if (seen.has(mark.type)) continue
    seen.add(mark.type)
    unique.push(mark)
  }
  return unique.sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type))
}

export function sameMarks(a: readonly MarkJSON[] | undefined, b: readonly MarkJSON[] | undefined): boolean {
  const x = a ?? []
  const y = b ?? []
  if (x.length !== y.length) return false
  for (let i = 0; i < x.length; i++) if (markKey(x[i]!) !== markKey(y[i]!)) return false
  return true
}

/** A mark's type and its own attributes (defaults filled in, others such as a link's `target` left out). */
export function markKey(mark: MarkJSON): string {
  return mark.type + attrsKey(MARK_ATTRS[mark.type], mark.attrs)
}

/** The attributes of a table entry, defaults filled in, as a stable string. */
export function attrsKey(table: Record<string, unknown> | undefined, attrs: Record<string, unknown> | null | undefined): string {
  if (!table) return '{}'
  const keys = Object.keys(table)
  if (!keys.length) return '{}'
  return JSON.stringify(keys.map((key) => attrs?.[key] ?? table[key] ?? null))
}

/** The editor's inline content for a block's text (line breaks as `\n`, leading indentation of continuation lines dropped). */
export function parseInline(text: string): InlineJSON[] {
  if (!text) return []
  const tree = new InlineParser(text).parse()
  const out: InlineJSON[] = []
  flatten(tree, [], out)
  // A final text that ends in spaces before nothing: CommonMark strips trailing spaces of the last line.
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// Editor JSON → Markdown

export interface InlineWriteOptions {
  /** Line breaks (soft and hard) written as a space: one-line blocks such as task lines. */
  singleLine?: boolean
  /** Escape every character that could be read as Markdown. */
  escapeAll?: boolean
  eol: string
}

const MARK_DELIMS: Record<string, (mark: MarkJSON) => [string, string]> = {
  [N.bold]: (m) => {
    const d = m.attrs?.delim === '__' ? '__' : '**'
    return [d, d]
  },
  [N.italic]: (m) => {
    const d = m.attrs?.delim === '*' ? '*' : '_'
    return [d, d]
  },
  [N.strike]: () => ['~~', '~~'],
  [N.highlight]: () => ['==', '=='],
}

function escapeText(text: string, all: boolean): string {
  if (!all) return text
  const escape = (part: string) => part.replace(/[\\`*_~=[\]]|!(?=\[)/g, (ch) => '\\' + ch)
  let out = ''
  let at = 0
  for (const m of text.matchAll(CODE_REFERENCE_PATTERN)) {
    // a backslash or a backtick in a path is read as Markdown's: such a reference is escaped like any text
    if (/[\\`]/.test(m[0])) continue
    out += escape(text.slice(at, m.index)) + m[0]
    at = m.index + m[0].length
  }
  return out + escape(text.slice(at))
}

/** A code span: the shortest backtick run the text does not hold (a run of three or more at the start of a line would read as a fence). */
function codeSpan(text: string): string {
  const runs = new Set<number>()
  for (const run of text.match(/`+/g) ?? []) runs.add(run.length)
  let length = 1
  while (runs.has(length)) length++
  const fence = '`'.repeat(length)
  const pad = text.startsWith('`') || text.endsWith('`') || (text.startsWith(' ') && text.endsWith(' ') && /[^ ]/.test(text)) ? ' ' : ''
  return fence + pad + text + pad + fence
}

/**
 * A link or image destination as written: bare when it can be (no space or control character, not
 * starting with `<`, parentheses balanced), else between `<` and `>`. The parser keeps destinations as
 * written (escapes included), so either form reads back the same text.
 */
function linkDest(href: string): string {
  if (href !== '' && !href.startsWith('<') && !/[\u0000-\u0020\u007f]/.test(href) && balancedParens(href)) return href
  let inner = ''
  for (let i = 0; i < href.length; i++) {
    const ch = href[i]!
    if (ch === '\\' && i + 1 < href.length) {
      inner += ch + href[++i]
      continue
    }
    inner += ch === '<' || ch === '>' ? '\\' + ch : ch === '\n' ? ' ' : ch
  }
  return '<' + inner + '>'
}

function balancedParens(text: string): boolean {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++
      continue
    }
    if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth < 0) return false
  }
  return depth === 0
}

function linkTitle(title: string | null | undefined): string {
  if (title === null || title === undefined) return ''
  if (!/(^|[^\\])"/.test(title)) return ` "${title}"`
  if (!/(^|[^\\])'/.test(title)) return ` '${title}'`
  return ` "${title.replace(/(^|[^\\])"/g, '$1\\"')}"`
}

function imageMd(node: InlineJSON): string {
  const attrs = node.attrs ?? {}
  const alt = String(attrs.alt ?? '')
  const safeAlt = balancedBrackets(alt) ? alt : alt.replace(/[[\]]/g, (c) => '\\' + c)
  return `![${safeAlt}](${linkDest(String(attrs.src ?? ''))}${linkTitle(attrs.title as string | null)})`
}

function balancedBrackets(text: string): boolean {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++
      continue
    }
    if (text[i] === '[') depth++
    else if (text[i] === ']' && --depth < 0) return false
  }
  return depth === 0
}

/** Pending insertions are not written (the Markdown holds the text before a suggestion, SPC-04); pending deletions are. */
function isPendingInsertion(node: InlineJSON): boolean {
  return (node.marks ?? []).some((m) => m.type === N.suggestionInsert)
}

function writtenMarks(node: InlineJSON): MarkJSON[] {
  return sortMarks(((node.marks ?? []) as MarkJSON[]).filter((m) => m.type !== N.suggestionInsert && m.type !== N.suggestionDelete && m.type !== N.code))
}

const isCodeText = (node: InlineJSON) => node.type === N.text && (node.marks ?? []).some((m) => m.type === N.code)

/**
 * The nodes to write: pending insertions left out, and code that a pending deletion cuts in two put together again. Two
 * code spans side by side would be written as `` `a``b` ``, which reads as one span with two backticks in it.
 */
function nodesToWrite(nodes: readonly InlineJSON[]): InlineJSON[] {
  const out: InlineJSON[] = []
  for (const node of nodes) {
    if (isPendingInsertion(node)) continue
    const last = out[out.length - 1]
    if (last && isCodeText(last) && isCodeText(node) && marksForm(last.marks as MarkJSON[]) === marksForm(node.marks as MarkJSON[])) {
      out[out.length - 1] = { ...last, text: (last.text ?? '') + (node.text ?? '') }
    } else out.push(node)
  }
  return out
}

function writeInlineRaw(nodes: readonly InlineJSON[], options: InlineWriteOptions): string {
  const kept = nodesToWrite(nodes)
  let out = ''
  const open: MarkJSON[] = []
  const closeTo = (keep: number) => {
    while (open.length > keep) {
      const mark = open.pop()!
      if (mark.type === N.link) out += `](${linkDest(String(mark.attrs?.href ?? ''))}${linkTitle(mark.attrs?.title as string | null)})`
      else out += MARK_DELIMS[mark.type]?.(mark)[1] ?? ''
    }
  }
  for (let index = 0; index < kept.length; index++) {
    const node = kept[index]!
    const marks = writtenMarks(node)
    // Keep the longest common prefix of open marks.
    let common = 0
    while (common < open.length && common < marks.length && markKey(open[common]!) === markKey(marks[common]!)) common++
    let body: string
    if (node.type === N.text) {
      const isCode = (node.marks ?? []).some((m) => m.type === N.code)
      const text = options.singleLine ? (node.text ?? '').replace(/\n/g, ' ') : (node.text ?? '')
      body = isCode ? codeSpan(text.replace(/\n/g, ' ')) : escapeText(text, options.escapeAll === true)
    } else if (node.type === N.hardBreak) {
      body = options.singleLine ? ' ' : (node.attrs?.marker === '  ' ? '  ' : '\\') + '\n'
    } else if (node.type === N.image) {
      body = imageMd(node)
    } else body = ''
    // Whitespace at the edges of an emphasis is moved outside it, where Markdown can read it.
    const lead = common < marks.length && node.type === N.text ? /^[ \t\n]+/.exec(body)?.[0] ?? '' : ''
    closeTo(common)
    if (lead) {
      out += lead
      body = body.slice(lead.length)
      // nothing but blanks: there is nothing to put between two signs, and `****` would be read as words
      if (body === '') continue
    }
    for (let k = common; k < marks.length; k++) {
      const mark = marks[k]!
      open.push(mark)
      // `!` directly before a link would make a picture of it
      if (options.escapeAll && mark.type === N.link && out.endsWith('!')) out = `${out.slice(0, -1)}\\!`
      out += mark.type === N.link ? '[' : (MARK_DELIMS[mark.type]?.(mark)[0] ?? '')
    }
    const next = kept[index + 1]
    const nextMarks = next ? writtenMarks(next) : []
    const closesAfter = open.some((m, k) => !(k < nextMarks.length && nextMarks[k]!.type === m.type))
    const trail = closesAfter && node.type === N.text && open.length > 0 ? trailingBlank(body) : ''
    if (trail) body = body.slice(0, -trail.length)
    out += body
    if (trail) {
      let keep = 0
      while (keep < open.length && keep < nextMarks.length && open[keep]!.type === nextMarks[keep]!.type) keep++
      closeTo(keep)
      out += trail
    }
  }
  closeTo(0)
  return out
}

/** Trailing spaces, tabs and newlines of a text (a loop: see `trimEndSpaces`). */
function trailingBlank(text: string): string {
  let end = text.length
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t' || text[end - 1] === '\n')) end--
  return text.slice(end)
}

function inlineEqual(a: readonly InlineJSON[], b: readonly InlineJSON[]): boolean {
  return inlineForm(a) === inlineForm(b)
}

/** The marks of an inline node as the Markdown holds them: deletion marks left out, one per type, in writing order. */
function marksForm(marks: readonly MarkJSON[] | undefined): string {
  if (!marks || marks.length === 0) return ''
  if (marks.length === 1) return marks[0]!.type === N.suggestionDelete ? '' : markKey(marks[0]!)
  return sortMarks(marks.filter((m) => m.type !== N.suggestionDelete))
    .map(markKey)
    .join(',')
}

/**
 * Inline JSON as the Markdown holds it, as one string: pending insertions and deletion marks left
 * out, texts with the same marks merged, empty texts dropped, attributes read through the attribute
 * tables. Two inline contents with the same form are written alike. Every part is length-prefixed,
 * so no text can pass for structure.
 */
export function inlineForm(nodes: readonly InlineJSON[]): string {
  let out = ''
  let runKey: string | undefined
  let runText = ''
  for (const node of nodes) {
    if (isPendingInsertion(node)) continue
    if (node.type === N.text && !node.text) continue
    const key = marksForm(node.marks as MarkJSON[] | undefined)
    if (node.type === N.text) {
      if (key === runKey) runText += node.text!
      else {
        if (runKey !== undefined) out += `t${runKey.length}:${runKey}${runText.length}:${runText}`
        runKey = key
        runText = node.text!
      }
      continue
    }
    if (runKey !== undefined) out += `t${runKey.length}:${runKey}${runText.length}:${runText}`
    runKey = undefined
    runText = ''
    const type = node.type ?? ''
    // A hard break's marker (a backslash or two spaces) is how it was written, not what it is.
    const attrs = node.type === N.hardBreak ? '{}' : attrsKey(NODE_ATTRS[type], node.attrs as Record<string, unknown> | undefined)
    out += `n${type.length}:${type}${attrs.length}:${attrs}${key.length}:${key}`
  }
  if (runKey !== undefined) out += `t${runKey.length}:${runKey}${runText.length}:${runText}`
  return out
}

/** Markdown for inline content; escapes are added only where the text would otherwise read back differently. */
export function writeInline(nodes: readonly InlineJSON[], options: InlineWriteOptions): string {
  const plain = writeInlineRaw(nodes, options)
  if (options.escapeAll) return plain
  const expected = options.singleLine ? toSingleLine(nodes) : nodes
  if (inlineEqual(parseInline(plain), expected)) return plain
  const escaped = writeInlineRaw(nodes, { ...options, escapeAll: true })
  if (inlineEqual(parseInline(escaped), expected)) return escaped
  // `_` does not begin or end inside a word, nor in Chinese, which has no spaces: `*` does.
  if (UNDERSCORES.test(plain)) {
    const starred = nodes.map(withStars)
    const expectedStars = expected.map(withStars)
    for (const escapeAll of [false, true]) {
      const text = writeInlineRaw(starred, { ...options, escapeAll })
      if (inlineEqual(parseInline(text), expectedStars)) return text
    }
  }
  return withoutSignsAsWords(nodes, expected, escaped, options)
}

const EMPHASIS: ReadonlySet<string> = new Set([N.bold, N.italic, N.strike, N.highlight])

/** What a reader sees of inline content, without its blanks: its words, and where a picture stands. */
function wordsOf(nodes: readonly InlineJSON[]): string {
  return nodes.map((node) => (isPendingInsertion(node) ? '' : node.type === N.text ? (node.text ?? '').replace(/\s+/g, '') : node.type === N.image ? '\n' : '')).join('')
}

/**
 * Markdown has no form for a bold passage that ends with a mark and goes on with a letter, such as **User Story:** when the space behind it was
 * deleted: `**User Story:**As` reads back as stars among the words, in this editor, on a Git host and for an agent. There the marks at the edge of
 * the passage are written outside it (`**User Story**:As`); where that is not enough, the words are written without the emphasis.
 */
function withoutSignsAsWords(nodes: readonly InlineJSON[], expected: readonly InlineJSON[], escaped: string, options: InlineWriteOptions): string {
  const words = wordsOf(expected)
  const reads = (text: string) => wordsOf(parseInline(text)) === words
  if (reads(escaped)) return escaped
  for (const form of [withoutEdges(nodes).map(withStars), nodes.map(withoutEmphasis)]) {
    for (const escapeAll of [false, true]) {
      const text = writeInlineRaw(form, { ...options, escapeAll })
      if (reads(text)) return text
    }
  }
  return escaped
}

function withoutEmphasis(node: InlineJSON): InlineJSON {
  return node.marks?.some((m) => EMPHASIS.has(m.type)) ? { ...node, marks: node.marks.filter((m) => !EMPHASIS.has(m.type)) } : node
}

/** The nodes with the blanks and the punctuation marks at both edges of each emphasis outside it. */
function withoutEdges(nodes: readonly InlineJSON[]): InlineJSON[] {
  let out = [...nodes]
  for (const type of EMPHASIS) {
    const has = (node: InlineJSON | undefined) => node?.marks?.some((m) => m.type === type) === true
    const bare = (node: InlineJSON, text: string): InlineJSON => ({ ...node, text, marks: node.marks!.filter((m) => m.type !== type) })
    out = out.flatMap((node, i) => {
      if (node.type !== N.text || !has(node) || isCodeText(node)) return [node]
      const text = node.text ?? ''
      const from = has(out[i - 1]) ? 0 : /^[\p{P}\p{S}\s]*/u.exec(text)![0].length
      const to = has(out[i + 1]) ? text.length : Math.max(from, text.length - /^[\p{P}\p{S}\s]*/u.exec([...text].reverse().join(''))![0].length)
      return [bare(node, text.slice(0, from)), { ...node, text: text.slice(from, to) }, bare(node, text.slice(to))].filter((part) => part.text !== '')
    })
  }
  return out
}

const UNDERSCORES = /_/

/** The node with its bold and italic words between `*`, whatever they were written between. */
function withStars(node: InlineJSON): InlineJSON {
  if (!node.marks?.some((m) => m.type === N.bold || m.type === N.italic)) return node
  const delims: Record<string, string> = { [N.bold]: '**', [N.italic]: '*' }
  return { ...node, marks: node.marks.map((m) => (delims[m.type] ? { ...m, attrs: { ...m.attrs, delim: delims[m.type] } } : m)) }
}

function toSingleLine(nodes: readonly InlineJSON[]): InlineJSON[] {
  const out: InlineJSON[] = []
  for (const node of nodes) {
    if (node.type === N.hardBreak) pushText(out, ' ', (node.marks ?? []) as MarkJSON[])
    else if (node.type === N.text) pushText(out, (node.text ?? '').replace(/\n/g, ' '), (node.marks ?? []) as MarkJSON[])
    else out.push(node)
  }
  return out
}

/** The inline Markdown of nodes without escape checks: the stable text hashed for change detection. */
export function writeInlineForHash(nodes: readonly InlineJSON[]): string {
  return writeInlineRaw(nodes, { eol: '\n' })
}
