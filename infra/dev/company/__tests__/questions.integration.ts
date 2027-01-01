/**
 * The known answers of Lumina Lamps are right (PRV-1, #2476): each is worked out in two ways by two programs, and can be found in the systems with the right map.
 * Whoever steps into a trap gets another number.
 *
 * It needs a PostgreSQL of this machine in TEST_DATABASE_URL (docs/cloud/database.md).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { checkMap, postgresRows } from '../../../../packages/agent-ontology/src/checks/index.ts'
import type { MapEntry } from '../../../../packages/agent-ontology/src/entry/index.ts'
import { postgresReader } from '../../../../packages/agent-ontology/src/from-sql/index.ts'
import { askSeveral } from '../../../../packages/data-across/src/check/index.ts'
import { ALSO_RIGHT, ANSWERS, STANDS_IN } from '../answers.ts'
import { PEOPLE as ALL_PEOPLE, PERSON_SETTING } from '../crm.ts'
import { type Installed, installInPostgres, removeFromPostgres, SCHEMAS, SOURCES, SYSTEMS, TRUTH } from '../install.ts'
import { LAST_DAY } from '../numbers.ts'
import { alsoRight, answersOf, ASKERS, askSql, isSame, needsNumbers, readQuestions, readTraps, standsIn } from '../questions.ts'
import { entriesOf, knownAnswers, written } from '../right-map.ts'
import { makeCompany } from '../truth.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
const database = `lumina_${randomBytes(4).toString('hex')}`
const company = makeCompany()
const questions = readQuestions()
let client: pg.Client
let url: string
let made: Installed

beforeAll(async () => {
  made = await installInPostgres({ adminUrl, database, company, withTruth: true })
  url = made.url
  client = new pg.Client({ connectionString: url })
  await client.connect()
}, 60_000)
afterAll(async () => { await client?.end(); await removeFromPostgres(adminUrl, database) }, 30_000)

const query = (text: string) => client.query(text)

test('each question has its two ways, and no way is there without a question', () => {
  expect(questions.map(({ id }) => id).sort()).toEqual(Object.keys(ANSWERS).sort())
  expect(questions.flatMap(({ id, also }) => (also ? [id] : [])).sort()).toEqual(Object.keys(ALSO_RIGHT).sort())
  expect(questions.flatMap(({ id, instead }) => (instead ? [id] : [])).sort()).toEqual(Object.keys(STANDS_IN).sort())
})

/** Each person with a connection of their own, so that they are asked at the same time. */
const PEOPLE = [...ASKERS, 'viewer@acme.test']
test('each answer is the same in both ways, and the same out of the systems, for each person and with and without those who were found by name', async () => {
  const differ: string[] = []
  let [asked, stoodIn] = [0, 0]
  await Promise.all(PEOPLE.flatMap((person) => (['all', 'number'] as const).map(async (match) => {
    const own = new pg.Client({ connectionString: url })
    await own.connect()
    try {
      const right = answersOf(company, questions, person, match)
      for (const question of questions) {
        const answer = right.get(question.id)!
        if ('refused' in answer && question.instead) {
          for (const schema of [TRUTH, SOURCES]) {
            const [mine] = standsIn(company, question, person, [match])
            const other = await askSql((text) => own.query(text), question, { schema, statement: question.instead, person, match })
            if (!isSame(other, mine!)) differ.push(`${question.id}, out of another source (${person}, ${match}, ${schema}): ${JSON.stringify(mine)} is not ${JSON.stringify(other)}`)
            stoodIn++
          }
        }
        // the numbers of Support and of Salesforce are all that the second way changes
        if (!('rows' in answer) || (match === 'number' && !needsNumbers(question))) continue
        for (const schema of [TRUTH, SOURCES]) {
          const found = await askSql((text) => own.query(text), question, { schema, person, match })
          asked++
          for (const also of question.also ? alsoRight(company, question, person, [match]) : []) {
            const other = await askSql((text) => own.query(text), question, { schema, statement: question.also!, person, match })
            if (!isSame(other, also)) differ.push(`${question.id}, right too (${person}, ${match}, ${schema}): ${JSON.stringify(also)} is not ${JSON.stringify(other)}`)
          }
          if (!isSame(found, answer.rows)) differ.push(`${question.id} (${person}, ${match}, ${schema}): ${JSON.stringify(answer.rows)} is not ${JSON.stringify(found)}`)
        }
      }
    } finally { await own.end() }
  })))
  expect(differ).toEqual([])
  expect(asked).toBeGreaterThan(800)
  expect(stoodIn).toBe(8)
}, 120_000)

test('an account of whom the database decides sees the rows of the person it asks for, and without a person none at all', async () => {
  const own = new pg.Client({ connectionString: made.personUrl })
  await own.connect()
  try {
    const counts = async (person: string | null) => {
      await own.query(`select set_config('${PERSON_SETTING}', $1, false)`, [person ?? ''])
      const { rows: [row] } = await own.query(`select (select count(*) from crm.accounts)::int accounts, (select count(*) from crm.contracts)::int contracts, (select count(*) from dbo."KNA1")::int customers, (select count(*) from dbo."VBAK")::int orders, (select count(*) from dbo."VBAP")::int lines`)
      return row as Record<'accounts' | 'contracts' | 'customers' | 'orders' | 'lines', number>
    }
    const nothing = { accounts: 0, contracts: 0, customers: 0, orders: 0, lines: 0 }
    // a connection that never said for whom it asks has no such setting at all
    expect((await own.query('select count(*)::int as n from crm.accounts')).rows).toEqual([{ n: 0 }])
    for (const person of [null, 'nobody@acme.test', 'viewer@acme.test']) expect(await counts(person)).toEqual(nothing)
    for (const { mail, regions, mayNotAsk } of ALL_PEOPLE.filter((one) => one.regions.length > 0)) {
      const orders = company.orders.customer.reduce((sum, customer) => sum + (regions.includes(company.customers[customer]!.town.region) ? 1 : 0), 0)
      const seen = await counts(mail)
      // who may not ask a system is a stranger to it
      const [inCrm, inErp] = [!mayNotAsk.includes('crm'), !mayNotAsk.includes('erp')]
      expect({ mail, orders: seen.orders, accounts: seen.accounts > 0, contracts: seen.contracts > 0, customers: seen.customers > 0, lines: seen.lines > 0 }).toEqual({ mail, orders: inErp ? orders : 0, accounts: inCrm, contracts: inCrm, customers: inErp, lines: inErp })
    }
  } finally { await own.end() }
}, 30_000)

