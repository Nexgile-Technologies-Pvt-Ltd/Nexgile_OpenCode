/**
 * The block parser: Markdown lines to the editor's block nodes, each top-level block, each item of a
 * top-level list and each task-list line carrying its source (`nodes.ts` SOURCE_ATTRS).
 *
 * The structure follows CommonMark where the spec documents need it, with two choices of its own:
 * - A list that holds a task line or an indented `_Key: value_` line is a task list (`specTaskList`) of flat
 *   lines read the way both `tasks.md` readers read them: a task's children are the lines indented
 *   under it, blank lines and fences are transparent, a heading or an unindented paragraph ends it. So an
 *   item at the margin that looks like metadata (`- _Removed: why_`) is an item like the others: no task has it.
 * - What it does not model (HTML blocks, definitions, indented code, lists or quotes nested deeper than
 *   {@link MAX_NESTING}, and tables other than a top-level GFM table) is a `rawBlock`: its text, kept as written.
 * - A top-level GFM table is a table node (`specTable`, EDT-4, `tables.ts`).
 * - A top-level paragraph of one line that is a link followed by `{embed}` is an embed block (`specEmbed`, EDT-3,
 *   `embeds.ts`).
 */

import type { JSONContent } from '@tiptap/core'
import { parseEmbedLine } from './embeds.ts'
import { parseInline } from './inline.ts'
import { opensTable, parseTable } from './tables.ts'
import {
  atxHeading,
  closesFence,
  endsHtmlBlock,
  FENCE_OPEN,
  htmlBlockStart,
  indentOf,
  isBlank,
  isDefinitionStart,
  isQuoteLine,
  isThematicBreak,
  leadingWhitespace,
  listMarker,
  metaLine,
  setextLevel,
  stripColumns,
  stripQuote,
  taskLine,
  trimEndSpaces,
  splitLines,
  type ListMarker,
} from './lines.ts'
import { N } from './nodes.ts'

/** Lists and quotes nested deeper than this are kept as one `rawBlock` (no recursion past it). */
export const MAX_NESTING = 100

/** A parsed block and the lines it spans (indices into the lines it was parsed from, inclusive). */
export interface BlockSpan {
  node: JSONContent
  first: number
  last: number
  /** For a top-level list and a task list: the span of each child (items, lines), in order. */
  parts?: { first: number; last: number }[]
}

interface ParseContext {
  depth: number
  /** Top level of the document: task lists are read here only. */
  top: boolean
}

/** Parse lines (without their endings) into blocks. */
export function parseBlocks(lines: readonly string[], context: ParseContext): BlockSpan[] {
  return new BlockParser(lines, context).run()
}

/**
 * Top-level sources known to read as the block their hash names: every block the parser read, and
 * every source checked since. The serializer skips the check for these. Keys are hashes and values
 * the source strings themselves (shared with the documents, not copied); the oldest are dropped past
 * {@link KNOWN_SOURCE_CHARS} characters.
 */
const knownSources = new Map<string, string>()
let knownChars = 0
const KNOWN_SOURCE_CHARS = 2_000_000

export function rememberSource(hash: string, src: string): void {
  if (src.length > KNOWN_SOURCE_CHARS) return
  const old = knownSources.get(hash)
  if (old !== undefined) {
    knownChars -= old.length
    knownSources.delete(hash)
  }
  knownSources.set(hash, src)
  knownChars += src.length
  while (knownChars > KNOWN_SOURCE_CHARS) {
    const [oldest, text] = knownSources.entries().next().value as [string, string]
    knownSources.delete(oldest)
    knownChars -= text.length
  }
}

export function isKnownSource(hash: string, src: string): boolean {
  return knownSources.get(hash) === src
}

/**
 * The block a top-level block's text reads as on its own, or undefined when it is not exactly one
 * block spanning every line. The serializer checks a block's `src` with it before writing it.
 */
export function parseOneBlock(text: string): JSONContent | undefined {
  const lines = splitLines(text).map((line) => line.text)
  const spans = parseBlocks(lines, { depth: 0, top: true })
  if (spans.length !== 1) return undefined
  const span = spans[0]!
  return span.first === 0 && span.last === lines.length - 1 ? span.node : undefined
}

export const BOM = '\ufeff'
const FRONT_MATTER_FENCE = /^---[ \t]*$/

