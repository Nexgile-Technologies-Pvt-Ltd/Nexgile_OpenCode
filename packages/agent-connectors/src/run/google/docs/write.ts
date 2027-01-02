/**
 * Writes into a document of Google: Markdown becomes the requests of one `batchUpdate`.
 *
 * - https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/request
 * - https://developers.google.com/workspace/docs/api/how-tos/lists
 * - https://developers.google.com/workspace/docs/api/how-tos/tables
 *
 * The requests of one batch are done one after the other, and each one moves what stands behind it. So whoever changes several places begins with the last.
 */
import { type Block as Tree, type Inline, inlineOf, joined, type ListItem, type Look, lookOf, meantTree } from '@nexgile/agent-spec/text-tree'
import { BadInput } from '../../../calls/fill.ts'
import type { Json, JsonObject } from '../../../json.ts'
import { PAGE, withPages } from './markdown.ts'
import type { ListKind } from './model.ts'

/** Which part of which tab: the text itself has no number. */
export interface Where { tab: string; part: string }
/** A new document has one tab, and nobody has asked for its number yet. */
const inPart = ({ tab, part }: Where): JsonObject => ({ ...(tab !== '' && { tabId: tab }), ...(part !== '' && { segmentId: part }) })
export const placeAt = (where: Where, index: number): JsonObject => ({ ...inPart(where), index })
export const rangeAt = (where: Where, startIndex: number, endIndex: number): JsonObject => ({ ...inPart(where), startIndex, endIndex })

export const FONT_OF_CODE = 'Roboto Mono'
/** Everything that a text can look like. A request that names a field and gives no value sets it back to what the paragraph has. */
export const TEXT_FIELDS = 'bold,italic,underline,strikethrough,smallCaps,backgroundColor,foregroundColor,fontSize,weightedFontFamily,baselineOffset,link'
export const PARAGRAPH_FIELDS = 'namedStyleType,alignment,lineSpacing,direction,spacingMode,spaceAbove,spaceBelow,borderBetween,borderTop,borderBottom,borderLeft,borderRight,indentFirstLine,indentStart,indentEnd,keepLinesTogether,keepWithNext,avoidWidowAndOrphan,shading,pageBreakBefore'
/** A bullet has its own distance from the side. */
const WITHOUT_INDENT = PARAGRAPH_FIELDS.replace(/indent(?:FirstLine|Start),/g, '')

const points = (magnitude: number): JsonObject => ({ magnitude, unit: 'PT' })
const grey = (share: number): JsonObject => ({ color: { rgbColor: { red: share, green: share, blue: share } } })
const border = (width: number, padding: number): JsonObject => ({ color: grey(0.7), width: points(width), padding: points(padding), dashStyle: 'SOLID' })

/** A look of Markdown in the words of Google. */
export const styleOf = ({ strong, em, struck, underlined, code, sub, sup, link }: Look): JsonObject => ({
  ...(strong && { bold: true }), ...(em && { italic: true }), ...(struck && { strikethrough: true }), ...(underlined && { underline: true }),
  ...(code && { weightedFontFamily: { fontFamily: FONT_OF_CODE, weight: 400 } }), ...((sub || sup) && { baselineOffset: sub ? 'SUBSCRIPT' : 'SUPERSCRIPT' }), ...(link !== undefined && { link: { url: link } }),
})
export const styleText = (where: Where, from: number, to: number, textStyle: JsonObject, fields = Object.keys(textStyle).join(',')): JsonObject => ({ updateTextStyle: { range: rangeAt(where, from, to), textStyle, fields } })
export const styleParagraph = (where: Where, from: number, to: number, paragraphStyle: JsonObject, fields = Object.keys(paragraphStyle).join(',')): JsonObject => ({ updateParagraphStyle: { range: rangeAt(where, from, to), paragraphStyle, fields } })

export const PRESETS: Readonly<Record<ListKind, string>> = { bullets: 'BULLET_DISC_CIRCLE_SQUARE', numbers: 'NUMBERED_DECIMAL_ALPHA_ROMAN', boxes: 'BULLET_CHECKBOX' }

