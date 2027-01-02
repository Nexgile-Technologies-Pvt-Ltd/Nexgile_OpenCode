/**
 * The same company, whose sources do not keep their amounts in full: the ERP has cents and thousands, the support has hundreds, and the CRM has millionths. The map says so with `kept_in`, and the truth
 * is what they mean. So whoever works it out knows nothing of cents: its rows are in full.
 */
import type { AskableTable, CheckedQuestion, MapEntries } from '@nexgile/agent-spec/asked'
import { columnsIn, moved, movesOf, partsOf } from '@nexgile/agent-spec/meanings'
import type { BusinessObject, KeptIn } from '@nexgile/agent-spec/schema'
import type { Row } from '../../src/join/index.ts'

type Fields = BusinessObject['fields']
type Given = Readonly<Record<string, readonly Row[]>>
interface How { kept_in: KeptIn; currency?: string; /** Its column has whole numbers, as most of them do. Else it has the digits of `world.ts`, and means more. */ isWhole?: true }
/** By the name of the field, where the map has it. Nobody joins two tables by one of these. */
const KEPT: Readonly<Record<string, Readonly<Record<string, How>>>> = {
  account: { goal: { kept_in: 'ten_thousandths', isWhole: true } },
  debtor: { credit: { kept_in: 'hundredths', currency: 'EUR', isWhole: true } },
  // a dinar of Kuwait has a thousand fils
  invoice: { amount: { kept_in: 'minor_units', currency: 'KWD', isWhole: true }, net: { kept_in: 'minor_units', isWhole: true } },
  invoice_line: { value: { kept_in: 'thousands', currency: 'EUR' }, price: { kept_in: 'hundredths', isWhole: true } },
  client: { score: { kept_in: 'millionths', isWhole: true } },
  ticket: { minutes: { kept_in: 'hundreds' } },
}

interface KeptField { name: string; how: { kept_in?: KeptIn; currency?: string; currency_field?: string } }
const fieldsOf = (fields: Fields): KeptField[] => Object.entries(fields).map(([name, field]) => ({ name, how: field as KeptField['how'] }))
/** By how many places the point moves in this row. */
function movesIn({ kept_in: kept, currency, currency_field: holder }: KeptField['how'], row: Row, all: readonly KeptField[]): number {
  if (kept !== 'minor_units') return movesOf(kept!)
  const own = currency ?? row[all.findIndex(({ name }) => name === holder)] ?? 'EUR'
  return own === 'JPY' ? 0 : own === 'KWD' ? -3 : -2
}
const eachKept = (fields: Fields, rows: readonly Row[], of: (value: string, field: KeptField, row: Row, all: readonly KeptField[]) => string): Row[] => {
  const all = fieldsOf(fields)
  return rows.map((row) => row.map((value, at) => (value === null || all[at]?.how.kept_in === undefined ? value : of(value, all[at], row, all))))
}

/**
 * `map` with `kept_in` at its fields, and the rows as the sources have them. `rows`: of `map`, in the order of its fields. `isPlain`: no amount gets a currency that it did not have, so all of them can
 * still be added up. An amount in the currency of its row keeps its digits, so 47.11 yen are 4,711 then.
 */
export function keptCompany(map: MapEntries, rows: Given, { isPlain = false } = {}): { map: MapEntries; rows: Record<string, Row[]> } {
  const own = structuredClone(map)
  for (const [id, fields] of Object.entries(KEPT)) for (const [name, { isWhole: _whole, kept_in: kept, currency }] of Object.entries(fields)) {
    const field = own.objects[id]?.fields[name]
    if (field) Object.assign(field, isPlain && currency !== undefined ? { kept_in: kept === 'minor_units' ? 'thousandths' : kept } : { kept_in: kept, ...(currency !== undefined && { currency }) })
  }
  const inSource = (value: string, { name, how }: KeptField, id: string): string => (KEPT[id]![name]!.isWhole ? moved(value, how.currency_field !== undefined ? 2 : -movesIn(how, [], []))! : value)
  return { map: own, rows: Object.fromEntries(Object.entries(rows).map(([id, all]) => [id, own.objects[id] ? eachKept(own.objects[id].fields, all, (value, field) => inSource(value, field, id)) : [...all]])) }
}
/** What these rows mean. */
export const rowsInFull = ({ objects }: MapEntries, rows: Given): Record<string, Row[]> =>
  Object.fromEntries(Object.entries(rows).map(([id, all]) => [id, objects[id] ? eachKept(objects[id].fields, all, (value, { how }, row, fields) => moved(value, movesIn(how, row, fields))!) : [...all]]))
/** The columns as their source has them, to make a table of them. */
export const columnsKept = (fields: Fields): Fields =>
  Object.fromEntries(Object.entries(fields).map(([name, field]) => {
    const { kept_in: kept, format, currency: _currency, ...others } = field as { kept_in?: KeptIn; format?: string; currency?: string }
    return [name, kept !== undefined && movesOf(kept) < 0 ? { ...others, type: 'integer' } : { ...others, ...(format !== undefined && { format }) }]
  })) as unknown as Fields

/** The tables for whoever has the amounts in full. */
export function tablesInFull(tables: readonly AskableTable[]): AskableTable[] {
  const full = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(full) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).flatMap(([name, inside]) => (name === 'kept_in' ? [] : [[name, full(inside)]]))) : value
  return tables.map((table) => full(table) as AskableTable)
}

/** `12.3456` with two digits is `12.35`. A half goes away from zero. */
export function rounded(exact: string, digits: number): string {
  const [, sign = '', whole = '', behind = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(exact)!
  if (behind.length <= digits) return exact
  const number = BigInt(whole + behind.slice(0, digits)) + (behind[digits]! >= '5' ? 1n : 0n)
  return moved(`${sign}${number}`, -digits)!
}
/**
 * An amount that its source does not keep in full, times something else of its row, is shown with two digits behind the point where it has a currency, and with four where it has none, as the shares
 * of a division are. `lines`: with all of their digits. `tables`: with what is kept.
 */
export function asShown(lines: ReadonlyArray<ReadonlyArray<string | null>>, { columns, tables: asked }: CheckedQuestion, tables: readonly AskableTable[]): Array<Array<string | null>> {
  const isKept = (path: string): boolean => { const [as, name] = path.split('.') as [string, string]; const id = asked.find((one) => one.as === as)?.id; return 'kept_in' in (tables.find((one) => one.id === id)?.fields[name] ?? {}) }
  const digits = columns.map(({ from, unit }) => {
    if (!('formula' in from)) return null
    const isProduct = [...partsOf(from.formula)].some((part) => part.kind === 'math' && part.op === '*' && [[part.left, part.right], [part.right, part.left]].some(([one, by]) => columnsIn(one!).some(isKept) && columnsIn(by!).length > 0))
    return isProduct ? (/^[A-Z]{3}$/.test(unit ?? '') ? 2 : 4) : null
  })
  return lines.map((line) => line.map((value, at) => (value === null || digits[at] === null ? value : rounded(value, digits[at]!))))
}
