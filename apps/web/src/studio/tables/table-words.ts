/** What the check of a decision table found, in words (STU-9). A row is named by its number, as it stands on the page, and by its id. */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { hasOrder, type DataSchema, type Fits } from '@nexgile/agent-spec/schema'
import { readCondition, writeResult, type Cases, type NeverReached, type Spelling, type TableColumn } from '@nexgile/agent-spec/tables'
import { formatList } from '../../format'
import { apart } from '../../shell/display'
import { bound, cell, dataType } from '../changes/values'
import { otherwiseRowOf, textAt, type Table } from './edits'

/** The numbers of the rows by their ids. */
export type RowNumbers = ReadonlyMap<string, number>
export const numbersOf = (rows: ReadonlyArray<{ id: string }>): RowNumbers => new Map(rows.map(({ id }, index) => [id, index + 1]))

export const rowWords = (t: TFunction, numbers: RowNumbers, id: string): string => {
  if (id === 'otherwise') return t('studio.tables.row.otherwise')
  if (id === '') return t('studio.tables.row.new')
  const number = numbers.get(id)
  return number === undefined ? t('studio.tables.row.gone', { id }) : t('studio.tables.row.named', { number, id })
}

/** What Undo or Redo has done, for whoever does not see it: how many rows there are now, or which cell says something else. Empty when it is neither. */
export function differenceWords(t: TFunction, before: Table, now: Table): string {
  const { columns, draft } = now
  if (draft.rows.length !== before.draft.rows.length) return t('studio.tables.told.rowsNow', { count: draft.rows.length })
  const places = [...draft.rows.keys(), otherwiseRowOf(draft)].flatMap((row) => [...columns, null].map((_, column) => ({ row, column })))
  const other = places.filter((place) => textAt(before, place) !== textAt(now, place))
  const [one] = other
  if (!one || other.length > 1) return one ? t('studio.tables.told.cellsNow', { count: other.length }) : ''
  const row = rowWords(t, numbersOf(draft.rows), draft.rows[one.row]?.id ?? 'otherwise')
  const cell = t('studio.tables.grid.cell', { column: columns[one.column]?.title ?? t('studio.tables.column.note'), row })
  return t('studio.tables.told.cellNow', { cell, text: textAt(now, one) || t('studio.tables.grid.empty') })
}

const inputOf = (columns: readonly TableColumn[], name: string): TableColumn | undefined => columns.find((column) => column.kind === 'input' && column.name === name)
const titleOf = (columns: readonly TableColumn[], name: string): string => inputOf(columns, name)?.title ?? name

/** The condition of a cell. An amount or a day that stands alone reads as the ends of a range do: "1,000.00", "May 1, 2027". */
function conditionOf(t: TFunction, schema: DataSchema | undefined, one: Json): string {
  const speaker = { t, titles: 'action' } as const
  const isOnALine = schema?.type === 'string' && ['decimal', 'date', 'date-time'].includes(schema.format ?? '')
  return typeof one === 'string' && isOnALine ? bound(one, speaker) : cell(one, speaker)
}

/** "country is DE or AT, and amount is ≥ 5,000.00", in the order of the columns. */
export function casesWords(t: TFunction, columns: readonly TableColumn[], { when }: Pick<Cases, 'when'>): string {
  const inOrder = columns.filter(({ kind, name }) => kind === 'input' && when[name] !== undefined)
  const parts = inOrder.map(({ name, title, schema }) => t('studio.tables.cases.field', { field: title, value: conditionOf(t, schema, when[name] as Json) }))
  return parts.length === 0 ? t('studio.tables.cases.all') : formatList(parts)
}

/** "country DE, amount 5000.00". A field that can be anything says nothing in an example. */
export function exampleWords(columns: readonly TableColumn[], { when, example }: Pick<Cases, 'when' | 'example'>): string {
  const fields = Object.entries(example)
  const telling = fields.filter(([name]) => when[name] !== undefined)
  return (telling.length > 0 ? telling : fields).map(([name, value]) => `${apart(titleOf(columns, name))} ${writeResult(value, inputOf(columns, name)?.schema ?? { type: 'string' })}`).join(', ')
}

/** `fits`: a row above takes the cases of another one, or a more important one does. */
export function neverWords(t: TFunction, columns: readonly TableColumn[], numbers: RowNumbers, { row, why }: NeverReached, fits: Fits = 'first'): string {
  const name = rowWords(t, numbers, row)
  if (why.kind === 'impossible') return t('studio.tables.never.impossible', { row: name, field: titleOf(columns, why.field) })
  if (hasOrder(fits)) return why.by.length > 0 ? t('studio.tables.never.lessImportant', { row: name, rows: formatList(why.by.map((one) => rowWords(t, numbers, one))) }) : t('studio.tables.never.lessImportantTogether', { row: name })
  return why.by.length > 0 ? t('studio.tables.never.above', { row: name, rows: formatList(why.by.map((one) => rowWords(t, numbers, one))) }) : t('studio.tables.never.together', { row: name })
}

export const spellingWords = (t: TFunction, columns: readonly TableColumn[], { field, values, why }: Spelling): string =>
  t(`studio.tables.spelling.${why}`, { field: titleOf(columns, field), values: formatList(values.map((value) => `“${value}”`)) })

/** What can stand in a column: "text", "amount in EUR", "DE, AT or CH". */
export function columnWords(t: TFunction, schema: DataSchema): string {
  if (schema.type === 'array') return t('studio.tables.column.list', { what: columnWords(t, schema.items) })
  if (schema.type === 'boolean') return t('studio.tables.column.yesNo')
  if (schema.type === 'string' && schema.enum) return formatList([...schema.enum], { type: 'disjunction' })
  return dataType(schema as unknown as Json, { t, titles: 'action' })
}

/** What the text of a cell means: "amount is ≥ 5,000.00", or what is wrong with it. Empty for a result, which says it itself. */
export function cellWords(t: TFunction, { kind, name, title, schema }: TableColumn, text: string): string {
  if (kind === 'output') return schema.description ?? ''
  const read = readCondition(name, text, schema)
  if (!read.ok) return read.message
  return read.cell === null ? t('studio.tables.cases.any', { field: title }) : t('studio.tables.cases.field', { field: title, value: conditionOf(t, schema, read.cell as Json) })
}