/** `style`: its look in the words of Google, when it stood in a document before. Then `look` says nothing. */
export interface Run { text: string; look: Look; style?: JsonObject }
/** `end`: the look of the sign that ends it, where it is not that of its style. */
export interface NewParagraph { kind: 'paragraph'; runs: Run[]; end?: JsonObject; style: JsonObject; bullet: { kind: ListKind; level: number; /** Entries with the same number are of one list. */ chain: number } | null; /** Stands before the words. `width`: in points. */ picture?: { uri: string; width?: number } }
/** `cells`: one row after the other. `looks`: those of a table that stood in a document before. */
export interface NewTable { kind: 'table'; rows: NewBlock[][][]; hasHead: boolean; looks?: { cells: JsonObject[][]; columns: JsonObject[] } }
/** Here the page ends. */
export interface NewPage { kind: 'page' }
export type NewBlock = NewParagraph | NewTable | NewPage

/** Google takes no tick from a program. */
export const tellOfTicks = (markdown: string, note: (words: string) => void): void => {
  if (/^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+\[[xX]\][ \t]/m.test(markdown)) note('Google lets no program tick a box. All boxes are open there.')
}
export const textOfRuns = (runs: readonly Run[]): string => runs.map(({ text }) => text).join('')
/** Signs that Google takes out by itself, which would push everything behind them. A tab at the beginning would be the depth in a list. */
export const typed = (text: string): string => text.replace(/\r\n?|\n/g, '\v').replace(/[\u0000-\u0008\u000c-\u001f\ue000-\uf8ff\ufffc]/g, '')

const runsOf = (inside: readonly Inline[]): Run[] =>
  joined(inside.map((piece): Inline => {
    if (piece.kind === 'text') return { ...piece, text: typed(piece.text) }
    if (piece.kind === 'mention') return { kind: 'text', text: piece.name, ...(/^[^\s@]+@[^\s@]+$/.test(piece.id) && { link: `mailto:${piece.id}` }) }
    if (piece.kind === 'part') throw new BadInput(`The text names something that only Google can write: "${piece.what}". Leave it out. "copy-document" keeps all of it, and "insert-picture" puts a picture in.`)
    return piece
  })).map((piece) => (piece.kind === 'text' ? { text: piece.text, look: lookOf(piece) } : { text: '\v', look: {} }))

const isPage = (tree: Tree | Inline): boolean => tree.kind === 'part' && tree.what === PAGE.what
const styleOfQuote = (depth: number): JsonObject => ({ indentStart: points(18 * depth), indentFirstLine: points(18 * depth), borderLeft: border(3, 12) })

