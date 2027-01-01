/**
 * One row of a large table by its number, which is the question that is asked most. The business map calls the number a text, and in the table it is a whole number, an id with a type of its own, or a
 * text of a fixed length. The index of the company finds the row in each of them, and what comes back is to the letter what came back before without it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { isAnyCaseInMysql, isAnyCaseOnSqlServer, type SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion, rowsFor } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn, FIGURES_TODAY } from '../../testing/figures.ts'
import { MIA } from './asked-world.ts'
import type { MeaningsServer } from './meanings-tests.ts'

type Engine = Extract<SqlEngine, 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle'>
const ROWS = 3000
const ID = '00000000-0000-4000-8abc-'
const SAME = { whole: 'bigint', padded: 'char(12)', short: 'varchar(40)' }
/** Whose row it is. */
const MAIL = { mysql: 'varchar(80)', mariadb: 'varchar(80)', sqlserver: 'nvarchar(80)', postgresql: 'varchar(80)', oracle: 'varchar2(80)' } as const
/** A text of any length. Such a type can have no index, and in the old ones of SQL Server not even an equal sign. */
const MEMO = { mysql: 'longtext', mariadb: 'longtext', sqlserver: 'ntext', postgresql: 'text', oracle: 'clob' } as const
/** The columns with the number of a row, and their types. */
const TYPES: Record<Engine, Record<string, string>> = {
  // the type in which capitals do not count stands in a schema, and no question looks there by itself
  postgresql: { ...SAME, own: 'uuid', loose: 'public.citext' },
  mysql: { ...SAME, short: 'varchar(40) character set latin1 collate latin1_german1_ci', old: 'varchar(40) character set utf8mb3 collate utf8mb3_unicode_ci', filled: 'int(8) zerofill' },
  mariadb: { ...SAME, short: 'varchar(40) character set latin1 collate latin1_german1_ci', old: 'varchar(40) character set utf8mb3 collate utf8mb3_unicode_ci', filled: 'int(8) zerofill', own: 'uuid' },
  // the order of letters of an installation in the USA
  sqlserver: { ...SAME, short: 'varchar(40) collate SQL_Latin1_General_CP1_CI_AS', own: 'uniqueidentifier' },
  oracle: { whole: 'number(19)', padded: 'char(12)', nation: 'nchar(12)', short: 'varchar2(40)' },
}
const digits = (...names: string[]): string => names.map((name) => `(${Array.from({ length: 10 }, (_, at) => `select ${at} as n`).join(' union all ')}) ${name}`).join(', ')
/** `i` from 1 to the number of rows. */
const COUNTED: Record<Engine, string> = {
  postgresql: `(select i from generate_series(1, ${ROWS}) i) c`,
  mysql: `(select a.n + b.n * 10 + c.n * 100 + d.n * 1000 + 1 as i from ${digits('a', 'b', 'c', 'd')}) c where i <= ${ROWS}`,
  mariadb: `(select a.n + b.n * 10 + c.n * 100 + d.n * 1000 + 1 as i from ${digits('a', 'b', 'c', 'd')}) c where i <= ${ROWS}`,
  sqlserver: `(select top ${ROWS} row_number() over (order by (select null)) as i from sys.all_objects a cross join sys.all_objects b) c`,
  oracle: `(select level as i from dual connect by level <= ${ROWS}) c`,
}
const TWELVE: Record<Engine, string> = { postgresql: `lpad(i::text, 12, '0')`, mysql: `lpad(i, 12, '0')`, mariadb: `lpad(i, 12, '0')`, sqlserver: `right('000000000000' + cast(i as varchar(12)), 12)`, oracle: `lpad(i, 12, '0')` }

/** What somebody may write for the row 17, and what looks like it. A question for a blank text asks for the rows without a number. */
const WRITTEN: Record<string, { right: string; odd: string[] }> = {
  whole: { right: '17', odd: ['017', '17 ', ' 17', '-17', '+17', '17.0', '1e1', '0', '-0', 'A-17', '１７', '9'.repeat(18), '9'.repeat(40), "17' or '1'='1"] },
  filled: { right: '00000017', odd: ['17', '00000017 ', '000000017', '0', 'A-17'] },
  padded: { right: 'K-17', odd: ['k-17', 'K-17 ', `K-17${' '.repeat(8)}`, `K-17${' '.repeat(20)}`, ' K-17', 'K-017', 'K‑17', 'Ｋ-17', 'K-17'.repeat(400), 'K_17', 'K%'] },
  short: { right: 'Zug-17', odd: ['zug-17', 'Zug-17 ', 'Zug17', 'Zug–17', 'Züg-17', 'Żug-17', 'Zug🧾17', 'Zug-17'.repeat(200), "'; drop table x; --"] },
  own: { right: `${ID}000000000017`, odd: [`${ID.toUpperCase()}000000000017`, `${ID}000000000017 `, `{${ID}000000000017}`, `${ID.replaceAll('-', '')}000000000017`, `${ID}00000000001`, 'nothing', `${ID}00000000001g`] },
}
WRITTEN.nation = WRITTEN.padded!
WRITTEN.old = WRITTEN.short!
WRITTEN.loose = WRITTEN.short!

