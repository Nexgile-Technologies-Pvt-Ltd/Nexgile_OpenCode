/**
 * Tables that a company has made in its Dynamics, as a test describes them:
 *
 *   { "new_customer": { "label": "Customer", "columns": { "new_name": { "type": "String" }, "new_region": { "type": "Lookup", "to": "new_region" } }, "rows": [{ "new_name": "Lumina" }] } }
 *
 * Each of them has an id, a state, an owner and the times beside its own columns. Everybody reads them, and nobody writes into them over the Web API.
 */
import { BadCommand, isRecord } from '../core.ts'
import { type Column, type ColumnType, idColumn, SYSTEM_COLUMNS, type Table } from './tables.ts'

export const MOST_OWN_ROWS = 60_000
const TYPES: readonly ColumnType[] = ['String', 'Memo', 'Integer', 'BigInt', 'Decimal', 'Double', 'Money', 'Boolean', 'DateTime', 'Picklist', 'MultiSelectPicklist', 'Lookup', 'Uniqueidentifier']
const NAME = /^new_[a-z0-9_]{1,70}$/
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type OwnValue = string | number | boolean | null | { table: string; id: string }
export interface OwnTable { table: Table; rows: Array<Record<string, OwnValue>> }

export function ownTablesIn(given: unknown, standard: readonly string[]): OwnTable[] {
  if (given === undefined) return []
  if (!isRecord(given)) throw new BadCommand('tables is an object with a table under each name')
  const names = [...standard, ...Object.keys(given)]
  return Object.entries(given).map(([name, one]): OwnTable => {
    const where = `tables.${name}`
    if (!NAME.test(name) || standard.includes(name)) throw new BadCommand(`${where}: the name of an own table is a new one that begins with "new_"`)
    if (!isRecord(one)) throw new BadCommand(`${where} is { label?, set?, title?, kind?, isKept?, columns, rows }`)
    const { label = name, set = `${name}s`, title, kind, isKept, columns = {}, rows = [], ...others } = one
    if (Object.keys(others).length > 0) throw new BadCommand(`${where} has no ${Object.keys(others).join(', ')}`)
    if (typeof label !== 'string' || typeof set !== 'string' || !isRecord(columns) || !Array.isArray(rows) || rows.length > MOST_OWN_ROWS) throw new BadCommand(`${where} has a "label", "columns", and at most ${MOST_OWN_ROWS} "rows"`)
    const own = Object.entries(columns).map(([column, said]) => columnIn(column, said, `${where}.columns.${column}`, names))
    const id = `${name}id`
    const table: Table = {
      name, set, label, id, title: typeof title === 'string' ? title : (own.find(({ type }) => type === 'String')?.name ?? id), columns: [idColumn(id, label), ...own, ...SYSTEM_COLUMNS],
      ...((kind === 'Virtual' || kind === 'Elastic') && { kind }), ...(isKept === true && { isKept }),
    }
    return { table, rows: rows.map((row, at) => rowIn(table, row, `${where}.rows[${at}]`)) }
  })
}

function columnIn(name: string, said: unknown, where: string, tables: readonly string[]): Column {
  if (!isRecord(said)) throw new BadCommand(`${where} is { type, label?, most?, choices?, to?, digits?, digitsOf?, secured?, day?, withoutZone? }`)
  const { type = 'String', label = name, most, choices, to, digits, digitsOf, secured, day, withoutZone, about, ...others } = said
  if (!/^[a-z][a-z0-9_]{0,79}$/.test(name) || Object.keys(others).length > 0) throw new BadCommand(`${where} is { type, label?, most?, choices?, to?, digits?, digitsOf?, secured?, day?, withoutZone? }`)
  if (!TYPES.includes(type as ColumnType) || typeof label !== 'string') throw new BadCommand(`${where}.type is one of ${TYPES.join(', ')}`)
  const ways = to === undefined ? [] : Array.isArray(to) ? to : [to]
  if ((type === 'Lookup') !== (ways.length > 0) || ways.some((way) => !tables.includes(way as string))) throw new BadCommand(`${where}: a lookup says "to" which tables it leads, and nothing else does`)
  if ((type === 'Picklist' || type === 'MultiSelectPicklist') !== isRecord(choices)) throw new BadCommand(`${where}.choices has the words of each number, and only a choice has some`)
  return {
    name, schema: name, label, type: type as ColumnType,
    ...(typeof most === 'number' ? { most } : type === 'String' && { most: 100 }),
    ...(isRecord(choices) && { choices: Object.entries(choices).map(([value, words]) => ({ value: Number(value), label: String(words) })) }),
    ...(ways.length > 0 && { to: (ways as string[]).map((table) => ({ table, as: ways.length > 1 ? `${name}_${table}` : name })) }),
    ...(typeof digits === 'number' && { digits }), ...((digitsOf === 'prices' || digitsOf === 'currency') && { digitsOf }), ...(secured === true && { isSecured: true as const }), ...(day === true && { format: 'DateOnly' as const }), ...(withoutZone === true && { isWithoutZone: true as const }), ...(typeof about === 'string' && { about }),
  }
}

function rowIn({ columns }: Table, row: unknown, where: string): Record<string, OwnValue> {
  if (!isRecord(row)) throw new BadCommand(`${where} is an object`)
  return Object.fromEntries(Object.entries(row).map(([name, value]): [string, OwnValue] => {
    const column = columns.find((one) => one.name === name)
    const wrong = new BadCommand(`${where}.${name}: ${column ? `${JSON.stringify(value)} is nothing for a column of the type ${column.type}` : 'there is no such column'}`)
    if (!column) throw wrong
    if (value === null || value === '') return [name, null]
    switch (column.type) {
      case 'Lookup': case 'Customer': case 'Owner':
        if (typeof value === 'string' && GUID.test(value)) return [name, { table: column.to![0]!.table, id: value }]
        if (isRecord(value) && typeof value.table === 'string' && GUID.test(String(value.id))) return [name, { table: value.table, id: String(value.id) }]
        throw wrong
      case 'Uniqueidentifier': if (!GUID.test(String(value))) throw wrong; return [name, String(value)]
      case 'Boolean': if (typeof value !== 'boolean') throw wrong; return [name, value]
      case 'DateTime': if (typeof value !== 'string' || !(column.format === 'DateOnly' ? /^\d{4}-\d\d-\d\d$/ : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/).test(value)) throw wrong; return [name, value]
      case 'String': case 'Memo': case 'MultiSelectPicklist': return [name, String(value)]
      default: if (!Number.isFinite(Number(value))) throw wrong; return [name, Number(value)]
    }
  }))
}
