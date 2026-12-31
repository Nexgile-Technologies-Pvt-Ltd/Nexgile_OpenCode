/** Tables of a document: cells, rows and columns. */
import { BadInput } from '../../../calls/fill.ts'
import type { Json, JsonObject } from '../../../json.ts'
import { isText } from '../../common.ts'
import type { AppFunction } from '../../index.ts'
import type { Show, ShownPart } from '../../shown.ts'
import { asRead, keptOf, own } from './blocks.ts'
import { Draft, replaceIn, turnsAfter, unitsOf, whereOf } from './edit.ts'
import { changeDocument, type Plan, type Seen } from './engine.ts'
import { holdTo, showing } from './goes.ts'
import { Marks, type Spot } from './marks.ts'
import { type Cell, type Row, type Table, THING, wordsInCell, wordsOf } from './model.ts'
import { asAgreed, beforeOf, paragraphsOf, placeOf, putIn, type Step, targetIn } from './text.ts'
import { cellOf, MOST_COLUMNS, type NewBlock, plain, placeAt, rangeAt, requestsFor, type Run, typed } from './write.ts'

type InTable = Spot & { block: Table }
export function tableAt(seen: Seen, mark: Json | undefined): InTable {
  const spot = seen.find(mark)
  if (spot.block.kind !== 'table') throw new BadInput(`${spot.name} is no table.`)
  return spot as InTable
}
export function rowAt(seen: Seen, mark: Json | undefined): InTable & { row: Row } {
  const spot = tableAt(seen, mark)
  if (spot.row === null) throw new BadInput(`${spot.name} is a whole table. Give the mark of the row, such as "${spot.name}r2-…".`)
  return spot as InTable & { row: Row }
}
const width = ({ rows }: Table): number => Math.max(0, ...rows.map(({ cells }) => cells.length))
/** A column by its number, counted from 1, or by what stands at its head. */
export function columnIn(table: Table, value: Json | undefined): number {
  const wanted = String(value ?? '').trim()
  const count = width(table)
  const heads = (table.rows[0]?.cells ?? []).map((cell) => wordsInCell(cell).replaceAll(THING, '').replace(/\s+/g, ' ').trim())
  const same = heads.flatMap((head, nth) => (head !== '' && head.toLowerCase() === wanted.replace(/\s+/g, ' ').toLowerCase() ? [nth] : []))
  if (same.length === 1) return same[0]!
  const number = /^\d{1,3}$/.test(wanted) ? Number(wanted) : 0
  if (same.length === 0 && number >= 1 && number <= count) return number - 1
  throw new BadInput(same.length > 1 ? `Several columns have the head "${wanted}". Say the number of the column.` : `The table has no column "${wanted.slice(0, 100)}". It has ${count}: ${heads.map((head, nth) => `${nth + 1} "${head.slice(0, 40)}"`).join(', ')}.`)
}
const isJoined = ({ style }: Cell): boolean => Number(style.rowSpan ?? 1) > 1 || Number(style.columnSpan ?? 1) > 1
const JOINED = 'Cells of this table are joined there, and Google does not say where the new ones would stand. A person has to do this.'
/** A cell that reaches over this line. */
const isCrossed = ({ rows }: Table, line: number): boolean => rows.some(({ cells }, nth) => nth < line && cells.some(({ style }) => nth + Number(style.rowSpan ?? 1) > line))
const isHeadRow = (table: Table, row: Row): boolean => row === table.rows[0] && (row.style.tableHeader === true || row.cells.every((cell) => paragraphsOf({ ...row, cells: [cell] }).every(({ pieces }) => pieces.every(({ kind, text, look }) => kind !== 'text' || text.trim() === '' || look.bold === true))))

/** A cell that looks like this one, with other words. */
function likeCell(cell: Cell | undefined, text: string, isBold = true): NewBlock[] {
  const [first] = cell?.blocks ?? []
  if (first?.kind !== 'paragraph') return [cellOf([{ text: typed(text), look: {} }])]
  const { bold, link: _link, ...look } = first.pieces.find(({ kind, text: words }) => kind === 'text' && words.trim() !== '')?.look ?? {}
  const run: Run = { text: typed(text), look: {}, style: { ...look, ...(isBold && bold !== undefined && { bold }) } }
  return [{ kind: 'paragraph', runs: [run], style: { namedStyleType: 'NORMAL_TEXT', ...own(first.style) }, bullet: null }]
}
const cellRead = (blocks: readonly NewBlock[]): Cell => ({ at: 0, end: 0, style: {}, blocks: blocks.map(asRead) })

