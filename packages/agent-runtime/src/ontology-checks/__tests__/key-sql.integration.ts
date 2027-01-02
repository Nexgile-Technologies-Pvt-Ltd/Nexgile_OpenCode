/** The key rules of the map in a PostgreSQL. The other systems: `mysql.container.ts` and so on, beside this file. */
import { expect, test } from 'bun:test'
import { keyIsNear, signsOf } from '@nexgile/agent-ontology/questions'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { databaseIn } from '../../connectors/sql/__tests__/in-alphabet.ts'
import { keySqlTests } from './key-sql-tests.ts'

keySqlTests('postgresql', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const admin = new SQL(database.url, { max: 1 })
  return { url: database.url, schema: 'public', run: (statement) => admin.unsafe(statement), close: async () => { await admin.close(); await database.drop() } }
})
// as older systems are kept. The three have other letters behind those of the keyboard
for (const name of ['LATIN1', 'WIN1252', 'LATIN2']) keySqlTests('postgresql', () => databaseIn(name), 500, { name, signs: signsOf(name)! })

test('the cheap condition loses no row in a database that is not in UTF-8, where each sign has one byte', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const admin = new SQL(database.url, { max: 1 })
  const name = `${new URL(database.url).pathname.slice(1)}_latin`
  await admin.unsafe(`create database "${name}" encoding 'LATIN1' template template0 lc_collate 'C' lc_ctype 'C'`)
  const there = new URL(database.url)
  there.pathname = `/${name}`
  const latin = new SQL(there.href, { max: 1 })
  try {
    await latin`create table firm (no text)`
    // a letter that the rule makes large, a blank that nobody sees, and one with a sign that no keyboard has
    await latin`insert into firm values ('\u00e41234'), ('C-\u00a04711'), ('C-4711'), ('C-4712'), ('\u00c41234'), ('\u0001 4711')`
    const column = { field: 'no', name: 't.no', sort: { kind: 'text', type: 'text' } } as const
    // those with a sign that is on no keyboard go on to the rule, whichever key is asked for
    for (const [key, rows] of [['\u00c41234', 4], ['4711', 5]] as const) {
      const values: string[] = []
      const could = keyIsNear('postgresql', [column], { capitals: true, strip: 'C-' }, [key], (value) => `$${values.push(value)}`)
      expect({ key, rows: (await latin.unsafe(`select count(*)::int as n from firm t where ${could}`, values))[0].n }).toEqual({ key, rows })
    }
  } finally {
    await latin.close()
    await admin.unsafe(`drop database "${name}"`)
    await admin.close()
    await database.drop()
  }
})
