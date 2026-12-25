/** A team at work with the real parts of the Runtime (TMS-1). Only the models and the business system are made up. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { verifyRecord } from '../../record/index.ts'
import { ScriptedModel } from '../../testing/index.ts'
import { whoAskedWhom } from '../index.ts'
import { asks, creditPackage, CUSTOMER, GOOD, happened, inFile, inOrder, modelOf, says, TEXT } from './credit.ts'
import { CreditWorld } from './credit-world.ts'

let c: CreditWorld
beforeAll(async () => {
  c = await CreditWorld.open()
}, 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.note = ''
  c.notes.length = 0
})

const PACKAGE = creditPackage()

test('the five agents of the example do their work, and the database holds what they did cost and who may write', async () => {
  const runId = await c.start(PACKAGE, modelOf(PACKAGE, GOOD))
  expect(await c.w.over(runId)).toMatchObject({ result: 'done', problem: null })
  expect(c.notes).toEqual([TEXT])

  const spent = (await c.w.events(runId, 'model.called')).map(({ costUsd }) => Math.round(Number(costUsd) * 1e9)).reduce((total, one) => total + one, 0)
  expect(spent).toBeGreaterThan(0)
  const budgets = (await c.w.sql`select key, (used_usd * 1000000000)::bigint::text as used from budgets where run_id = ${runId} order by key`) as Array<{ key: string; used: string }>
  // the budget of the case, and that of the agent with its helpers: here they are all agents of the case
  expect(budgets).toEqual([{ key: 'assess', used: String(spent) }, { key: 'case@0', used: String(spent) }])
  expect(await c.w.sql`select 1 from budget_calls where run_id = ${runId}`).toHaveLength(0)
  expect(Array.from(await c.w.sql`select object, step, agent_id, given_to from write_rights where run_id = ${runId}`)).toEqual([{ object: 'customer', step: 'assess', agent_id: 'lead', given_to: null }])
  // what the step cost stands at the step of the workflow
  const step = (await c.w.steps(runId)).find(({ key }) => key === 'assess')!
  expect(Math.round(Number(step.costUsd) * 1e9)).toBe(spent)
})

test('the process ends again and again while the team is at work: everything happens once, and each agent has cost the same', async () => {
  const played = async (meanwhile: (runId: string) => Promise<void> = async () => {}) => {
    c.note = ''
    c.notes.length = 0
    const runId = await c.start(PACKAGE, modelOf(PACKAGE, GOOD))
    while ((await c.w.engine.result(runId)) === null) {
      await meanwhile(runId)
      await Bun.sleep(5)
    }
    const tree = await c.w.t.store.inArea('finance', (tx) => whoAskedWhom(tx, runId))
    const places = tree.map((place) => JSON.stringify(place)).sort()
    return { runId, end: { result: await c.w.over(runId), notes: [...c.notes], happened: happened(await c.w.kept(runId)), places } }
  }
  const whole = await played()
  expect(whole.end).toMatchObject({ result: { result: 'done' }, notes: [TEXT] })
  expect(whole.end.places).toHaveLength(6)
  let [stops, kept] = [0, 0]
  const often = await played(async (runId) => {
    const now = await c.w.engineSteps(runId)
    // each new program waits a second until it takes over. `stopped.test.ts` stops at every single step
    if (now < kept + 3) return
    kept = now
    stops++
    await c.restart()
  })
  expect(stops).toBeGreaterThan(8)
  // a read whose answer nobody kept any more is done again, and the record has both. Nothing else happens twice, and above all not the note
  const isAgain = (line: string, at: number, all: readonly string[]): boolean => line === all[at - 1] && line.includes('"action.done"') && !line.includes('assess/clerk/1/tool-2')
  expect({ ...often.end, happened: often.end.happened.filter((...line) => !isAgain(...line)) }).toEqual(whole.end)
  expect((await verifyRecord({ store: c.w.t.store }, { areaId: 'finance', runId: often.runId })).problem).toBeNull()
  // nobody has a right or a call in a budget any more that a program left behind
  expect(Array.from(await c.w.sql`select agent_id, given_to from write_rights where run_id = ${often.runId}`)).toEqual([{ agent_id: 'lead', given_to: null }])
}, 120_000)

test('a person who lets a run go on whose budget was used up gives it the budget once more', async () => {
  const pkg = creditPackage(inFile('workflows/credit.yaml', 'amount: "3.00"', 'amount: "0.04"'))
  let again = 0
  const models = modelOf(pkg, { ...GOOD, lead: (request, place, signal) => (again === 0 ? asks([place % 2 === 0 ? 'payments' : 'orders', { customerId: `C-${place}` }]) : GOOD.lead!(request, place, signal)) })
  const runId = await c.start(pkg, models)
  await c.w.over(runId)
  expect((await c.w.events(runId, 'run.finished')).at(-1)).toMatchObject({ result: 'failed', problem: { code: 'budget_reached' } })
  expect(c.notes).toEqual([])

  again = 1
  expect(await c.w.engine.retryStep({ runId, step: 'assess@end', by: 'lea', reason: 'It may cost this once more.' })).toBe('started')
  await c.w.until(async () => (await c.w.row(runId)).state === 'done', 'the end of the run')
  expect(c.notes).toEqual([TEXT])
  const budgets = (await c.w.sql`select key from budgets where run_id = ${runId} and key like 'case%' order by key`) as Array<{ key: string }>
  expect(budgets.map(({ key }) => key)).toEqual(['case@0', 'case@1'])
}, 60_000)

test('a helper that has the action but was not given the right changes nothing, and nor does the agent while its helper has it', async () => {
  // `orders` can write too. The clerk is at work when it tries.
  const pkg = creditPackage((path, text) => {
    if (path === 'agents/orders.yaml') return text.replace('mode: read', 'mode: act').replace('tools: [read:find-orders]', 'tools: [read:find-orders, action:write-note]')
    return path === 'policies/finance.cedar' ? `${text}\npermit (principal == Agent::"orders", action == Action::"write-note", resource);\n` : text
  })
  const models = modelOf(pkg, { ...GOOD, orders: inOrder(asks(['write-note', { ...CUSTOMER, note: 'Mine.' }]), says({ open: 0, summary: 'x' })) })
  const runId = await c.start(pkg, models)
  expect((await c.w.over(runId)).result).toBe('done')
  expect(c.notes).toEqual([TEXT])
  const refusals = (await c.w.events(runId, 'action.refused')).map(({ problem }) => problem.code)
  expect(refusals).toEqual(['not_the_writer'])
})

test('a run inside a run that a person lets go on has the budget of the case around it once more', async () => {
  const letter = (id: string) => `- { id: ${id}, title: ${id}, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }`
  const pkg = packageWith(
    workflowFile('flow', `${letter('one')}\n- { id: in, title: In, kind: workflow, workflow: inner, with: {} }`, 'budget: { money: { amount: "0.024", currency: USD } }'),
    workflowFile('inner', letter('two')),
  )
  // each call costs a tenth of a cent and could cost two
  const spent: number[] = []
  c.w.outside.models = {
    highestCost: async () => ({ kind: 'cost', usd: '0.02' }),
    call: async (request, signal) => {
      const answer = await new ScriptedModel([says({ amount: '10.00', reason: 'broken' })]).call(request, signal)
      spent.push(1)
      return { ...answer, costUsd: spent.length === 1 ? '0.005' : '0.001' }
    },
  }
  const runId = await c.w.start(pkg)
  const inner = async () => ((await c.w.sql`select id, state from runs where parent_run_id = ${runId}`) as Array<{ id: string; state: string }>)[0]
  await c.w.over(runId)
  expect(spent).toHaveLength(1)
  const { id } = (await inner())!
  expect(await c.w.engine.retryStep({ runId: id, step: 'two@end', by: 'lea', reason: 'Once more.' })).toBe('started')
  await c.w.until(async () => (await inner())!.state === 'done', 'the end of the run inside')
  const budgets = (await c.w.sql`select run_id, key from budgets where run_id in (${runId}, ${id}) order by key`) as Array<{ run_id: string; key: string }>
  expect(budgets).toEqual([{ run_id: runId, key: 'case@0' }, { run_id: runId, key: `case@0+1@${id}` }] as never)
}, 60_000)