export function byNumberTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const name = columnIn(engine, 'numbered')
  let own = Object.keys(TYPES[engine])
  const column = (field: string): string => columnIn(engine, field)
  const fields = Object.fromEntries(['row_no', 'mail', 'memo', ...own].map((field) => [field, { type: field === 'row_no' ? 'integer' : 'string', column: column(field), nullable: true, agents_may: ['show', 'group', 'join'] }]))
  const objects = { numbered: { title: 'Numbered', table: `x.${name}`, key: ['row_no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }
  const OWN_ROWS = rowsFor({ ...objects.numbered, questions: { ...objects.numbered.questions, rows: [{ who: 'role:rep', where: 'mail == ${person.email}' }] } } as never, ['rep'])!.where
  const askable = askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['numbered'], () => true)
  let server: MeaningsServer
  let opened: OpenedDatabase
  let table: QuestionTable['table']

  beforeAll(async () => {
    server = await start()
    // MariaDB has a type for ids from 10.7 on
    if (engine === 'mariadb' && !(await server.run('select cast(null as uuid) as id').then(() => true, () => false))) own = own.filter((field) => field !== 'own')
    if (engine === 'postgresql') await server.run('create extension if not exists citext with schema public')
    const place = `${sql.quoted(server.schema)}.${sql.quoted(name)}`
    const values: Record<string, string> = {
      whole: 'i', filled: 'i', padded: engine === 'sqlserver' ? "concat('K-', i)" : engine === 'mysql' || engine === 'mariadb' ? "concat('K-', i)" : "'K-' || i", short: engine === 'oracle' || engine === 'postgresql' ? "'Zug-' || i" : "concat('Zug-', i)",
      own: engine === 'postgresql' ? `('${ID}' || ${TWELVE[engine]})::uuid` : engine === 'sqlserver' ? `cast('${ID}' + ${TWELVE[engine]} as uniqueidentifier)` : `concat('${ID}', ${TWELVE[engine]})`,
    }
    values.nation = values.padded!
    values.old = values.short!
    values.loose = values.short!
    const mail = engine === 'oracle' || engine === 'postgresql' ? "'Rep_' || i || '@Acme.test'" : "concat('Rep_', i, '@Acme.test')"
    const [wide, filler] = engine === 'oracle' ? ['varchar2(900)', "rpad('x', 900, 'x')"] : ['varchar(900)', engine === 'sqlserver' ? "replicate('x', 900)" : "repeat('x', 900)"]
    await server.run(`create table ${place} (${sql.quoted(column('row_no'))} int, ${own.map((field) => `${sql.quoted(column(field))} ${TYPES[engine][field]!}`).join(', ')}, ${sql.quoted(column('mail'))} ${MAIL[engine]}, ${sql.quoted(column('memo'))} ${MEMO[engine]}, ${sql.quoted(column('filler'))} ${wide})`)
    await server.run(`insert into ${place} select i, ${own.map((field) => values[field]!).join(', ')}, ${mail}, ${mail}, ${filler} from ${COUNTED[engine]}`)
    await server.run(`insert into ${place} (${sql.quoted(column('row_no'))}) values (0)`)
    for (const field of own) await server.run(`create index ${engine === 'oracle' ? `"${server.schema}".` : ''}by_${field} on ${place} (${sql.quoted(column(field))})`)
    // where capitals count in a column, the company makes the index for the small letters
    const mailIn = engine === 'postgresql' || engine === 'oracle' ? `lower(${sql.quoted(column('mail'))})` : sql.quoted(column('mail'))
    await server.run(`create index ${engine === 'oracle' ? `"${server.schema}".` : ''}by_mail on ${place} (${mailIn})`)
    if (engine === 'postgresql' || engine === 'mysql' || engine === 'mariadb') await server.run(`analyze ${engine === 'postgresql' ? '' : 'table '}${place}`)
    opened = openDatabase({ url: server.url as string, name: 'made-up' })!
    const found = await opened.reader.describe([{ schema: server.schema, name }])
    expect(found.notRead).toEqual([])
    table = found.tables[0]!
  }, 240_000)
  afterAll(async () => {
    await opened?.close()
    await server?.close()
  }, 60_000)

  /** `keys`: the question is a part of one over several sources, and another source gave these numbers. */
  const write = (where: string, keys?: { field: string; of: string[] }, person: string | null = null): WrittenQuestion => {
    const found = checkQuestion(`select row_no from numbered where ${where}${keys ? '' : ' order by row_no'}`, askable, { today: FIGURES_TODAY, limit: 1000 })
    if (!found.ok) throw new Error(`${where}: ${found.problems[0]!.message}`)
    return writeQuestion(sql, { ...found.question, ...(keys && { isPart: true }) }, new Map(found.question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: person === null ? null : OWN_ROWS }])), {
      today: FIGURES_TODAY, person: { id: 'u-7', email: person ?? MIA.email }, ...(keys && { among: { engine, columns: [`${found.question.tables[0]!.as}.${keys.field}`], rule: null, keys: keys.of } }),
    })
  }
  const textOf = ({ parts }: WrittenQuestion): string => parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join('')
  const asked = (written: WrittenQuestion): [string, WrittenQuestion['values']] => [textOf(written), written.values]
  const firstOf = (lines: readonly Record<string, unknown>[]): number[] => lines.map((line) => Number(Object.values(line)[0]))
  const rowsOf = async (where: string): Promise<number[]> => { const written = write(where); return firstOf(await opened.connection.query(textOf(written), written.values)) }
  /** The comparison alone that says what is the same, as every question asked it before. */
  const plainly = async (field: string, text: string): Promise<number[]> => {
    const [values, sort] = [[] as string[], table.columns.find((one) => one.name === column(field))!]
    const where = sql.same(sql.quoted(column(field)), sort, () => sql.place(values.push(text)))
    return firstOf(await opened.connection.query(`select ${sql.quoted(column('row_no'))} from ${sql.quoted(server.schema)}.${sql.quoted(name)} where ${where}`, values))
  }
  /** How the database says that it goes to the rows. SQL Server tells afterwards which index it used. */
  const wayOf = async (text: string, values: WrittenQuestion['values'], index: string): Promise<string> => {
    if (engine === 'oracle') {
      await server.run(`explain plan for ${text}`)
      return JSON.stringify(await server.run('select object_name as "name", operation as "operation", options as "options" from plan_table where plan_id = (select max(plan_id) from plan_table) order by id'))
    }
    if (engine !== 'sqlserver') return JSON.stringify(await opened.connection.query(`explain ${text}`, [...values]))
    const seeks = async (): Promise<number> => {
      const said = (await server.run(`select s.user_seeks as n from sys.dm_db_index_usage_stats s join sys.indexes i on i.object_id = s.object_id and i.index_id = s.index_id where s.database_id = db_id() and i.name = '${index}'`)) as Array<{ n: number }>
      return Number(said[0]?.n ?? 0)
    }
    const before = await seeks()
    await opened.connection.query(text, [...values])
    return (await seeks()) > before ? index : 'the whole table'
  }
  const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`

  describe(`one row by its number on ${engine}`, () => {
    test('is found, and so is each of several, and everything but it', async () => {
      for (const field of own) {
        const { right } = WRITTEN[field]!
        const other = right.replace(/17$/, '18')
        expect([field, await rowsOf(`${field} = ${quoted(right)}`)]).toEqual([field, [17]])
        expect([field, await rowsOf(`${field} in (${quoted(right)}, ${quoted(other)}, 'nothing')`)]).toEqual([field, [17, 18]])
        // the row without a number is another one too
        expect([field, await rowsOf(`${field} <> ${quoted(right)} and row_no < 20`)]).toEqual([field, Array.from({ length: 20 }, (_, at) => at).filter((at) => at !== 17)])
        expect([field, await rowsOf(`not (${field} = 'nothing') and row_no < 3`)]).toEqual([field, [0, 1, 2]])
      }
    }, 60_000)

    test('whatever somebody writes, it gives the row that it gave before', async () => {
      for (const field of own) for (const text of WRITTEN[field]!.odd) {
        expect([field, text.slice(0, 50), await rowsOf(`${field} = ${quoted(text)}`)]).toEqual([field, text.slice(0, 50), await plainly(field, text)])
      }
    }, 60_000)

    test('is found for a question over several sources, by the numbers that another source gave: to the letter, and none for a number that is no such one', async () => {
      const readWhole: unknown[] = []
      for (const field of own) {
        const { odd } = WRITTEN[field]!
        // SQL Server writes an id in capitals
        const right = field === 'own' && engine === 'sqlserver' ? WRITTEN.own!.right.toUpperCase() : WRITTEN[field]!.right
        const rows = async (of: string[]) => { const written = write('row_no < 5000', { field, of }); return firstOf(await opened.connection.query(textOf(written), written.values)).sort((a, b) => a - b) }
        const other = right.replace(/17$/, '18')
        expect([field, await rows([right, 'nothing', other])]).toEqual([field, [17, 18]])
        expect([field, await rows(['nothing'])]).toEqual([field, []])
        // what is written in another way is another key for a program
        for (const text of odd) expect([field, text.slice(0, 50), (await rows([text, right])).includes(17), (await rows([text])).filter((row) => row !== 17)]).toEqual([field, text.slice(0, 50), true, []])
        const written = write('row_no < 5000', { field, of: [right, other] })
        const way = await wayOf(textOf(written), written.values, columnIn(engine, `by_${field}`))
        if (field !== 'filled' && !way.includes(columnIn(engine, `by_${field}`))) readWhole.push([field, way.slice(0, 400)])
      }
      expect(readWhole).toEqual([])
    }, 60_000)

    test('whoever sees only their own rows gets them from the index, in whatever letters their address is written', async () => {
      const wrong: unknown[] = []
      for (const person of ['rep_17@acme.test', 'REP_17@ACME.TEST', 'Rep_17@Acme.test']) {
        const written = write('row_no < 5000', undefined, person)
        const rows = firstOf(await opened.connection.query(textOf(written), written.values))
        const way = await wayOf(textOf(written), written.values, columnIn(engine, 'by_mail'))
        if (String(rows) !== '17' || !way.includes(columnIn(engine, 'by_mail'))) wrong.push([person, rows, way.slice(0, 400)])
      }
      expect(wrong).toEqual([])
      for (const person of ['repx17@acme.test', 'rep_17@acme', 'rep_17@acme.tests', 'rép_17@acme.test', '%', 'rep_17 @acme.test']) expect([person, firstOf(await opened.connection.query(...asked(write('row_no < 5000', undefined, person))))]).toEqual([person, []])
      // and whoever asks for a name in small letters finds it in the same way
      expect(await rowsOf("lower(mail) in ('rep_17@acme.test', 'rep_18@acme.test')")).toEqual([17, 18])
      // the same words in a text of any length, where no index helps
      expect([await rowsOf("lower(memo) = 'rep_17@acme.test'"), await rowsOf("memo = 'Rep_17@Acme.test'"), await rowsOf("memo = 'rep_17@acme.test'")]).toEqual([[17], [17], await plainly('memo', 'rep_17@acme.test')])
      if (engine !== 'postgresql') return
      const loose = write("lower(loose) = 'zug-17'")
      expect(firstOf(await opened.connection.query(...asked(loose)))).toEqual([17])
      expect(await wayOf(...asked(loose), 'by_loose')).toContain('by_loose')
    }, 60_000)

    // two letters can be one in an alphabet, and then "aA" is another word than "aa"
    test.skipIf(engine === 'postgresql' || engine === 'oracle')('capitals count for nothing in every order of letters of which we say so, whatever two signs of a keyboard stand beside each other', async () => {
      const isSqlServer = engine === 'sqlserver'
      const all = (await server.run(isSqlServer ? "select name, '' as letters from sys.fn_helpcollations()" : 'select collation_name as name, character_set_name as letters from information_schema.collations where character_set_name is not null')) as Array<{ name: string; letters: string }>
      const known = all.filter(({ name: order }) => (isSqlServer ? isAnyCaseOnSqlServer(order) : isAnyCaseInMysql(order)))
      expect(known.length).toBeGreaterThan(10)
      const signs = [...'abcdefghijklmnopqrstuvwxyz019@._-'].map((sign) => `select '${sign}' as s`).join(' union all ')
      const wrong: unknown[] = []
      for (const { name: order, letters } of known) {
        const as = (...parts: string[]): string => (isSqlServer ? `(${parts.join(' + ')}) collate ${order}` : `convert(concat(${parts.join(', ')}) using ${letters}) collate ${order}`)
        const other = ['upper(a.s), b.s', 'a.s, upper(b.s)', 'upper(a.s), upper(b.s)'].map((form) => `${as('a.s', 'b.s')} <> ${as(...form.split(', '))}`)
        const said = (await server.run(`select count(*) as n from (${signs}) a cross join (${signs}) b where ${other.join(' or ')}`)) as Array<{ n: number | string }>
        if (Number(said[0]!.n) !== 0) wrong.push([order, said[0]!.n])
      }
      expect(wrong).toEqual([])
    }, 120_000)

    test('comes from the index of its column', async () => {
      const readWhole: unknown[] = []
      // a number that is shown with zeros in front is read from each row: a text with them is no number
      for (const field of own) if (field !== 'filled') {
        const [index, written] = [columnIn(engine, `by_${field}`), write(`${field} = ${quoted(WRITTEN[field]!.right)}`)]
        const way = await wayOf(textOf(written), written.values, index)
        if (!way.includes(index) || /Seq Scan|"type":"(?:ALL|index)"|"options":"FULL|FULL SCAN/i.test(way)) readWhole.push([field, way.slice(0, 400)])
      }
      expect(readWhole).toEqual([])
    }, 60_000)
  })
}
