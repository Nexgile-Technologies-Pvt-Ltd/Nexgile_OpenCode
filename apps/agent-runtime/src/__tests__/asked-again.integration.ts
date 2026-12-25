/** What a run asks its approvers for more than once: in two places at the same time, and when a step goes again. Through HTTP, with real workflows and an agent. */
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
  await activeBookings(program, { pays: true, limit: '{ sum_of: "${input.amount}", currency: EUR, max: "10600.00", per: day, for: area }' })
  const lastDay = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['agent', 'refund-booker'], ['workflow', 'pay'], ['workflow', 'twins'], ['workflow', 'list'], ['workflow', 'amends']] as const) await program.runtime.identities.put('finance', { kind, package: 'bookings', id, sponsor: otto.id, until: lastDay, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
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
const again = async (runId: string, step: string) => expect((await call(program, otto, 'POST', at(`runs/${runId}/retry-step`), { step, reason: 'They have talked about it' })).status).toBe(204)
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

test('after a no the step goes again: people are asked anew each time, and after the yes it is paid', async () => {
  const { arrived } = outside
  const runId = await begin('pay', { invoiceId: 'INV-5', amount: '600.00' })
  // more often than a step asks by itself
  const refused: string[] = []
  for (let time = 0; time < 7; time++) {
    const approvalId = await asks(runId, 1)
    expect(refused).not.toContain(approvalId)
    refused.push(approvalId)
    await say(approvalId, 'no')
    expect(await ends(runId)).toMatchObject({ state: 'failed', error: { code: 'approval_refused', step: 'pay' }, goesOnFrom: { step: 'pay' } })
    await again(runId, 'pay')
  }
  const last = await asks(runId, 1)
  // whoever decides now sees what was said before
  const { body } = await call(program, lea, 'GET', at(`approvals/${last}`))
  expect(JSON.stringify(body)).toContain('It is too much.')
  await say(last, 'yes')
  expect(await ends(runId)).toMatchObject({ state: 'done', error: null })
  expect(await statesOf(runId)).toEqual([...refused.map(() => 'refused'), 'used'])
  expect(outside.arrived).toBe(arrived + 1)
})

test('what is paid because a step failed is asked for anew when that step fails again', async () => {
  const { arrived } = outside
  outside.refuses.set('LOST', 404)
  const runId = await begin('amends', { invoiceId: 'INV-8', amount: '600.00' })
  const first = await asks(runId, 1)
  await say(first, 'no')
  await ends(runId)
  await again(runId, 'look')
  const second = await asks(runId, 1)
  expect(second).not.toBe(first)
  await say(second, 'yes')
  await ends(runId)
  expect(await statesOf(runId)).toEqual(['refused', 'used'])
  expect(outside.arrived).toBe(arrived + 1)
  outside.refuses.clear()
})

test('the same invoice stands twice in a list, and the program ends whenever the run has come a little further: people are asked once each time, and it is paid once', async () => {
  const { arrived } = outside
  const runId = await begin('list', { invoiceId: 'INV-9', amount: '600.00', others: ['INV-9', 'INV-9'] })
  const answers: Array<'yes' | 'no'> = ['no', 'yes']
  let [kept, stops] = [0, 0]
  for (;;) {
    const [{ steps } = { steps: 0 }] = (await t.owner`select count(*)::int as steps from agent_engine.steps where run_id = ${runId}`) as Array<{ steps: number }>
    const open = (await approvalsOf(runId)).filter(({ state }) => state === 'open')
    expect(open.length).toBeLessThan(2)
    if (steps < kept || steps > kept + 2) {
      kept = steps
      stops++
      await program.stop()
      program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
    } else if (open[0]) {
      await say(open[0].id, answers.shift()!)
    } else {
      const { state, endedAt, isSettled, goesOnFrom } = await get(runId)
      if (endedAt === null || !isSettled) await Bun.sleep(5)
      else if (state === 'failed') await again(runId, goesOnFrom.step)
      else break
    }
  }
  expect(stops).toBeGreaterThan(2)
  expect(await get(runId)).toMatchObject({ state: 'done', error: null })
  expect(await statesOf(runId)).toEqual(['refused', 'used'])
  expect(outside.arrived).toBe(arrived + 1)
})

test('nobody answers in time: the step that goes again asks anew', async () => {
  const runId = await begin('pay', { invoiceId: 'INV-10', amount: '600.00' })
  const first = await asks(runId, 1)
  // the stand-in was asked, and the end of their time has come
  await t.owner`update approvals set stand_in_asked_at = now(), last_step = 'remind_stand_in', next_at = now(), ends_at = now() where id = ${first}`
  expect(await ends(runId)).toMatchObject({ state: 'failed', error: { code: 'approval_refused' } })
  await again(runId, 'pay')
  const second = await asks(runId, 1)
  expect(second).not.toBe(first)
  await say(second, 'no')
  await ends(runId)
  expect(await statesOf(runId)).toEqual(['over', 'refused'])
})

test('there was no room after the yes: the approval says so also when the run is over, and the step that goes again asks anew', async () => {
  const { arrived } = outside
  // 1,000 are left of the 10,600 by now
  const [first, second] = [await begin('pay', { invoiceId: 'INV-6', amount: '900.00' }), await begin('pay', { invoiceId: 'INV-7', amount: '900.00' })]
  const approvals = [await asks(first, 1), await asks(second, 1)] as const
  await say(approvals[0], 'yes')
  expect(await ends(first)).toMatchObject({ state: 'done' })
  await say(approvals[1], 'yes')
  expect(await ends(second)).toMatchObject({ state: 'failed', error: { code: 'over_limit' } })
  const [{ state, reason } = { state: '', reason: '' }] = (await t.owner`select state, ended_reason as reason from approvals where id = ${approvals[1]}`) as Array<{ state: string; reason: string }>
  expect([state, reason]).toEqual(['withdrawn', expect.stringMatching(/^Nothing was done\. ./)])
  await again(second, 'pay')
  const other = await asks(second, 1)
  expect(other).not.toBe(approvals[1])
  await say(other, 'no')
  expect(await ends(second)).toMatchObject({ state: 'failed', error: { code: 'approval_refused' } })
  expect(outside.arrived).toBe(arrived + 1)
})
