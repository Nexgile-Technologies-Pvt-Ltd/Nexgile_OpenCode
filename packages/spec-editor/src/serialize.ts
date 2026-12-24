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
import { embedLine } from './embeds.ts'
import { type FormCache, listItemContext, nodeHash, plainTextOf } from './fingerprint.ts'
import { type InlineJSON, writeInline } from './inline.ts'
import { isDefinitionStart, isHintLine, isTableDelimiterRow, isThematicBreak, metaLine, setextLevel, splitLines, taskLine } from './lines.ts'
import { tableLines } from './tables.ts'
import { END_OF_DOCUMENT, GOES_ON, N, NODE_ATTRS, TASK_STATES } from './nodes.ts'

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
  /** When lines are traced: each task-list line's first line, counted from its list's first line. */
  childLines?: Map<JSONContent, number>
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

/** Whether `block` is a pending whole-block insertion (its `suggestion` attribute, SPC-04 and SAG-01): not written. */
function isPendingBlock(block: JSONContent): boolean {
  const value = block.attrs?.suggestion
  return typeof value === 'string' && value.startsWith('insert:')
}

function isEmptyParagraph(node: JSONContent): boolean {
  return node.type === N.paragraph && !(node.content ?? []).some((child) => child.type !== N.text || child.text)
}

/** The document's Markdown. */
export function serializeDocument(doc: JSONContent, options: WriteOptions): string {
  return writeDocument(doc, options).markdown
}

/**
 * The document's Markdown, and the line (0-based) each top-level block and each task-list line
 * starts on in it: the task reader reads tasks from these lines as the grammar reads `tasks.md`.
 */
export function serializeDocumentLines(doc: JSONContent, options: WriteOptions): { markdown: string; lines: Map<JSONContent, number> } {
  const lines = new Map<JSONContent, number>()
  return { markdown: writeDocument(doc, options, lines).markdown, lines }
}

function writeDocument(doc: JSONContent, options: WriteOptions, lines?: Map<JSONContent, number>): { markdown: string } {
  const w: Writer = { eol: options.eol, finalNewline: options.finalNewline, cache: new Map(), trust: true, used: false }
  if (lines) w.childLines = new Map()
  // Empty paragraphs the editor holds (a new document, an emptied block) are not text; one that
  // still holds its source (the blank lines or byte-order mark at the start) is.
  // A pending whole-block insertion (SPC-04 and SAG-01) is not written either.
  const blocks = (doc.content ?? []).filter(
    (block) => !isPendingBlock(block) && (!isEmptyParagraph(block) || (keepsSource(block, w) && isLeadingSource(attrsOf(block).src))),
  )
  const texts = blocks.map((block, k) => topBlockText(block, w, k === blocks.length - 1))
  let out = ''
  let line = 0
  for (let k = 0; k < blocks.length; k++) {
    const block = blocks[k]!
    if (lines) {
      lines.set(block, line)
      if (block.type === N.specTaskList) for (const child of block.content ?? []) lines.set(child, line + (w.childLines!.get(child) ?? 0))
    }
    const separator = topSeparator(block, blocks[k + 1], texts[k]!, texts[k + 1], w)
    out += texts[k]! + separator
    if (lines) line += newlines(texts[k]!) + newlines(separator)
  }
  return { markdown: out }
}

function newlines(text: string): number {
  let count = 0
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) count++
  return count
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
    const src = str(attrsOf(block).src)
    if (w.childLines && block.type === N.specTaskList) traceSourceLines(block, src, w.childLines)
    return src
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
  if (attrsOf(next).srcHash === GOES_ON && goesOn(block, next)) return w.eol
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

