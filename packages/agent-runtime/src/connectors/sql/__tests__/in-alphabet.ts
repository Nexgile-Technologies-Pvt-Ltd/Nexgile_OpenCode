/** A PostgreSQL database that is not kept in UTF-8. */
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'

export async function databaseIn(encoding: string) {
  const database = await createTestDatabase({ migrate: false, report: false, encoding })
  const admin = new SQL(database.url, { max: 1 })
  return { url: database.url, schema: 'public', run: (statement: string) => admin.unsafe(statement), close: async () => { await admin.close(); await database.drop() } }
}
