/**
 * The known answers of Lumina Lamps are right (PRV-1, #2476): each is worked out in two ways by two programs, and can be found in the systems with the right map.
 * Whoever steps into a trap gets another number.
 *
 * It needs a PostgreSQL of this machine in TEST_DATABASE_URL (docs/cloud/database.md).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { ANSWERS } from '../answers.ts'
import { installInPostgres, removeFromPostgres, SOURCES, TRUTH } from '../install.ts'
import { answersOf, ASKERS, askSql, isSame, readQuestions } from '../questions.ts'
import { makeCompany } from '../truth.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
const database = `lumina_${randomBytes(4).toString('hex')}`
const company = makeCompany()
const questions = readQuestions()
let client: pg.Client

beforeAll(async () => {
  const { url } = await installInPostgres({ adminUrl, database, company, withTruth: true })
  client = new pg.Client({ connectionString: url })
  await client.connect()
}, 60_000)
afterAll(async () => { await client?.end(); await removeFromPostgres(adminUrl, database) }, 30_000)

const query = (text: string) => client.query(text)

test('each question has its two ways, and no way is there without a question', () => {
  expect(questions.map(({ id }) => id).sort()).toEqual(Object.keys(ANSWERS).sort())
})

describe.each([...ASKERS, 'viewer@acme.test'].map((person) => [person] as const))('what %s gets', (person) => {
  const right = answersOf(company, questions, person)
  test('is the same in both ways, and the same out of the systems', async () => {
    const differ: string[] = []
    for (const question of questions) {
      const answer = right.get(question.id)!
      if ('refused' in answer) continue
      for (const schema of [TRUTH, SOURCES]) {
        const found = await askSql(query, question, { schema, person })
        if (!isSame(found, answer.rows)) differ.push(`${question.id} (${schema}): ${JSON.stringify(answer.rows)} is not ${JSON.stringify(found)}`)
      }
    }
    expect(differ).toEqual([])
  }, 60_000)
})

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
