/**
 * "Turnover without the orders of test customers": the orders lie in the ERP, and only the CRM knows who is a test. Asked in one go, the ERP would have to give its sums for each of 12,000 customers, so that
 * those of 100 can be taken out. Asked apart, it gives the sum of all orders, and then that of the orders of these 100. The first less the second is the same number, and a few rows travel.
 *
 * That holds for what can be added up, and because a condition is true or not and never empty: the rows that fit, and those that do not, are all rows.
 */
import { exactOf, minus, NoNumber, written } from '@nexgile/agent-ontology/numbers'
import type { AskableTable, CheckedColumn, CheckedQuestion, CheckedTable } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import type { Row } from '../join/index.ts'
import { call, everyOf, fieldOf, fitsWithout, formulasOf, pathsOfKey, renamed, tableOf, together } from '../plan/trees.ts'

export interface Apart {
  /** The object of the other table. */
  other: string
  /** How many rows it has, and how many of them take a row out: one line with two counts. */
  size: CheckedQuestion
  /** The rows without this condition, and those that it takes out. Their last column says how many rows stand behind a line. */
  all: CheckedQuestion
  out: CheckedQuestion
}

const WHOLE: Omit<CheckedColumn, 'from'> = { title: 'value', isOwnTitle: false, how: null, kind: 'whole', unit: null, digits: 0, isPersonal: false, number: null }
const count = (when: readonly Expr[]): CheckedColumn => ({ ...WHOLE, from: { formula: call('count', [...when]) } })
const canBeTakenAway = (expr: Expr): boolean => expr.kind === 'call' && (expr.name === 'sum' || expr.name === 'count')
const othersOf = ({ as, on }: CheckedTable): string[] => (on === null ? [] : [...on.pairs.flat(), ...(on.only ? columnsIn(on.only) : [])].map(tableOf).filter((one) => one !== as))

/** Without the tables that nobody needs any more: each of them has one row for a line, or none, so the lines stay as they are. */
function needed(tables: readonly CheckedTable[], named: readonly string[]): CheckedTable[] {
  const stays = new Set([tables[0]!.as, ...named])
  // one that leads to another one stands before it
  for (const one of tables.toReversed()) if (stays.has(one.as)) for (const other of othersOf(one)) stays.add(other)
  return tables.filter(({ as }) => stays.has(as))
}

/** Null: there is no table of another source that does nothing but take rows out, or something is asked that cannot be taken away again, such as the largest one. */
export function apart(question: CheckedQuestion, known: ReadonlyMap<string, Pick<AskableTable, 'connection' | 'fields'>>): Apart | null {
  const { tables, where, keys, columns, chosen } = question
  if (chosen !== undefined || where === null || !columns.every(({ from }) => 'key' in from || canBeTakenAway(from.formula))) return null
  const connectionOf = ({ id }: CheckedTable): string | undefined => known.get(id)?.connection
  const conditions = everyOf(where)
  const placesOf = (expr: Expr): string[] => [...new Set(columnsIn(expr).map(tableOf))]
  const shown = new Set([...keys.flatMap(pathsOfKey), ...formulasOf(question).flatMap(columnsIn)].map(tableOf))
  for (const other of tables.slice(1)) {
    if (connectionOf(other) === connectionOf(tables[0]!) || shown.has(other.as) || tables.some((one) => othersOf(one).includes(other.as))) continue
    const its = conditions.filter((expr) => placesOf(expr).includes(other.as))
    if (its.length === 0 || !its.every((expr) => placesOf(expr).length === 1)) continue
    const isFlag = (path: string): boolean => path !== '' && known.get(tables.find(({ as }) => as === tableOf(path))!.id)?.fields[fieldOf(path)]?.type === 'boolean'
    const fits = together(its)!
    // a row without a partner stays, so the partners alone say what goes
    if (fitsWithout(fits, { isGone: (path) => tableOf(path) === other.as, isFlag }, false)) continue
    const goes: Expr = { kind: 'not', of: fits, from: 0, to: 0 }
    const left = conditions.filter((expr) => !its.includes(expr))
    const more = [...columns, count([])]
    const inAll = needed(tables, [...shown, ...left.flatMap(placesOf)])
    return {
      other: other.id,
      size: {
        ...question, tables: [{ as: 't0', id: other.id, isOptional: false, on: null }], where: null, keys: [], isGrouped: true, order: [],
        columns: [count([]), count([renamed(goes, (path) => `t0.${fieldOf(path)}`)])],
      },
      all: { ...question, tables: inAll, where: together(left), columns: more },
      out: { ...question, stays: tables.filter((one) => !inAll.includes(one)).map(({ as }) => as), where: together([...left, goes]), columns: more },
    }
  }
  return null
}

/** So many of the other table's rows may take something out: with more of them it is less work to ask in one go. */
const FEW = 0.25
/** How many of them do. Null: it is not worth it. */
export const howMany = ([counts]: readonly Row[]): number | null => (counts !== undefined && Number(counts[0]) > 0 && Number(counts[1]) <= Number(counts[0]) * FEW ? Number(counts[1]) : null)

/**
 * What is left of each line. One behind which no row is left is none. Nothing that was added up, and 0, are the same here. `isNumber`: for each key whether it is a number. One answer comes from the source
 * itself and the other one from a program, so `12.50` of the one is `12.5` of the other.
 */
export function takenAway(all: readonly Row[], out: readonly Row[], keys: number, isNumber: readonly boolean[] = []): Row[] {
  const keyOf = (row: Row): string => JSON.stringify(row.slice(0, keys).map((one, at) => { const exact = isNumber[at] && one !== null ? exactOf(one) : null; return exact === null ? one : written(exact, 40) }))
  const less = new Map(out.map((row) => [keyOf(row), row]))
  const value = (text: string | null | undefined) => {
    const exact = exactOf(text ?? '0')
    if (exact === null) throw new NoNumber('A source has answered something else where a number should be.')
    return exact
  }
  return all.flatMap((row) => {
    const other = less.get(keyOf(row))
    const left = other === undefined ? row : row.map((one, at) => (at < keys ? one : written(minus(value(one), value(other[at])), 40)))
    return keys > 0 && left.at(-1) === '0' ? [] : [left.slice(0, -1)]
  })
}
