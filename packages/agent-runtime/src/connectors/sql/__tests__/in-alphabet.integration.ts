/** PostgreSQL databases that are not kept in UTF-8, as older systems are: what a read, a question and the check of an account make of letters that they have and do not have. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { signsOf } from '@nexgile/agent-ontology/questions'
import { SQL } from 'bun'
import type { Question, Session } from '../driver.ts'
import { openPostgres } from '../postgres.ts'
import { databaseIn } from './in-alphabet.ts'

const ALPHABETS = ['LATIN1', 'LATIN2', 'LATIN3', 'LATIN4', 'LATIN5', 'LATIN6', 'LATIN7', 'LATIN8', 'LATIN9', 'LATIN10', 'ISO_8859_5', 'ISO_8859_6', 'ISO_8859_7', 'ISO_8859_8', 'WIN866', 'WIN874', 'WIN1250', 'WIN1251', 'WIN1252', 'WIN1253', 'WIN1254', 'WIN1255', 'WIN1256', 'WIN1257', 'WIN1258', 'KOI8R', 'KOI8U']

test('the program knows the signs of each alphabet as PostgreSQL does, to the last one', async () => {
  const sql = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  try {
    await sql.unsafe(`create function pg_temp.has(sign int, alphabet name) returns boolean language plpgsql as $$ begin perform convert_to(chr(sign), alphabet); return true; exception when others then return false; end $$`)
    for (const alphabet of ALPHABETS) {
      const signs = signsOf(alphabet)!
      const theirs = (await sql.unsafe(`select sign from generate_series(128, 65533) as sign where sign not between 55296 and 57343 and pg_temp.has(sign, '${alphabet}')`)) as Array<{ sign: number }>
      expect({ alphabet, signs: theirs.map(({ sign }) => sign) }).toEqual({ alphabet, signs: [...signs].map((sign) => sign.codePointAt(0)!).sort((a, b) => a - b) })
    }
  } finally { await sql.close() }
}, 120_000)

const signal = () => AbortSignal.timeout(20_000)
async function opened(url: string): Promise<Session> {
  const { hostname, port, username, password, pathname } = new URL(url)
  return openPostgres({ system: 'postgresql', host: hostname, port: Number(port || 5432), database: pathname.slice(1), user: username, tls: 'off' } as never, { password: decodeURIComponent(password) }, signal())
}

describe('a database in Latin-1', () => {
  let [there, session]: [Awaited<ReturnType<typeof databaseIn>>, Session] = [undefined!, undefined!]
  beforeAll(async () => {
    there = await databaseIn('LATIN1')
    await there.run(`create table "Städte" (no int, "Größe" text); insert into "Städte" values (1, 'Köln'), (2, 'München'), (3, 'Lodz'), (4, null)`)
    session = await opened(there.url)
  }, 60_000)
  afterAll(async () => { session?.destroy(); await there?.close() }, 60_000)

  const rowsOf = async (question: Question) => (await session.read({ question, limit: 100, timeoutMs: 10_000 } as never, signal())).rows
  const table = (...where: unknown[]): Question => ({ kind: 'table', table: ['public', 'Städte'], columns: [['no', 'no']], where, order: [{ column: 'no', down: false }] }) as never
  const query = (text: string, town: string): Question => ({ kind: 'query', parts: [`select no::text from "Städte" where ${text.split('?')[0]}`, { parameter: 'town' }, `${text.split('?')[1] ?? ''} order by no`], values: new Map([['town', town]]) }) as never

  test('names and values with letters that it has', async () => {
    expect(await rowsOf(table({ column: 'Größe', is: 'equals', value: 'Köln' }))).toEqual([['1']])
    expect(await rowsOf(table({ column: 'Größe', is: 'begins_with', value: 'Mü' }))).toEqual([['2']])
    expect(await rowsOf(query('"Größe" = ?', 'München'))).toEqual([['2']])
  })
  test('no row has a letter that it does not have, and that is an answer', async () => {
    expect(await rowsOf(table({ column: 'Größe', is: 'equals', value: 'Łódź' }))).toEqual([])
    expect(await rowsOf(table({ column: 'Größe', is: 'one_of', values: ['Łódź', 'Köln', '東京'] }))).toEqual([['1']])
    expect(await rowsOf(table({ column: 'Größe', is: 'not_equals', value: 'Łódź' }))).toEqual([['1'], ['2'], ['3'], ['4']])
    expect(await rowsOf(query('"Größe" like \'%\' || ? || \'%\'', 'ł'))).toEqual([])
  })
  test('the same for a letter in the text of a query', async () => {
    const asked = (where: string): Question => ({ kind: 'query', parts: [`select no::text from "Städte" where ${where} order by no`], values: new Map() }) as never
    expect(await rowsOf(asked(`"Größe" in ('Łódź', 'Köln')`))).toEqual([['1']])
    expect(await rowsOf(asked(`"Größe" <> 'Łódź' and no < 3`))).toEqual([['1'], ['2']])
  })
  test('where it stands in an order or comes out, the database refuses it, with what to do: another letter would give another answer', async () => {
    const refused = { kind: 'refused', code: 'bad_query', message: expect.stringContaining('does not keep its texts in UTF-8') }
    await expect(rowsOf(table({ column: 'Größe', is: 'less', value: 'Łódź' }))).rejects.toMatchObject(refused)
    for (const text of [`select no::text from "Städte" where "Größe" > 'Łódź'`, `select coalesce("Größe", 'Łódź') from "Städte"`, `select "Größe" as "10 €" from "Städte"`]) {
      await expect(rowsOf({ kind: 'query', parts: [text], values: new Map() } as never)).rejects.toMatchObject(refused)
    }
  })
  test('a person with such a letter in the name is not let in under another one', async () => {
    await expect(session.read({ question: table(), limit: 10, timeoutMs: 10_000, person: { id: 'Łucja', hasRowRules: false } } as never, signal())).rejects.toMatchObject({ kind: 'refused' })
  })
})

test('a database that does not say its alphabet: the check of the account says what that means', async () => {
  const there = await databaseIn('SQL_ASCII')
  const session = await opened(there.url)
  try {
    expect((await session.inspect(signal())).warnings.filter((line) => line.includes('SQL_ASCII'))).toHaveLength(1)
  } finally { session.destroy(); await there.close() }
}, 60_000)
