/**
 * Numbers that a system does not keep in full (#2215): whole cents, thousands, 万, and the smallest coin of the currency of each row. Each question is asked of each of these columns, and the answer is
 * the one that the same question gets of a column with the amounts themselves, on a real server.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { askableOf, type CheckedQuestion, checkQuestion, mayStandForNothing } from '@nexgile/agent-spec/asked'
import type { KeptIn } from '@nexgile/agent-spec/schema'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

/** SAP stands for the systems that are no database, whose answers DuckDB works out. */
type Engine = Extract<SqlEngine, 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle'> | 'sap'
type Way = 'whole' | 'large' | 'amount' | 'double' | 'thousands' | 'man' | 'micros' | 'coins'
const TODAY = '2027-01-01'

const TYPES: Record<Engine, Record<Way | 'real', string>> = {
  postgresql: { real: 'numeric(18, 3)', whole: 'int', large: 'bigint', amount: 'numeric(20, 0)', double: 'double precision', thousands: 'numeric(20, 6)', man: 'numeric', micros: 'bigint', coins: 'bigint' },
  mysql: { real: 'decimal(18, 3)', whole: 'int', large: 'bigint', amount: 'decimal(20, 0)', double: 'double', thousands: 'decimal(20, 6)', man: 'decimal(20, 7)', micros: 'bigint', coins: 'bigint' },
  mariadb: { real: 'decimal(18, 3)', whole: 'int', large: 'bigint', amount: 'decimal(20, 0)', double: 'double', thousands: 'decimal(20, 6)', man: 'decimal(20, 7)', micros: 'bigint', coins: 'bigint' },
  sqlserver: { real: 'decimal(18, 3)', whole: 'int', large: 'bigint', amount: 'decimal(20, 0)', double: 'float', thousands: 'decimal(20, 6)', man: 'decimal(20, 7)', micros: 'bigint', coins: 'bigint' },
  oracle: { real: 'number(18, 3)', whole: 'number(10)', large: 'number(19)', amount: 'number', double: 'binary_double', thousands: 'number(20, 6)', man: 'number', micros: 'number(19)', coins: 'number(19)' },
  sap: { real: 'decimal(18, 3)', whole: 'integer', large: 'bigint', amount: 'decimal(20, 0)', double: 'double', thousands: 'decimal(20, 6)', man: 'decimal(20, 7)', micros: 'bigint', coins: 'bigint' },
}
/** How the map says it, and by how many places the source has moved the point. */
const KEPT: Record<Exclude<Way, 'coins'>, readonly [KeptIn, number]> = {
  whole: ['hundredths', 2], large: ['hundredths', 2], amount: ['hundredths', 2], double: ['hundredths', 2], thousands: ['thousands', -3], man: ['ten_thousands', -4], micros: ['millionths', 6],
}
export const PLACES: Readonly<Record<string, number>> = { EUR: 2, JPY: 0, KWD: 3, eur: 2 }
/** The amounts that the rows mean, and the currency of each. */
export const AMOUNTS: ReadonlyArray<readonly [string | null, string]> = [
  ['0.01', 'EUR'], ['47.11', 'EUR'], ['100.00', 'EUR'], ['100.01', 'EUR'], ['99.99', 'EUR'], ['-35.70', 'EUR'], ['0.00', 'EUR'], [null, 'EUR'], ['12500.00', 'EUR'], ['1999999.99', 'EUR'], ['0.10', 'EUR'], ['8.05', 'eur'], ['300.00', 'eur'],
  ['900.00', 'JPY'], ['120000.00', 'JPY'], ['47.00', 'JPY'], [null, 'JPY'], ['-5.00', 'JPY'], ['2.50', 'KWD'], ['100.00', 'KWD'], ['0.37', 'KWD'], ['100.00', 'EUR'], ['12.34', 'EUR'],
]
/** `§` is `47.11` with the point moved by so many places. */
export function movedBy(amount: string, places: number): string {
  const value = BigInt(amount.replace('.', '')) * 10n ** BigInt(Math.max(places - 2, 0) + 8)
  const size = 2 + Math.max(places - 2, 0) + 8 - places
  const digits = (value < 0n ? -value : value).toString().padStart(size + 1, '0')
  const [front, back] = [digits.slice(0, digits.length - size), digits.slice(digits.length - size).replace(/0+$/, '')]
  return `${value < 0n ? '-' : ''}${front}${back === '' ? '' : `.${back}`}`
}

