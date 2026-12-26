/**
 * A test of a package plays one case alone, on a clock that it moves itself. In production many cases come at once, to several programs, and
 * the systems have a bad day. Here each test of the example `refund` runs alone first, and then many copies of all of them at the same time in
 * one area: real programs on one database, one finance system that loses answers, is late, fails and takes no more calls, and a program that is
 * killed in the middle. Every copy has to end as the test alone did, for the run, for the people, in the books and in the record.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import { startScriptedModel, type ScriptedModelServer } from '../../../apps/agent-runtime/src/package-tests/__tests__/scripted-model.ts'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness, type World } from '../../dev/fake-business.ts'
import { AREA, Installation, until, type Who } from './installation.ts'

const EXAMPLE = join(import.meta.dir, '../../../packages/agent-runtime/examples/refund')
/** How often each test runs beside all the others. A person who looks for more than this test does sets a larger number. */
const COPIES = Number(process.env.COPIES ?? 8)
const STARTS_AT_ONCE = 30
const FINAL = ['done', 'failed', 'overdue', 'canceled']
const MINUTE = 60_000

type Fields = Record<string, unknown>
type Books = Record<'customers' | 'invoices' | 'refunds', Fields[]>
interface Case {
  test: PackageTest
  copy: number
  runId: string
}

const files = exampleFiles()
const read = readPackage(files)
if (!read.ok) throw new Error('The example has mistakes.')
/** One of them waits two days for an answer that nobody gives. The clock here is the real one. */
const TESTS = Object.values(read.package.model.tests).filter(({ id }) => id !== 'nobody-answers')

/** The limit of a day holds for the whole area, so it is one that all copies together do not reach. */
function exampleFiles(): Map<string, Uint8Array> {
  const found = new Map(readdirSync(EXAMPLE, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(EXAMPLE, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, path)))]))
  const action = 'ontology/actions/book-refund.yaml'
  const [before, after] = [new TextDecoder().decode(found.get(action)), 'max: "50000000.00"']
  if (!before.includes('max: "5000.00"')) throw new Error('The example has another limit for a day.')
  return found.set(action, new TextEncoder().encode(before.replace('max: "5000.00"', after)))
}

// --- Each copy has customers, invoices, letters and a day of its own ------------------------------------------------------------------------

const DAY = '2026-12-01'
const dayOf = (copy: number): string => new Date(Date.UTC(2030, 0, copy)).toISOString().slice(0, 10)
/** The first copy of the test number 3 is 301, and its `inv-2` is `inv-30102`. */
const copyOf = (testAt: number, nth: number): number => testAt * 100 + nth
const changed = <T>(value: T, change: (text: string) => string): T => JSON.parse(change(JSON.stringify(value))) as T
const own = <T>(value: T, copy: number): T => changed(value, (text) => text.replaceAll(/\b(inv|cus|letter|ref)-(\d+)\b/g, (_, kind: string, n: string) => `${kind}-${copy * 100 + Number(n)}`).replaceAll(DAY, dayOf(copy)))
/** The names that the test has. The number of a refund that was booked here says nothing. */
const asInTest = <T>(value: T, copy: number): T =>
  changed(value, (text) => text.replaceAll(/\b(inv|cus|letter|ref)-(\d+)\b/g, (_, kind: string, n: string) => (Math.floor(Number(n) / 100) === copy ? `${kind}-${Number(n) % 100}` : kind)).replaceAll(dayOf(copy), DAY))

let business: FakeBusiness
let model: ScriptedModelServer
let world: World
let all: Installation