/** Whether list `next` can go on with list `list`: the same kind of list, and no blank lines between the items of either. */
function goesOn(list: JSONContent, next: JSONContent): boolean {
  const [a, b] = [attrsOf(list), attrsOf(next)]
  const same = list.type === N.bulletList ? a.marker === b.marker : list.type === N.orderedList ? a.delimiter === b.delimiter : list.type === N.specTaskList
  return same && list.type === next.type && a.tight !== false && b.tight !== false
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
  let at = 0
  lines.forEach((line, index) => {
    w.childLines?.set(line, at)
    const finalLine = lastBlock && index === lines.length - 1
    const unclosedInside = line.type === N.specCodeBlock && attrsOf(line).closed === false && !finalLine
    let text = keepsSource(line, w) && !unclosedInside ? str(attrsOf(line).src) : undefined
    text ??= patchedLineSource(line, w) ?? taskListLineText(line, w)
    const separator = index < lines.length - 1 ? childSeparator(line, w.eol) : ''
    out += text + separator
    if (w.childLines) at += newlines(text) + newlines(separator)
  })
  return out
}

/** The first line of each line of a task list written from its own source, counted from the list's first line. */
function traceSourceLines(list: JSONContent, src: string, out: Map<JSONContent, number>): void {
  const children = list.content ?? []
  const spans = parseBlocks(
    splitLines(src).map((line) => line.text),
    { depth: 0, top: true },
  )
  const parts = spans.length === 1 ? spans[0]!.parts : undefined
  if (parts && parts.length === children.length) {
    children.forEach((child, k) => out.set(child, parts[k]!.first))
    return
  }
  // A source that reads as the list has one part per line; count from the lines' own sources otherwise.
  let at = 0
  children.forEach((child) => {
    out.set(child, at)
    at += newlines(str(attrsOf(child).src)) + newlines(str(attrsOf(child).gap, '\n'))
  })
}

/** The start of a `_Key: value_` line up to its value (as the grammar's `specTaskMetaEdit` finds it). */
const META_PREFIX = /^[ \t]*(?:[-*+][ \t]+)?_[A-Za-z][A-Za-z0-9 -]{0,39}?[ \t]*:[ \t]*/

/**
 * A task line whose only change is its state, or a meta line whose only change is its value, as its
 * source with that one part replaced: ticking a box rewrites one character (as the grammar's
 * `setTaskStateInText` does) and setting a value only the value (as `setTaskMetaInText`), whichever
 * transaction made the change. Undefined for any other change. The block is checked as a whole after.
 */
function patchedLineSource(line: JSONContent, w: Writer): string | undefined {
  if (!w.trust) return undefined
  const attrs = attrsOf(line)
  const src = attrs.src
  if (typeof src !== 'string' || typeof attrs.srcHash !== 'string' || src.includes('\n') || src.includes('\r')) return undefined
  const was = (name: string, value: unknown) => nodeHash({ ...line, attrs: { ...line.attrs, [name]: value } }) === attrs.srcHash
  if (line.type === N.specTaskItem) {
    const state = str(attrs.state)
    const parts = taskLine(src)
    if (!parts || parts.state === state || !(TASK_STATES as readonly string[]).includes(state) || !was('state', parts.state)) return undefined
    const open = src.indexOf('[', parts.indent.length + parts.marker.length)
    const out = src.slice(0, open + 1) + state + src.slice(open + 2)
    if (taskLine(out)?.state !== state) return undefined
    w.used = true
    return out
  }
  if (line.type === N.specMetaLine) {
    const value = str(attrs.value)
    const parts = metaLine(src)
    const prefix = META_PREFIX.exec(src)
    if (!parts || !prefix || parts.value === value || !was('value', parts.value)) return undefined
    const at = prefix[0].length
    if (src.slice(at, at + parts.value.length) !== parts.value) return undefined
    const out = src.slice(0, at) + value + src.slice(at + parts.value.length)
    const check = metaLine(out)
    if (!check || check.value !== value || check.key !== parts.key || check.indent !== parts.indent || check.bullet !== parts.bullet) return undefined
    w.used = true
    return out
  }
  return undefined
}

