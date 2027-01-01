/**
 * Questions in the question language about numbers that lie in several systems of Lumina Lamps (ACR-7, #2462): from the text, over the check, the plan and the systems, to the lines that somebody reads.
 * Each line is held against a count by hand (`by-hand.ts`).
 *
 * It needs a PostgreSQL of this machine in TEST_DATABASE_URL (docs/cloud/database.md). With COMPANY_TEST_KINDS=1 the ERP is a SQL Server and Support a MySQL (`own-kinds.ts`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { type Askable, checkQuestion } from '../../../../packages/agent-spec/src/asked/index.ts'
import { answerNumbers, isAcross } from '../../../../packages/data-across/src/numbers/index.ts'
import { openWay, rightAskable, type Way } from '../asked-way.ts'
import { ByHand } from '../by-hand.ts'
import { installInPostgres, removeFromPostgres } from '../install.ts'
import { LAST_DAY } from '../numbers.ts'
import { differencesOf, numbersAsked } from '../numbers-asked.ts'
import { makeCompany } from '../truth.ts'
import { ownKinds } from './own-kinds.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
const database = `lumina_asked_numbers_${randomBytes(4).toString('hex')}`
const company = makeCompany({ size: 'small' })
const hand = new ByHand(company, LAST_DAY)
const kinds = ownKinds(company)
const askable = rightAskable(true)

let client: pg.Client
let way: Way
beforeAll(async () => {
  const made = await installInPostgres({ adminUrl, database, company })
  client = new pg.Client({ connectionString: made.readerUrl, options: '-c default_transaction_read_only=on' })
  await client.connect()
  way = await openWay(client, kinds ? await kinds.start() : {})
}, 400_000)
afterAll(async () => {
  await way?.close()
  await kinds?.remove()
  await client?.end()
  await removeFromPostgres(adminUrl, database)
})

async function ask(query: string, over: Askable = askable) {
  const checked = checkQuestion(query, over, { today: LAST_DAY, limit: 500 })
  if (!checked.ok) throw new Error(checked.problems.map(({ message }) => message).join('\n'))
  if (!isAcross(checked.question)) throw new Error('This is an ordinary question.')
  return answerNumbers(checked.question, over, (question, tables) => way.run(question, tables), { letters: 'en' })
}

describe('the lines of a query are those that somebody counts by hand', () => {
  for (const [name, asked] of Object.entries(numbersAsked(hand))) {
    test(name, async () => {
      const { columns, rows } = await ask(asked.query)
      expect(columns.map(({ from }) => 'formula' in from)).toEqual(columns.map((_, at) => at >= asked.keys))
      expect(differencesOf(asked, columns.map(({ unit }) => unit), rows)).toEqual([])
    }, 60_000)
  }
  test('a number of the map and the same formula in the query say the same', async () => {
    const { rows } = await ask('SELECT region, average_order, turnover / orders, claims_per_1000_orders, 1000 * claims / orders FROM customer GROUP BY region')
    expect(rows.length).toBeGreaterThan(3)
    for (const [, a, b, c, d] of rows) expect([a, c]).toEqual([b!, d!])
  })
})

describe('the answer says what somebody has to know', () => {
  test('that dollars were changed, and since when the warehouse counts its parcels', async () => {
    const { rows, notes } = await ask("SELECT date_trunc('year'), turnover, parcels FROM order GROUP BY 1")
    expect(rows.find(([year]) => year === '2025')![2]).toBeNull()
    expect(notes).toEqual([
      expect.stringMatching(/^"Number of parcels" has no number in \d of these \d lines, because one of its sources has nothing of that time yet, and that is not 0\./),
      expect.stringMatching(/^The first row of "Number of parcels" is of 2026-01-01\./), expect.stringMatching(/^Amounts in USD were changed into EUR with the rates of "/),
    ])
  })
  test('nothing at all to whoever may not ask one of the sources, before anything is asked', async () => {
    const before = way.statements.length
    const over: Askable = { ...askable, tables: askable.tables.filter(({ connection }) => connection === 'erp') }
    const checked = checkQuestion('SELECT claims_per_1000_orders', askable, { today: LAST_DAY, limit: 500 })
    if (!checked.ok || !isAcross(checked.question)) throw new Error('This has to be a question.')
    await expect(answerNumbers(checked.question, over, (question, tables) => way.run(question, tables))).rejects.toThrow('is made of several sources, and you may not ask all of them')
    expect(way.statements.length).toBe(before)
  })
})