/** The blocks of a text in Markdown, in the order in which they stand one below the other. */
export function blocksOf(markdown: string): NewBlock[] {
  const all: NewBlock[] = []
  let chains = 0
  /** A list with numbers that goes on after something else: its number, and what comes next. */
  let open: { chain: number; next: number } | null = null
  const paragraph = (runs: Run[], style: JsonObject = {}, bullet: NewParagraph['bullet'] = null) => void all.push({ kind: 'paragraph', runs, style: { namedStyleType: 'NORMAL_TEXT', ...style }, bullet })
  const entries = (items: readonly ListItem[], isNumbered: boolean, level: number, chain: number) => {
    for (const { blocks, done } of items) {
      const kind: ListKind = done !== null ? 'boxes' : isNumbered ? 'numbers' : 'bullets'
      const [first, ...others] = blocks
      const isPlain = first?.kind === 'paragraph' || first?.kind === 'heading'
      // an entry that begins with something else has its sign alone
      paragraph(isPlain ? runsOf(first.inside) : [], {}, { kind, level: Math.min(level, 8), chain })
      for (const one of isPlain ? others : blocks) {
        if (one.kind === 'list') entries(one.items, one.isNumbered, level + 1, one.isNumbered === isNumbered && (one.items[0]?.done ?? null) === null && done === null ? chain : ++chains)
        else if (one.kind === 'paragraph' && all.at(-1)?.kind === 'paragraph') {
          // another paragraph of the same entry is a new line in it: Google would give it a sign of its own
          const last = all.at(-1) as NewParagraph
          last.runs.push({ text: '\v', look: {} }, ...runsOf(one.inside))
        } else block(one, 0)
      }
    }
  }
  const block = (tree: Tree, quoted: number) => {
    if (tree.kind !== 'paragraph' && tree.kind !== 'list' && tree.kind !== 'heading' && tree.kind !== 'code') open = null
    const quote = quoted > 0 ? styleOfQuote(quoted) : {}
    switch (tree.kind) {
      case 'heading': return paragraph(runsOf(tree.inside), { namedStyleType: `HEADING_${tree.level}` })
      case 'code': return paragraph([{ text: typed(tree.text), look: { code: true } }], { shading: { backgroundColor: grey(0.95) }, ...(quoted > 0 && { indentStart: points(18 * quoted), indentFirstLine: points(18 * quoted) }) })
      case 'quote': return tree.blocks.forEach((one) => block(one, quoted + 1))
      case 'line': return paragraph([], { borderBottom: border(1, 1) })
      case 'part':
        if (!isPage(tree)) runsOf([tree])
        return void all.push({ kind: 'page' })
      case 'paragraph': {
        // a page that ends within a paragraph ends it
        const rest = tree.inside.filter((piece) => !isPage(piece))
        return paragraph(runsOf(rest), quote)
      }
      case 'table': {
        const head = tree.head ? [tree.head] : []
        const width = Math.max(1, ...[...head, ...tree.rows].map((row) => row.length))
        if (width > MOST_COLUMNS) throw new BadInput(`A table of Google Docs has at most ${MOST_COLUMNS} columns, and this one has ${width}.`)
        const side = (index: number): JsonObject => ({ left: {}, center: { alignment: 'CENTER' }, right: { alignment: 'END' } })[tree.sides[index] ?? 'left']
        const rows = [...head, ...tree.rows].map((row, nth) => Array.from({ length: width }, (_, index): NewBlock[] => [cellOf(runsOf(row[index] ?? []), side(index), tree.head !== null && nth === 0)]))
        if (rows.length > 0) all.push({ kind: 'table', rows, hasHead: tree.head !== null })
        return
      }
      case 'list': {
        const isOne = tree.isNumbered && tree.items.every(({ done }) => done === null)
        const chain = isOne && open !== null && tree.from === open.next && tree.from !== 1 ? open.chain : ++chains
        entries(tree.items, tree.isNumbered, 0, chain)
        open = isOne ? { chain, next: tree.from + tree.items.length } : null
      }
    }
  }
  for (const tree of meantTree(withPages(markdown))) block(tree, 0)
  return all
}
export const MOST_COLUMNS = 20
/** What stands in a new cell. The letters of a head are bold. */
export const cellOf = (runs: readonly Run[], style: JsonObject = {}, isHead = false): NewParagraph => ({ kind: 'paragraph', runs: runs.map((run) => (isHead ? { ...run, look: { ...run.look, strong: true } } : run)), style: { namedStyleType: 'NORMAL_TEXT', ...style }, bullet: null })
/** What a list or a table in a cell says, on lines of its own: a cell holds text. */
export const cellRuns = (markdown: string): Run[] => runsOf(inlineOf(meantTree(markdown)))

/**
 * How the new blocks stand beside the others.
 * - `below`: `index` is the end of a paragraph, right before the sign that ends it. They come below it.
 * - `above`: `index` is the beginning of a paragraph. They come above it.
 * - `into`: `index` stands in an empty paragraph, and they take its place.
 */
export type Beside = 'below' | 'above' | 'into'
/** How many signs it takes up over there. */
export const lengthOf = (block: NewBlock): number => (block.kind === 'page' ? 2 : block.kind === 'paragraph' ? textOfRuns(block.runs).length + 1 : 2 + block.rows.reduce((sum, row) => sum + 1 + row.reduce((all, cell) => all + 1 + cell.reduce((inside, one) => inside + lengthOf(one), 0), 0), 0))

export const EMPTY: NewParagraph = { kind: 'paragraph', runs: [], style: { namedStyleType: 'NORMAL_TEXT' }, bullet: null }
/**
 * The end of a page goes in at the beginning of a paragraph, and brings a line of its own along. Where no paragraph follows, Google needs an empty one.
 * `pages`: before which of the others one ends. The number behind the last one: before what stands there already.
 */
