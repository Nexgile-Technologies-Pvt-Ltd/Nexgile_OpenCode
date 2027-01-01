/**
 * Reads what a system that is no database says about itself: Salesforce, SAP, ServiceNow and Dynamics 365 (ACR-8). Its session answers at the same addresses as a
 * database of documents. But such a system describes its own fields, so nobody looks at records for them, and each call takes a part of what the company has for a day: a
 * list of thousands of objects is asked for without their fields, and many of them are described at once.
 */
import type { ServiceOf, SqlConnection, SqlFailed, WhyOf } from './connection.ts'
import { type AppEngine, type DatabaseReader, type NotRead, placeOf, type TableDescription, type TableListing, type TableName, tableKey } from './describe.ts'
import { type DocumentService, documentsReader, documentsWhyOf } from './documents.ts'

export interface AppService extends Omit<DocumentService, '/tables'> {
  '/tables': { sent: object; answer: { tables: Array<TableName & { kind: 'table'; comment?: string }> } }
  /** Those of them that are there and that the account may read. */
  '/described': { sent: { tables: readonly TableName[] }; answer: { tables: TableDescription[] } }
}
/** Such a system also refuses a question before it asks, where it would need more calls or records than the connection allows. */
export const appsWhyOf = (error: SqlFailed): ReturnType<WhyOf> | 'too_much' => (error.code === 'needs_calls' || error.code === 'needs_condition' ? 'too_much' : documentsWhyOf(error))

export type AskApp = <Path extends keyof AppService>(path: Path, sent: AppService[Path]['sent']) => Promise<AppService[Path]['answer']>

export function askingApp({ service }: SqlConnection): AskApp {
  if (!service) throw new Error('This system says at its addresses what is in it, and this connection has no way to them.')
  return ((path, sent) => (service as ServiceOf).ask({ path, body: sent })) as AskApp
}

export function appsReader(connection: SqlConnection, name: string, engine: AppEngine): DatabaseReader {
  const ask = askingApp(connection)
  return {
    ...documentsReader(connection, name, engine),
    async list(): Promise<TableListing[]> {
      const { tables } = await ask('/tables', {})
      // how many fields each one has would be a call for each of them
      return tables.map((table): TableListing => ({ ...table, columns: 0, rows: { count: null, how: 'unknown' }, readable: true })).sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },
    async describe(wanted) {
      const { tables } = await ask('/described', { tables: wanted.map(({ schema, name: own }) => ({ schema, name: own })) })
      const found = new Set(tables.map(tableKey))
      const notRead = wanted.filter((table) => !found.has(tableKey(table))).map((table): NotRead => ({ table, why: 'gone', message: `There is no object "${placeOf(table)}" any more, or the account may not read it.` }))
      return { tables, notRead }
    },
  }
}