/** `§` stands for the column. */
export const AMOUNT_QUESTIONS = [
  'select sum(§) as total, avg(§) as middle, min(§) as least, max(§) as most, count(§) as n, count(distinct §) as different from kept',
  'select count(*) as n from kept where § > 100',
  'select count(*) as n from kept where § >= 100',
  'select count(*) as n from kept where 100 < §',
  'select count(*) as n from kept where § between 47.11 and 100',
  'select count(*) as n from kept where § = 47.11',
  'select count(*) as n from kept where § <> 47.11',
  'select count(*) as n from kept where § in (100, 0.01, 12500)',
  'select count(*) as n from kept where § < -5',
  'select count(*) as n from kept where § > -35.7 and § < 0',
  'select count(*) as n from kept where not (§ > 99.995)',
  'select count(*) as n from kept where § = 0',
  'select count(*) as n from kept where § is null',
  'select count(*) as n from kept where § * 2 > 200',
  'select count(*) as n from kept where § > bound',
  'select count(*) as n from kept where bound >= § + 1',
  'select row_no, § from kept order by § desc, row_no limit 7',
  'select row_no, § from kept where § is not null order by §, row_no limit 7',
  'select §, count(*) as n from kept group by § order by § limit 50',
  'select currency, sum(§) as total, max(§) as most from kept group by currency order by currency',
  'select row_no, § * 1.19 as gross from kept where § > 40 order by row_no',
  'select sum(case when § > 100 then 1 else 0 end) as large, sum(§) filter (where § > 100) as total from kept',
  'select currency, sum(§) as total from kept group by currency having sum(§) > 1000 order by currency',
  "select count(*) as n, sum(§) as total from kept where currency = 'JPY'",
  "select row_no, § from kept where currency = 'JPY' and § > 100 order by § desc, row_no",
]
/** The same where each row has its own currency, and `¤` stands for one of them. */
export const COIN_QUESTIONS = [
  "select sum(§) as total, avg(§) as middle, min(§) as least, max(§) as most, count(distinct §) as different from kept where currency = '¤'",
  "select count(*) as n from kept where currency = '¤' and § > 100", "select count(*) as n from kept where currency = '¤' and § between 2.5 and 100", "select count(*) as n from kept where currency = '¤' and not (§ >= 47)",
  "select row_no, § from kept where currency = '¤' order by § desc, row_no limit 3", "select row_no, §, currency from kept order by row_no", "select currency, sum(§) as total, max(§) as most from kept group by currency order by currency",
  "select count(*) as n from kept where currency = '¤' and § is null",
]