export function withoutPages(blocks: readonly NewBlock[], beside: Beside): { all: Array<NewParagraph | NewTable>; pages: number[] } {
  const all: Array<NewParagraph | NewTable> = []
  const pages: number[] = []
  blocks.forEach((block, nth) => {
    if (block.kind !== 'page') return void all.push(block)
    pages.push(all.length)
    const next = blocks[nth + 1]
    if (next ? next.kind !== 'paragraph' : beside !== 'above') all.push(EMPTY)
  })
  return { all, pages }
}

/** `isFresh`: nothing has given the place a look, as in the cells of a new table. `isTight`: another paragraph comes right behind, so a table at the end needs no empty line below it. */
export function requestsFor(some: readonly NewBlock[], where: Where, index: number, beside: Beside, { isFresh = false, isTight = false }: { isFresh?: boolean; isTight?: boolean } = {}): Json[] {
  const { all: blocks, pages } = withoutPages(some, beside)
  const requests: Json[] = []
  // all words at once. A table brings the end of the line above it along, and needs none below
  let text = ''
  const tables: Array<{ table: NewTable; at: number }> = []
  const lines = blocks.map((_, nth) => (nth === 0 ? beside === 'below' : blocks[nth - 1]!.kind === 'paragraph'))
  blocks.forEach((block, nth) => {
    if (block.kind === 'table') return void tables.push({ table: block, at: text.length })
    text += `${lines[nth] ? '\n' : ''}${'\t'.repeat(block.bullet?.level ?? 0)}${textOfRuns(block.runs)}`
  })
  if (beside === 'above' && blocks.at(-1)?.kind === 'paragraph') text += '\n'
  if (text !== '') requests.push({ insertText: { location: placeAt(where, index), text } })
  for (const { table, at } of tables.toReversed()) requests.push(...tableRequests(table, where, index + at))

  // where everything stands now, with the tabs of the lists
  const begins: number[] = []
  const ends: number[] = []
  let at = index
  blocks.forEach((block, nth) => {
    // the sign that ends the line above
    if (block.kind === 'table' || lines[nth]) at++
    begins.push(at)
    at += block.kind === 'table' ? lengthOf(block) : (block.bullet?.level ?? 0) + lengthOf(block) - 1
    ends.push(at)
  })
  const isPlain = ({ style }: NewParagraph): boolean => isFresh && Object.keys(style).length === 1 && style.namedStyleType === 'NORMAL_TEXT'
  if (!isFresh) {
    // a table that comes first stands below an empty line
    if (blocks[0]?.kind === 'table' && beside !== 'below') requests.push(...plain(where, index, index + 1))
    // and below one that comes last, the rest of the line is left into which it was put
    if (blocks.at(-1)?.kind === 'table' && beside === 'below') requests.push(...(isTight ? [{ deleteContentRange: { range: rangeAt(where, ends.at(-1)!, ends.at(-1)! + 1) } }] : plain(where, ends.at(-1)!, ends.at(-1)! + 1)))
    for (let nth = 0; nth < blocks.length; nth++) {
      const from = nth
      while (blocks[nth]?.kind === 'paragraph') nth++
      if (nth > from) requests.push({ deleteParagraphBullets: { range: rangeAt(where, begins[from]!, ends[nth - 1]! + 1) } }, styleText(where, begins[from]!, ends[nth - 1]! + 1, {}, TEXT_FIELDS))
    }
  }
  blocks.forEach((block, nth) => {
    if (block.kind !== 'paragraph') return
    if (!isPlain(block)) requests.push(styleParagraph(where, begins[nth]!, ends[nth]! + 1, only(block.style, PARAGRAPH_FIELDS), PARAGRAPH_FIELDS))
    requests.push(...runStyles(where, begins[nth]! + (block.bullet?.level ?? 0), block.runs))
    if (block.end) requests.push(styleText(where, ends[nth]!, ends[nth]! + 1, only(block.end, TEXT_FIELDS), TEXT_FIELDS))
  })
  requests.push(...bulletsFor(blocks, where, begins, ends))
  // the tabs are gone now
  let less = 0
  const now = begins.map((begin, nth) => {
    const here = begin - less
    const block = blocks[nth]!
    if (block.kind === 'paragraph') less += block.bullet?.level ?? 0
    return here
  })
  const last = blocks.at(-1)
  now.push(index + (last ? now.at(-1)! - index + lengthOf(last) : 0))
  for (let nth = blocks.length; nth >= 0; nth--) {
    const block = blocks[nth]
    if (block?.kind === 'paragraph' && block.picture) requests.push({ insertInlineImage: { location: placeAt(where, now[nth]!), uri: block.picture.uri, ...(block.picture.width !== undefined && { objectSize: { width: points(block.picture.width) } }) } })
    if (pages.includes(nth)) requests.push({ insertPageBreak: { location: placeAt(where, now[nth]!) } }, ...plain(where, now[nth]!, now[nth]! + 2))
  }
  return requests
}
/** Only what a request may change: some fields only Google writes, such as the number of a heading. */
const only = (style: JsonObject, fields: string): JsonObject => Object.fromEntries(Object.entries(style).filter(([name]) => fields.split(',').includes(name)))
/** A paragraph as any other, whatever it was before. */
export const plain = (where: Where, from: number, to: number): Json[] => [{ deleteParagraphBullets: { range: rangeAt(where, from, to) } }, styleParagraph(where, from, to, { namedStyleType: 'NORMAL_TEXT' }, PARAGRAPH_FIELDS)]