beforeAll(async () => {
  if (COPIES > 98) throw new Error('A test has at most 98 copies.')
  business = await startFakeBusiness({ port: 0 })
  model = startScriptedModel()
  const starts = TESTS.flatMap((one, at) => Array.from({ length: COPIES + 1 }, (_, n) => own((one.start as { ledgerly: Partial<Books> }).ledgerly, copyOf(at, n + 1))))
  const [customers, invoices, refunds] = (['customers', 'invoices', 'refunds'] as const).map((name) => starts.flatMap((start) => start[name] ?? []))
  world = business.openWorld({ ledgerly: { customers, invoices, refunds } } as Parameters<FakeBusiness['openWorld']>[0])
  const connections = `      ledgerly: { kind: http, settings: { url: "${world.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n`
  all = await Installation.open({ programs: 3, files, around: { connections, modelUrl: model.url, env: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk } } })
  // whoever may read the record of every run
  await all.owner`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${AREA}, 'mia', 'auditor', 'hand', 'load', now())`
}, 3 * MINUTE)
afterAll(async () => {
  await all?.close()
  await model?.stop()
  await business?.stop()
}, MINUTE)

// --- What people and programs do ------------------------------------------------------------------------------------------------------------

/** As a page does: while a program is gone or busy, it asks again. */
async function call(who: Who, method: string, path: string, body?: unknown): Promise<any> {
  for (let tries = 1; ; tries++) {
    const { status, body: said } = await all.call(who, method, path, body).catch((err: unknown) => ({ status: 0, body: String(err) }))
    if (status >= 200 && status < 300) return said
    if (tries === 50 || (status !== 0 && status !== 409 && status !== 429 && status < 500)) throw new Error(`${method} ${path}: ${status} ${JSON.stringify(said)}`)
    await Bun.sleep(200)
  }
}
const ledgerlyWorld = async (path: string, order?: Fields): Promise<any> => {
  const response = await fetch(`${world.url}/_dev/${path}`, order && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(order) })
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}

const start = async (one: PackageTest, copy: number): Promise<Case> => ({ test: one, copy, runId: (await call('operator', 'POST', `/workflows/${one.workflow}/runs`, { input: own(one.input, copy) })).runId })

/** Finance reads its inbox and answers as the test of the case says, until `isOver`. */
async function answer(cases: readonly Case[], isOver: () => boolean): Promise<void> {
  const done = new Set<string>()
  while (!isOver()) {
    const { entries } = (await call('lead', 'GET', '/inbox?limit=100')) as { entries: Array<{ id: string; kind: 'approval' | 'question'; run: string }> }
    await Promise.all(
      entries.filter(({ id }) => !done.has(id)).map(async ({ id, kind, run }) => {
        const { parentRunId } = await call('second', 'GET', `/runs/${run}`)
        // it can ask before whoever started it has heard its number
        const asks = cases.find(({ runId }) => runId === (parentRunId ?? run))
        if (!asks) return
        const { answers = [] } = asks.test
        if (kind === 'question') await call('lead', 'POST', `/questions/${id}/answer`, { answer: answers.find(({ value }) => value !== undefined)?.value ?? { note: 'The test expects no question here.' } })
        else {
          // where two letters of a day need a yes, the answers stand in the order of the letters
          const [first, second = first] = answers.filter((one) => one.answer !== undefined)
          const isFirst = JSON.stringify(await call('lead', 'GET', `/approvals/${id}`)).includes(own('inv-1', asks.copy))
          const { answer: decision, reason = null } = (isFirst ? first : second)!
          await call('lead', 'POST', `/approvals/${id}/decide`, { answer: decision, reason })
        }
        done.add(id)
      }),
    )
    await Bun.sleep(100)
  }
}

const allOver = (cases: readonly Case[]) =>
  until('the end of all cases', async () => (await Promise.all(cases.map(async ({ runId }) => FINAL.includes((await call('second', 'GET', `/runs/${runId}`)).state)))).every(Boolean), 4 * MINUTE)

// --- How a case has ended -------------------------------------------------------------------------------------------------------------------

