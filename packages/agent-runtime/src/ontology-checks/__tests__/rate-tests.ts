/**
 * The exchange rate that stands in the row of each invoice (#2215): what one unit of its currency is worth in euros, as SAP keeps it, and how many units one euro is worth, as Business Central does.
 * Each question is asked with the amount and its rate, and the answer is the one that the same question gets of a column with the amounts in euros, on a real server.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { EMPTY_MAP } from '@nexgile/agent-ontology/entry'
import { draftFromDatabase, placeDrafts, storedReader, type StoredEngine } from '@nexgile/agent-ontology/from-sql'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

type Engine = Extract<SqlEngine, 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle'> | 'sap'
type Column = (typeof RATE_COLUMNS)[number]
export const RATE_COLUMNS = ['currency', 'net', 'kurs', 'factor', 'approx', 'whole', 'home', 'to_home', 'euros', 'in_home'] as const
const NUMBERS: Readonly<Record<string, Record<Engine, string>>> = {
  amount: { postgresql: 'numeric(18, 2)', mysql: 'decimal(18, 2)', mariadb: 'decimal(18, 2)', sqlserver: 'decimal(18, 2)', oracle: 'number(18, 2)', sap: 'decimal(18, 2)' },
  rate: { postgresql: 'numeric(9, 5)', mysql: 'decimal(9, 5)', mariadb: 'decimal(9, 5)', sqlserver: 'decimal(9, 5)', oracle: 'number(9, 5)', sap: 'decimal(9, 5)' },
  factor: { postgresql: 'numeric(38, 20)', mysql: 'decimal(38, 20)', mariadb: 'decimal(38, 20)', sqlserver: 'decimal(38, 20)', oracle: 'number(38, 20)', sap: 'decimal(38, 20)' },
  approx: { postgresql: 'double precision', mysql: 'double', mariadb: 'double', sqlserver: 'float', oracle: 'binary_double', sap: 'double' },
  whole: { postgresql: 'int', mysql: 'int', mariadb: 'int', sqlserver: 'int', oracle: 'number(10)', sap: 'integer' },
}
const KIND: Readonly<Record<Column, string>> = { currency: 'text', home: 'text', net: 'amount', euros: 'amount', in_home: 'amount', kurs: 'rate', to_home: 'rate', factor: 'factor', approx: 'approx', whole: 'whole' }
/** `kurs`: euros for one unit. `factor`: units for one euro. `whole`: `kurs` in ten-thousandths. `home`: the currency of the company code, and `to_home` its rate. */
export const RATED: ReadonlyArray<readonly [string | null, string | null, string | null, string | null, string | null, string | null, string, string | null, string | null, string | null]> = [
  // in euros already: 0, nothing, 1 and even another number stand there
  ['EUR', '100.00', '0', '0', '0', '0', 'EUR', '0', '100.00', '100.00'],
  ['EUR', '50.00', null, null, null, null, 'EUR', null, '50.00', '50.00'],
  ['EUR', '20.00', '1', '1', '1', '10000', 'CHF', '0.8', '20.00', '16.00'],
  ['EUR', '7.00', '100', '100', '100', '1000000', 'EUR', '100', '7.00', '7.00'],
  ['USD', '80.00', '0.5', '2', '0.5', '5000', 'EUR', '0.5', '40.00', '40.00'],
  // the other way round
  ['USD', '10.00', '-1.25', '1.25', '-1.25', '-12500', 'CHF', '4', '8.00', '40.00'],
  ['USD', '40.00', '0.5', '-0.5', '0.5', '5000', 'USD', '0', '20.00', '40.00'],
  // nobody knows what these are worth
  ['USD', '30.00', null, null, null, null, 'EUR', null, null, null],
  ['USD', '31.00', '0', '0', '0', '0', 'EUR', '0', null, null],
  ['JPY', '1000.00', '0.008', '125', '0.008', '80', 'EUR', '0.008', '8.00', '8.00'],
  ['JPY', '-250.00', '0.008', '125', '0.008', '80', 'JPY', null, '-2.00', '-250.00'],
  ['GBP', null, '1.25', '0.8', '1.25', '12500', 'EUR', '1.25', null, null],
  // no currency is the own one, when no rate stands there
  [null, '9.00', null, null, null, null, 'EUR', null, '9.00', '9.00'],
  ['', '11.00', '0', '0', '0', '0', 'EUR', '0', '11.00', '11.00'],
  ['', '12.00', '0.5', '2', '0.5', '5000', 'EUR', '0.5', '6.00', '6.00'],
  ['CHF', '1000000.00', '0.96875', '1.03225806451612903226', '0.96875', null, 'EUR', '0.96875', '968750.00', '968750.00'],
]
/** `§`: the amount in euros, worked out or as a column. */
export const RATE_QUESTIONS = [
  'select sum(§) as total, avg(§) as middle, min(§) as least, max(§) as most from rated',
  'select row_no, § as amount from rated order by row_no',
  'select count(*) as n from rated where § > 7.5', 'select count(*) as n from rated where § <= 8', 'select count(*) as n from rated where not (§ > 8)', 'select count(*) as n from rated where § = 40',
  'select row_no from rated where § > bound order by row_no',
  'select currency, sum(§) as total from rated where currency is not null group by currency order by currency',
  'select home, sum(§) as total from rated group by home having sum(§) > 15 order by home',
  'select sum(§) filter (where row_no > 4) as total, sum(case when § > 10 then 1 else 0 end) as large from rated',
  'select sum(§ * 1.19) as gross, sum(2 * (§)) as twice from rated',
  'select row_no, § as amount from rated where § > 0 order by § desc, row_no limit 5',
]
/** How the amount in euros is worked out. Of the whole ten-thousandths one line has none. */
export const IN_EUROS = { kurs: 'net * kurs', turned: 'kurs * net', factor: 'net / factor', approx: 'net * approx', whole: 'net * whole', below: 'net / (1 / kurs)' } as const

