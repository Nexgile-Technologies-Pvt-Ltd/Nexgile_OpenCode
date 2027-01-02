/**
 * An Oracle that is not kept in Unicode, as many older systems are: `bun run test:databases oracle`. It takes a text beside a query in its own alphabet, so a name with a letter that it does not have was not found in an
 * `NVARCHAR2`, where it stands, and was found in a `VARCHAR2`, where the letters of another name were lost before.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import type { RowQuestions } from '@nexgile/agent-ontology/checks'
import type { ColumnDescription } from '@nexgile/agent-ontology/from-sql'
import type { QuestionSql } from '@nexgile/agent-ontology/questions'
import { databaseFrom } from '@nexgile/adk/cli'
import { openDatabase, SYSTEMS } from '@nexgile/agent-runtime/connectors/sql'
import { type Admin, oldOracle, openAdmin, startDatabase, type TestDatabase } from '@nexgile/agent-runtime/testing'

type Sort = Pick<ColumnDescription, 'kind' | 'type'>
const PEOPLE: ReadonlyArray<readonly [no: number, name: string, town: string]> = [[1, '王伟', 'Köln'], [2, '李娜', '北京'], [3, 'Łódź GmbH', 'Łódź'], [4, 'Müller & Söhne', 'München'], [5, 'Lodz GmbH', 'Lodz']]
const TABLE = `"PEOPLE_${randomBytes(3).toString('hex').toUpperCase()}"`
const signal = () => AbortSignal.timeout(20_000)

describe('an Oracle that is not kept in Unicode', () => {
  let [server, old, admin]: [TestDatabase, TestDatabase, Admin] = [undefined!, undefined!, undefined!]
  beforeAll(async () => {
    server = await startDatabase('oracle')
    old = await oldOracle(server, 'WE8ISO8859P1')
    admin = await openAdmin('oracle', old)
    await admin.run(`create table ${TABLE} ("no" number(9) primary key, "name" nvarchar2(40), "town" varchar2(40 char))`)
    const signs = (text: string): string => `unistr('${[...text].flatMap((sign) => Array.from({ length: sign.length }, (_, at) => `\\${sign.charCodeAt(at).toString(16).padStart(4, '0')}`)).join('')}')`
    for (const [no, name, town] of PEOPLE) await admin.run(`insert into ${TABLE} values (${no}, ${signs(name)}, to_char(${signs(town)}))`)
  }, 300_000)
  afterAll(async () => {
    await admin?.close()
    await old?.stop()
    await server?.stop()
  }, 60_000)
  const url = (): string => `oracle://${old.user}:${old.password}@${old.host}:${old.port}/${old.service}?encrypt=false`

  test('what it does not have is lost in its own columns alone', async () => {
    const rows = await admin.run(`select "name", "town" from ${TABLE} order by "no"`)
    expect(rows).toEqual([['王伟', 'Köln'], ['李娜', '¿¿'], ['Łódź GmbH', '¿ód¿'], ['Müller & Söhne', 'München'], ['Lodz GmbH', 'Lodz']].map(([name, town]) => ({ name, town })))
  })

  const NAME: Sort = { kind: 'text', type: 'NVARCHAR2(40)' }
  const TOWN: Sort = { kind: 'text', type: 'VARCHAR2(40)' }
  const ofTheMap = async (work: (rows: RowQuestions) => Promise<void>): Promise<void> => {
    const opened = openDatabase({ url: url(), name: 'old' })!
    try {
      await work(opened.rows)
    } finally {
      await opened.close()
    }
  }
  const ofTheCommandLine = (work: (rows: RowQuestions) => Promise<void>): Promise<void> => databaseFrom('OLD_URL', 'old', { env: { OLD_URL: url() } } as never).use(({ rows }) => work(rows))
  for (const [what, inside] of [['a question of the map', ofTheMap], ['a check on the command line', ofTheCommandLine]] as const) {
    test(`${what} finds a name with any letter, and nobody by letters that were lost`, async () => {
      await inside(async (rows) => {
        const found = async (where: (sql: QuestionSql, place: () => string) => string, ...values: string[]): Promise<unknown> => {
          const answer = await rows.lines!((sql) => {
            let at = 0
            const text = `select ${sql.written('"no"')} as "no" from ${TABLE} where ${where(sql, () => `\u0000${at++}\u0000`)} order by "no"`
            return { parts: text.split('\u0000').map((part, index) => (index % 2 === 0 ? part : Number(part))), values, names: ['no'] } as never
          })
          return 'value' in answer ? answer.value.map(([no]) => Number(no)) : answer
        }
        expect(await found((sql, place) => sql.same('"name"', NAME, place), '王伟')).toEqual([1])
        expect(await found((sql, place) => `${sql.same('"name"', NAME, place)} or ${sql.same('"town"', TOWN, place)}`, 'Łódź GmbH', 'Köln')).toEqual([1, 3])
        expect(await found((sql, place) => sql.same('"town"', TOWN, place), 'München')).toEqual([4])
        // "¿¿" stands there, for two other letters
        expect(await found((sql, place) => sql.same('"town"', TOWN, place), '東京')).toEqual([])
        expect(await found((sql, place) => `not (${sql.same('"town"', TOWN, place)})`, '東京')).toEqual([1, 2, 3, 4, 5])
        expect(await found((sql, place) => sql.same('"town"', TOWN, place), '¿¿')).toEqual([2])
      })
    }, 60_000)
  }

  test('a query that somebody wrote, with a text and with a list', async () => {
    const session = await SYSTEMS.oracle.open({ system: 'oracle', host: old.host, port: old.port, database: old.service, user: old.user, tls: 'off' } as never, { password: old.password }, signal(), {} as never)
    try {
      const found = async (where: string, value: unknown): Promise<unknown> => {
        const [front, back = ''] = where.split('?')
        const { rows } = await session.read({ question: { kind: 'query', parts: [`select "no" from ${TABLE} where ${front}`, { parameter: 'x' }, `${back} order by "no"`], values: new Map([['x', value]]) }, limit: 100, timeoutMs: 10_000 } as never, signal())
        return rows.map(([no]) => Number(no))
      }
      expect(await found('"name" = ?', '王伟')).toEqual([1])
      expect(await found('"name" like ? || \'%\'', 'Ł')).toEqual([3])
      expect(await found('"town" = ?', '東京')).toEqual([])
      expect(await found('"town" = ?', 'Köln')).toEqual([1])
      expect(await found('"name" in (select j.v from json_table(?, \'$[*]\' columns (v nvarchar2(40) path \'$\')) j)', ['李娜', 'Müller & Söhne', 'Łódź GmbH', 'nobody "x" \\'])).toEqual([2, 3, 4])
    } finally {
      session.destroy()
    }
  }, 60_000)
})
