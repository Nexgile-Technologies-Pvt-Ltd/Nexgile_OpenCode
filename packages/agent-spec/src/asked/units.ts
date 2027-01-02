/** What a question says of the units of its numbers, where each row can have one of its own: kilograms in one line of an order, and pieces in the next. */
import { isOpenUnit, unitLike, type UnitOf } from '../meanings/index.ts'
import type { CheckedColumn, CheckedQuestion } from './check.ts'
import type { UsedTable } from './scope.ts'

const isIn = (used: readonly UsedTable[], path: string): { table: UsedTable; field: string } => {
  const at = path.indexOf('.')
  return { table: used.find(({ as }) => as === path.slice(0, at))!, field: path.slice(at + 1) }
}
/** `uom`, or `line.uom` where the query has several tables. */
function writtenOf(used: readonly UsedTable[], holder: string): { name: string; example: string; away: string | null } {
  const { table, field } = isIn(used, holder)
  if (field.includes('.')) return { name: field, example: 'kg', away: field.slice(0, field.indexOf('.')) }
  return { name: used.length > 1 ? `${table.called}.${field}` : field, example: unitLike(table.table.fields[field]), away: null }
}
/** What to write against it. `isOneRow`: two values of a row are compared, and no lines help. */
export function howToChoose(used: readonly UsedTable[], holder: string, isOneRow: boolean): string {
  const { name, example, away } = writtenOf(used, holder)
  const first = away === null ? '' : `"${away}" does not stand in this query: bring it in with JOIN. `
  return isOneRow ? `${first}Say which one is meant: ${name} = '${example}' AND ….` : `${first}For one unit write WHERE ${name} = '${example}', and for all of them one line for each: GROUP BY ${name}.`
}

/** With this begins the note of quantities of which a query takes those in one unit. */
export const ONE_UNIT = 'Only what is counted in'
/** Of a table the units that somebody has chosen, each for a number of its own. `all`: those that it can have, where the map says so. */
export interface ChosenUnits { table: string; units: Set<string>; all: readonly string[] | null }
/** Whoever chooses one of them leaves the others out, and a sum says nothing of it by itself. */
export const oneUnit = ({ table, units, all }: ChosenUnits): string[] => {
  const names = [...units]
  return all?.every((one) => units.has(one)) ? [] : [`${ONE_UNIT} ${names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} or ${names.at(-1)!}`} is in here, and what "${table}" has in another unit is left out.`]
}

/** For a column of an answer: in what it is counted, or where the unit of each line stands. Only what somebody has said. */
export const saysUnit = (unit: UnitOf | null): Pick<CheckedColumn, 'measure' | 'unitFrom'> => (isOpenUnit(unit) ? { unitFrom: unit.holder } : unit?.unit ? { measure: unit.unit } : {})

/** With this begins the note of lines that stand in the order of numbers in several units, or of amounts in several currencies. */
export const IN_ORDER_OF = 'The lines are in the order of'
export type InOrder = Pick<CheckedColumn, 'title' | 'from' | 'unitFrom' | 'currencyFrom'> & Partial<Pick<CheckedColumn, 'kind'>>
/** What the lines are in the order of, before anything else. */
export function inOrderOf(all: readonly InOrder[], order: CheckedQuestion['order']): InOrder | undefined {
  const by = order[0]?.by
  return by === undefined ? undefined : all.find(({ from }) => ('key' in by ? 'key' in from && from.key === by.key : 'formula' in from && from.formula === by.formula))
}
/** Lines of 200 and 65, and nobody reads that one is in boxes; 90,000 yen stand above 900 euros, and nobody reads that they are less: what the answer does not say. `hidden`: what the lines can be in the order of, and no column shows. */
export function aboutUnits({ columns, keys, order }: Pick<CheckedQuestion, 'columns' | 'keys' | 'order'>, hidden: readonly InOrder[], used: readonly UsedTable[]): string[] {
  const shown = new Set(columns.flatMap(({ from }) => { const key = 'key' in from ? keys[from.key] : undefined; return key?.kind === 'field' ? [key.field] : [] }))
  const first = inOrderOf([...columns, ...hidden], order)
  return ([['unit', 'unitFrom', 'a unit'], ['currency', 'currencyFrom', 'a currency']] as const).flatMap(([word, at, one]) => {
    const open = columns.filter((column) => column[at] !== undefined)
    return [
      ...open.filter((column) => !shown.has(column[at]!)).map((column) => `Each line of "${column.title}" has ${one} of its own, and this answer does not show it: it stands in ${writtenOf(used, column[at]!).name}.`),
      ...(first?.[at] === undefined ? [] : [`${IN_ORDER_OF} "${first.title}", whatever ${word} each of them has. So the first one need not be the most.`]),
    ]
  })
}

/** Which column names the unit or the currency of another one, so that an answer of a single row can write "93.94 EUR". */
export function withNamesFor(columns: readonly CheckedColumn[], keys: CheckedQuestion['keys']): CheckedColumn[] {
  const wanted = new Set(columns.flatMap(({ unitFrom, currencyFrom }) => unitFrom ?? currencyFrom ?? []))
  return columns.map((column) => {
    const key = 'key' in column.from ? keys[column.from.key] : undefined
    return key?.kind === 'field' && wanted.has(key.field) ? { ...column, namesFor: key.field } : column
  })
}