async function eventsOf(runId: string): Promise<any[]> {
  const events: any[] = []
  for (;;) {
    const page = await call('second', 'GET', `/runs/${runId}/events?limit=200&after=${events.at(-1)?.number ?? 0}`)
    events.push(...page.events)
    if (page.events.length < 200) return events.map(({ event }) => event)
  }
}

interface RunTold {
  workflow: string
  state: string
  error: unknown
  steps: string[]
  /** What the case was told at its end. */
  ends: Fields[]
  rules: Fields[]
  /** What changes something: how often it was asked for, and how often it was done. */
  asked: Fields[]
  done: number
  approvals: string[]
}
/**
 * What anybody can see of one run, without its numbers and times. Steps beside each other end in any order. Where two cases want the same
 * invoice, chance says how far the second one comes before it hears of the first one and goes back, so only its last way counts.
 */
async function runTold(run: any): Promise<RunTold> {
  const events = await eventsOf(run.id)
  const nameOf = ({ step }: { step: string }) => step.replaceAll(/\/back-\d+/g, '')
  const lastSteps = new Map(events.filter(({ type }) => type === 'step.finished').map((event) => [nameOf(event), event.step]))
  const canceled = new Set(events.filter(({ type, result }) => type === 'step.finished' && result === 'canceled').map(({ step }) => step))
  const of = (type: string) => events.filter((event) => event.type === type && (event.step === undefined || (!canceled.has(event.step) && (lastSteps.get(nameOf(event)) ?? event.step) === event.step)))
  const steps = of('step.finished')
  const actions = of('action.asked').filter(({ tool }) => tool.kind === 'action')
  return {
    workflow: run.workflow,
    state: run.state,
    error: run.error,
    steps: steps.map((event) => `${nameOf(event)}: ${event.result}`).sort(),
    ends: steps.flatMap(({ output }) => (output?.result !== undefined && output.message !== undefined ? [output] : [])),
    rules: of('rule.decided').map(({ rule, row, output }) => ({ rule, row, output })),
    asked: actions.map(({ tool, input }) => ({ action: tool.id, input })),
    done: of('action.done').filter((event) => actions.some(({ requestKey }) => requestKey === event.requestKey)).length,
    approvals: of('approval.decided').map(({ result }) => result),
  }
}

/** What the finance system says of itself, and nothing that the test could know. */
const ITS_OWN = ['bookedAt', 'cancelledAt', 'createdAt', 'journalNumber', 'idempotencyKey']
const inOrder = <T>(list: T[]): T[] => list.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))

interface Ended {
  run: RunTold
  /** The runs that it started. */
  inner: RunTold[]
  books: Books
  problemOfRecord: unknown
}
async function ended({ copy, runId }: Case, books: Books): Promise<Ended> {
  const run = await call('second', 'GET', `/runs/${runId}`)
  const inner: any[] = await Promise.all(run.children.map(({ id }: { id: string }) => call('second', 'GET', `/runs/${id}`)))
  const isMine = ({ id, invoiceId }: Fields) => [id, invoiceId].some((name) => typeof name === 'string' && Math.floor(Number(/^(?:inv|cus)-(\d+)$/.exec(name)?.[1]) / 100) === copy)
  const { problem } = await call('second', 'GET', `/runs/${runId}/check`)
  const inTest = <T>(list: T[]): T[] => inOrder(list.map((one) => asInTest(one, copy)))
  const withoutItsOwn = (record: Fields) => Object.fromEntries(Object.entries(record).filter(([field]) => !ITS_OWN.includes(field)))
  return {
    run: asInTest(await runTold(run), copy),
    inner: inTest(await Promise.all(inner.map(runTold))),
    books: Object.fromEntries(Object.entries(books).map(([name, list]) => [name, inTest((list as Fields[]).filter(isMine).map(withoutItsOwn))])) as Books,
    problemOfRecord: problem,
  }
}
const booksNow = async (): Promise<Books> => {
  const { customers, invoices, refunds } = (await ledgerlyWorld('state')).ledgerly
  return { customers, invoices, refunds }
}

