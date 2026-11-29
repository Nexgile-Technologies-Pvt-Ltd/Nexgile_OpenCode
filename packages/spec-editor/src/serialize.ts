/**
 * The serializer: the editor's document back to Markdown. A node whose canonical form still hashes
 * to its `srcHash` is written as its `src`; any other node in the canonical style (README). The text
 * between two top-level blocks is their `gap` while it holds a blank line (safe between any two),
 * while both are unchanged, or while they are the two that stood there and still read as two blocks
 * when joined; otherwise a blank line. Between list items and task lines it is the `gap`, or a line
 * ending.
 *
 * Sources arrive through the CRDT from other people, so none is taken on trust: a top-level block
 * written from sources must read back, on its own, as the node the editor shows, and a gap must
 * hold only blank lines. A block that fails is written in the canonical style, so the Markdown
 * never holds text the editor does not show.
 */

import type { JSONContent } from '@tiptap/core'
import { BOM, frontMatterText, isKnownSource, parseBlocks, parseOneBlock, rememberSource } from './blocks.ts'
import { type FormCache, listItemContext, nodeHash, plainTextOf } from './fingerprint.ts'
import { type InlineJSON, writeInline } from './inline.ts'
import { isDefinitionStart, isTableDelimiterRow, isThematicBreak, setextLevel, splitLines } from './lines.ts'
import { END_OF_DOCUMENT, N, NODE_ATTRS, TASK_STATES } from './nodes.ts'

export interface WriteOptions {
  /** The line ending of new and edited text. */
  eol: '\n' | '\r\n'
  /** Whether the text ends with a line ending when its last block is new or edited. */
  finalNewline: boolean
}

/** Serialization failed for a node; the message names the node type and never holds document text. */
export class SpecSerializeError extends Error {
  readonly code = 'spec_serialize_failed'
  constructor(readonly nodeType: string, reason: string) {
    super(`Cannot write a ${nodeType} node as Markdown: ${reason}`)
    this.name = 'SpecSerializeError'
  }
}

interface Writer {
  eol: string
  finalNewline: boolean
  cache: FormCache
  /** False while a block is rewritten in the canonical style after its sources failed the check. */
  trust: boolean
  /** Whether a source was written since the block began. */
  used: boolean
}

