/** The search for rows of a customer's source that our database kept (`rowsLeftIn`, PRV-3): with nothing kept it finds nothing, and with one value kept it finds that one, in each kind of column. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { rowsLeftIn, rowsLeftInLog } from './helpers/planted.ts'
import { type PlatformTestDb, platformTestDb } from './helpers/platform-db.ts'

let t: PlatformTestDb
beforeAll(async () => {
  t = await platformTestDb()
  await t.admin`create table rows_left (id int primary key, words text, more jsonb, many text[], bytes bytea)`
  await t.admin`insert into rows_left values (1, 'hidden-x@acme.test and +49 30 555', '{"name": "Somebody"}', '{a,b}', 'hidden')`
}, 120_000)
afterAll(async () => { await t?.drop() })

test('an empty database, and words that only look like it, are nothing', async () => {
  expect(await rowsLeftIn(t.admin)).toEqual([])
  expect(rowsLeftInLog([{ event: 'asked', rows: 3 }, 'hidden-x@acme.test'])).toEqual([])
})

test('a line of a log with a value of a row is found', () => {
  expect(rowsLeftInLog([{ event: 'asked' }, { event: 'failed', error: { message: 'invalid input: "hidden-12@acme.test"' } }])).toEqual(['log: {"event":"failed","error":{"message":"invalid input: \\"hidden-12@acme.test\\""}}'])
})

const KEPT: Array<[string, string, string]> = [
  ['a text', 'words', `'Asked for hidden-17@acme.test'`],
  ['deep in an object', 'more', `'{"answer": {"rows": [["+49 30 55500017"]]}}'`],
  ['a name of a field of an object', 'more', `'{"hidden-3@acme.test": 1}'`],
  ['a list', 'many', `'{one,Hidden Person}'`],
  ['bytes', 'bytes', `convert_to('ä hidden-4@acme.test', 'UTF8')`],
]
for (const [what, column, value] of KEPT) test(`${what} with a value of a row is found`, async () => {
  await t.admin.unsafe(`insert into rows_left (id, ${column}) values (2, ${value})`)
  const left = await rowsLeftIn(t.admin)
  const but = await rowsLeftIn(t.admin, [`rows_left.${column}`])
  await t.admin`delete from rows_left where id = 2`
  expect(left).toHaveLength(1)
  expect(left[0]).toStartWith(`rows_left.${column}: `)
  expect(but).toEqual([])
})
