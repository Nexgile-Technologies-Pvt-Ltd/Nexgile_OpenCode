/** Whole questions on a real PostgreSQL. The other systems: `mysql.container.ts` and so on, beside this file. */
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { askedTests } from './asked-tests.ts'
import { byNumberTests } from './by-number-tests.ts'
import { farDaysTests } from './far-days-tests.ts'
import { hiddenTests } from './hidden-tests.ts'
import { hiddenOnPostgres } from './hiding-places.ts'
import type { MeaningsServer } from './meanings-tests.ts'
import { noNumberTests } from './no-number-tests.ts'

const place = async (): Promise<MeaningsServer> => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const admin = new SQL(database.url, { max: 1 })
  return { url: database.url, schema: 'public', run: (statement) => admin.unsafe(statement), close: async () => { await admin.close(); await database.drop() } }
}

askedTests('postgresql', place, { orders: 1_200, madeUp: 500 })
byNumberTests('postgresql', place)
farDaysTests('postgresql', place)
noNumberTests('postgresql', place)
hiddenTests('postgresql', hiddenOnPostgres, { hasMasks: false })