/** A node's attributes, the defaults of those it leaves out filled in (as its hash reads them). */
function attrsOf(node: JSONContent): Record<string, unknown> {
  const defaults = NODE_ATTRS[node.type ?? '']
  const attrs = (node.attrs ?? {}) as Record<string, unknown>
  if (!defaults) return attrs
  const out: Record<string, unknown> = { ...defaults }
  for (const key in attrs) if (attrs[key] !== undefined) out[key] = attrs[key]
  return out
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/** Whether a node's `src` still holds it (its form hashes to `srcHash`). */
function keepsSource(node: JSONContent, w: Writer, context = ''): boolean {
  if (!w.trust) return false
  const attrs = attrsOf(node)
  const keeps = typeof attrs.src === 'string' && typeof attrs.srcHash === 'string' && attrs.srcHash === nodeHash(node, w.cache, context)
  if (keeps) w.used = true
  return keeps
}

/** The text before the first block: nothing, or a byte-order mark (its blank lines are its gap). */
function isLeadingSource(src: unknown): boolean {
  return src === '' || src === BOM
}

/** What may stand between two nodes: spaces, tabs and line endings, ending with a line ending unless it ends the document. */
function isGapText(gap: unknown, last: boolean): gap is string {
  if (typeof gap !== 'string') return false
  for (let i = 0; i < gap.length; i++) {
    const ch = gap.charCodeAt(i)
    if (ch === 32 || ch === 9 || ch === 10 || (ch === 13 && gap.charCodeAt(i + 1) === 10)) continue
    return false
  }
  return last || gap === '' || gap.charCodeAt(gap.length - 1) === 10
}

/** Whether a top-level block's text reads back, on its own, as the block. */
function readsAs(text: string, block: JSONContent, w: Writer): boolean {
  if (block.type === N.frontMatter) return frontMatterText(text) === plainTextOf(block)
  if (isEmptyParagraph(block)) return isLeadingSource(text)
  const hash = nodeHash(block, w.cache)
  if (isKnownSource(hash, text)) return true
  const parsed = parseOneBlock(text)
  if (parsed === undefined || nodeHash(parsed) !== hash) return false
  rememberSource(hash, text)
  return true
}

function isEmptyParagraph(node: JSONContent): boolean {
  return node.type === N.paragraph && !(node.content ?? []).some((child) => child.type !== N.text || child.text)
}

/** The document's Markdown. */
export function serializeDocument(doc: JSONContent, options: WriteOptions): string {
  const w: Writer = { eol: options.eol, finalNewline: options.finalNewline, cache: new Map(), trust: true, used: false }
  // Empty paragraphs the editor holds (a new document, an emptied block) are not text; one that
  // still holds its source (the blank lines or byte-order mark at the start) is.
  const blocks = (doc.content ?? []).filter((block) => !isEmptyParagraph(block) || (keepsSource(block, w) && isLeadingSource(attrsOf(block).src)))
  const texts = blocks.map((block, k) => topBlockText(block, w, k === blocks.length - 1))
  let out = ''
  for (let k = 0; k < blocks.length; k++) {
    out += texts[k]!
    out += topSeparator(blocks[k]!, blocks[k + 1], texts[k]!, texts[k + 1], w)
  }
  return out
}

function topBlockText(block: JSONContent, w: Writer, last: boolean): string {
  w.used = false
  const text = blockText(block, w, last)
  if (!w.used || readsAs(text, block, w)) return text
  w.trust = false
  try {
    return blockText(block, w, last)
  } finally {
    w.trust = true
  }
}

function blockText(block: JSONContent, w: Writer, last: boolean): string {
  // An unclosed fence that is no longer last would swallow what follows: write it closed.
  if (keepsSource(block, w) && !(block.type === N.specCodeBlock && attrsOf(block).closed === false && !last)) {
    return str(attrsOf(block).src)
  }
  switch (block.type) {
    case N.specTaskList:
      return taskListText(block, w, last)
    case N.bulletList:
    case N.orderedList:
      return topListText(block, w)
    default:
      return writeBlock(block, w, '')
  }
}

function blankLineIn(gap: string): boolean {
  let newlines = 0
  for (let i = 0; i < gap.length; i++) if (gap.charCodeAt(i) === 10 && ++newlines >= 2) return true
  return false
}

/**
 * The text between two top-level blocks. A gap without a blank line (a heading right above a list)
 * is kept while both blocks are unchanged, or, when one of them was edited, while they are still
 * the two that stood there and the pair still reads as the same two blocks.
 */
function topSeparator(block: JSONContent, next: JSONContent | undefined, text: string, nextText: string | undefined, w: Writer): string {
  const attrs = attrsOf(block)
  const gap = isGapText(attrs.gap, !next) ? attrs.gap : undefined
  if (!next) {
    if (gap !== undefined && attrs.srcNext === END_OF_DOCUMENT) return gap
    return w.finalNewline ? w.eol : ''
  }
  // The blank lines or byte-order mark at the start of the document hold no text to separate.
  if (gap !== undefined && isEmptyParagraph(block)) return gap
  if (gap !== undefined && gap.includes('\n')) {
    if (blankLineIn(gap)) return gap
    const nextHash = nodeHash(next, w.cache)
    if (attrs.srcHash === nodeHash(block, w.cache) && attrs.srcNext === nextHash) return gap
    const neighbours = typeof attrs.srcNext === 'string' && attrs.srcNext === attrsOf(next).srcHash
    if (neighbours && block.type !== N.frontMatter && pairReadsAs(text + gap + nextText!, block, next, w)) return gap
    // Front matter ends at its closing line, whatever follows it.
    if (neighbours && block.type === N.frontMatter) return gap
  }
  return w.eol + w.eol
}

/** Whether two blocks' text, joined, reads as the same two blocks. */
function pairReadsAs(text: string, first: JSONContent, second: JSONContent, w: Writer): boolean {
  const spans = parseBlocks(
    splitLines(text).map((line) => line.text),
    { depth: 0, top: true },
  )
  return spans.length === 2 && nodeHash(spans[0]!.node) === nodeHash(first, w.cache) && nodeHash(spans[1]!.node) === nodeHash(second, w.cache)
}

// ─────────────────────────────────────────────────────────────────────────────
// Task lists and top-level lists: children with their own source

function childSeparator(child: JSONContent, fallback: string): string {
  const gap = attrsOf(child).gap
  return isGapText(gap, false) && gap.includes('\n') ? gap : fallback
}

function taskListText(list: JSONContent, w: Writer, lastBlock: boolean): string {
  const lines = list.content ?? []
  let out = ''
  lines.forEach((line, index) => {
    const finalLine = lastBlock && index === lines.length - 1
    const unclosedInside = line.type === N.specCodeBlock && attrsOf(line).closed === false && !finalLine
    out += keepsSource(line, w) && !unclosedInside ? str(attrsOf(line).src) : taskListLineText(line, w)
    if (index < lines.length - 1) out += childSeparator(line, w.eol)
  })
  return out
}

function topListText(list: JSONContent, w: Writer): string {
  const items = list.content ?? []
  const context = listItemContext(list)
  const tight = attrsOf(list).tight !== false
  let out = ''
  items.forEach((item, index) => {
    out += keepsSource(item, w, context) ? str(attrsOf(item).src) : listItemText(list, item, index, w, '')
    if (index < items.length - 1) out += childSeparator(item, tight ? w.eol : w.eol + w.eol)
  })
  return out
}

/** One task-list line in the canonical style. */
function taskListLineText(line: JSONContent, w: Writer): string {
  const attrs = attrsOf(line)
  const indent = /^[ \t]*$/.test(str(attrs.indent)) ? str(attrs.indent) : ''
  switch (line.type) {
    case N.specTaskItem: {
      const marker = /^(?:[-*+]|\d{1,9}[.)])$/.test(str(attrs.marker)) ? str(attrs.marker) : '-'
      const state = (TASK_STATES as readonly string[]).includes(str(attrs.state)) ? str(attrs.state) : ' '
      const id = typeof attrs.id === 'string' && /^\d+(?:\.\d+)*$/.test(attrs.id) ? attrs.id : null
      const title = inlineLine(line.content ?? [])
      const head = `${indent}${marker} [${state}]${attrs.optional === true ? '*' : ''} `
      const dot = attrs.idDot === true || (attrs.idDot !== false && !id?.includes('.')) ? '.' : ''
      if (id) return (head + id + dot + (title ? ' ' + title : '')).replace(/ $/, '')
      // Without an id the space after the box is what makes it a task line.
      return head + escapeTaskTitle(title)
    }
    case N.specMetaLine: {
      const bullet = /^[-*+]$/.test(str(attrs.bullet)) ? str(attrs.bullet) : ''
      const key = oneLine(str(attrs.key)).trim() || 'Note'
      const value = oneLine(str(attrs.value)).trim()
      return `${indent || (bullet ? '' : '  ')}${bullet ? bullet + ' ' : ''}_${key}: ${value}_`
    }
    case N.specListLine: {
      const marker = /^(?:[-*+]|\d{1,9}[.)])$/.test(str(attrs.marker)) ? str(attrs.marker) : ''
      const text = inlineLine(line.content ?? [])
      if (marker) return `${indent}${marker}${text ? ' ' + escapeAfterMarker(text) : ''}`
      // A line with no marker keeps inside the list only when it is indented.
      return (indent || '  ') + escapeLineStart(text, true)
    }
    case N.specCodeBlock:
      return codeBlockText(line, w, indent || '  ')
    default:
      return writeBlock(line, w, indent || '  ')
  }
}