function topListText(list: JSONContent, w: Writer): string {
  const items = list.content ?? []
  const context = listItemContext(list)
  const tight = attrsOf(list).tight !== false
  const numbers = itemNumbers(list)
  let out = ''
  items.forEach((item, index) => {
    out += keepsSource(item, w, context) ? str(attrsOf(item).src) : listItemText(list, item, index, w, '', numbers)
    if (index < items.length - 1) out += childSeparator(item, tight ? w.eol : w.eol + w.eol)
  })
  return out
}

/**
 * The indentation a task-list line is written with: its own, as written, or for a line that needs
 * one to stay in the list (a meta line without a bullet, a detail line without a marker, a fence)
 * two spaces. The task reader reads nesting from it, as the grammar reads it from the text.
 */
export function taskLineIndent(type: string | undefined, attrs: Readonly<Record<string, unknown>>): string {
  const indent = typeof attrs.indent === 'string' && /^[ \t]*$/.test(attrs.indent) ? attrs.indent : ''
  if (indent) return indent
  if (type === N.specMetaLine) return /^[-*+]$/.test(str(attrs.bullet, '-')) ? '' : '  '
  if (type === N.specListLine) return /^(?:[-*+]|\d{1,9}[.)])$/.test(str(attrs.marker, '-')) ? '' : '  '
  return type === N.specTaskItem ? '' : '  '
}

/** One task-list line in the canonical style. */
function taskListLineText(line: JSONContent, w: Writer): string {
  const attrs = attrsOf(line)
  const indent = taskLineIndent(line.type, attrs)
  switch (line.type) {
    case N.specTaskItem: {
      const marker = /^(?:[-*+]|\d{1,9}[.)])$/.test(str(attrs.marker)) ? str(attrs.marker) : '-'
      const state = (TASK_STATES as readonly string[]).includes(str(attrs.state)) ? str(attrs.state) : ' '
      const id = typeof attrs.id === 'string' && /^\d+(?:\.\d+)*$/.test(attrs.id) ? attrs.id : null
      const title = inlineLine(line.content ?? [])
      const head = `${indent}${marker} [${state}]${attrs.optional === true ? '*' : ''} `
      const dot = attrs.idDot === true || (attrs.idDot !== false && !id?.includes('.')) ? '.' : ''
      // With no title the space after the id stays: the Conductor's reader takes an id only when whitespace follows it.
      if (id) return head + id + dot + ' ' + title
      // Without an id the space after the box is what makes it a task line.
      return head + escapeTaskTitle(title)
    }
    case N.specMetaLine: {
      const bullet = /^[-*+]$/.test(str(attrs.bullet)) ? str(attrs.bullet) : ''
      const key = oneLine(str(attrs.key)).trim() || 'Note'
      const value = oneLine(str(attrs.value)).trim()
      return `${indent}${bullet ? bullet + ' ' : ''}_${key}: ${value}_`
    }
    case N.specListLine: {
      const marker = /^(?:[-*+]|\d{1,9}[.)])$/.test(str(attrs.marker)) ? str(attrs.marker) : ''
      const text = listLineText(line.content ?? [], `${indent}${marker ? ' '.repeat(marker.length + 1) : ''}`)
      if (marker) return `${indent}${marker}${text ? ' ' + escapeAfterMarker(text) : ''}`
      // A line with no marker keeps inside the list only when it is indented (taskLineIndent).
      return indent + escapeLineStart(text, true)
    }
    case N.specCodeBlock:
      return codeBlockText(line, w, indent)
    default:
      return writeBlock(line, w, indent)
  }
}

/**
 * A list line's text. SCP-10: a `_Key: value_` line that an accepted suggestion added below its words gets a line of its
 * own, as the list's other lines of this kind have; every other line break is a space.
 */
function listLineText(content: readonly InlineJSON[], indent: string): string {
  const [first, ...rest] = inlineLines(content)
  if (!rest.some((line) => metaLine(line))) return inlineLine(content)
  let text = first!.trim()
  for (const line of rest) text += metaLine(line) ? `\n${indent}${line.trim()}` : ` ${line.trim()}`
  return text
}

