/**
 * The 100 questions of Lumina Lamps, as somebody writes them who has the right map (`asked.ts`), on their way through the product (ACR-1, #2456): checked, planned, asked in the systems, and put
 * together. Each of them is held against one database that has all tables, and against the known answer wherever one query can find it.
 *
 * It needs a PostgreSQL of this machine in TEST_DATABASE_URL (docs/cloud/database.md).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import type { CheckedColumn, CheckedQuestion } from '../../../../packages/agent-spec/src/asked/index.ts'
import { sqlProblem } from '../../../../packages/agent-spec/src/sql/index.ts'
import { inOneDatabase } from '../../../../packages/data-across/bench/index.ts'
import { putTogether, type Row } from '../../../../packages/data-across/src/join/index.ts'
import type { Plan } from '../../../../packages/data-across/src/plan/index.ts'
import { runPlan } from '../../../../packages/data-across/src/run/index.ts'
import { type Asked, askedQuestions } from '../asked.ts'
import { ASKER, openWay, type Way } from '../asked-way.ts'
import { installInPostgres, removeFromPostgres } from '../install.ts'
import type { Row as KnownRow } from '../answers.ts'
import { answersOf, inOrder, isSame, readQuestions } from '../questions.ts'
import { makeCompany } from '../truth.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
const database = `lumina_asked_${randomBytes(4).toString('hex')}`
const company = makeCompany()
const questions = readQuestions()
const asked = askedQuestions(company)
/** In one go, so that the closed process has room for all tables beside them. */
const AT_ONCE = 40

interface Run { id: string; text: string; question: CheckedQuestion; plan: Plan; rows: readonly Row[]; read: number }
let client: pg.Client
let way: Way
const runs: Run[] = []

async function run(plan: Plan): Promise<{ rows: readonly Row[]; read: number }> {
  if (plan.last === null) {
    const rows: Row[] = []
    for await (const more of way.source.ask(plan.parts[0]!, null, new AbortController().signal)) rows.push(...more)
    return { rows, read: rows.length }
  }
  const found = await runPlan(plan, way.source, { asker: ASKER })
  if (!found.ok) throw new Error(found.message)
  return { rows: found.answer.rows, read: found.parts.reduce((sum, { rows }) => sum + rows, 0) }
}

beforeAll(async () => {
  const made = await installInPostgres({ adminUrl, database, company })
  // an account that can read, and a connection that cannot write even if the account could
  client = new pg.Client({ connectionString: made.readerUrl, options: '-c default_transaction_read_only=on' })
  await client.connect()
  way = await openWay(client)
  for (const [id, { queries }] of asked) {
    for (const text of queries) {
      const planned = way.planned(text)
      if ('problem' in planned) throw new Error(`${id}: ${planned.problem}\n${text}`)
      const found = await run(planned.plan)
      runs.push({ id, text, ...planned, ...found, ...(planned.across && { rows: (await way.run(planned.across)).rows }) })
    }
  }
}, 240_000)
afterAll(async () => { await client?.end(); await removeFromPostgres(adminUrl, database) }, 30_000)

test('each of the 100 questions is written down, and most of them go to more than one system', () => {
  expect([...asked.keys()].sort()).toEqual(questions.map(({ id }) => id).sort())
  expect(runs.filter(({ plan }) => new Set(plan.parts.map(({ connection }) => connection)).size > 1).length).toBeGreaterThan(85)
})

/** Numbers as numbers: `12.50` is `12.5`. Lines that nobody put in an order can come in any. */
const told = ({ order }: CheckedQuestion, rows: readonly Row[]): string[] => {
  const lines = rows.map((row) => JSON.stringify(row.map((value) => (value !== null && /^-?\d+\.\d+$/.test(value) ? String(Number(Number(value).toPrecision(12))) : value))))
  return order.length > 0 ? lines : lines.sort()
}
test('each has the answer of one database that holds all tables', async () => {
  const all = await way.rows()
  const differ: unknown[] = []
  for (let from = 0; from < runs.length; from += AT_ONCE) {
    const some = runs.slice(from, from + AT_ONCE)
    const right = await putTogether(inOneDatabase(some.map(({ question }) => question), way.askable.tables, all, 'staff'))
    if (!right.ok) throw new Error(right.message)
    for (const [at, { id, text, question, rows }] of some.entries()) {
      const [got, wanted] = [told(question, rows), told(question, right.answers[at]!.rows)]
      if (JSON.stringify(got) !== JSON.stringify(wanted)) differ.push({ id, text, got: got.slice(0, 4), wanted: wanted.slice(0, 4) })
    }
  }
  expect(differ).toEqual([])
}, 240_000)

const numbersOf = (rows: readonly Row[], { isCount, called = {} }: Asked): KnownRow[] =>
  isCount ? [[null, rows.length]] : rows.map((row) => (row.length === 1 ? [null, Number(row[0] ?? 0)] : [called[row[0] ?? ''] ?? row[0] ?? 'unknown', Number(row[1] ?? 0)]))
test('whatever one query can find is the known answer, and for each other question the trap is named that keeps it from that', () => {
  const right = answersOf(company, questions)
  const wrong: unknown[] = []
  let same = 0
  for (const question of questions) {
    const one = asked.get(question.id)!
    const known = right.get(question.id)!
    if (!('rows' in known) || one.queries.length > 1) continue
    const found = inOrder(question, numbersOf(runs.find(({ id }) => id === question.id)!.rows, one))
    if (isSame(found, known.rows)) same++
    if (isSame(found, known.rows) !== (one.off === undefined)) wrong.push({ id: question.id, off: one.off, found: found.slice(0, 7), known: known.rows.slice(0, 7) })
  }
  expect(wrong).toEqual([])
  expect(same).toBeGreaterThan(45)
})

test('nothing that goes to a system can change it', () => {
  expect(way.statements.length).toBeGreaterThan(runs.length * 2)
  const unlike = way.statements.filter(({ text }) => !text.startsWith('select ') || text.includes(';') || sqlProblem(text, 'postgres') !== null)
  expect(unlike).toEqual([])
})

const COUNT = { name: 'lines', title: null, kind: 'number', unit: null, digits: 0, how: 'count', from: { formula: { kind: 'call', name: 'count', args: [], from: 0, to: 0 } } } as unknown as CheckedColumn
test('the systems are asked for few rows that no answer needs', async () => {
  let [read, needed] = [0, 0]
  for (const { plan, rows, read: own } of runs) {
    if (plan.last === null) continue
    // the lines that stand behind the answer. Each of them is at least one row of a system
    const { rows: [line] } = await run({ ...plan, last: { ...plan.last, isGrouped: true, keys: [], columns: [COUNT], having: null, order: [], limit: 1 } })
    read += own
    needed += Number(line![0]) + rows.length
  }
  expect(needed).toBeGreaterThan(100_000)
  expect(read).toBeLessThan(4 * needed)
}, 240_000)