/** A title without an id must not start with what would read as one. */
function escapeTaskTitle(title: string): string {
  return /^\d/.test(title) && /^\d+(?:\.\d+)*\.?[ \t]/.test(title) ? title.replace(/^(\d+)/, '$1\\') : title
}

/** Text after a list marker that would make the line a task line. */
function escapeAfterMarker(text: string): string {
  return /^\[[ xX~-]\]/.test(text) ? '\\' + text : text
}

function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ')
}

// ─────────────────────────────────────────────────────────────────────────────
// Canonical blocks

/** Inline content on one line (task titles, list lines, ATX headings). */
function inlineLine(content: readonly InlineJSON[]): string {
  return writeInline(trimInline(content), { singleLine: true, eol: '\n' }).trim()
}

/**
 * Inline content as Markdown can hold it: no whitespace at the start of the block or of a line, none
 * before a line break or at the end. The parser drops those, so the writer does not try to keep them.
 */
function trimInline(content: readonly InlineJSON[]): InlineJSON[] {
  const out: InlineJSON[] = []
  for (const node of content) {
    // A code span keeps its spaces (its delimiters hold them).
    if (node.type !== N.text || isCode(node)) {
      out.push(node)
      continue
    }
    const segments = (node.text ?? '').split('\n')
    const text = segments.map((segment, k) => {
      let s = segment
      if (k > 0) s = s.replace(/^[ \t]+/, '')
      if (k < segments.length - 1) s = trimEnd(s)
      return s
    })
    const joined = text.join('\n')
    if (joined) out.push({ ...node, text: joined })
  }
  // The block's own edges.
  const first = out[0]
  if (first?.type === N.text && !isCode(first)) {
    const text = (first.text ?? '').replace(/^[ \t\n]+/, '')
    if (text) out[0] = { ...first, text }
    else out.shift()
  }
  while (out.length && out[out.length - 1]!.type === N.hardBreak) out.pop()
  const last = out[out.length - 1]
  if (last?.type === N.text && !isCode(last)) {
    const text = trimEnd(last.text ?? '', true)
    if (text) out[out.length - 1] = { ...last, text }
    else out.pop()
  }
  return out
}