export function keptInTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const ways = Object.keys(KEPT) as Exclude<Way, 'coins'>[]
  const column = (field: string): string => columnIn(engine as SqlEngine, field)
  const name = column('kept')
  const amount = (more: object = {}) => ({ type: 'string', format: 'decimal', nullable: true, agents_may: ['show', 'group', 'add_up'], ...more })
  const fields = {
    row_no: { type: 'integer', column: column('row_no'), agents_may: ['show', 'group', 'join'] }, currency: { type: 'string', column: column('currency'), agents_may: ['show', 'group'] },
    bound: amount({ column: column('bound') }), real: amount({ column: column('real') }), paid: amount({ column: column('real'), currency_field: 'currency' }),
    ...Object.fromEntries(ways.map((way) => [way, amount({ column: column(`k_${way}`), kept_in: KEPT[way][0] })])),
    coins: amount({ column: column('k_coins'), kept_in: 'minor_units', currency_field: 'currency' }),
  }
  const objects = { kept: { title: 'Kept', table: `x.${name}`, key: ['row_no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }
  const askable = askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['kept'], () => true)
  let server: MeaningsServer
  let opened: OpenedDatabase
  let table: QuestionTable['table']

  beforeAll(async () => {
    server = await start()
    const place = `${sql.quoted(server.schema)}.${sql.quoted(name)}`
    const types = TYPES[engine]
    const letters = engine === 'oracle' ? 'varchar2(5)' : 'varchar(5)'
    const own = [`${sql.quoted(column('row_no'))} int not null primary key`, `${sql.quoted(column('currency'))} ${letters}`, `${sql.quoted(column('bound'))} ${types.real}`, `${sql.quoted(column('real'))} ${types.real}`, ...[...ways, 'coins' as const].map((way) => `${sql.quoted(column(`k_${way}`))} ${types[way]}`)]
    await server.run(`create table ${place} (${own.join(', ')})`)
    for (const [at, [of, currency]] of AMOUNTS.entries()) {
      await server.run(`insert into ${place} values (${[String(at), `'${currency}'`, '99.99', of ?? 'null', ...ways.map((way) => (of === null ? 'null' : movedBy(of, KEPT[way][1]))), of === null ? 'null' : movedBy(of, PLACES[currency]!)].join(', ')})`)
    }
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const found = await opened.reader.describe([{ schema: server.schema, name }])
    expect(found.notRead).toEqual([])
    table = found.tables[0]!
  }, 300_000)
  afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

  const checked = (question: string): CheckedQuestion => {
    const found = checkQuestion(question, askable, { today: TODAY, limit: 1000 })
    if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
    return found.question
  }
  /** `isPlain`: false for the first rows in the order of an index, which a database gives without a look at the others. */
  const ask = async (question: string | CheckedQuestion, { isPlain = true, seen = null }: { isPlain?: boolean; seen?: QuestionTable['seen'] } = {}): Promise<{ rows: unknown[][]; text: string; early: unknown }> => {
    const of = typeof question === 'string' ? checked(question) : question
    const asked: WrittenQuestion = writeQuestion(sql, of, new Map(of.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen }])), { today: TODAY, person: { id: 'p', email: null } }, { isPlain })
    const text = asked.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join('')
    const rows = await opened.connection.query(text, asked.values)
    return { rows: rows.map((row) => asked.read(asked.names.map((one) => { const cell = row[one] ?? row[one.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) }))), text, early: asked.early }
  }
  /** A number of 64 bits is the amount up to its last digits. */
  const near = (rows: unknown[][]): unknown[][] => rows.map((row) => row.map((cell) => (typeof cell === 'string' && /^-?\d+\.\d{9,}$/.test(cell) ? String(Number(Number(cell).toFixed(8))) : cell)))

  describe(`numbers that are not kept in full, on ${engine}`, () => {
    test.each(ways)('%s: each question has the answer of the amounts themselves', async (way) => {
      const before = (question: string): string => question.replaceAll('§', way)
      for (const question of AMOUNT_QUESTIONS) {
        for (const isPlain of [true, false]) {
          const [kept, real] = [await ask(before(question), { isPlain }), await ask(question.replaceAll('§', 'real'), { isPlain })]
          expect([question, isPlain, near(kept.rows)]).toEqual([question, isPlain, near(real.rows)])
        }
      }
    }, 120_000)

    test('the smallest coin of each currency: a cent, a whole yen, and a thousandth of a dinar', async () => {
      for (const question of COIN_QUESTIONS.flatMap((one) => (one.includes('¤') ? ['EUR', 'JPY', 'KWD', 'eur'].map((currency) => one.replaceAll('¤', currency)) : [one]))) {
        for (const isPlain of [true, false]) {
          const [kept, real] = [await ask(question.replaceAll('§', 'coins'), { isPlain }), await ask(question.replaceAll('§', 'paid'), { isPlain })]
          expect([question, isPlain, near(kept.rows)]).toEqual([question, isPlain, near(real.rows)])
        }
      }
      expect((await ask("select sum(coins) as total from kept where currency = 'KWD'")).rows).toEqual([['102.87']])
    }, 60_000)

    test('two of them beside each other, and a condition of the rows that somebody may see', async () => {
      // a number of 64 bits is only near to an amount, in a system that makes fixed digits of it
      const isReal = (way: string): string => (way === 'double' ? 'double > real - 0.00001 and double < real + 0.00001' : `${way} = real and ${way === 'whole' ? 'amount' : 'whole'} <= ${way} and thousands * 10 >= ${way === 'thousands' ? 'man' : way} * 10`)
      for (const way of ways) expect([way, (await ask(`select count(*) as n from kept where ${isReal(way)}`)).rows]).toEqual([way, [[String(AMOUNTS.filter(([of]) => of !== null).length)]]])
      const at = { from: 0, to: 0 }
      const seen = { where: { kind: 'compare', op: '>', left: { kind: 'reference', reference: { root: 'row', path: ['whole'] }, ...at }, right: { kind: 'literal', type: 'whole', value: '1000', ...at }, ...at } } as unknown as { where: NonNullable<QuestionTable['seen']> }
      expect((await ask('select count(*) as n, min(whole) as least from kept', { seen: seen.where })).rows).toEqual([['3', '12500']])
    }, 60_000)

    test('the column stays as it is beside a number of the question, so that its index is used', async () => {
      const own = `t0.${sql.quoted(column('k_whole'))}`
      expect((await ask('select count(*) as n from kept where whole > 100.5')).text).toContain(`${own} > 10050`)
      expect((await ask('select count(*) as n from kept where thousands >= 12500')).text).toContain(`t0.${sql.quoted(column('k_thousands'))} >= 12.5`)
      expect((await ask('select count(*) as n from kept where whole < -0.5')).text).toContain(`${own} < (-50)`)
    })

    test('999999 that only fills an empty field is looked for as somebody has typed it, in cents', async () => {
      const question = 'select avg(whole) as middle from kept'
      const [fills] = mayStandForNothing(question, checked(question), askable)
      const { text, rows } = await ask(fills!.asks)
      for (const value of ['999999', '(-1)']) expect(text).toContain(`t0.${sql.quoted(column('k_whole'))} = ${value}`)
      // the least and the largest of the others, in full: one of them is below 0, so nothing is said
      expect([rows[0]!.slice(-2), fills!.note(rows as string[][])]).toEqual([['-35.7', '1999999.99'], null])
    })
  })
}
