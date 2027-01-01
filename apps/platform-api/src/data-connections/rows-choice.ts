/** ACR-5 (#2460): what somebody chose about the rows of a database, checked before it is kept: only what can be held to later. */
import type { OrgTx } from '@nexgile/db'
import { DATA_ROWS_BY_DATABASE, type DataRowRules, type DataRowsTable, type DataTableName, ownAccountFields } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { textArray } from '../modules/directory/store.ts'
import { keyOf } from './seen.ts'
import { canSayWhose } from './statement/rows.ts'
import type { ConnectionRow } from './store.ts'

export const EVERYONE: DataRowRules = { by: 'everyone', tables: [] }

const ruleOf = ({ schema, name, sees, column, is, field }: DataRowsTable): DataRowsTable => ({ schema, name, sees, column, is, field })
/** The database of the platform gives the parts of a value in an order of its own. */
export const rowRulesText = ({ by, tables }: DataRowRules): string => JSON.stringify([by, tables.map((table) => Object.values(ruleOf(table)))])

/**
 * Throws 400 with the place of the mistake. `before`: what holds now. What stood there already may stay, also when its table or its column is gone: such a table is closed (rows-of-person.ts).
 * `signsIn`: a relay signs in by itself, so nobody can have an account of their own.
 */
export async function checkedRowRules(tx: OrgTx, { by, tables }: DataRowRules, { id, system, way, rowRules: before }: Pick<ConnectionRow, 'id' | 'system' | 'way' | 'rowRules'>, { signsIn }: { signsIn: boolean }): Promise<DataRowRules> {
  const wrong: Array<{ path: string; message: string }> = []
  const says = (path: string, message: string) => wrong.push({ path: `body.rows.${path}`, message })
  if (by === 'everyone') return EVERYONE
  if (by === 'database' && !DATA_ROWS_BY_DATABASE.includes(system)) says('by', 'is not possible here, because this system has no rule that hears who asks. Choose a column, or an account for each person')
  if (by === 'own_account' && (signsIn || ownAccountFields(system, way) === null)) says('by', 'is not possible here, because this way to sign in has one account for a program and none for a person')
  const there = await columnsOf(tx, id, tables)
  const stood = new Set(before.by === by ? before.tables.map((table) => JSON.stringify(ruleOf(table))) : [])
  const known = new Set(before.tables.map(keyOf))
  const seen = new Set<string>()
  const found = tables.map((given, at): DataRowsTable => {
    const of = `tables.${at}`
    const isBound = given.sees === 'own' && by === 'column'
    const table: DataRowsTable = { schema: given.schema, name: given.name, sees: given.sees, column: isBound ? given.column : null, is: isBound ? given.is : null, field: isBound && given.is === 'field' ? given.field : null }
    if (seen.has(keyOf(table))) says(of, 'is there twice')
    seen.add(keyOf(table))
    const columns = there.get(keyOf(table))
    if (!columns && !known.has(keyOf(table))) says(of, 'is no table of this database')
    if (!isBound || stood.has(JSON.stringify(table))) return table
    if (table.is === null) says(`${of}.is`, 'is needed: what of a person stands in this column')
    if (table.is === 'field' && table.field === null) says(`${of}.field`, 'is needed')
    const column = columns?.find(({ name }) => name === table.column)
    if (!column) says(`${of}.column`, table.column === null ? 'is needed' : 'is no column of this table')
    else if (!canSayWhose(column.type)) says(`${of}.column`, 'holds no single value, so it cannot say whose a row is')
    return table
  })
  if (wrong.length > 0) throw new ApiError('validation_failed', undefined, { details: wrong.slice(0, 20) })
  return { by, tables: found }
}

async function columnsOf(tx: OrgTx, connectionId: string, tables: readonly DataTableName[]): Promise<Map<string, Array<{ name: string; type: string }>>> {
  if (tables.length === 0) return new Map()
  const rows = await tx.named('data.rows_columns')<DataTableName & { columns: Array<{ name: string; type: string }> }>`
    select t.schema_name as schema, t.name, t.columns from data_tables t where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId}
      and (t.schema_name, t.name) in (select * from unnest(${textArray(tables.map(({ schema }) => schema))}::text[], ${textArray(tables.map(({ name }) => name))}::text[]))`
  return new Map(rows.map((row) => [keyOf(row), row.columns]))
}
