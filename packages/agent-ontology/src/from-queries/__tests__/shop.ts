/** A shop for the tests of queries: orders with lines, products, customers and rates, as a source describes them. */
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import type { ColumnKind } from '../../from-sql/describe.ts'
import type { Engine } from '../../from-models/sql/rows.ts'
import { write } from '../../from-models/tree.ts'
import { numbersIn, queryIn, type FoundNumber, type Query, type QueryReading, type QueryTable, type Tables } from '../index.ts'

await init()
export type Dialect = 'postgresql' | 'mssql' | 'mysql' | 'oracle' | 'bigquery' | 'snowflake' | 'databricks' | 'redshift' | 'sqlite'
export const parsed = (sql: string, dialect: Dialect = 'postgresql'): Query => queryIn((JSON.parse(Parser.parseToJson(sql, dialect)) as unknown[])[0])

const KIND: Record<string, ColumnKind> = { d: 'date', t: 'moment', n: 'decimal', i: 'integer', b: 'boolean' }
/** `id state amount:n`: the columns, each with a letter for what it holds. One with `!` always has a value. */
export function table(id: string, key: string, columns: string): QueryTable {
  const keys = key.split(' ')
  return { id, keys: [keys], columns: new Map(columns.split(' ').map((one) => { const [name, kind] = one.replace('!', '').split(':') as [string, string?]; return [name, { kind: KIND[kind ?? ''] ?? 'text', canBeMissing: !one.endsWith('!') && !keys.includes(name) }] })) }
}
export const SHOP: readonly QueryTable[] = [
  table('orders', 'id', 'id customer state! channel currency! amount:n! ordered_on:d! shipped_on:d promised_on:d paid_at:t'),
  table('lines', 'order_id no', 'order_id no:i product! pieces:i! amount:n!'),
  table('products', 'id', 'id cost:n! kind!'),
  table('customers', 'id', 'id country! is_test:b! since:d!'),
  table('rates', 'currency month', 'currency month:d rate:n!'),
  table('bills', 'id', 'id state! currency! home! net:n! kurs:n factor:n! to_home:n billed_on:d!'),
]

/** Names without a schema, in any letters. A view stands before a table of the same name. */
export function tablesOf(views: Record<string, string> = {}, dialect: Dialect = 'postgresql', all: readonly QueryTable[] = SHOP): Tables {
  const queries = new Map<string, Query>()
  const tables: Tables = (name) => {
    const last = name.at(-1)!.text.toLowerCase()
    if (Object.hasOwn(views, last)) { const query = queries.get(last) ?? parsed(views[last]!, dialect); queries.set(last, query); return { is: 'query', id: last, query, tables } }
    const found = all.find(({ id }) => id === last)
    return found ? { is: 'table', table: found } : { is: 'closed' }
  }
  return tables
}

export const readIn = (sql: string, { dialect = 'postgresql', views = {}, engine = null }: { dialect?: Dialect; views?: Record<string, string>; engine?: Engine | null } = {}): QueryReading => numbersIn(parsed(sql, dialect), tablesOf(views, dialect), engine)
export const numberIn = (sql: string, column: string, options?: Parameters<typeof readIn>[1]): FoundNumber => {
  const found = readIn(sql, options)
  const one = found.columns.find(({ name }) => name === column)
  if (one?.is !== 'number') throw new Error(`${column} is no number: ${JSON.stringify(found.refused ?? one)}`)
  return one.number
}

const nameOf = ({ table: of, field }: { table: string; field: string }) => `${of}.${field}`
/** In one line: the formula, its rows, its day, and what else is said about it. */
export function inWords(number: FoundNumber): string {
  const { formula, where, day, period, rates, notes, by } = number
  const shown = day?.shown && ('in' in day.shown ? `${day.shown.in} as ${day.shown.written}` : Object.values(day.shown).join(' and '))
  return [
    write(formula, nameOf), where && `where ${write(where, nameOf)}`, day && `by ${nameOf(day.column)}${day.unit ? ` each ${day.unit}` : ''}${shown ? ` in ${shown}` : ''}`,
    period && `from ${period.from ?? '…'} to ${period.to ?? '…'}`, rates && `rates of ${rates.table}(${rates.currency}, ${rates.since}, ${rates.rate}) for ${rates.amounts.map(nameOf).join(', ')} in ${nameOf(rates.of)} on ${nameOf(rates.day)}`,
    by.length > 0 && `for each ${by.join(', ')}`, ...notes.map(({ code, name }) => `[${code}${name === undefined ? '' : ` ${name}`}]`),
  ].filter(Boolean).join(' | ')
}
/** What each column of the answer is. */
export function said(sql: string, options?: Parameters<typeof readIn>[1]): Record<string, string> | string {
  const { refused, columns } = readIn(sql, options)
  const why = ({ code, name }: { code: string; name?: string }) => `no: ${code}${name === undefined ? '' : ` (${name})`}`
  return refused ? why(refused) : Object.fromEntries(columns.map((one) => [one.name, one.is === 'number' ? inWords(one.number) : one.is === 'left' ? why(one.why) : one.is]))
}
