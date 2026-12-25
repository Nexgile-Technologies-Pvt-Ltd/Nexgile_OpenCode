/**
 * EDT-4: GitHub-flavoured Markdown tables (the GFM spec's "Tables" extension) as table nodes, read and written.
 *
 * - A table is a header row, a delimiter row with as many cells (`---`, `:--`, `--:`, `:-:`), and the body rows up to
 *   the next blank line. It is read at the top level of a document only (`blocks.ts`); one nested in a list or a
 *   quote, one whose header and delimiter rows differ in cells, and one with a line among its rows that would start
 *   another block in some reader (a heading, a fence, a quote, a list item, a thematic break, HTML, an indented line)
 *   stay a `rawBlock`, as every table was before.
 * - Cells are split on pipes that no backslash escapes (inside code spans too, as GFM does), and `\|` in a cell is a
 *   pipe in its text. A body row with fewer cells than the header gets empty ones, and one with more loses the rest,
 *   as GFM reads it; the table's `src` keeps such an irregular table byte for byte until someone edits it.
 * - A cell holds inline content (text with marks, links, images), never a line break.
 * - Written (a new or edited table): a pipe at each end and between cells, one space of padding, the alignment row
 *   `---`, `:---`, `---:`, `:---:`, every row as wide as the widest, and each `|` in a cell's text as `\|`.
 */

import type { JSONContent } from '@tiptap/core'
import { parseInline, type InlineJSON } from './inline.ts'
import { atxHeading, FENCE_OPEN, htmlBlockStart, indentOf, isBlank, isQuoteLine, isTableDelimiterRow, isThematicBreak, listMarker } from './lines.ts'
import { N } from './nodes.ts'

/** A column's alignment as GFM writes it in the delimiter row. */
export type TableAlign = 'left' | 'center' | 'right'

export const TABLE_ALIGNS: readonly TableAlign[] = ['left', 'center', 'right']

export function isTableAlign(value: unknown): value is TableAlign {
  return value === 'left' || value === 'center' || value === 'right'
}

/**
 * The cells of a table row as written, between the pipes no backslash escapes, untrimmed: a leading pipe and a final
 * one (with only spaces after it) are the row's edges, not cells.
 */
export function splitTableRow(text: string): string[] {
  let body = text.trim()
  if (body.startsWith('|')) body = body.slice(1)
  const cells: string[] = []
  let cell = ''
  let endedWithPipe = false
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    if (ch === '\\' && i + 1 < body.length) {
      cell += ch + body[i + 1]
      i++
      endedWithPipe = false
      continue
    }
    if (ch === '|') {
      cells.push(cell)
      cell = ''
      endedWithPipe = true
      continue
    }
    cell += ch
    endedWithPipe = false
  }
  if (!endedWithPipe || cells.length === 0) cells.push(cell)
  return cells
}

/** A cell's text with each `\|` as `|` (a backslash before any other character stays, for the inline reader). */
export function unescapePipes(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '\\' && i + 1 < text.length) {
      out += text[i + 1] === '|' ? '|' : ch + text[i + 1]
      i++
      continue
    }
    out += ch
  }
  return out
}

/** A cell's written text with each `|` as `\|`, so it stays in its cell. */
export function escapePipes(text: string): string {
  return text.replace(/\|/g, '\\|')
}

/** The alignment a delimiter cell (`:---:`) writes, or null. */
export function alignOfDelimiter(cell: string): TableAlign | null {
  const d = cell.trim()
  const left = d.startsWith(':')
  const right = d.endsWith(':') && d.length > 1
  return left && right ? 'center' : left ? 'left' : right ? 'right' : null
}

/** The delimiter cell of an alignment. */
export function delimiterOf(align: unknown): string {
  return align === 'left' ? ':---' : align === 'right' ? '---:' : align === 'center' ? ':---:' : '---'
}

/**
 * Whether a line among a table's rows would start another block in a reader that knows tables less well than GFM's
 * own: the table then stays raw text, as written.
 */
function startsOtherBlock(text: string): boolean {
  if (indentOf(text) >= 4) return true
  if (FENCE_OPEN.test(text) || atxHeading(text) || isQuoteLine(text) || isThematicBreak(text)) return true
  const marker = listMarker(text)
  if (marker && indentOf(marker.indent) <= 3) return true
  return htmlBlockStart(text, true) !== 0
}

/** Whether `lines[i]` and the next line open a table: a header row with a pipe and a delimiter row. */
export function opensTable(lines: readonly string[], i: number): boolean {
  return lines[i]!.includes('|') && i + 1 < lines.length && isTableDelimiterRow(lines[i + 1]!)
}

/** A cell's inline content: its text trimmed, `\|` read as `|`, as one line (never a line break). */
export function parseCell(text: string): InlineJSON[] {
  return parseInline(unescapePipes(text.trim())).filter((node) => node.type !== N.hardBreak)
}

function cellNode(type: string, text: string, align: TableAlign | null): JSONContent {
  const content = parseCell(text)
  return { type, attrs: { align }, ...(content.length ? { content } : {}) }
}

/**
 * The table node of `lines[first..last]` (a header row, a delimiter row and body rows), or undefined when they do not
 * read as a GFM table this editor models: the caller keeps them as raw text then.
 */
export function parseTable(lines: readonly string[], first: number, last: number): JSONContent | undefined {
  if (last < first + 1 || !opensTable(lines, first)) return undefined
  if (indentOf(lines[first]!) >= 4) return undefined
  const header = splitTableRow(lines[first]!)
  const delimiters = splitTableRow(lines[first + 1]!)
  if (header.length !== delimiters.length || header.length === 0) return undefined
  for (let j = first + 2; j <= last; j++) if (isBlank(lines[j]!) || startsOtherBlock(lines[j]!)) return undefined
  const aligns = delimiters.map(alignOfDelimiter)
  const rows: JSONContent[] = [{ type: N.specTableRow, content: header.map((text, k) => cellNode(N.specTableHeader, text, aligns[k]!)) }]
  for (let j = first + 2; j <= last; j++) {
    const cells = splitTableRow(lines[j]!)
    rows.push({ type: N.specTableRow, content: aligns.map((align, k) => cellNode(N.specTableCell, cells[k] ?? '', align)) })
  }
  return { type: N.specTable, content: rows }
}

/** Whether a block, or a row of a table, is a pending insertion as a whole (its `suggestion` attribute, SPC-04 and SAG-01): not written. */
export function isPendingBlock(block: JSONContent): boolean {
  const value = block.attrs?.suggestion
  return typeof value === 'string' && value.startsWith('insert:')
}

/**
 * A table's lines in the canonical style; `cellText` writes one cell's inline content on one line (pipes not yet
 * escaped). The columns are the widest row's; a column's alignment is its header cell's. A row that a suggestion adds is
 * none yet.
 */
export function tableLines(table: JSONContent, cellText: (cell: JSONContent) => string): string[] {
  const rows = (table.content ?? []).filter((row) => row.type === N.specTableRow && !isPendingBlock(row))
  const width = Math.max(1, ...rows.map((row) => (row.content ?? []).length))
  const head = rows[0]?.content ?? []
  const aligns = Array.from({ length: width }, (_, k) => head[k]?.attrs?.align ?? null)
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`
  const rowText = (row: JSONContent | undefined) => Array.from({ length: width }, (_, k) => {
    const cell = row?.content?.[k]
    return cell ? escapePipes(cellText(cell)) : ''
  })
  const out = [line(rowText(rows[0])), line(aligns.map(delimiterOf))]
  for (const row of rows.slice(1)) out.push(line(rowText(row)))
  return out
}