/** The line that closes the front matter opening on the first line, as `parseSteeringContent` finds it, or -1. */
export function frontMatterEnd(texts: readonly string[]): number {
  if (!FRONT_MATTER_FENCE.test(texts[0] ?? '')) return -1
  for (let j = 2; j < texts.length; j++) if (FRONT_MATTER_FENCE.test(texts[j]!)) return j
  return -1
}

/** The text inside front matter that is the whole of `src` (a byte-order mark allowed before it), or undefined. */
export function frontMatterText(src: string): string | undefined {
  const texts = splitLines(src, src.startsWith(BOM) ? 1 : 0).map((line) => line.text)
  const end = frontMatterEnd(texts)
  return end > 0 && end === texts.length - 1 ? texts.slice(1, end).join('\n') : undefined
}

class BlockParser {
  private i = 0
  private readonly out: BlockSpan[] = []

  constructor(
    private readonly lines: readonly string[],
    private readonly context: ParseContext,
  ) {}

  run(): BlockSpan[] {
    const n = this.lines.length
    while (this.i < n) {
      const text = this.lines[this.i]!
      if (isBlank(text)) {
        this.i++
        continue
      }
      this.block(text)
    }
    return this.out
  }

  private push(node: JSONContent, first: number, last: number, parts?: BlockSpan['parts']): void {
    this.out.push(parts ? { node, first, last, parts } : { node, first, last })
    this.i = last + 1
  }

  private block(text: string): void {
    const i = this.i
    const lines = this.lines
    const fence = FENCE_OPEN.exec(text)
    if (fence) return this.codeBlock(i)
    const heading = atxHeading(text)
    if (heading) return this.push(headingNode(heading.level, heading.text, false), i, i)
    if (this.context.top && startsTaskList(text)) return this.taskList(i)
    if (isThematicBreak(text)) return this.push({ type: N.horizontalRule }, i, i)
    const marker = listMarker(text)
    if (marker && indentOf(marker.indent) <= 3) {
      const end = this.listEnd(i)
      if (this.context.top && spanHasTaskLines(lines, i, end)) return this.taskList(i, end)
      return this.list(i, end)
    }
    if (isQuoteLine(text)) return this.quote(i)
    const html = htmlBlockStart(text, false)
    if (html) return this.htmlBlock(i, html)
    if (indentOf(text) >= 4) return this.indentedCode(i)
    if (opensTable(lines, i)) return this.table(i)
    if (isDefinitionStart(text)) return this.rawUntilBlank(i)
    this.paragraph(i)
  }

  // ── Leaf blocks ──────────────────────────────────────────────────────────

  /** A fenced code block, closed as the grammar closes one, or running to the end. */
  private codeBlock(i: number): void {
    const end = fenceEnd(this.lines, i, this.lines.length)
    this.push(codeBlockNode(this.lines, i, end.last, end.closed), i, end.last)
  }

  private htmlBlock(i: number, type: number): void {
    const lines = this.lines
    let last = i
    if (type <= 5) {
      while (last < lines.length - 1 && !endsHtmlBlock(lines[last]!, type)) last++
    } else {
      while (last + 1 < lines.length && !isBlank(lines[last + 1]!)) last++
    }
    this.push(rawNode(lines, i, last), i, last)
  }

  private indentedCode(i: number): void {
    const lines = this.lines
    let last = i
    for (let j = i + 1; j < lines.length; j++) {
      if (isBlank(lines[j]!)) continue
      if (indentOf(lines[j]!) < 4) break
      last = j
    }
    this.push(rawNode(lines, i, last), i, last)
  }

  /** EDT-4: a table up to the next blank line, a table node at the top level and raw text anywhere else or when irregular past what GFM reads. */
  private table(i: number): void {
    const lines = this.lines
    let last = i
    while (last + 1 < lines.length && !isBlank(lines[last + 1]!)) last++
    const table = this.context.top ? parseTable(lines, i, last) : undefined
    this.push(table ?? rawNode(lines, i, last), i, last)
  }

  private rawUntilBlank(i: number): void {
    const lines = this.lines
    let last = i
    while (last + 1 < lines.length && !isBlank(lines[last + 1]!)) last++
    this.push(rawNode(lines, i, last), i, last)
  }

  private paragraph(i: number): void {
    const lines = this.lines
    let last = i
    for (let j = i + 1; j < lines.length; j++) {
      const text = lines[j]!
      if (isBlank(text)) break
      const level = setextLevel(text)
      if (level) {
        this.push(headingNode(level, paragraphText(lines, i, j - 1), true), i, j)
        return
      }
      if (interruptsParagraph(text, this.context.top)) break
      // A table's header row ends the paragraph before it.
      if (opensTable(lines, j)) break
      last = j
    }
    const text = paragraphText(lines, i, last)
    // EDT-3: a top-level paragraph that is one embed line is an embed block
    const embed = this.context.top && last === i ? parseEmbedLine(text) : undefined
    if (embed) return this.push({ type: N.specEmbed, attrs: { href: embed.href, label: embed.label } }, i, last)
    this.push(paragraphNode(text), i, last)
  }

