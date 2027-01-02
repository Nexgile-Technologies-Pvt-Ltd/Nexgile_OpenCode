/** The one in the middle and nine of ten of each group, on a real PostgreSQL. The other systems: `mysql.container.ts` and so on, beside this file. */
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { inTheMiddleTests } from './in-the-middle-tests.ts'

inTheMiddleTests('postgresql', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const admin = new SQL(database.url, { max: 1 })
  return { url: database.url, schema: 'public', run: (statement) => admin.unsafe(statement), close: async () => { await admin.close(); await database.drop() } }
})
