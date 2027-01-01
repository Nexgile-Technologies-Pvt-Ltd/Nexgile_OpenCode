/**
 * What somebody does to a decision table (STU-9). Each change gives a new draft, and what it did not touch is the same object as before, so
 * that the page draws only what is different.
 *
 * Below the rows are two more lines: an empty one, in which typing makes a new row, and the one for all other cases.
 */
import { emptyRow, newRowIds, tidied, type DraftRow, type TableColumn, type TableDraft, type Writing } from '@nexgile/agent-spec/tables'
import { edges, type Area, type Place } from './keys'

export const newRowOf = ({ rows }: TableDraft): number => rows.length
export const otherwiseRowOf = ({ rows }: TableDraft): number => rows.length + 1

export interface Table {
  columns: readonly TableColumn[]
  draft: TableDraft
}

export function textAt({ columns, draft }: Table, { row, column }: Place): string {
  const one = draft.rows[row]
  if (one) return column === columns.length ? one.note : (one.cells[column] ?? '')
  return row === otherwiseRowOf(draft) ? (draft.otherwise?.[column] ?? '') : ''
}

/** The line for all other cases has results only. */
export const isOpen = ({ columns, draft }: Table, { row, column }: Place): boolean => row !== otherwiseRowOf(draft) || columns[column]?.kind === 'output'

/** `known` are the names that rows of this table have had, so that a new row does not take one of them. */
export function write({ columns, draft }: Table, cells: ReadonlyArray<Place & { text: string }>, known: Iterable<string>, writing: Partial<Writing> = {}): TableDraft {
  const [newRow, otherwiseRow] = [newRowOf(draft), otherwiseRowOf(draft)]
  const rows = [...draft.rows]
  const others = [...(draft.otherwise ?? columns.map(() => ''))]
  for (const { row, column, text } of cells) {
    if (!isOpen({ columns, draft }, { row, column })) continue
    const kept = column === columns.length ? text : tidied(columns[column]!, text, writing)
    if (row === otherwiseRow) {
      others[column] = kept
      continue
    }
    if (row === newRow && !rows[row] && kept.trim() === '') continue
    const old = rows[row] ?? emptyRow(columns, newRowIds([...known, ...rows.map(({ id }) => id)], 1)[0]!)
    if (rows[row] && textAt({ columns, draft: { ...draft, rows } }, { row, column }) === kept) continue
    rows[row] = column === columns.length ? { ...old, note: kept } : { ...old, cells: old.cells.map((cell, index) => (index === column ? kept : cell)) }
  }
  return { ...draft, rows, otherwise: others.every((text) => text.trim() === '') ? null : others }
}

const placesIn = (area: Area): Place[] => {
  const { top, bottom, left, right } = edges(area)
  return Array.from({ length: bottom - top + 1 }, (_, down) => Array.from({ length: right - left + 1 }, (_one, across) => ({ row: top + down, column: left + across }))).flat()
}

export const clear = (table: Table, area: Area): TableDraft => write(table, placesIn(area).filter(({ row }) => row !== newRowOf(table.draft)).map((place) => ({ ...place, text: '' })), [])

/** The first line of what is chosen goes into the lines below it; with one line, the line above goes into it. */
export function fillDown(table: Table, area: Area, known: Iterable<string>): TableDraft {
  const { top, bottom } = edges(area)
  const from = top === bottom ? top - 1 : top
  if (from < 0 || from >= table.draft.rows.length) return table.draft
  return write(table, placesIn(area).filter(({ row }) => row > from && row <= newRowOf(table.draft)).map((place) => ({ ...place, text: textAt(table, { row: from, column: place.column }) })), known)
}

/** The rows of what is chosen, without the two lines below them. Null when there are none. */
export function rowsIn({ rows }: TableDraft, area: Area): { from: number; to: number } | null {
  const { top, bottom } = edges(area)
  return top >= rows.length ? null : { from: top, to: Math.min(bottom, rows.length - 1) }
}

