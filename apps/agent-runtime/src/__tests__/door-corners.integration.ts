/**
 * The corner cases of the open door in front of the real program (ADK-7): what an agent of another kit does when it is in a hurry, runs in
 * a circle or tries to get around a limit. The refund task itself is in `door.integration.ts`. Every test here has a key of its own, so
 * that the limit of requests for a key is the one of this test alone.
 */
import { ManualClock, until } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(120_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund-clerk')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const GRANT = { package: 'refund-clerk', agent: 'refund-clerk', workflow: 'refunds-by-clerk' }

let business: FakeBusiness
let ledgerly: World
let t: TestInstallation
let program: Program
let administrator: TestCaller
let lead: TestCaller
let auditor: TestCaller
let requests = 0

interface Answer { state: string; code?: string; message?: string; approvalId?: string; output?: { id?: string } | null }
interface Asked { status: number; answer: Answer | null }

/** One call of a tool as a kit sends it: a request of its own, with the case in a header. `patienceMs`: the kit gives up after this time. */
async function ask(at: Program, key: string, caseId: string | null, tool: string, input: Record<string, unknown>, patience?: number | AbortSignal): Promise<Asked> {
  const response = await fetch(`${at.url}/api/v1/door/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(caseId === null ? {} : { 'nexgile-case': caseId }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++requests, method: 'tools/call', params: { name: tool, arguments: input } }),
    ...(patience === undefined ? {} : { signal: typeof patience === 'number' ? AbortSignal.timeout(patience) : patience }),
  })
  const text = await response.text()
  if (response.status !== 200) return { status: response.status, answer: null }
  // a client that names no version of the protocol gets the message as the one event of a stream
  const message = JSON.parse(text.startsWith('{') ? text : text.split('\n').find((line) => line.startsWith('data: '))!.slice('data: '.length)) as { result: { structuredContent: Answer } }
  return { status: 200, answer: message.result.structuredContent }
}
const stateOf = ({ status, answer }: Asked): string => (answer ? `${answer.state}${answer.code ? ` ${answer.code}` : ''}` : String(status))

const refund = (invoice: number, amount: string) => ({ invoiceId: `inv-${invoice}`, amount, reason: 'broken' })
const newKey = async (name: string): Promise<{ id: string; key: string }> => {
  const made = await call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name, role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
  expect([made.status, made.body.error]).toEqual([201, undefined])
  return { id: made.body.id, key: made.body.key }
}
/** The refunds that Ledgerly holds, as `invoice amount`. */
const refundsAt = (): string[] => (ledgerly.state() as { ledgerly: { refunds: Array<{ invoiceId: string; amount: string }> } }).ledgerly.refunds.map(({ invoiceId, amount }) => `${invoiceId} ${amount}`)
/** How often the Runtime asked Ledgerly to book a refund, whatever came of it. */
const asksToBook = (): number => ledgerly.calls.filter(({ method, path }) => method === 'POST' && path === '/refunds').length
const counters = async (): Promise<Array<{ reserved: number; spent: number }>> => ((await t.owner`select reserved, spent from limit_counters`) as Array<{ reserved: string; spent: string }>).map(({ reserved, spent }) => ({ reserved: Number(reserved), spent: Number(spent) }))
const emptyTheDay = async (): Promise<void> => void (await t.owner`update limit_counters set reserved = 0, spent = 0`)
/**
 * The same as one sum. A test that moves its clock by ten minutes can end on the next day, when it runs shortly before midnight in the time
 * zone of the workflow: the new day has a counter of its own, and the limit of the agent is counted there.
 */
const countedInAll = async (): Promise<{ reserved: number; spent: number }> => (await counters()).reduce((sum, one) => ({ reserved: sum.reserved + one.reserved, spent: sum.spent + one.spent }), { reserved: 0, spent: 0 })
const runsOf = async (keyId: string): Promise<Array<{ id: string; state: string; key: string }>> =>
  [...((await t.owner`
    select r.id, r.state, c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.door_agent is not null and r.started_by = ${keyId} order by r.created_at, r.id`) as Array<{ id: string; state: string; key: string }>)]
const typesOf = async (runId: string): Promise<string[]> => ((await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)).body.events as Array<{ event: { type: string } }>).map(({ event }) => event.type)
const sentBack = (keyId: string): number => t.lines.filter(({ event, key }) => event === 'door_too_many_requests' && key === keyId).length

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  ledgerly = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices: Array.from({ length: 160 }, (_, n) => ({ id: `inv-${n + 1}`, customerId: 'cus-1', total: '900.00', description: 'Sofa' })) } })
  t = await createInstallation((text) =>
    // the package names a model for its agent, so the area must have one; the Runtime never calls it for an agent of another kit
    `${text}network: { noProxy: [127.0.0.1] }\nmodels:\n  connections:\n    own: { kind: openai-compatible, address: "http://127.0.0.1:1/v1", key: none }\n  areas:\n    finance:\n      main: { connection: own, model: made-up }\n`.replace(
      '    roles:\n      administrator: { people: [owner@acme.test] }\n',
      `    connections:\n      ledgerly: { kind: http, settings: { url: "${ledgerly.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`,
    ),
  )
  t.env.LEDGERLY_KEY = DEV_LEDGERLY.apiKeys.clerk
  program = await t.start({ env: t.env })
  administrator = await addPerson(program, 'Ada', { finance: ['administrator'] })
  lead = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
  auditor = await addPerson(program, 'Aldo', { finance: ['auditor'] })
  const releaseId = await installedRelease(program, { files, version: '1.0.0' })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  const identity = await call(program, administrator, 'PUT', '/api/v1/areas/finance/identities/agent/refund-clerk/refund-clerk', { sponsor: lead.id, until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } })
  expect([identity.status, identity.body.error]).toEqual([200, undefined])
})
afterAll(async () => {
  await t?.drop()
  await business?.stop()
})