export const rateFields = (columnOf: (field: string) => string) => {
  const amount = (name: string, more: object = {}) => ({ type: 'string', format: 'decimal', nullable: true, column: columnOf(name), agents_may: ['show', 'group', 'add_up'], ...more })
  const rate = (name: string, from: string, to: string, more: object = {}) => ({ type: 'string', format: 'decimal', nullable: true, column: columnOf(name), agents_may: ['show'], rate: { from, to }, ...more })
  return {
    row_no: { type: 'integer', column: columnOf('row_no'), agents_may: ['show', 'group', 'join', 'add_up'] }, currency: { type: 'string', column: columnOf('currency'), agents_may: ['show', 'group'] }, home: { type: 'string', column: columnOf('home'), agents_may: ['show', 'group'] },
    net: amount('net', { currency_field: 'currency' }), euros: amount('euros', { currency: 'EUR' }), in_home: amount('in_home', { currency_field: 'home' }), bound: amount('bound', { currency: 'EUR' }),
    kurs: rate('kurs', 'currency', 'EUR'), factor: rate('factor', 'EUR', 'currency'), approx: rate('approx', 'currency', 'EUR'), whole: rate('whole', 'currency', 'EUR', { kept_in: 'ten_thousandths' }), to_home: rate('to_home', 'currency', 'home'),
  }
}
/** A number of 64 bits is the amount up to its last digits, and a third of a cent is written down in other ways. */
export const nearly = (rows: unknown[][]): unknown[][] => rows.map((row) => row.map((cell) => (typeof cell === 'string' && /^-?\d+\.\d+$/.test(cell) ? String(Number(Number(cell).toFixed(2))) : cell)))

