/** What a run asks its approvers for more than once: the same thing in two places at the same time. Through HTTP, with a real workflow and agent. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { activeBookings, forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let t: TestInstallation
let outside: OutsideOfBookings
let program: Program
let otto: TestCaller
let lea: TestCaller
beforeAll(async () => {
  outside = startOutsideOfBookings()
  t = await createInstallation(forBookings(outside.origin))
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  await activeBookings(program, { pays: true, limit: '{ sum_of: "${input.amount}", currency: EUR, max: "10000.00", per: day, for: area }' })
  const lastDay = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['agent', 'refund-booker'], ['workflow', 'pay'], ['workflow', 'twins']] as const) await program.runtime.identities.put('finance', { kind, package: 'bookings', id, sponsor: otto.id, until: lastDay, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await outside?.stop()
})

const at = (path: string) => `/api/v1/areas/finance/${path}`
const get = async (runId: string) => (await call(program, otto, 'GET', at(`runs/${runId}`))).body
const eventsOf = async (runId: string): Promise<any[]> => (await call(program, otto, 'GET', at(`runs/${runId}/events`))).body.events.map(({ event }: any) => event)
const approvalsOf = async (runId: string) => (await t.owner`select id, state from approvals where run_id = ${runId} order by id`) as Array<{ id: string; state: string }>
const statesOf = async (runId: string) => (await approvalsOf(runId)).map(({ state }) => state)

async function begin(workflow: string, input: object): Promise<string> {
  const { status, body } = await call(program, otto, 'POST', at(`workflows/${workflow}/runs`), { input })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
/** The run waits, and so many of its waits are for the one approval that is open. Gives its id. */
async function asks(runId: string, waits: number): Promise<string> {
  const open = async () => (await approvalsOf(runId)).filter(({ state }) => state === 'open')
  await until('people are asked', async () => (await open()).length > 0)
  const [{ id } = { id: '' }, ...others] = await open()
  expect(others).toEqual([])
  await until('everything waits for it', async () => ((await t.owner`select 1 from agent_engine.waits where run_id = ${runId} and signal_name = ${`approval:${id}`} and outcome is null`) as unknown[]).length === waits)
  return id
}
const say = async (approvalId: string, answer: 'yes' | 'no') => expect((await call(program, lea, 'POST', at(`approvals/${approvalId}/decide`), { answer, ...(answer === 'no' && { reason: 'It is too much.' }) })).body.outcome).toBe('taken')
async function ends(runId: string): Promise<any> {
  await until(`${runId} is over`, async () => {
    const { endedAt, isSettled } = await get(runId)
    return endedAt !== null && isSettled
  })
  return get(runId)
}

test('two branches that ask for the same payment wait for one answer: after the yes it is paid once, and both know it', async () => {
  const { arrived } = outside
  const runId = await begin('twins', { invoiceId: 'INV-1', amount: '600.00' })
  await say(await asks(runId, 2), 'yes')
  expect(await ends(runId)).toMatchObject({ state: 'done', error: null })
  expect(await statesOf(runId)).toEqual(['used'])
  expect(outside.arrived).toBe(arrived + 1)
  const done = (await eventsOf(runId)).filter(({ type }) => type === 'step.finished' || type === 'action.done')
  expect(done.filter(({ type, step }) => type === 'step.finished' && ['left', 'right'].includes(step)).map(({ result }) => result)).toEqual(['done', 'done'])
})

test('after the no both are refused, and the run goes on as its workflow says', async () => {
  const { arrived } = outside
  const runId = await begin('twins', { invoiceId: 'INV-2', amount: '600.00' })
  await say(await asks(runId, 2), 'no')
  expect(await ends(runId)).toMatchObject({ state: 'done', error: null })
  expect(await statesOf(runId)).toEqual(['refused'])
  expect(outside.arrived).toBe(arrived)
  const failed = (await eventsOf(runId)).filter(({ type, result }) => type === 'step.finished' && result === 'failed')
  expect(failed.map(({ step, problem }) => [step, problem.code]).sort()).toEqual([['left', 'approval_refused'], ['right', 'approval_refused']])
})

test('an agent that asks for the same payment twice in one answer: people are asked once, and it is paid once', async () => {
  for (const [answer, paid] of [['yes', 1], ['no', 0]] as const) {
    const { arrived } = outside
    const runId = await begin('mail', { invoiceId: `TWICE-${answer}`, amount: '600.00' })
    // it acts one call after the other
    await say(await asks(runId, 1), answer)
    expect(await ends(runId)).toMatchObject({ state: 'done', error: null })
    expect(await statesOf(runId)).toEqual([answer === 'yes' ? 'used' : 'refused'])
    expect(outside.arrived).toBe(arrived + paid)
  }
})

test('there was no room left when the yes came: whoever asks for the same later in the run finds that yes, and does not wait for a second one', async () => {
  const { arrived } = outside
  const [first, second] = [await begin('pay', { invoiceId: 'INV-4', amount: '6000.00' }), await begin('mail', { invoiceId: 'TWICE-4', amount: '6000.00' })]
  const approvals = [await asks(first, 1), await asks(second, 1)] as const
  await say(approvals[0], 'yes')
  expect(await ends(first)).toMatchObject({ state: 'done' })
  await say(approvals[1], 'yes')
  expect(await ends(second)).toMatchObject({ state: 'done', error: null })
  expect((await eventsOf(second)).filter(({ type }) => type === 'action.refused').map(({ problem }) => problem.code)).toEqual(['over_limit', 'over_limit'])
  expect(outside.arrived).toBe(arrived + 1)
})

test('the program ends while both branches wait: the answer that comes then is for both of them', async () => {
  const { arrived } = outside
  const runId = await begin('twins', { invoiceId: 'INV-3', amount: '600.00' })
  const approvalId = await asks(runId, 2)
  await program.stop()
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  await say(approvalId, 'yes')
  expect(await ends(runId)).toMatchObject({ state: 'done', error: null })
  expect(outside.arrived).toBe(arrived + 1)
})
