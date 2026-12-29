/**
 * The two blocks of Markdown that take several lines to read, without React: a list with lists in it, and a table. The
 * comment reader (`markdown.tsx`) and the reader of the agent's answers (`agent/chat/answer.ts`) share them; each gives
 * its own reader of the words in a line.
 */

/** The box in front of an item (`- [x] a step`): whether it is ticked; null for an item without one. */
export type ItemBox = boolean | null

/** A list: each item with the list nested under it, if any. */
export interface LineList<Part> {
  type: 'list'
  ordered: boolean
  /** The number that is written at its first item, where it is not 1: an empty line, or a block of code, ends a list, and the next one goes on. */
  start?: number
  items: LineListItem<Part>[]
}
export interface LineListItem<Part> {
  content: Part[]
  box: ItemBox
  list: LineList<Part> | null
}

/** A table: its header cells, and rows with as many cells as the header. */
export interface LineTable<Part> {
  type: 'table'
  head: Part[][]
  rows: Part[][][]
}

/** The deepest a list nests: an item indented further stays at this depth, because anybody can write the text. */
export const LIST_MAX_DEPTH = 8

/** A list item at any indent: its indent, its marker and its text. */
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/
const BOXED = /^\[([ xX])\]\s+(.*)$/
const startOf = (marker: string): { start?: number } => (/\d/.test(marker) && Number.parseInt(marker, 10) !== 1 ? { start: Number.parseInt(marker, 10) } : {})
/** The first item of a list is not indented like code. */
const STARTS_LIST = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/

/** An item's box and its words. */
function boxOf(item: string): { box: ItemBox; words: string } {
  const m = BOXED.exec(item)
  return m ? { box: m[1] !== ' ', words: m[2]! } : { box: null, words: item }
}

/** Whether a list starts at this line. */
export const isListLine = (line: string): boolean => STARTS_LIST.test(line)

/**
 * The list that starts at `lines[start]` (an item indented at most 3 spaces) and the index after it. An item indented
 * at least 2 more than the items of its level nests under the item before it (two spaces a level, as a feature tree is
 * written; four work too); one indented less goes back to the level it lines up with. The list ends at the first line
 * that is not an item, or at an item of the other kind (numbered or not) at the first level.
 */
export function listFrom<Part>(lines: readonly string[], start: number, inline: (text: string) => Part[]): { list: LineList<Part>; next: number } {
  const indentOf = (raw: string) => raw.replace(/\t/g, '    ').length
  const first = ITEM.exec(lines[start]!)!
  const root: LineList<Part> = { type: 'list', ordered: /\d/.test(first[2]!), ...startOf(first[2]!), items: [] }
  const stack: Array<{ indent: number; list: LineList<Part> }> = [{ indent: indentOf(first[1]!), list: root }]
  let i = start
  for (; i < lines.length; i++) {
    const m = ITEM.exec(lines[i]!)
    if (!m) break
    const indent = indentOf(m[1]!)
    const ordered = /\d/.test(m[2]!)
    while (stack.length > 1 && indent < stack.at(-1)!.indent - 1) stack.pop()
    let level = stack.at(-1)!
    const last = level.list.items.at(-1)
    if (indent >= level.indent + 2 && last && stack.length < LIST_MAX_DEPTH) {
      last.list ??= { type: 'list', ordered, ...startOf(m[2]!), items: [] }
      level = { indent, list: last.list }
      stack.push(level)
    } else if (stack.length === 1 && ordered !== root.ordered) break
    const { box, words } = boxOf(m[3]!)
    level.list.items.push({ content: inline(words), box, list: null })
  }
  return { list: root, next: i }
}

/** The line under a table's header: `| --- | :--: |`, with or without the outer bars. */
const TABLE_RULE = /^\s{0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/
/** Stands for an escaped bar (`\|`) while a row is split into its cells. */
const BAR = '\u0001'

/** The cells of a line of a table, without the outer bars; `\|` is a bar inside a cell. */
function cellsOf(line: string): string[] {
  return line
    .replaceAll('\\|', BAR)
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.replaceAll(BAR, '|').trim())
}

/** The table that starts at `lines[start]` (a line with bars over a rule of as many columns) and the index after it; null when none does. */
export function tableFrom<Part>(lines: readonly string[], start: number, inline: (text: string) => Part[]): { table: LineTable<Part>; next: number } | null {
  const [line, rule] = [lines[start]!, lines[start + 1]]
  if (!line.includes('|') || !rule?.includes('|') || !TABLE_RULE.test(rule) || cellsOf(line).length !== cellsOf(rule).length) return null
  const head = cellsOf(line).map(inline)
  const rows: Part[][][] = []
  let i = start + 2
  for (; i < lines.length && lines[i]!.includes('|'); i++) {
    const row = cellsOf(lines[i]!)
    rows.push(head.map((_, column) => inline(row[column] ?? '')))
  }
  return { table: { type: 'table', head, rows }, next: i }
}