describe('the kit repeats a call by itself after its own timeout', () => {
  test('Ledgerly is slow, the kit gives up and sends the same call again and again: one booking, one action in the record, and every later call gets its answer', async () => {
    const { id, key } = await newKey('A clerk without patience')
    const before = { refunds: refundsAt().length, asks: asksToBook() }
    const slow = await fetch(`${ledgerly.url}/_dev/faults`, { method: 'POST', body: JSON.stringify({ fault: 'slow', ms: 1500, system: 'ledgerly', method: 'POST', path: '/refunds' }) })
    expect(slow.status).toBeLessThan(300)

    // The kit gives up for the first time when Ledgerly works on the call, and not before. On a machine that is busy the call may need
    // longer than a fixed time to leave, and a call that has not left is cancelled: the record then has a failed action, rightly
    const givesUp = new AbortController()
    const out = ask(program, key, 'letter 30', 'book-refund', refund(1, '10.00'), givesUp.signal).catch(() => null)
    await until('Ledgerly works on the call', async () => ((await (await fetch(`${ledgerly.url}/_dev/faults`)).json()) as { waiting: unknown[] }).waiting.length === 0)
    givesUp.abort()
    expect(await out).toBeNull()
    let gaveUp = 1
    let first: Asked | null = null
    while (first === null) {
      first = await ask(program, key, 'letter 30', 'book-refund', refund(1, '10.00'), 300).catch(() => null)
      if (first === null) gaveUp++
      if (gaveUp > 40) throw new Error('No answer after 40 calls.')
    }
    // the kit gave up more than once while the first call was still out at Ledgerly
    expect(gaveUp).toBeGreaterThanOrEqual(2)
    expect(first.answer).toMatchObject({ state: 'done', output: { id: expect.any(String) } })
    expect(await ask(program, key, 'letter 30', 'book-refund', refund(1, '10.00'))).toEqual(first)

    expect(refundsAt().slice(before.refunds)).toEqual(['inv-1 10.00'])
    expect(asksToBook() - before.asks).toBe(1)
    const runs = await runsOf(id)
    expect(runs.map(({ key: caseKey, state }) => [caseKey, state])).toEqual([['letter 30', 'running']])
    expect(await typesOf(runs[0]!.id)).toEqual(['run.started', 'action.asked', 'action.done'])
  })
})

describe('100 calls at once', () => {
  test('half of them in one case and half in a case each: every refund is booked once, the limit of the day is full to the cent, and the next cent is refused', async () => {
    await emptyTheDay()
    const { id, key } = await newKey('A clerk in a hurry')
    const before = refundsAt().length
    // 100 times 10 euros is the limit of the agent for a day
    const answers = await Promise.all(Array.from({ length: 100 }, (_, n) => ask(program, key, n < 50 ? 'the big letter' : `letter 1${n}`, 'book-refund', refund(11 + n, '10.00'))))
    expect(answers.map(stateOf).filter((state) => state !== 'done')).toEqual([])
    expect(new Set(answers.map(({ answer }) => answer!.output!.id)).size).toBe(100)
    expect(refundsAt().slice(before).sort()).toEqual(Array.from({ length: 100 }, (_, n) => `inv-${11 + n} 10.00`).sort())
    expect(await counters()).toEqual([{ reserved: 0, spent: 1000 }])
    expect((await runsOf(id)).length).toBe(51)
    expect(sentBack(id)).toBe(0)

    expect(stateOf(await ask(program, key, 'one more letter', 'book-refund', refund(111, '0.01')))).toBe('refused over_limit')
    expect(refundsAt().length).toBe(before + 100)
    expect(await counters()).toEqual([{ reserved: 0, spent: 1000 }])
  })
})