function isCode(node: InlineJSON): boolean {
  return (node.marks ?? []).some((mark) => mark.type === N.code)
}

function trimEnd(text: string, newlines = false): string {
  let end = text.length
  while (end > 0) {
    const ch = text[end - 1]
    if (ch === ' ' || ch === '\t' || (newlines && ch === '\n')) end--
    else break
  }
  return text.slice(0, end)
}

/** A line of a paragraph that would read as another block gets a backslash before its first character. */
function escapeLineStart(line: string, first: boolean): string {
  if (!line) return line
  const fence = /^(`{3,}|~{3,})/.exec(line)
  if (fence) return fence[1]!.replace(/./g, '\\$&') + line.slice(fence[1]!.length)
  if (/^#{1,6}(?:[ \t]|$)/.test(line)) return '\\' + line
  if (line[0] === '>') return '\\' + line
  if (setextLevel(line) || isThematicBreak(line)) return '\\' + line
  if (/^[-*+](?:[ \t]|$)/.test(line)) return '\\' + line
  const ordered = /^(\d{1,9})([.)])(?=[ \t]|$)/.exec(line)
  if (ordered) return ordered[1] + '\\' + line.slice(ordered[1]!.length)
  if (/^<[A-Za-z/!?]/.test(line)) return '\\' + line
  if (isDefinitionStart(line) || isTableDelimiterRow(line)) return '\\' + line
  void first
  return line
}

/** Multi-line inline content (paragraphs, setext headings), each line safe at the start of a line. */
function inlineLines(content: readonly InlineJSON[]): string[] {
  const text = writeInline(trimInline(content), { eol: '\n' })
  if (!text) return []
  const out: string[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.replace(/^[ \t]+/, '')
    if (!trimmed.trim()) continue
    out.push(escapeLineStart(trimmed, out.length === 0))
  }
  return out
}

/** A block in the canonical style, every line after the first prefixed with `indent` (and the first too). */
export function writeBlock(node: JSONContent, w: Writer, indent: string): string {
  return blockLines(node, w).map((line) => (line ? indent + line : line)).join(w.eol)
}

/** A block's canonical lines, without line endings or indentation. */
function blockLines(node: JSONContent, w: Writer, listMarker?: string): string[] {
  const attrs = attrsOf(node)
  switch (node.type) {
    case N.paragraph:
      return inlineLines(node.content ?? [])
    case N.heading: {
      const level = Math.min(6, Math.max(1, Number(attrs.level) || 1))
      if (attrs.setext === true && level <= 2) {
        const lines = inlineLines(node.content ?? [])
        if (lines.length) return [...lines, level === 1 ? '===' : '---']
      }
      const text = escapeHeadingText(inlineLine(node.content ?? []))
      return ['#'.repeat(level) + (text ? ' ' + text : '')]
    }
    case N.horizontalRule:
      return [listMarker === undefined ? '---' : listMarker === '*' ? '___' : '***']
    case N.blockquote: {
      const inner = containerLines(node.content ?? [], w, false)
      return inner.length ? inner.map((line) => (line ? '> ' + line : '>')) : ['>']
    }
    case N.bulletList:
    case N.orderedList: {
      const tight = attrs.tight !== false
      const out: string[] = []
      ;(node.content ?? []).forEach((item, index) => {
        if (index > 0 && !tight) out.push('')
        out.push(...listItemLines(node, item, index, w))
      })
      return out
    }
    case N.specCodeBlock:
      return codeBlockText(node, w, '').split(w.eol)
    case N.rawBlock:
      return plainTextOf(node).split('\n')
    case N.frontMatter:
      return ['---', ...plainTextOf(node).split('\n'), '---']
    case N.specTaskList:
      return (node.content ?? []).map((line) => taskListLineText(line, w))
    case N.specTaskItem:
    case N.specMetaLine:
    case N.specListLine:
      return [taskListLineText(node, w)]
    default:
      throw new SpecSerializeError(node.type ?? 'unknown', 'the schema has no such node')
  }
}

function escapeHeadingText(text: string): string {
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end--
  if (end === text.length) return text
  if (end > 0 && text[end - 1] !== ' ' && text[end - 1] !== '\t') return text
  return text.slice(0, end) + text.slice(end).replace(/#/g, '\\#')
}

/** Blocks inside a container: a blank line between them, or a line ending before a list in a tight one. */
function containerLines(blocks: readonly JSONContent[], w: Writer, tight: boolean, listMarker?: string): string[] {
  const out: string[] = []
  const kept = blocks.filter((block, index) => index === 0 || !isEmptyParagraph(block))
  kept.forEach((block, index) => {
    if (index > 0) {
      const isList = block.type === N.bulletList || block.type === N.orderedList || block.type === N.specTaskList
      if (!(tight && isList)) out.push('')
    }
    out.push(...blockLines(block, w, listMarker))
  })
  return out
}

function listMarkerOf(list: JSONContent, index: number): string {
  const attrs = attrsOf(list)
  if (list.type === N.orderedList) {
    const start = Number.isInteger(attrs.start) && (attrs.start as number) >= 0 ? (attrs.start as number) : 1
    return `${start + index}${attrs.delimiter === ')' ? ')' : '.'}`
  }
  return /^[-*+]$/.test(str(attrs.marker)) ? str(attrs.marker) : '-'
}

function listItemLines(list: JSONContent, item: JSONContent, index: number, w: Writer): string[] {
  const marker = listMarkerOf(list, index)
  const tight = attrsOf(list).tight !== false
  const blocks = item.content ?? []
  const pad = ' '.repeat(marker.length + 1)
  const firstEmpty = blocks[0] && isEmptyParagraph(blocks[0])
  const lines = containerLines(firstEmpty ? blocks.slice(1) : blocks, w, tight, marker.slice(-1))
  if (!lines.length) return [marker]
  if (firstEmpty) return [marker, ...lines.map((line) => (line ? pad + line : line))]
  return [marker + ' ' + lines[0], ...lines.slice(1).map((line) => (line ? pad + line : line))]
}

function listItemText(list: JSONContent, item: JSONContent, index: number, w: Writer, indent: string): string {
  return listItemLines(list, item, index, w)
    .map((line) => (line ? indent + line : line))
    .join(w.eol)
}

/** A fenced code block, its fence long enough that no line of the code closes it. */
function codeBlockText(node: JSONContent, w: Writer, indent: string): string {
  const attrs = attrsOf(node)
  const info = oneLine(str(attrs.info)).trim()
  let char = str(attrs.fence)[0] === '~' ? '~' : '`'
  if (char === '`' && info.includes('`')) char = '~'
  const code = plainTextOf(node)
  const lines = code ? code.split('\n') : []
  let length = Math.max(3, char === str(attrs.fence)[0] ? str(attrs.fence).length : 3)
  for (const line of lines) {
    const run = new RegExp(`^ {0,3}(\\${char}{3,})`).exec(line)
    if (run && run[1]!.length >= length) length = run[1]!.length + 1
  }
  const fence = char.repeat(length)
  const head = indent + fence + (info ? info : '')
  return [head, ...lines.map((line) => (line ? indent + line : line)), indent + fence].join(w.eol)
}