// ── Cells ────────────────────────────────────────────────────────────────────

/** Other content for a whole cell. */
export function fillCell(draft: Draft, spot: InTable, cell: Cell, blocks: readonly NewBlock[]): void {
  const where = whereOf(spot)
  const [from, to] = [cell.blocks[0]!.at, cell.blocks.at(-1)!.end - 1]
  draft.add(spot, from, to, [...(to > from ? [{ deleteContentRange: { range: rangeAt(where, from, to) } }] : []), ...plain(where, from, from + 1), ...requestsFor(blocks, where, from, 'into')], () => void (cell.blocks = blocks.map(asRead)))
}

const otherCells = (seen: Seen, input: JsonObject): Plan & { goes: ShownPart[] } => {
  const several = (Array.isArray(input.cells) ? input.cells : []) as JsonObject[]
  if (several.length > 0 === (input.row !== undefined && input.row !== null)) throw new BadInput('Say one cell with "row", "column" and "text", or several in "cells".')
  const draft = new Draft()
  const lost = new Set<string>()
  const done: Array<{ row: Row; step: (marks: Marks) => Step }> = []
  const was: Array<{ title: string; cell: Cell; before: string }> = []
  const all = (several.length > 0 ? several : [input]).map(({ row: mark, column, text }) => {
    const spot = rowAt(seen, mark)
    const nth = columnIn(spot.block, column)
    const cell = spot.row.cells[nth]
    if (!cell) throw new BadInput(`${spot.name} has only ${spot.row.cells.length} cells.`)
    const words = typed(String(text ?? ''))
    const { blocks } = cell
    const [first] = blocks
    was.push({ title: headOf(spot.block, nth), cell, before: wordsShown(cell) })
    if (blocks.length === 1 && first!.kind === 'paragraph') {
      const turn = replaceIn(draft, spot, first!, 0, unitsOf(first!).length, words)
      if (turn) done.push({ row: spot.row, step: (marks) => ({ do: 'words', at: placeOf(marks, spot.row, first!), turns: turnsAfter([turn]) }) })
    } else {
      if (blocks.some((block) => block.kind !== 'paragraph' || wordsOf(block).includes(THING))) throw new BadInput(`In column ${nth + 1} of ${spot.name} stands more than text, such as a picture or another table, and it would be lost. "replace-text" changes the words around it.`)
      const kept = keptOf(blocks, spot)
      for (const one of kept.lost) lost.add(one)
      fillCell(draft, spot, cell, likeCell(cell, words))
      done.push({ row: spot.row, step: (marks) => ({ do: 'cell', row: marks.of(spot.row), column: nth, blocks: kept.blocks }) })
    }
    return { row: spot.row, column: nth + 1 }
  })
  const requests = draft.finish()
  const marks = new Marks(seen.doc)
  return {
    requests, goes: was.map(({ title, cell, before }) => ({ title, before, text: wordsShown(cell) })),
    output: { cells: all.map(({ row, column }) => ({ row: marks.of(row), column })), ...beforeOf(done.map(({ step }) => step(marks)), lost) },
  }
}
const changeCell: AppFunction = (parts) => changeDocument(parts, (seen) => asAgreed(parts, otherCells(seen, parts.input)))

const addTable: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { input } = parts
  const [head, rows] = [textsOf(input.head), (Array.isArray(input.rows) ? input.rows : []).map((row) => textsOf(row))]
  const all = [...(head.length > 0 ? [head] : []), ...rows]
  const count = Math.max(0, ...all.map((row) => row.length))
  if (count === 0) throw new BadInput('The table is empty. Give the heads of its columns in "head", or its rows in "rows".')
  if (count > MOST_COLUMNS) throw new BadInput(`A table of Google Docs has at most ${MOST_COLUMNS} columns, and this one has ${count}.`)
  const table: NewBlock = { kind: 'table', hasHead: head.length > 0, rows: all.map((row, nth) => Array.from({ length: count }, (_, column) => [cellOf([{ text: typed(row[column] ?? ''), look: {} }], {}, head.length > 0 && nth === 0)])) }
  return putIn(seen, targetIn(seen, input), [table], (marks, made) => {
    // where nothing stands above it, an empty line does
    const it = made.find((one): one is Table => one.kind === 'table')!
    return { table: marks.of(it), rows: it.rows.map((row) => marks.of(row)) }
  })
})
const textsOf = (value: Json | undefined): string[] => (Array.isArray(value) ? value.map((one) => (typeof one === 'string' ? one : '')) : [])