  // ── Containers ───────────────────────────────────────────────────────────

  private quote(i: number): void {
    const lines = this.lines
    let last = i
    let lazyOk = !isBlank(stripQuote(lines[i]!))
    for (let j = i + 1; j < lines.length; j++) {
      const text = lines[j]!
      if (isQuoteLine(text)) {
        last = j
        const inner = stripQuote(text)
        lazyOk = !isBlank(inner) && !FENCE_OPEN.test(inner) && !atxHeading(inner)
        continue
      }
      // Lazy continuation: paragraph text right after a quoted paragraph line.
      if (lazyOk && !isBlank(text) && !interruptsParagraph(text, false) && !isThematicBreak(text)) {
        last = j
        continue
      }
      break
    }
    if (this.context.depth >= MAX_NESTING || quoteDepth(lines, i, last) > MAX_NESTING - this.context.depth) {
      this.push(rawNode(lines, i, last), i, last)
      return
    }
    const inner: string[] = []
    for (let j = i; j <= last; j++) inner.push(isQuoteLine(lines[j]!) ? stripQuote(lines[j]!) : lines[j]!)
    const content = parseBlocks(inner, { depth: this.context.depth + 1, top: false }).map((block) => block.node)
    this.push({ type: N.blockquote, content: content.length ? content : [{ type: N.paragraph }] }, i, last)
  }

  /** The line after the last line of the list that starts at `i` (blank lines at its end left out). */
  private listEnd(i: number): number {
    return listSpanEnd(this.lines, i)
  }

  private list(i: number, spanEnd: number): void {
    const lines = this.lines
    const first = listMarker(lines[i]!)!
    // Items: a marker line of the same kind, indented less than the open item's content.
    const items: { first: number; last: number; marker: ListMarker }[] = []
    let current = { first: i, last: i, marker: first }
    let fence: string | undefined
    for (let j = i + 1; j < spanEnd; j++) {
      const text = lines[j]!
      if (fence !== undefined) {
        if (closesFence(text, fence)) fence = undefined
        current.last = j
        continue
      }
      if (isBlank(text)) continue
      const marker = listMarker(text)
      if (marker && indentOf(marker.indent) < current.marker.contentOffset && indentOf(marker.indent) <= 3) {
        // A marker of another kind starts the next list.
        if (!sameListKind(first, marker)) break
        items.push(current)
        current = { first: j, last: j, marker }
        continue
      }
      const open = FENCE_OPEN.exec(text)
      if (open) fence = open[2]
      current.last = j
    }
    items.push(current)
    const last = items[items.length - 1]!.last
    if (this.context.depth >= MAX_NESTING || listDepth(lines, i, last) > MAX_NESTING - this.context.depth) {
      this.push(rawNode(lines, i, last), i, last)
      return
    }
    let loose = false
    const content: JSONContent[] = items.map((item, index) => {
      const next = items[index + 1]
      if (next && isBlank(lines[next.first - 1]!)) loose = true
      const inner = [item.marker.content]
      for (let j = item.first + 1; j <= item.last; j++) inner.push(stripColumns(lines[j]!, item.marker.contentOffset))
      const blocks = parseBlocks(inner, { depth: this.context.depth + 1, top: false })
      for (let b = 1; b < blocks.length; b++) if (blocks[b]!.first > blocks[b - 1]!.last + 1) loose = true
      const children = blocks.map((block) => block.node)
      if (children[0]?.type !== N.paragraph) children.unshift({ type: N.paragraph })
      return item.marker.ordered ? { type: N.listItem, attrs: { number: item.marker.start }, content: children } : { type: N.listItem, content: children }
    })
    const node: JSONContent = first.ordered
      ? { type: N.orderedList, attrs: { start: first.start, delimiter: first.delimiter, tight: !loose }, content }
      : { type: N.bulletList, attrs: { marker: first.delimiter, tight: !loose }, content }
    this.push(
      node,
      i,
      last,
      items.map((item) => ({ first: item.first, last: item.last })),
    )
  }

