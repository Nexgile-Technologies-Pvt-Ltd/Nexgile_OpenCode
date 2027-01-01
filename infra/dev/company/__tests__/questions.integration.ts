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
import { ANSWERS } from '../answers.ts'
import { installInPostgres, removeFromPostgres, SCHEMAS, SOURCES, SYSTEMS, TRUTH } from '../install.ts'
import { LAST_DAY } from '../numbers.ts'
import { answersOf, ASKERS, askSql, isSame, needsNumbers, readQuestions, readTraps } from '../questions.ts'
import { entriesOf, knownAnswers, readKnown, written } from '../right-map.ts'
import { makeCompany } from '../truth.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
const database = `lumina_${randomBytes(4).toString('hex')}`
const company = makeCompany()
const questions = readQuestions()
let client: pg.Client
let url: string

beforeAll(async () => {
  ;({ url } = await installInPostgres({ adminUrl, database, company, withTruth: true }))
  client = new pg.Client({ connectionString: url })
  await client.connect()
}, 60_000)
afterAll(async () => { await client?.end(); await removeFromPostgres(adminUrl, database) }, 30_000)

const query = (text: string) => client.query(text)

test('each question has its two ways, and no way is there without a question', () => {
  expect(questions.map(({ id }) => id).sort()).toEqual(Object.keys(ANSWERS).sort())
})

/** Each person with a connection of their own, so that they are asked at the same time. */
const PEOPLE = [...ASKERS, 'viewer@acme.test']
test('each answer is the same in both ways, and the same out of the systems, for each person and with and without those who were found by name', async () => {
  const differ: string[] = []
  let asked = 0
  await Promise.all(PEOPLE.flatMap((person) => (['all', 'number'] as const).map(async (match) => {
    const own = new pg.Client({ connectionString: url })
    await own.connect()
    try {
      const right = answersOf(company, questions, person, match)
      for (const question of questions) {
        const answer = right.get(question.id)!
        // the numbers of Support and of Salesforce are all that the second way changes
        if (!('rows' in answer) || (match === 'number' && !needsNumbers(question))) continue
        for (const schema of [TRUTH, SOURCES]) {
          const found = await askSql((text) => own.query(text), question, { schema, person, match })
          asked++
          if (!isSame(found, answer.rows)) differ.push(`${question.id} (${person}, ${match}, ${schema}): ${JSON.stringify(answer.rows)} is not ${JSON.stringify(found)}`)
        }
      }
    } finally { await own.end() }
  })))
  expect(differ).toEqual([])
  expect(asked).toBeGreaterThan(800)
}, 120_000)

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
    for (const [trap, statement] of Object.entries(question.wrong)) if (isSame(await askSql(query, question, { schema: SOURCES, statement }), answer.rows)) same.push(`${question.id}: ${trap}`)
  }
  expect(same).toEqual([])
}, 60_000)

/** What the product says itself about the right map, when it looks at the systems (docs/agents/map-checks.md). It looks at one source at a time. */
test('the checks of the product have nothing against the right map, and find the numbers whose formula is not enough', async () => {
  const pool = new pg.Pool({ connectionString: url, max: 6 })
  try {
    const answers = knownAnswers(company)
    const entries = (['objects', 'links', 'numbers'] as const).flatMap((kind) => [...entriesOf(kind)].map(([id, content]): MapEntry => {
      // all five systems lie in one database here, each in a schema of its own, and the answers are the ones of the small company
      if (kind === 'objects' && !content.table.includes('.')) content.table = `${SCHEMAS[content.questions.connection as 'support']}.${content.table}`
      if (kind === 'numbers' && content.known) content.known.is = written(answers.get(id)!)
      return { kind: kind.slice(0, -1) as MapEntry['kind'], content: content as MapEntry['content'], state: 'approved', writtenBy: { kind: 'person', id: 'person:somebody' }, writtenAt: '2027-01-01T00:00:00Z' }
    }))
    const connection = { query: async (text: string, values: readonly (string | number)[]) => (await pool.query(text, [...values])).rows as Array<Record<string, unknown>> }
    const databases = new Map(SYSTEMS.map((system) => [system as string, { reader: postgresReader(connection, system), rows: postgresRows(connection) }]))
    const looks = await checkMap({ map: { entries, removed: [] }, databases, today: LAST_DAY })
    expect(looks.size).toBe(entries.length)
    const said = (outcome: string) => [...looks].flatMap(([key, { results }]) => results.filter((one) => one.outcome === outcome).map(({ name }) => `${key}: ${name}`)).sort()
    const needs = new Map(readKnown().map(({ number, needs: all }) => [`number/${number}`, all ?? []]))
    // over the rows of one table, these two are only wrong because they count the orders of our test accounts
    expect(said('failed')).toEqual(['number/days-to-pay: known answer', 'number/paid-late: known answer'])
    for (const key of ['number/days-to-pay', 'number/paid-late']) expect(needs.get(key)).toEqual(['tests'])
    const across = (key: string): boolean => { const { content } = entries.find(({ kind, content: { id } }) => `${kind}/${id}` === key)!; return [content, content.from, content.to].some((one) => (one as { thing?: string } | undefined)?.thing !== undefined) }
    expect(said('not_run').map((one) => one.split(':')[0]!).filter((key) => !across(key))).toEqual([])
  } finally { await pool.end() }
}, 60_000)