/** Where the text of a cell of a new, empty table begins: a sign for the table, one for each row, and two for each cell. */
export const cellAt = (start: number, row: number, column: number, columns: number): number => start + 3 + row * (2 * columns + 1) + 2 * column

export function runStyles(where: Where, from: number, runs: readonly Run[]): Json[] {
  let at = from
  return runs.flatMap(({ text, look, style }): Json[] => {
    const begin = at
    at += text.length
    if (text === '') return []
    if (style) return [styleText(where, begin, at, only(style, TEXT_FIELDS), TEXT_FIELDS)]
    const own = styleOf(look)
    return Object.keys(own).length === 0 ? [] : [styleText(where, begin, at, own)]
  })
}

const CELL_FIELDS = 'backgroundColor,borderLeft,borderRight,borderTop,borderBottom,paddingLeft,paddingRight,paddingTop,paddingBottom,contentAlignment'
/** Everything about one table, from its last cell to the first. `index`: where the line above it ends. */
function tableRequests({ rows, hasHead, looks }: NewTable, where: Where, index: number): Json[] {
  const start = index + 1
  const columns = rows[0]!.length
  const tableStartLocation = placeAt(where, start)
  const requests: Json[] = [{ insertTable: { location: placeAt(where, index), rows: rows.length, columns } }]
  // what stood at this place gives its cells nothing
  const end = cellAt(start, rows.length - 1, columns - 1, columns) + 1
  requests.push(...plain(where, start + 3, end), styleText(where, start + 3, end, {}, TEXT_FIELDS))
  if (looks) {
    const cells = looks.cells.map((row) => row.map((style) => only(style, CELL_FIELDS)))
    const same = (all: readonly JsonObject[]): boolean => all.every((style) => JSON.stringify(style) === JSON.stringify(all[0]))
    const look = (rowIndex: number, columnIndex: number, rowSpan: number, columnSpan: number, tableCellStyle: JsonObject) =>
      void (Object.keys(tableCellStyle).length > 0 && requests.push({ updateTableCellStyle: { tableRange: { tableCellLocation: { tableStartLocation, rowIndex, columnIndex }, rowSpan, columnSpan }, tableCellStyle, fields: CELL_FIELDS } }))
    if (same(cells.flat())) look(0, 0, rows.length, columns, cells[0]![0]!)
    else cells.forEach((row, r) => (same(row) ? look(r, 0, 1, columns, row[0]!) : row.forEach((style, c) => look(r, c, 1, 1, style))))
    looks.columns.forEach((column, nth) => column.widthType === 'FIXED_WIDTH' && requests.push({ updateTableColumnProperties: { tableStartLocation, columnIndices: [nth], tableColumnProperties: only(column, 'width,widthType'), fields: 'width,widthType' } }))
  }
  if (hasHead) requests.push({ pinTableHeaderRows: { tableStartLocation, pinnedHeaderRowsCount: 1 } })
  for (let row = rows.length - 1; row >= 0; row--) for (let column = columns - 1; column >= 0; column--) requests.push(...requestsFor(rows[row]![column]!, where, cellAt(start, row, column, columns), 'into', { isFresh: true }))
  return requests
}