export const removeRows = (draft: TableDraft, { from, to }: { from: number; to: number }): TableDraft => ({ ...draft, rows: draft.rows.filter((_, index) => index < from || index > to) })

export function insertRow({ columns, draft }: Table, place: number, known: Iterable<string>, row?: Pick<DraftRow, 'cells'>): TableDraft {
  const [id] = newRowIds([...known, ...draft.rows.map((one) => one.id)], 1)
  return { ...draft, rows: draft.rows.toSpliced(place, 0, { ...emptyRow(columns, id!), ...row }) }
}

/** Null when there is no place to go to. */
export function shiftRows(draft: TableDraft, { from, to }: { from: number; to: number }, by: 1 | -1): TableDraft | null {
  if (from + by < 0 || to + by >= draft.rows.length) return null
  const moved = draft.rows.slice(from, to + 1)
  return { ...draft, rows: draft.rows.toSpliced(from, moved.length).toSpliced(from + by, 0, ...moved) }
}

/** What is chosen, for a spreadsheet. The empty line below the rows is left out. */
export function chosen(table: Table, area: Area): string[][] {
  const { top, bottom, left, right } = edges(area)
  const lines: string[][] = []
  for (let row = top; row <= bottom; row++) if (row !== newRowOf(table.draft)) lines.push(Array.from({ length: right - left + 1 }, (_, across) => textAt(table, { row, column: left + across })))
  return lines
}

/** Every condition that nobody wrote yet says "any". */
export function anyWhereEmpty({ columns, draft }: Table): TableDraft {
  const rows = draft.rows.map((row) => (row.cells.some((text, index) => columns[index]!.kind === 'input' && text.trim() === '') ? { ...row, cells: row.cells.map((text, index) => (columns[index]!.kind === 'input' && text.trim() === '' ? 'any' : text)) } : row))
  return { ...draft, rows }
}

/** The word that somebody is about to type, when a column has a few: `pa` is the beginning of `paid`. Null when nothing goes on from here. */
export function completed({ kind, schema }: TableColumn, text: string): string | null {
  const inner = schema.type === 'array' ? schema.items : schema
  const words = [...(kind === 'input' ? ['any'] : []), ...(inner.type === 'boolean' ? ['yes', 'no'] : inner.type === 'string' ? (inner.enum ?? []) : [])]
  const [, before = '', begun = ''] = /^(.*[,(]\s*)?(.*)$/s.exec(text) ?? []
  if (begun.trim() === '') return null
  const found = words.find((word) => word.length > begun.length && word.toLowerCase().startsWith(begun.toLowerCase()) && (word !== 'any' || before === ''))
  return found === undefined ? null : before + begun + found.slice(begun.length)
}

export const isSameDraft = (one: TableDraft, other: TableDraft): boolean => one === other || (one.fits === other.fits && isSameVariants(one.variants, other.variants) && isSameColumns(one.columns, other.columns) && (one.whole === other.whole || JSON.stringify(one.whole) === JSON.stringify(other.whole)) && isSameTexts(one.otherwise, other.otherwise)
  && one.rows.length === other.rows.length && one.rows.every((row, index) => row === other.rows[index] || (row.id === other.rows[index]!.id && row.was === other.rows[index]!.was && row.note === other.rows[index]!.note && isSameTexts(row.cells, other.rows[index]!.cells))))
const isSameVariants = (one: TableDraft['variants'], other: TableDraft['variants']): boolean => one === other || (one !== undefined && other !== undefined && one.by === other.by && one.whenNone === other.whenNone
  && one.of.length === other.of.length && one.of.every((variant, index) => variant === other.of[index] || JSON.stringify(variant) === JSON.stringify(other.of[index])))
const isSameColumns = (one: TableDraft['columns'], other: TableDraft['columns']): boolean => one === other || JSON.stringify(one) === JSON.stringify(other)
const isSameTexts = (one: readonly string[] | null, other: readonly string[] | null): boolean => one === other || (one !== null && other !== null && one.length === other.length && one.every((text, index) => text === other[index]))