/** A title without an id must not start with what would read as one. */
function escapeTaskTitle(title: string): string {
  return /^\d/.test(title) && /^\d+(?:\.\d+)*\.?[ \t]/.test(title) ? title.replace(/^(\d+)/, '$1\\') : title
}

/** Text after a list marker that would make the line a task line. */
function escapeAfterMarker(text: string): string {
  return /^\[[ xX~-]\]/.test(text) && taskLine('- ' + text) !== undefined ? '\\' + text : text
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
 * Inline content as Markdown can hold it: no whitespace at the start of the block, none before a line
 * break or at the end. The parser drops those, so the writer does not try to keep them. A wrapped
 * line keeps its indentation (the parser keeps it).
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
    const text = segments.map((segment, k) => (k < segments.length - 1 ? trimEnd(segment) : segment))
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
  if (/^<[A-Za-z/!?]/.test(line) && !isHintLine(line)) return '\\' + line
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
    const lead = out.length === 0 ? '' : /^[ \t]*/.exec(line)![0]
    const trimmed = line.replace(/^[ \t]+/, '')
    if (!trimmed.trim()) continue
    out.push(lead + escapeLineStart(trimmed, out.length === 0))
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
      const numbers = itemNumbers(node)
      ;(node.content ?? []).forEach((item, index) => {
        if (index > 0 && !tight) out.push('')
        out.push(...listItemLines(node, item, index, w, numbers))
      })
      return out
    }
    case N.specCodeBlock:
      return codeBlockText(node, w, '').split(w.eol)
    case N.rawBlock:
      return plainTextOf(node).split('\n')
    case N.specEmbed:
      return [embedLine(attrs)]
    case N.specTable:
      // EDT-4: each cell's inline content on one line (`tables.ts` escapes its pipes)
      return tableLines(node, (cell) => inlineLine(cell.content ?? []))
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

/** A number an ordered list marker can hold: at most nine digits. */
function isItemNumber(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 999_999_999
}

/**
 * The number of each item of an ordered list: the first item's is the list's start; any other keeps
 * its own number as written (the grammar's criterion ids are the numbers written, so an edit never
 * renumbers an item it did not touch), and a new item takes the one after the item before it.
 */
function itemNumbers(list: JSONContent): number[] {
  const start = attrsOf(list).start
  const out: number[] = []
  ;(list.content ?? []).forEach((item, index) => {
    const own = attrsOf(item).number
    out.push(index === 0 ? (isItemNumber(start) ? start : 1) : isItemNumber(own) ? own : Math.min(out[index - 1]! + 1, 999_999_999))
  })
  return out
}

function listMarkerOf(list: JSONContent, index: number, numbers: readonly number[]): string {
  const attrs = attrsOf(list)
  if (list.type === N.orderedList) {
    return `${numbers[index]!}${attrs.delimiter === ')' ? ')' : '.'}`
  }
  return /^[-*+]$/.test(str(attrs.marker)) ? str(attrs.marker) : '-'
}

function listItemLines(list: JSONContent, item: JSONContent, index: number, w: Writer, numbers: readonly number[]): string[] {
  const marker = listMarkerOf(list, index, numbers)
  const tight = attrsOf(list).tight !== false
  const blocks = item.content ?? []
  const pad = ' '.repeat(marker.length + 1)
  const firstEmpty = blocks[0] && isEmptyParagraph(blocks[0])
  const lines = containerLines(firstEmpty ? blocks.slice(1) : blocks, w, tight, marker.slice(-1))
  if (!lines.length) return [marker]
  if (firstEmpty) return [marker, ...lines.map((line) => (line ? pad + line : line))]
  return [marker + ' ' + lines[0], ...lines.slice(1).map((line) => (line ? pad + line : line))]
}

function listItemText(list: JSONContent, item: JSONContent, index: number, w: Writer, indent: string, numbers: readonly number[]): string {
  return listItemLines(list, item, index, w, numbers)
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