  /** A task list: every line from `i` to the end of its span is one line node. */
  private taskList(i: number, spanEnd = listSpanEnd(this.lines, i)): void {
    const lines = this.lines
    const content: JSONContent[] = []
    const parts: { first: number; last: number }[] = []
    for (let j = i; j < spanEnd; j++) {
      const text = lines[j]!
      if (isBlank(text)) continue
      if (FENCE_OPEN.test(text)) {
        const end = fenceEnd(lines, j, spanEnd)
        content.push(codeBlockNode(lines, j, end.last, end.closed))
        parts.push({ first: j, last: end.last })
        j = end.last
        continue
      }
      content.push(taskListLine(beforeMetaLine(text, j + 1 < spanEnd ? lines[j + 1]! : '')))
      parts.push({ first: j, last: j })
    }
    this.push({ type: N.specTaskList, content }, i, parts[parts.length - 1]!.last, parts)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Line spans

/** A line that starts a task list wherever it stands: a task line, or an indented `_Key: value_` line. */
function startsTaskList(text: string): boolean {
  return taskLine(text) !== undefined || (indentOf(text) >= 1 && metaLine(text) !== undefined)
}

/**
 * The line after a list that starts at `i`, read the way the tasks.md readers read a task's lines:
 * indented lines and marker lines continue it, blank lines and fences inside it are transparent,
 * and a heading, an unindented fence or unindented paragraph text ends it. Blank lines at the end
 * are left out.
 */
function listSpanEnd(lines: readonly string[], i: number): number {
  let last = i
  let fence: string | undefined
  for (let j = i + 1; j < lines.length; j++) {
    const text = lines[j]!
    if (fence !== undefined) {
      if (closesFence(text, fence)) fence = undefined
      // An unclosed fence runs to the end; blank lines after its last text are the gap after the list.
      if (!isBlank(text)) last = j
      continue
    }
    if (isBlank(text)) continue
    if (atxHeading(text)) break
    const open = FENCE_OPEN.exec(text)
    if (open) {
      if (indentOf(text) === 0) break
      fence = open[2]
      last = j
      continue
    }
    if (indentOf(text) >= 1 || listMarker(text)) {
      last = j
      continue
    }
    break
  }
  return last + 1
}

/** Whether the span holds a line outside fences that makes it a task list (`startsTaskList`). */
function spanHasTaskLines(lines: readonly string[], i: number, end: number): boolean {
  let fence: string | undefined
  for (let j = i; j < end; j++) {
    const text = lines[j]!
    if (fence !== undefined) {
      if (closesFence(text, fence)) fence = undefined
      continue
    }
    const open = FENCE_OPEN.exec(text)
    if (open) {
      fence = open[2]
      continue
    }
    if (startsTaskList(text)) return true
  }
  return false
}

/** The last line of a fence that opens at `i` (its closing line, or the last line before `end`). */
function fenceEnd(lines: readonly string[], i: number, end: number): { last: number; closed: boolean } {
  const fence = FENCE_OPEN.exec(lines[i]!)![2]!
  let last = i
  for (let j = i + 1; j < end; j++) {
    if (closesFence(lines[j]!, fence)) return { last: j, closed: true }
    if (!isBlank(lines[j]!)) last = j
  }
  // Unclosed: it runs to the end, and the blank lines there are the gap after it.
  return { last, closed: false }
}

function sameListKind(a: ListMarker, b: ListMarker): boolean {
  return a.ordered === b.ordered && a.delimiter === b.delimiter
}

/** Whether a line ends a paragraph (CommonMark's interruptions, and any task line at the top level). */
export function interruptsParagraph(text: string, top: boolean): boolean {
  if (FENCE_OPEN.test(text) || atxHeading(text) || isThematicBreak(text) || isQuoteLine(text)) return true
  const html = htmlBlockStart(text, true)
  if (html && html <= 6) return true
  if (top && taskLine(text)) return true
  const marker = listMarker(text)
  if (marker && indentOf(marker.indent) <= 3 && marker.content.trim() && (!marker.ordered || marker.start === 1)) return true
  return false
}

/** An upper bound of how deeply a list nests: markers at the start of a line, plus two columns of indentation per level. */
function listDepth(lines: readonly string[], first: number, last: number): number {
  let max = 0
  for (let j = first; j <= last; j++) {
    const text = lines[j]!
    let depth = Math.floor(indentOf(text) / 2)
    let k = leadingWhitespace(text).length
    // Markers in a row (`- - - x`), each with the space after it.
    while (k < text.length) {
      const ch = text[k]!
      let width = 0
      if (ch === '-' || ch === '*' || ch === '+' || ch === '>') width = 1
      else if (ch >= '0' && ch <= '9') {
        let d = k
        while (d < text.length && d - k < 9 && text[d]! >= '0' && text[d]! <= '9') d++
        if (text[d] === '.' || text[d] === ')') width = d - k + 1
      }
      if (width && (text[k + width] === ' ' || text[k + width] === '\t')) {
        depth++
        k += width + 1
        while (k < text.length && (text[k] === ' ' || text[k] === '\t')) k++
        continue
      }
      break
    }
    if (depth > max) max = depth
  }
  return max
}

/** An upper bound of how deeply a quote nests: the `>`s at the start of a line. */
function quoteDepth(lines: readonly string[], first: number, last: number): number {
  let max = 0
  for (let j = first; j <= last; j++) {
    const text = lines[j]!
    let depth = 0
    for (let k = 0; k < text.length; k++) {
      const ch = text[k]!
      if (ch === '>') depth++
      else if (ch !== ' ' && ch !== '\t') break
    }
    if (depth > max) max = depth
  }
  return max
}

// ─────────────────────────────────────────────────────────────────────────────
// Nodes

/** A paragraph's text: its lines joined by `\n`, the first line's indentation and the last line's trailing spaces cut. */
function paragraphText(lines: readonly string[], first: number, last: number): string {
  const parts: string[] = []
  for (let j = first; j <= last; j++) parts.push(lines[j]!)
  parts[0] = parts[0]!.replace(/^[ \t]+/, '')
  parts[parts.length - 1] = trimEndSpaces(parts[parts.length - 1]!)
  return parts.join('\n')
}

function withInline(node: JSONContent, text: string): JSONContent {
  const content = parseInline(text)
  if (content.length) node.content = content
  return node
}

function paragraphNode(text: string): JSONContent {
  return withInline({ type: N.paragraph }, text)
}

function headingNode(level: number, text: string, setext: boolean): JSONContent {
  return withInline({ type: N.heading, attrs: { level, setext } }, text)
}

function rawNode(lines: readonly string[], first: number, last: number): JSONContent {
  const text = lines.slice(first, last + 1).join('\n')
  return text ? { type: N.rawBlock, content: [{ type: N.text, text }] } : { type: N.rawBlock }
}

function codeBlockNode(lines: readonly string[], first: number, last: number, closed: boolean): JSONContent {
  const open = FENCE_OPEN.exec(lines[first]!)!
  const indent = open[1]!
  const body: string[] = []
  const bodyEnd = closed ? last - 1 : last
  for (let j = first + 1; j <= bodyEnd; j++) body.push(stripColumns(lines[j]!, indent.length))
  // In a task list the fence keeps the indentation of the task it is under.
  const lineIndent = leadingWhitespace(lines[first]!)
  const node: JSONContent = {
    type: N.specCodeBlock,
    attrs: { fence: open[2]!, info: open[3]!.trim(), indent: lineIndent, closed },
  }
  const text = body.join('\n')
  if (text) node.content = [{ type: N.text, text }]
  return node
}

/**
 * A line of a task list without the `\` of a line break when a `_Key: value_` line comes next: that line is a line of its
 * own in the list, so the sign breaks nothing and would be read as one of the words. Two backslashes are a written one.
 */
function beforeMetaLine(text: string, next: string): string {
  let signs = 0
  while (text[text.length - 1 - signs] === '\\') signs++
  return signs % 2 === 1 && !listMarker(next) && metaLine(next) ? text.slice(0, -1) : text
}

/** One line of a task list: a task, a `_Key: value_` line, or any other line (a detail). */
function taskListLine(text: string): JSONContent {
  const task = taskLine(text)
  if (task) {
    return withInline(
      {
        type: N.specTaskItem,
        attrs: { state: task.state, optional: task.optional, id: task.id, idDot: task.idDot, marker: task.marker, indent: task.indent },
      },
      task.title,
    )
  }
  const meta = metaLine(text)
  if (meta) return { type: N.specMetaLine, attrs: { key: meta.key, value: meta.value, bullet: meta.bullet, indent: meta.indent } }
  const marker = listMarker(text)
  if (marker) return withInline({ type: N.specListLine, attrs: { marker: marker.marker, indent: marker.indent } }, trimEndSpaces(marker.content))
  return withInline({ type: N.specListLine, attrs: { marker: '', indent: leadingWhitespace(text) } }, trimEndSpaces(text.slice(leadingWhitespace(text).length)))
}