/**
 * The signs and numbers of the lists, from the last to the first: each request takes the tabs away that say how deep an entry stands. A list of another
 * kind inside of one gets its sign after the outer one, for which its tabs are put in once more.
 */
function bulletsFor(blocks: ReadonlyArray<NewParagraph | NewTable>, where: Where, begins: readonly number[], ends: readonly number[]): Json[] {
  const requests: Json[] = []
  const entries = blocks.flatMap((block, nth) => (block.kind === 'paragraph' && block.bullet ? [{ ...block.bullet, nth, begin: begins[nth]!, end: ends[nth]! + 1 }] : []))
  // what belongs together: an entry on the outside, and everything below it up to the next one of another list
  const groups: Array<{ chain: number; kind: ListKind; all: typeof entries }> = []
  for (const entry of entries) {
    const last = groups.at(-1)
    const isInside = last !== undefined && entry.level > 0 && last.all.at(-1)!.nth === entry.nth - 1
    if (last && (isInside || (entry.chain === last.chain && entry.kind === last.kind && between(blocks, last.all.at(-1)!.nth, entry.nth)))) last.all.push(entry)
    else groups.push({ chain: entry.chain, kind: entry.kind, all: [entry] })
  }
  for (const { chain, kind, all } of groups.toReversed()) {
    const [first, last] = [all[0]!, all.at(-1)!]
    requests.push({ createParagraphBullets: { range: rangeAt(where, first.begin, last.end), bulletPreset: PRESETS[kind] } })
    // from here on without the tabs
    let less = 0
    const now = new Map<number, [number, number]>()
    for (let nth = first.nth; nth <= last.nth; nth++) {
      const block = blocks[nth] as NewParagraph
      const begin = begins[nth]! - less
      less += block.bullet?.level ?? 0
      now.set(nth, [begin, ends[nth]! + 1 - less])
    }
    for (let nth = last.nth; nth >= first.nth; nth--) {
      const [begin, end] = now.get(nth)!
      const { bullet, style } = blocks[nth] as NewParagraph
      // what stands between two entries is none itself
      if (!bullet) requests.push({ deleteParagraphBullets: { range: rangeAt(where, begin, end) } }, styleParagraph(where, begin, end, style, 'indentFirstLine,indentStart'))
      else if (bullet.chain !== chain || bullet.kind !== kind) {
        // all that follow each other in the same inner list
        let from = nth
        const isSame = (one: number): boolean => { const other = (blocks[one] as NewParagraph).bullet; return other !== null && other.chain === bullet.chain && other.kind === bullet.kind }
        while (from > first.nth && isSame(from - 1)) from--
        for (let one = nth; one >= from; one--) requests.push({ insertText: { location: placeAt(where, now.get(one)![0]), text: '\t'.repeat((blocks[one] as NewParagraph).bullet!.level) } })
        const tabs = Array.from({ length: nth - from + 1 }, (_, one) => (blocks[from + one] as NewParagraph).bullet!.level).reduce((sum, level) => sum + level, 0)
        requests.push({ createParagraphBullets: { range: rangeAt(where, now.get(from)![0], end + tabs), bulletPreset: PRESETS[bullet.kind] } })
        nth = from
      }
    }
  }
  return requests
}
/** Only paragraphs stand between the two: the cells of a table would get numbers too. */
const between = (blocks: ReadonlyArray<NewParagraph | NewTable>, from: number, to: number): boolean => blocks.slice(from + 1, to).every((block) => block.kind === 'paragraph' && block.bullet === null)