// ── Rows ─────────────────────────────────────────────────────────────────────

/** `looks`: of its cells, and `isHead`: it stood at the head, when it was there before. */
export interface NewRow { cells: NewBlock[][]; looks?: JsonObject[]; isHead?: boolean }
/** `at`: how many rows stand above the new ones. */
export function putRows(draft: Draft, spot: InTable, at: number, rows: readonly NewRow[]): Row[] {
  const { block: table } = spot
  const where = whereOf(spot)
  const columns = width(table)
  const isBelow = at > 0
  const beside = table.rows[isBelow ? at - 1 : 0]!
  if (isCrossed(table, at) || beside.cells.length !== columns || beside.cells.some(isJoined)) throw new BadInput(JOINED)
  const tableStartLocation = placeAt(where, table.at)
  const start = isBelow ? beside.end : beside.at
  const requests: Json[] = rows.map(() => ({ insertTableRow: { tableCellLocation: { tableStartLocation, rowIndex: isBelow ? at - 1 : 0, columnIndex: 0 }, insertBelow: isBelow } }))
  for (let nth = rows.length - 1; nth >= 0; nth--) for (let column = columns - 1; column >= 0; column--) {
    const index = start + nth * (1 + 2 * columns) + 2 + 2 * column
    // a new row can have taken over the look of the one beside it
    requests.push(...plain(where, index, index + 1), ...requestsFor(rows[nth]!.cells[column] ?? [], where, index, 'into'))
  }
  rows.forEach(({ looks = [], isHead }, nth) => {
    looks.forEach((style, columnIndex) => {
      if (Object.keys(style).length > 0) requests.push(lookOfCell(tableStartLocation, at + nth, columnIndex, style))
    })
    if (isHead) requests.push({ pinTableHeaderRows: { tableStartLocation, pinnedHeaderRowsCount: at + nth + 1 } })
  })
  const made = rows.map(({ cells }): Row => ({ at: 0, end: 0, style: {}, cells: Array.from({ length: columns }, (_, column) => cellRead(cells[column] ?? [cellOf([])])) }))
  draft.add(spot, start, start, requests, () => void table.rows.splice(at, 0, ...made))
  return made
}
const CELL_FIELDS = 'backgroundColor,borderLeft,borderRight,borderTop,borderBottom,paddingLeft,paddingRight,paddingTop,paddingBottom,contentAlignment'
const lookOfCell = (tableStartLocation: JsonObject, rowIndex: number, columnIndex: number, style: JsonObject): Json => ({
  updateTableCellStyle: { tableRange: { tableCellLocation: { tableStartLocation, rowIndex, columnIndex }, rowSpan: 1, columnSpan: 1 }, tableCellStyle: Object.fromEntries(Object.entries(style).filter(([name]) => CELL_FIELDS.split(',').includes(name))), fields: CELL_FIELDS },
})

const addRow: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { input } = parts
  const spot = tableAt(seen, input.block)
  const { block: table } = spot
  const at = spot.row === null ? (input.where === 'before' ? 0 : table.rows.length) : table.rows.indexOf(spot.row) + (input.where === 'before' ? 0 : 1)
  const several = (Array.isArray(input.rows) ? input.rows : []) as JsonObject[]
  const [beside, next] = [table.rows[Math.max(0, at - 1)]!, table.rows[at]]
  // a row of the table looks like the others, and not like its head
  const model = !isHeadRow(table, beside) ? beside : (next ?? beside)
  const isHead = isHeadRow(table, model)
  const rows = several.map(({ cells }) => {
    const words = new Map<number, string>()
    for (const { column, text } of (Array.isArray(cells) ? cells : []) as JsonObject[]) {
      const nth = columnIn(table, column)
      if (words.has(nth)) throw new BadInput(`Column "${String(column)}" stands twice in one row.`)
      words.set(nth, String(text ?? ''))
    }
    return { cells: Array.from({ length: width(table) }, (_, nth) => likeCell(model.cells[nth], words.get(nth) ?? '', !isHead)) }
  })
  if (rows.length === 0) throw new BadInput('"rows" is empty.')
  const draft = new Draft()
  const made = putRows(draft, spot, at, rows)
  const requests = draft.finish()
  const marks = new Marks(seen.doc)
  const all = made.map((row) => marks.of(row))
  return { requests, output: { rows: all, ...beforeOf([{ do: 'take-rows', rows: all }]) } }
})