export function rateTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const column = (field: string): string => columnIn(engine as SqlEngine, field)
  const name = column('rated')
  const objects = { rated: { title: 'Rated', table: `x.${name}`, key: ['row_no'], fields: rateFields(column), questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }
  const askable = askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['rated'], () => true)
  let server: MeaningsServer
  let opened: OpenedDatabase
  let table: QuestionTable['table']

  beforeAll(async () => {
    server = await start()
    const place = `${sql.quoted(server.schema)}.${sql.quoted(name)}`
    const letters = engine === 'oracle' ? 'varchar2(5)' : 'varchar(5)'
    await server.run(`create table ${place} (${[`${sql.quoted(column('row_no'))} int not null primary key`, `${sql.quoted(column('bound'))} ${NUMBERS.amount![engine]}`, ...RATE_COLUMNS.map((one) => `${sql.quoted(column(one))} ${KIND[one] === 'text' ? letters : NUMBERS[KIND[one]]![engine]}`)].join(', ')})`)
    for (const [at, row] of RATED.entries()) await server.run(`insert into ${place} values (${[String(at), '9.50', ...row.map((value, index) => (value === null ? 'null' : KIND[RATE_COLUMNS[index]!] === 'text' ? `'${value}'` : value))].join(', ')})`)
    // as a system for invoices has it: 0 beside its own currency in one column, and 1 in the other
    const booked = `${sql.quoted(server.schema)}.${sql.quoted(column('invoices'))}`
    const TYPES = { netto: NUMBERS.amount![engine], netto_eur: NUMBERS.amount![engine], waers: letters, kursf: NUMBERS.rate![engine], fx_rate: NUMBERS.approx![engine] }
    await server.run(`create table ${booked} (${[`${sql.quoted(column('row_no'))} int not null primary key`, ...Object.entries(TYPES).map(([one, type]) => `${sql.quoted(column(one))} ${type}`)].join(', ')})`)
    for (let at = 0; at < 60; at++) {
      const [coin, kurs, units] = at % 2 === 0 ? ['EUR', 0, 1] as const : at % 6 === 1 ? ['JPY', 0.0061, 163.93] as const : ['USD', 0.855, 1.17] as const
      await server.run(`insert into ${booked} values (${[at, `${100 * at + 50}.00`, ((100 * at + 50) * (kurs || 1)).toFixed(2), `'${coin}'`, kurs, units].join(', ')})`)
    }
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const found = await opened.reader.describe([{ schema: server.schema, name }])
    expect(found.notRead).toEqual([])
    table = found.tables[0]!
  }, 300_000)
  afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

  const ask = async (question: string, seen: QuestionTable['seen'] = null): Promise<unknown[][]> => {
    const found = checkQuestion(question, askable, { today: '2027-01-01', limit: 1000 })
    if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
    const of = found.question
    const asked: WrittenQuestion = writeQuestion(sql, of, new Map(of.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen }])), { today: '2027-01-01', person: { id: 'p', email: 'p@acme.test' } })
    const text = asked.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join('')
    const rows = await opened.connection.query(text, asked.values)
    return rows.map((row) => asked.read(asked.names.map((one) => { const cell = row[one] ?? row[one.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) })) as unknown[])
  }

  describe(`an exchange rate in each row, on ${engine}`, () => {
    test('a draft finds it in the rows, whichever way round it is, and asks with an example of them', async () => {
      const described = await opened.reader.describe([{ schema: server.schema, name: column('invoices') }])
      // the reader of Studio, and the one of a connection whose tables are known already
      const readers = [...(engine === 'sap' ? [] : [opened.reader]), ...(['postgresql', 'sqlserver', 'sap'].includes(engine) ? [storedReader(opened.connection, { name: 'made-up', engine: engine as StoredEngine, tables: described.tables })] : [])]
      for (const reader of readers) {
        const drafts = await draftFromDatabase({ reader, tables: [{ schema: server.schema, name: column('invoices') }] })
        const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2027-01-01T00:00:00Z', { ask: 'c' })
        const [entry] = map.entries
        const fields = entry!.content.fields as Record<string, { rate?: unknown; agents_may?: unknown; currency?: string; currency_field?: string }>
        expect(Object.fromEntries(Object.entries(fields).flatMap(([one, { rate: said, agents_may: may }]) => (said === undefined ? [] : [[one, [said, may]]])))).toEqual({
          [column('kursf')]: [{ from: column('waers'), to: 'EUR' }, ['show']], [column('fx_rate')]: [{ from: 'EUR', to: column('waers') }, ['show']],
        })
        expect([fields[column('netto')]!.currency_field, fields[column('netto_eur')]!.currency]).toEqual([column('waers'), 'EUR'])
        const [point, ...others] = (entry!.open ?? []).filter(({ code }) => code === 'rate')
        expect(others).toEqual([])
        expect(point!.text).toBe(`Are 1,000 USD with the rate 0.855 in "${column('kursf')}" worth 855 EUR? Are 1,000 USD with the rate 1.17 in "${column('fx_rate')}" worth 854.7 EUR?`)
        expect((point as { reason?: string }).reason).toStartWith(`In 30 of 30 rows that were looked at, "${column('netto_eur')}" is what comes out. In 30 of 30 rows`)
      }
      expect(readers.length).toBeGreaterThan(0)
    }, 60_000)

    test.each(Object.keys(IN_EUROS) as Array<keyof typeof IN_EUROS>)('%s: each question has the answer of the amounts in euros', async (way) => {
      for (const question of RATE_QUESTIONS) {
        // one line has no rate in ten-thousandths
        const only = way === 'whole' ? question.replace(/ from rated( where)?/, (_, where) => ` from rated where row_no < 15${where ? ' and' : ''}`) : question
        expect([only, way, nearly(await ask(only.replaceAll('§', IN_EUROS[way])))]).toEqual([only, way, nearly(await ask(only.replaceAll('§', 'euros')))])
      }
    }, 120_000)

    test('into the currency of each company code', async () => {
      for (const question of ['select home, sum(§) as total from rated group by home order by home', "select sum(§) as total from rated where home = 'CHF'", 'select row_no, § as amount from rated order by row_no']) {
        expect([question, nearly(await ask(question.replaceAll('§', 'net * to_home')))]).toEqual([question, nearly(await ask(question.replaceAll('§', 'in_home')))])
      }
    }, 60_000)

    test('alone it is what stands there, and the average of one currency is one of its real rates', async () => {
      expect((await ask('select row_no, kurs from rated where row_no < 3 order by row_no')).map((row) => String(row[1]))).toEqual(['0', 'null', '1'])
      expect(await ask('select count(*) as n from rated where kurs = 0')).toEqual([['3']])
      expect(nearly(await ask("select avg(kurs) as middle, max(kurs) as most from rated where currency = 'JPY'"))).toEqual(nearly([['0.008', '0.008']]))
      expect(nearly(await ask("select avg(kurs) as middle from rated where currency = 'EUR'"))).toEqual([['1']])
    }, 60_000)

    test('a condition of the rows that somebody may see takes it too', async () => {
      const seen = askableOf({ objects: { rated: { ...objects.rated, questions: { ...objects.rated.questions, rows: [{ who: 'role:few', where: 'net * kurs > 39' }] } } }, links: {}, numbers: {}, examples: {} } as never, ['rated'], () => true, ['few']).tables[0]!.seen!.where
      expect(nearly(await ask('select count(*) as n, min(euros) as least from rated', seen))).toEqual([['4', '40']])
    }, 60_000)
  })
}