/**
 * Two letters of a day want the money for one invoice, and there is one refund. The second letter hears of that refund, or it looks at the invoice so
 * late that the money is back already, and the rule says so. Both are right, alone and among all others, so what it heard is left out.
 */
function withoutSecondLetter(test: string, { inner, ...rest }: Ended) {
  if (test !== 'two-letters-at-once') return { inner, ...rest }
  const others = inner.filter(({ rules }) => !rules.some(({ row }) => row === 'refunded-before')).map((run) => JSON.stringify(run))
  return { ...rest, letters: inner.length, inner: [...new Set(others)] }
}

test(`${COPIES} copies of each test at once end as the test alone, on a bad day too`, async () => {
  const cases: Case[] = []
  let isOver = false
  const people = answer(cases, () => isOver)

  const alone = new Map<string, Ended>()
  for (const [at, one] of TESTS.entries()) {
    cases.push(await start(one, copyOf(at, 1)))
    await allOver(cases.slice(-1))
    const found = await ended(cases.at(-1)!, await booksNow())
    alone.set(one.id, found)
    // the clock and the programs are others than in a test of the package, and it says the same
    const { state = 'done', result } = one.expect
    expect([one.id, found.run.state, found.problemOfRecord, ...(result === undefined ? [] : found.run.ends.map((end) => end.result))]).toEqual([one.id, state, null, ...(result === undefined ? [] : [result])])
  }

  const often = Math.ceil(COPIES / 2)
  const FAULTS = [
    { fault: 'lost_answer', times: often }, { fault: 'late', after_ms: 300, times: often }, { fault: 'error_500', times: often }, { fault: 'slow', ms: 500, times: often },
    { fault: 'limit_429', retry_after: 1, times: often },
    // longer than a call waits: the step is done again
    { fault: 'limit_429', retry_after: 7, times: 2 },
  ]
  for (const order of FAULTS) await ledgerlyWorld('faults', { system: 'ledgerly', method: 'POST', ...order })
  const jobs = TESTS.flatMap((one, at) => Array.from({ length: COPIES }, (_, n) => [one, copyOf(at, n + 2)] as const)).map((job) => ({ job, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ job }) => job)
  const many = cases.length
  await Promise.all(Array.from({ length: STARTS_AT_ONCE }, async () => { for (let job = jobs.pop(); job; job = jobs.pop()) cases.push(await start(...job)) }))
  const [{ running }] = (await all.owner`select count(*)::int as running from runs where state = 'running'`) as [{ running: number }]
  expect(running).toBeGreaterThan(5)
  await all.kill(0)
  await all.addProgram()
  await allOver(cases)
  isOver = true
  await people

  const books = await booksNow()
  const others = await Promise.all(cases.slice(many).map(async (one) => ({ test: one.test.id, runId: one.runId, end: await ended(one, books) })))
  expect(others).toHaveLength(TESTS.length * COPIES)
  expect(others.filter((one) => !Bun.deepEquals(withoutSecondLetter(one.test, one.end), withoutSecondLetter(one.test, alone.get(one.test)!), true)).map((one) => ({ ...one, alone: alone.get(one.test) }))).toEqual([])

  // it was a bad day: each fault was met, calls were sent again, and a booking that the system did not take was asked for once more
  expect((await ledgerlyWorld('faults')).waiting).toEqual([])
  const [ledger] = await all.owner<Array<{ again: number; full: number; open: number }>>`
    select count(*) filter (where sends > 1)::int as again, count(*) filter (where error->>'code' = 'too_many_calls')::int as full, count(*) filter (where state not in ('done', 'failed'))::int as open from action_attempts`
  expect(ledger).toEqual({ again: expect.any(Number), full: expect.any(Number), open: 0 })
  expect(ledger!.again).toBeGreaterThan(0)
  expect(ledger!.full).toBeGreaterThan(0)
}, 10 * MINUTE)
