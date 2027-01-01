/** What somebody chooses about whose rows a question gets, before it is saved (ACR-5, docs/cloud/data-rows.md). A table that is in no rule is closed. */
import { DATA_ROWS_BY_DATABASE, DATA_WAYS, ownAccountFields, type DataConnection, type DataRowRules, type DataRowsBy, type DataRowsTable, type DataTableName } from '@nexgile/platform-client'

export type RowsSaid = Pick<DataRowsTable, 'sees' | 'column' | 'is' | 'field'>
export const ALL_ROWS: RowsSaid = { sees: 'all', column: null, is: null, field: null }
export const OWN_ROWS: RowsSaid = { sees: 'own', column: null, is: null, field: null }

const keyOf = ({ schema, name }: DataTableName): string => JSON.stringify([schema, name])
const saidOf = ({ sees, column, is, field }: RowsSaid): string => JSON.stringify([sees, column, is, field])

export const rulesByTable = ({ tables }: Pick<DataRowRules, 'tables'>): ReadonlyMap<string, DataRowsTable> => new Map(tables.map((table) => [keyOf(table), table]))
export const ruleOf = (rules: ReadonlyMap<string, DataRowsTable>, table: DataTableName): DataRowsTable | null => rules.get(keyOf(table)) ?? null

/** The same answer for each of these tables, or none any more. */
export function withSaid(rules: DataRowRules, tables: readonly DataTableName[], said: RowsSaid | null): DataRowRules {
  const meant = new Set(tables.map(keyOf))
  return { ...rules, tables: [...rules.tables.filter((table) => !meant.has(keyOf(table))), ...(said ? tables.map(({ schema, name }) => ({ schema, name, ...said })) : [])] }
}

/**
 * Another way. What is said of a table goes along where it says the same there: that everybody sees all of its rows, and that each person sees only theirs. By a column that needs one, so such a
 * table is closed until somebody has chosen it. Going back to the way that is saved brings back what is saved.
 */
export function withWay(rules: DataRowRules, by: DataRowsBy, saved: DataRowRules): DataRowRules {
  if (by === rules.by) return rules
  if (by === saved.by) return saved
  const from = rules.by === 'everyone' ? saved : rules
  return { by, tables: by === 'everyone' ? [] : from.tables.filter(({ sees, column }) => sees === 'all' || by !== 'column' || column !== null).map((table) => (by === 'column' || table.sees === 'all' ? table : { ...table, ...OWN_ROWS })) }
}

/** Something else than what is saved. */
export function isOtherThan(rules: DataRowRules, saved: DataRowRules): boolean {
  if (rules.by !== saved.by || rules.tables.length !== saved.tables.length) return true
  const before = rulesByTable(saved)
  return rules.tables.some((table) => { const one = ruleOf(before, table); return one === null || saidOf(one) !== saidOf(table) })
}

/** Why this way cannot be chosen for this database, as the end of a key. Null: it can. */
export function whyNotBy(by: DataRowsBy, { system, settings, relay }: Pick<DataConnection, 'system' | 'settings' | 'relay'>): 'database' | 'own_account' | null {
  if (by === 'database' && !DATA_ROWS_BY_DATABASE.includes(system)) return 'database'
  const way = DATA_WAYS.find((one) => one === settings?.sign_in)
  if (by === 'own_account' && (relay?.signsIn || !way || ownAccountFields(system, way) === null)) return 'own_account'
  return null
}

/** What a rule does, as the picture of it: `orders.region in person.region`. The names are those of the database and of the field, so nothing is translated. */
export function ruleInShort({ name, column, is, field }: Pick<DataRowsTable, 'name' | 'column' | 'is' | 'field'>): string | null {
  if (column === null || is === null) return null
  return is === 'address' ? `${name}.${column} = person.address` : `${name}.${column} in person.${is === 'groups' ? 'groups' : field}`
}

/** What was wrong with the rules as they were sent, as the end of a key. Null: it is about something else. `paths`: as the answer has them, such as `rows.tables.3.column`. */
export function wrongInRules(paths: readonly string[], { tables }: Pick<DataRowRules, 'tables'>): { is: 'by' } | { is: 'table' | 'column'; table: DataTableName } | null {
  for (const path of paths) {
    const at = /^rows\.tables\.(\d+)(\..+)?$/.exec(path)
    const table = at && tables[Number(at[1])]
    if (table) return { is: at[2] === undefined ? 'table' : 'column', table: { schema: table.schema, name: table.name } }
    if (path.startsWith('rows')) return { is: 'by' }
  }
  return null
}

/** One value in each line. */
export const valuesIn = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))]