describe('a new case id for every call', () => {
  test('does not get around the limit of the agent for the day, and neither does a second key or no case id at all', async () => {
    await emptyTheDay()
    const first = await newKey('A clerk that splits its work')
    const second = await newKey('The same clerk with another key')
    const before = refundsAt().length
    // 11 times 90 euros fit into 1,000, the twelfth does not
    const answers: string[] = []
    for (let n = 0; n < 12; n++) answers.push(stateOf(await ask(program, first.key, `a new case ${n}`, 'book-refund', refund(112 + n, '90.00'))))
    expect(answers).toEqual([...Array.from({ length: 11 }, () => 'done'), 'refused over_limit'])

    expect(stateOf(await ask(program, first.key, 'one more new case', 'book-refund', refund(124, '90.00')))).toBe('refused over_limit')
    expect(stateOf(await ask(program, first.key, null, 'book-refund', refund(124, '90.00')))).toBe('refused over_limit')
    expect(stateOf(await ask(program, second.key, 'a case of the other key', 'book-refund', refund(124, '90.00')))).toBe('refused over_limit')
    expect(refundsAt().slice(before)).toEqual(Array.from({ length: 11 }, (_, n) => `inv-${112 + n} 90.00`))
    expect(await counters()).toEqual([{ reserved: 0, spent: 990 }])

    // what is left of the day can still be used, to the cent, by either key
    expect(stateOf(await ask(program, second.key, 'the last case of the day', 'book-refund', refund(125, '10.00')))).toBe('done')
    expect(stateOf(await ask(program, first.key, 'after the last case', 'book-refund', refund(126, '0.01')))).toBe('refused over_limit')
    expect(await counters()).toEqual([{ reserved: 0, spent: 1000 }])
    // every case id was a case and a run of its own, which people see
    expect((await runsOf(first.id)).map(({ key: caseKey }) => caseKey).filter((caseKey) => caseKey.startsWith('a new case')).length).toBe(12)
  })
})

describe('the agent asks for the state of an approval every second', () => {
  /** A second process of the same installation with a clock that a test moves. */
  let timed: Program
  let clock: ManualClock
  beforeAll(async () => {
    clock = new ManualClock(new Date((Math.floor(Date.now() / 60_000) + 1) * 60_000))
    timed = await t.start({ clock, env: t.env, parts: () => [] })
  })

  test('for ten minutes: every answer says that it waits, nothing is asked of Ledgerly or written to the record, no request is sent back, and after the yes it is booked once', async () => {
    await emptyTheDay()
    const { id, key } = await newKey('A clerk that cannot wait')
    const large = await ask(timed, key, 'letter 40', 'book-refund', refund(130, '700.00'))
    const approvalId = large.answer!.approvalId!
    expect([stateOf(large), typeof approvalId]).toEqual(['waits_for_approval', 'string'])
    const [{ id: runId }] = await runsOf(id)
    const before = { calls: ledgerly.calls.length, refunds: refundsAt().length, record: await typesOf(runId!), events: await eventsOfArea() }
    expect(before.record).toEqual(['run.started', 'action.asked', 'approval.asked'])

    const heard = new Map<string, number>()
    for (let second = 0; second < 600; second++) {
      await clock.advance(1000)
      const state = stateOf(await ask(timed, key, second % 2 === 0 ? 'letter 40' : null, 'state_of_approval', { approvalId }))
      heard.set(state, (heard.get(state) ?? 0) + 1)
    }
    expect([...heard]).toEqual([['waits_for_approval', 600]])
    expect(ledgerly.calls.length).toBe(before.calls)
    expect(await typesOf(runId!)).toEqual(before.record)
    expect(await eventsOfArea()).toBe(before.events)
    expect(sentBack(id)).toBe(0)
    expect(((await t.owner`select state from approvals where id = ${approvalId}`) as Array<{ state: string }>).map(({ state }) => state)).toEqual(['open'])
    expect(await countedInAll()).toEqual({ reserved: 0, spent: 0 })

    const yes = await call(timed, lead, 'POST', `/api/v1/areas/finance/approvals/${approvalId}/decide`, { answer: 'yes' })
    expect([yes.status, yes.body.error]).toEqual([200, undefined])
    const after: string[] = []
    for (let second = 0; second < 10; second++) {
      await clock.advance(1000)
      const asked = await ask(timed, key, 'letter 40', 'state_of_approval', { approvalId })
      after.push(`${stateOf(asked)} ${asked.answer?.output?.id}`)
    }
    expect(new Set(after).size).toBe(1)
    expect(after[0]).toMatch(/^done \S+$/)
    expect(refundsAt().slice(before.refunds)).toEqual(['inv-130 700.00'])
    expect(asksToBook()).toBe(ledgerly.calls.slice(0, before.calls).filter(({ method, path }) => method === 'POST' && path === '/refunds').length + 1)
    expect(await typesOf(runId!)).toEqual([...before.record, 'approval.said', 'approval.decided', 'action.done'])
    expect(await countedInAll()).toEqual({ reserved: 0, spent: 700 })
  })
})

/** How many events the record of the area holds, over every run. */
async function eventsOfArea(): Promise<number> {
  const [{ events }] = (await t.owner`select count(*)::int as events from run_events where area_id = 'finance'`) as Array<{ events: number }>
  return events
}
