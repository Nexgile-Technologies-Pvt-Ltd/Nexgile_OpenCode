/** What rarely happens to a team, with the real parts of the Runtime (TMS-1): people who let it wait, very many helpers, and a run that ends in the middle. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { whoAskedWhom } from '../index.ts'
import { allOf, asks, creditPackage, CUSTOMER, givenTo, GOOD, inFile, inOrder, modelOf, says, TEXT } from './credit.ts'
import { CreditWorld } from './credit-world.ts'

let c: CreditWorld
beforeAll(async () => {
  c = await CreditWorld.open()
}, 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.note = ''
  c.notes.length = 0
  c.onRead = async () => {}
})

const NEVER = 'approval: { when: never, reason: "A note costs nothing, and can be taken away." }'
const WITH_APPROVAL = inFile('ontology/actions/write-note.yaml', NEVER, 'approval: { when: always, by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }')
const treeOf = (runId: string) => c.w.t.store.inArea('finance', (tx) => whoAskedWhom(tx, runId))

describe('a helper that needs an approval', () => {
  const pkg = creditPackage(WITH_APPROVAL)
  /** The clerk and the readers are asked at the same moment. */
  const together = inOrder(asks(['clerk', { ...CUSTOMER, note: TEXT }], ['payments', CUSTOMER], ['orders', CUSTOMER], ['letters', CUSTOMER]), says({ reliable: 'good', why: TEXT }))
  const begin = async () => {
    const models = modelOf(pkg, { ...GOOD, lead: together })
    const runId = await c.start(pkg, models)
    let approvalId = ''
    await c.w.until(async () => {
      const [open] = (await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`) as Array<{ id: string }>
      approvalId = open?.id ?? ''
      const readers = (await treeOf(runId)).filter(({ agent }) => agent !== null && ['payments', 'orders', 'letters'].includes(agent))
      return open !== undefined && readers.length === 3 && readers.every(({ done }) => done === 1)
    }, 'the approval, and the end of the others')
    return { runId, models, approvalId, callsOfLead: () => c.w.events(runId, 'model.called').then((calls) => calls.filter(({ step }) => step === 'assess').length) }
  }

  test('waits, the others go on to their end, and the agent that asked them hears nothing before the person has said yes', async () => {
    const { runId, approvalId, callsOfLead } = await begin()
    expect(c.notes).toEqual([])
    expect(await callsOfLead()).toBe(1)
    // a day is no time at work, and the program may end meanwhile
    c.w.clock.forward(24 * 3_600_000)
    await c.restart()
    await c.w.approvals.decide({ areaId: 'finance', approvalId, person: 'lea', answer: 'yes', reason: null })
    expect(await c.w.over(runId)).toMatchObject({ result: 'done', problem: null })
    expect(c.notes).toEqual([TEXT])
    expect(await callsOfLead()).toBe(2)
    expect((await treeOf(runId)).find(({ agent }) => agent === 'clerk')).toMatchObject({ times: 1, done: 1 })
  }, 30_000)

  test('hears the no, and the agent that asked it goes on with what the others found', async () => {
    const { runId, approvalId, models } = await begin()
    await c.w.approvals.decide({ areaId: 'finance', approvalId, person: 'lea', answer: 'no', reason: 'Not into this file.' })
    // the clerk has a script for the good case only, and says that it is written: what the lead hears of it is the answer of a model, and the record has the truth
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.notes).toEqual([])
    expect((await c.w.events(runId, 'approval.decided')).map(({ result }) => result)).toEqual(['refused'])
    expect(await c.w.events(runId, 'action.refused')).toHaveLength(1)
    expect(models.requests.length).toBeGreaterThan(0)
  }, 30_000)

  test('is broken off with the run, and the approval is withdrawn', async () => {
    const { runId, approvalId } = await begin()
    expect(await c.w.cancel(runId)).toBe(true)
    expect((await c.w.over(runId)).result).toBe('canceled')
    expect((await c.w.approvals.get('finance', approvalId))!.state).toBe('withdrawn')
    expect((await treeOf(runId)).map(({ agent, canceled }) => [agent, canceled]).filter(([, canceled]) => canceled === 1)).toEqual([[null, 1], ['lead', 1], ['clerk', 1]])
    // the right to write went with it: another run of the same customer is not held up, and nobody writes for this one any more
    expect(c.notes).toEqual([])
    expect((await c.w.events(runId)).at(-1)).toMatchObject({ type: 'run.finished', result: 'canceled' })
  }, 30_000)
})

describe('a run that a person stops while three helpers are at work', () => {
  const PACKAGE = creditPackage()
  const otto = { kind: 'person', id: 'otto' } as const
  /** The three readers stand in the business system, and answer when the test lets them. */
  const begin = async () => {
    let reads = 0
    const opened = Promise.withResolvers<void>()
    c.onRead = async () => {
      reads++
      await opened.promise
    }
    const models = modelOf(PACKAGE, GOOD)
    const runId = await c.start(PACKAGE, models)
    await c.w.until(() => reads === 3, 'the three helpers')
    const set = async (form: 'pause' | 'end') => {
      const result = await c.w.switches.set('finance', { covers: 'run', id: runId, form, reason: 'Look first.' }, otto)
      if (result.kind === 'refused') throw new Error(result.message)
      return result.stop.stopId
    }
    return { runId, models, set, open: () => opened.resolve() }
  }

  test('a pause holds all of them, and afterwards the end is the same', async () => {
    const { runId, models, set, open } = await begin()
    const stopId = await set('pause')
    open()
    const waits = async () => ((await c.w.sql`select step from stopped_runs where run_id = ${runId} order by step`) as Array<{ step: string }>).map(({ step }) => step)
    await c.w.until(async () => (await waits()).length === 3, 'all three to wait')
    expect((await waits()).map((step) => step.split('/').slice(0, 3).join('/'))).toEqual(['assess/letters/1', 'assess/orders/1', 'assess/payments/1'])
    // what they had read came in, and no model was asked about it
    expect(models.requests).toHaveLength(4)
    expect((await c.w.row(runId)).state).toBe('paused')
    expect(await c.w.switches.lift('finance', stopId, 'All is well.', otto)).toBe('lifted')
    await c.w.until(async () => (await c.w.keeper.round(), (await c.w.engine.result(runId)) !== null), 'the end')
    expect((await c.w.over(runId)).result).toBe('done')
    expect(c.notes).toEqual([TEXT])
    expect((await treeOf(runId)).slice(1).every(({ times, done }) => times === 1 && done === 1)).toBe(true)
  }, 30_000)

  test('an end is the end of all of them', async () => {
    const { runId, models, set, open } = await begin()
    await set('end')
    await c.w.keeper.round()
    open()
    await c.w.until(async () => (await c.w.keeper.round(), (await c.w.engine.result(runId)) !== null), 'the end')
    expect((await c.w.over(runId)).result).toBe('canceled')
    expect((await treeOf(runId)).map(({ agent, canceled }) => [agent, canceled]).sort()).toEqual([[null, 1], ['lead', 1], ['letters', 1], ['orders', 1], ['payments', 1]].sort())
    expect(models.requests).toHaveLength(4)
    expect(c.notes).toEqual([])
    expect((await c.w.events(runId)).at(-1)).toMatchObject({ type: 'run.finished', result: 'canceled' })
  }, 30_000)
})

test('the time of the run is over while a helper waits for a person: the run ends for all of them', async () => {
  const pkg = creditPackage(allOf(WITH_APPROVAL, inFile('workflows/credit.yaml', 'deadline: 10d', 'deadline: 30h'), inFile('workflows/credit.yaml', '            deadline: 24h\n', '            deadline: 5h\n')))
  const runId = await c.start(pkg, modelOf(pkg, GOOD))
  await c.w.until(async () => ((await c.w.sql`select 1 from approvals where run_id = ${runId} and state = 'open'`) as unknown[]).length === 1, 'the approval')
  c.w.clock.forward(31 * 3_600_000)
  expect((await c.w.over(runId)).result).toBe('overdue')
  expect(await c.w.sql`select 1 from approvals where run_id = ${runId} and state = 'open'`).toHaveLength(0)
  expect(c.notes).toEqual([])
  expect((await treeOf(runId)).filter(({ open }) => open > 0)).toEqual([])
}, 30_000)

test('50 helpers side by side over a list of 500 items: each item has its answer, in the order of the list', async () => {
  const pkg = creditPackage(allOf(inFile('agents/lead.yaml', 'at_once: 3', 'at_once: 50'), inFile('agents/lead.yaml', 'max_tool_calls: 20', 'max_tool_calls: 500')))
  const items = Array.from({ length: 500 }, (_, at) => ({ customerId: `C-${at}` }))
  let [now, most] = [0, 0]
  const all = Promise.withResolvers<void>()
  c.onRead = async () => {
    most = Math.max(most, ++now)
    // the first 50 wait for each other, and a little longer, so that a 51st would be seen
    if (now === 50) setTimeout(all.resolve, 300)
    await all.promise
    now--
  }
  const models = modelOf(pkg, {
    ...GOOD,
    lead: inOrder(asks(...items.map((item): [string, JsonObject] => ['payments', item])), says({ reliable: 'good', why: TEXT })),
    payments: (request, place) => (place === 0 ? asks(['find-payments', givenTo(request)]) : says({ late: 0, summary: `About ${givenTo(request).customerId as string}.` })),
  })
  const began = performance.now()
  const runId = await c.start(pkg, models)
  while ((await c.w.engine.result(runId)) === null) await Bun.sleep(50)
  expect(await c.w.over(runId)).toMatchObject({ result: 'done', problem: null })
  console.log(`500 helpers, 50 at once: ${Math.round(performance.now() - began)} ms`)
  expect(most).toBe(50)
  const heard = models.requests.at(-1)!.messages.flatMap((message) => (message.role === 'tool' ? [/About (C-\d+)\./.exec(message.text)![1]] : []))
  expect(heard).toEqual(items.map(({ customerId }) => customerId))
  const lookedAt = performance.now()
  const tree = await treeOf(runId)
  console.log(`its tree: ${Math.round(performance.now() - lookedAt)} ms`)
  expect(tree.map(({ agent, times, done, calls }) => [agent, times, done, calls])).toEqual([[null, 1, 1, 0], ['lead', 1, 1, 2], ['payments', 500, 500, 1000]])
}, 180_000)