/** Takes rows away and says how they come back. */
export function takeRows(seen: Seen, draft: Draft, marksOfRows: readonly (Json | undefined)[]): { steps: (marks: Marks) => Step[]; lost: Set<string>; count: number } {
  const spots = [...new Map(marksOfRows.map((mark) => rowAt(seen, mark)).map((spot) => [spot.row, spot])).values()]
  const lost = new Set<string>()
  const back = [...Map.groupBy(spots, ({ block }) => block)].flatMap(([table, some]) => {
    if (some.length === table.rows.length) throw new BadInput('Then nothing of the table would be left. "delete-block" takes the whole table away.')
    const gone = new Set(some.map(({ row }) => row))
    const groups: Array<{ beside: Row; side: 'above' | 'below'; rows: NewRow[] }> = []
    const all = [...table.rows]
    all.forEach((row, nth) => {
      if (!gone.has(row)) return
      if (isCrossed(table, nth) || row.cells.some(isJoined)) throw new BadInput(JOINED)
      const spot = some.find((one) => one.row === row)!
      const cells = row.cells.map(({ blocks }) => {
        const kept = keptOf(blocks, spot)
        for (const one of kept.lost) lost.add(one)
        return kept.blocks
      })
      draft.add(spot, row.at, row.end, [{ deleteTableRow: { tableCellLocation: { tableStartLocation: placeAt(whereOf(spot), table.at), rowIndex: nth, columnIndex: 0 } } }], () => void table.rows.splice(table.rows.indexOf(row), 1))
      const kept: NewRow = { cells, looks: row.cells.map(({ style }) => style), ...(row.style.tableHeader === true && { isHead: true }) }
      const above = all[nth - 1]
      if (above && gone.has(above)) groups.at(-1)!.rows.push(kept)
      else groups.push(above ? { beside: above, side: 'below', rows: [kept] } : { beside: all.slice(nth + 1).find((one) => !gone.has(one))!, side: 'above', rows: [kept] })
    })
    return groups
  })
  const steps = (marks: Marks): Step[] => back.map(({ beside, side, rows }) => ({ do: 'put-rows', beside: marks.of(beside), side, rows }))
  return { steps, lost, count: spots.length }
}
/** `goes`: what stands in each row, under the head of its column. */
function rowsIn(seen: Seen, input: JsonObject): { marks: Json[]; goes: ShownPart[] } {
  const marks = [...(isText(input.row) ? [input.row] : []), ...(Array.isArray(input.rows) ? input.rows : [])]
  if (marks.length === 0) throw new BadInput('Say which row goes away: "row".')
  const rows = new Map(marks.map((mark) => rowAt(seen, mark)).map(({ block, row }) => [row, block]))
  return { marks, goes: [...rows].map(([row, table]) => ({ text: row.cells.map((cell, nth) => (row === table.rows[0] ? wordsShown(cell) : `${headOf(table, nth)}: ${wordsShown(cell)}`)).join('\n') })) }
}
const wordsShown = (cell: Cell): string => wordsInCell(cell).replaceAll(THING, '').trim()
const headOf = (table: Table, nth: number): string => { const head = table.rows[0]?.cells[nth]; return (head && wordsShown(head).replace(/\s+/g, ' ')) || String(nth + 1) }
const deleteRow: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { marks, goes } = rowsIn(seen, parts.input)
  holdTo(parts, goes)
  const draft = new Draft()
  const { steps, lost, count } = takeRows(seen, draft, marks)
  const requests = draft.finish()
  return { requests, output: { count, ...beforeOf(steps(new Marks(seen.doc)), lost) } }
})

// ── Columns ──────────────────────────────────────────────────────────────────