test('the account for reading changes nothing, and the one that a connection has to refuse can change rows', async () => {
  const change = async (address: string, statement: string): Promise<number | string> => {
    const own = new pg.Client({ connectionString: address })
    await own.connect()
    try { await own.query('begin'); return (await own.query(statement)).rowCount ?? 0 } catch (error) { return (error as { code?: string }).code ?? 'other' } finally { await own.query('rollback'); await own.end() }
  }
  for (const table of ['crm.accounts', 'crm.calls', 'dbo."VBAK"', 'dbo."MARA"', 'support.clients', '"LOGISTICS"."SHIPMENTS"']) {
    const statement = `delete from ${table} where ctid = (select min(ctid) from ${table})`
    for (const address of [made.readerUrl, made.personUrl]) expect({ table, answer: await change(address, statement) }).toEqual({ table, answer: '42501' })
  }
  expect(await change(made.writerUrl, 'update crm.calls set topic = topic where id = (select min(id) from crm.calls)')).toBe(1)
  expect(await change(made.writerUrl, 'update dbo."VBAK" set "ERDAT" = "ERDAT" where "VBELN" = (select min("VBELN") from dbo."VBAK")')).toBe(1)
}, 30_000)

test('each trap is in the systems', async () => {
  const missing: string[] = []
  for (const { name, shows } of readTraps()) if (shows !== null && !(Number(Object.values((await query(shows)).rows[0] ?? {})[0]) >= (name === 'outside_time' ? 0 : 1))) missing.push(name)
  expect(missing).toEqual([])
}, 60_000)

test('whoever steps into a trap gets another number', async () => {
  const right = answersOf(company, questions)
  const same: string[] = []
  for (const question of questions) {
    const answer = right.get(question.id)!
    if (!('rows' in answer)) throw new Error('The owner may ask everything')
    const everyRight = [answer.rows, ...alsoRight(company, question)]
    for (const [trap, statement] of Object.entries(question.wrong)) {
      const found = await askSql(query, question, { schema: SOURCES, statement })
      if (everyRight.some((rows) => isSame(found, rows))) same.push(`${question.id}: ${trap}`)
    }
  }
  expect(same).toEqual([])
}, 60_000)

/** What the product says itself about the right map, when it looks at the systems (docs/agents/map-checks.md). */
test('the checks of the product have nothing against the right map, also where a number is made of several systems', async () => {
  const pool = new pg.Pool({ connectionString: url, max: 6 })
  try {
    const answers = knownAnswers(company)
    const entries = (['things', 'objects', 'links', 'numbers'] as const).flatMap((kind) => [...entriesOf(kind)].map(([id, content]): MapEntry => {
      // all five systems lie in one database here, each in a schema of its own, and the answers are the ones of the small company
      if (kind === 'objects' && !content.table.includes('.')) content.table = `${SCHEMAS[content.questions.connection as 'support']}.${content.table}`
      if (kind === 'numbers' && content.known) content.known.is = written(answers.get(id)!)
      return { kind: kind.slice(0, -1) as MapEntry['kind'], content: content as MapEntry['content'], state: 'approved', writtenBy: { kind: 'person', id: 'person:somebody', roles: [] }, writtenAt: '2027-01-01T00:00:00Z' }
    }))
    const connection = { query: async (text: string, values: readonly (string | number)[]) => (await pool.query(text, [...values])).rows as Array<Record<string, unknown>> }
    const databases = new Map(SYSTEMS.map((system) => [system as string, { reader: postgresReader(connection, system), rows: postgresRows(connection) }]))
    const looks = await checkMap({ map: { entries, removed: [] }, databases, today: LAST_DAY, several: askSeveral })
    expect(looks.size).toBe(entries.length)
    const said = (outcome: string) => [...looks].flatMap(([key, { results }]) => results.filter((one) => one.outcome === outcome).map(({ name }) => `${key}: ${name}`)).sort()
    // every known answer comes out of the systems: since the minutes between two times can be counted, the formulas can say all of them
    expect(said('failed')).toEqual([])
    expect(said('not_run')).toEqual([])
    const passed = said('passed')
    for (const [id, { known }] of entriesOf('numbers')) { expect(passed).toContain(`number/${id}: formula`); if (known) expect(passed).toContain(`number/${id}: known answer`) }
    // and what is added up over several sources is the sum of its groups
    expect(passed.filter((one) => one.endsWith(': second way')).map((one) => one.slice('number/'.length, -': second way'.length))).toEqual(expect.arrayContaining(['margin', 'orders', 'pieces-sold', 'target-reached', 'turnover']))
  } finally { await pool.end() }
}, 60_000)
