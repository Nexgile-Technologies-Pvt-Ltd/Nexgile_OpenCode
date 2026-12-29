/** Conditions and formulas over rows on a real PostgreSQL. The other systems: `mysql.container.ts` and so on, beside this file. */
import { createTestDatabase, dropDatabase, testAdminUrl } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { randomBytes } from 'node:crypto'
import { meaningTests, type MeaningsServer } from './meanings-tests.ts'

async function placeOn(url: string, drop: () => Promise<void>): Promise<MeaningsServer> {
  const admin = new SQL(url, { max: 1 })
  return { url, schema: 'public', run: (statement) => admin.unsafe(statement), close: async () => { await admin.close(); await drop() } }
}

meaningTests('postgresql', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  return placeOn(database.url, () => database.drop())
})

// there the small letter of "I" is another one, and each rule about the own rows of a person has to hold all the same
meaningTests('postgresql', async () => {
  const [server, name] = [testAdminUrl(), `nexgile_test_${randomBytes(6).toString('hex')}`]
  const admin = new SQL(server, { max: 1 })
  await admin.unsafe(`create database ${name} template template0 encoding 'UTF8' locale 'C' locale_provider icu icu_locale 'tr-TR'`)
  await admin.close()
  return placeOn(Object.assign(new URL(server), { pathname: `/${name}` }).href, () => dropDatabase(server, name))
})