/** `at`: how many columns stand on its left. */
export function putColumn(draft: Draft, spot: InTable, at: number, cells: ReadonlyArray<readonly NewBlock[]>): void {
  const { block: table } = spot
  const count = width(table)
  if (table.rows.some((row) => row.cells.length !== count || row.cells.some(isJoined))) throw new BadInput(JOINED)
  if (count >= MOST_COLUMNS) throw new BadInput(`A table of Google Docs has at most ${MOST_COLUMNS} columns, and this one has them.`)
  const where = whereOf(spot)
  const isRight = at > 0
  const requests: Json[] = [{ insertTableColumn: { tableCellLocation: { tableStartLocation: placeAt(where, table.at), rowIndex: 0, columnIndex: isRight ? at - 1 : 0 }, insertRight: isRight } }]
  for (let nth = table.rows.length - 1; nth >= 0; nth--) {
    const beside = table.rows[nth]!.cells[isRight ? at - 1 : 0]!
    // each row above has got two signs more
    const index = (isRight ? beside.end : beside.at) + 2 * nth + 1
    requests.push(...plain(where, index, index + 1), ...requestsFor(cells[nth] ?? [], where, index, 'into'))
  }
  draft.add(spot, table.at, table.end, requests, () => {
    table.rows.forEach((row, nth) => void row.cells.splice(at, 0, cellRead(cells[nth] ?? [cellOf([])])))
    table.columns.splice(at, 0, {})
  })
}
const addColumn: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { input } = parts
  const spot = tableAt(seen, input.block)
  const { block: table } = spot
  const beside = input.column === undefined || input.column === null ? null : columnIn(table, input.column)
  const at = beside === null ? (input.where === 'before' ? 0 : width(table)) : beside + (input.where === 'before' ? 0 : 1)
  const texts = new Map<Row, string>()
  if (isText(input.head)) texts.set(table.rows[0]!, input.head)
  for (const { row: mark, text } of (Array.isArray(input.cells) ? input.cells : []) as JsonObject[]) {
    const { row, block, name } = rowAt(seen, mark)
    if (block !== table) throw new BadInput(`${name} is no row of this table.`)
    if (texts.has(row)) throw new BadInput(`${name} has two texts.`)
    texts.set(row, String(text ?? ''))
  }
  const draft = new Draft()
  putColumn(draft, spot, at, table.rows.map((row) => likeCell(row.cells[Math.max(0, at - 1)], texts.get(row) ?? '')))
  const requests = draft.finish()
  const marks = new Marks(seen.doc)
  return { requests, output: { table: marks.of(table), column: at + 1, rows: table.rows.map((row) => marks.of(row)), ...beforeOf([{ do: 'take-column', table: marks.of(table), column: at }]) } }
})
export function takeColumn(draft: Draft, spot: InTable, at: number, lost: Set<string>): (marks: Marks) => Step {
  const { block: table } = spot
  const count = width(table)
  if (count === 1) throw new BadInput('Then nothing of the table would be left. "delete-block" takes the whole table away.')
  if (table.rows.some((row) => row.cells.length !== count || row.cells.some(isJoined))) throw new BadInput(JOINED)
  const cells = table.rows.map((row) => {
    const kept = keptOf(row.cells[at]!.blocks, spot)
    for (const one of kept.lost) lost.add(one)
    return kept.blocks
  })
  draft.add(spot, table.at, table.end, [{ deleteTableColumn: { tableCellLocation: { tableStartLocation: placeAt(whereOf(spot), table.at), rowIndex: 0, columnIndex: at } } }], () => {
    for (const row of table.rows) row.cells.splice(at, 1)
    table.columns.splice(at, 1)
  })
  return (marks) => ({ do: 'put-column', table: marks.of(table), column: at > 0 ? at - 1 : 0, side: at > 0 ? 'right' : 'left', cells })
}
function columnThatGoes(seen: Seen, input: JsonObject): { spot: InTable; at: number; goes: ShownPart[] } {
  const spot = tableAt(seen, input.block)
  const at = columnIn(spot.block, input.column)
  return { spot, at, goes: [{ title: headOf(spot.block, at), text: spot.block.rows.slice(1).map(({ cells }) => (cells[at] ? wordsShown(cells[at]) : '')).join('\n') }] }
}
const deleteColumn: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { spot, at, goes } = columnThatGoes(seen, parts.input)
  holdTo(parts, goes)
  const [draft, lost] = [new Draft(), new Set<string>()]
  const back = takeColumn(draft, spot, at, lost)
  const requests = draft.finish()
  const marks = new Marks(seen.doc)
  return { requests, output: { table: marks.of(spot.block), ...beforeOf([back(marks)], lost) } }
})

export const SHOW: Readonly<Record<string, Show>> = {
  'other-cells': showing((seen, { input }) => otherCells(seen, input).goes),
  'rows-that-go': showing((seen, { input }) => { const { marks, goes } = rowsIn(seen, input); takeRows(seen, new Draft(), marks); return goes }),
  'column-that-goes': showing((seen, { input }) => { const { spot, at, goes } = columnThatGoes(seen, input); takeColumn(new Draft(), spot, at, new Set()); return goes }),
}
export const RUN: Readonly<Record<string, AppFunction>> = {
  'change-table-cell': changeCell, 'add-table': addTable, 'add-table-row': addRow, 'delete-table-row': deleteRow, 'add-table-column': addColumn, 'delete-table-column': deleteColumn,
}
