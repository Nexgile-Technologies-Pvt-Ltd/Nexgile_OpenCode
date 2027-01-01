/** Days that a system keeps in digits, on a real PostgreSQL. The other systems: `mysql.container.ts` and so on, beside this file. */
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { writtenDaysTests } from './written-days-tests.ts'

writtenDaysTests('postgresql', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const admin = new SQL(database.url, { max: 1 })
  return { url: database.url, schema: 'public', run: (statement) => admin.unsafe(statement), close: async () => { await admin.close(); await database.drop() } }
})
