/** One budget for a case (TMS-1), broken on purpose: ten helpers, steps side by side, runs inside a run, and a program that stops in a call. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ModelClient } from '../../contracts/index.ts'
import { agentRequests } from '../../agent-step/index.ts'
import { unweighable } from '../../agent-step/budget.ts'
import { flow, packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { ManualClock, MemoryBudgets, MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions, ScriptedModel, type ScriptedAnswer } from '../../testing/index.ts'
import { budgetCases } from './budget-cases.ts'
import { allOf, asks, creditPackage, CUSTOMER, GOOD, inFile, INPUT, MadeUpShop, modelOf, says, type Scripts } from './credit.ts'

const clock = new ManualClock()
let runs = 0
const budgets = new MemoryBudgets(clock)
budgetCases('in memory', () => ({ budgets, newRun: async () => `run-${++runs}`, forward: (ms) => clock.advance(ms) }))

/** Money of each call that the record knows, as the numbers that a person adds up. */
function costsOf(workflows: MemoryWorkflows): Array<{ agent: string; usd: number; tokens: number }> {
  return workflows.record.events.flatMap(({ event, actor }) => {
    if (event.type !== 'model.called') return []
    const { usage } = event
    return [{ agent: actor.kind === 'agent' ? actor.id : actor.kind, usd: Number(event.costUsd), tokens: usage ? usage.input + usage.output : 0 }]
  })
}
const sum = (list: number[]) => list.reduce((total, one) => total + one, 0)

/** Counts how many calls of the model are at work at one time. */
class Watched implements ModelClient {
  now = 0
  most = 0
  constructor(private readonly inner: ModelClient) {}
  highestCost: ModelClient['highestCost'] = (request) => this.inner.highestCost(request)
  call: ModelClient['call'] = async (request, signal) => {
    this.most = Math.max(this.most, ++this.now)
    try {
      await Bun.sleep(1)
      return await this.inner.call(request, signal)
    } finally {
      this.now--
    }
  }
}

const TEN = Array.from({ length: 10 }, (_, at) => `reader-${at + 1}`)
const RICH = 'budget: { money: { amount: "500.00", currency: USD } }'

/** The agent `lead` with ten helpers. None of them would ever reach a budget of its own. */
function tenHelpers(caseBudget: string): AgentPackage {
  const payments = creditPackage().agents.payments!
  const helper = (id: string) => `id: ${id}
title: Reads as ${id}
role: You are ${id}.
instructions: You are ${id}, and you read the payments.
model: main
mode: read
tools: [read:find-payments]
input: ${JSON.stringify(payments.input)}
output: ${JSON.stringify(payments.output)}
${RICH}
max_model_calls: 100
`
  return creditPackage(
    allOf(
      inFile('agents/lead.yaml', '    - { agent: payments }\n', TEN.map((id) => `    - { agent: ${id} }\n`).join('')),
      inFile('agents/lead.yaml', 'budget: { money: { amount: "2.00", currency: USD } }', RICH),
      inFile('agents/lead.yaml', 'at_once: 3', 'at_once: 10'),
      inFile('workflows/credit.yaml', 'budget: { money: { amount: "3.00", currency: USD }, tokens: 5000000 }', caseBudget),
    ),
    Object.fromEntries(TEN.map((id) => [`agents/${id}.yaml`, helper(id)])),
  )
}

describe('a case with ten helpers', () => {
  const eager: Scripts = {
    ...GOOD,
    ...Object.fromEntries(TEN.map((id) => [id, (_request: unknown, place: number): ScriptedAnswer => (place < 8 ? asks(['find-payments', CUSTOMER]) : says({ late: 0, summary: id }))])),
    lead: (_request, place) => (place === 0 ? asks(...TEN.map((id) => [id, CUSTOMER] as [string, typeof CUSTOMER])) : says({ reliable: 'good', why: 'x' })),
  }
  const play = async (caseBudget: string, input = '30') => {
    const pkg = tenHelpers(caseBudget)
    const models = new Watched(modelOf(pkg, eager, { prices: { input, output: '0' } }))
    const shop = new MadeUpShop()
    const workflows = new MemoryWorkflows(pkg, { models, gateway: new MemoryGateway({ reads: shop.reads, actions: shop.actions }) })
    const result = await workflows.run('credit', INPUT)
    return { result, models, workflows, costs: costsOf(workflows) }
  }

  test('does not cost more than its budget of 1 US dollar, though each one alone would be far below its own', async () => {
    const { result, models, costs, workflows } = await play('budget: { money: { amount: "1.00", currency: USD } }')
    expect(result).toMatchObject({ result: 'failed', problem: { code: 'budget_reached', message: expect.stringContaining('The case, by the workflow "credit", may cost 1.00 US dollars') } })
    const spent = sum(costs.map(({ usd }) => usd))
    // it was used, by most of them, side by side, and never passed: also not by the calls that were at work when it ended
    expect(spent).toBeGreaterThan(0.6)
    expect(spent).toBeLessThanOrEqual(1)
    expect(new Set(costs.map(({ agent }) => agent)).size).toBe(11)
    expect(models.most).toBeGreaterThan(2)
    // every call that began is settled
    const state = workflows.budgets.stateOf({ runId: 'run-credit', key: 'case@0' })
    expect(state.open).toEqual({ cost: 0, tokens: 0 })
    expect(state.cost / 1e9).toBeCloseTo(spent, 6)
  })

  test('without a budget for the case, the same work costs more than that', async () => {
    const { result, costs } = await play('')
    expect(result.result).toBe('done')
    expect(sum(costs.map(({ usd }) => usd))).toBeGreaterThan(1)
  })

  test('with enough money, the end does not depend on how the calls wait for each other', async () => {
    const { result, costs, models } = await play('budget: { money: { amount: "4.00", currency: USD } }')
    expect(result.result).toBe('done')
    expect(costs).toHaveLength(92)
    expect(models.most).toBeGreaterThan(2)
  })

  test('does not use more tokens than its budget has', async () => {
    const { result, costs } = await play('budget: { money: { amount: "400.00", currency: USD }, tokens: 30000 }')
    expect(result).toMatchObject({ result: 'failed', problem: { code: 'too_many_tokens' } })
    expect(sum(costs.map(({ tokens }) => tokens))).toBeLessThanOrEqual(30_000)
    expect(sum(costs.map(({ tokens }) => tokens))).toBeGreaterThan(15_000)
  })
})

describe('the budget of an agent', () => {
  test('is also for its helpers', async () => {
    const pkg = creditPackage(allOf(inFile('agents/lead.yaml', 'amount: "2.00"', 'amount: "0.50"'), inFile('workflows/credit.yaml', 'amount: "3.00"', 'amount: "300.00"'), ...['payments', 'orders', 'letters'].map((id) => inFile(`agents/${id}.yaml`, 'amount: "0.40"', 'amount: "40.00"'))))
    const again = (tool: string): Scripts[string] => (_request, place) => (place < 5 ? asks([tool, CUSTOMER]) : says({ late: 0, open: 0, complaints: 0, summary: '' }))
    const models = modelOf(pkg, { ...GOOD, payments: again('find-payments'), orders: again('find-orders'), letters: again('find-letters') }, { prices: { input: '40', output: '0' } })
    const shop = new MadeUpShop()
    const workflows = new MemoryWorkflows(pkg, { models, gateway: new MemoryGateway({ reads: shop.reads, actions: shop.actions }) })
    expect(await workflows.run('credit', INPUT)).toMatchObject({ result: 'failed', problem: { code: 'budget_reached' } })
    const costs = costsOf(workflows)
    expect(sum(costs.map(({ usd }) => usd))).toBeLessThanOrEqual(0.5)
    expect(sum(costs.map(({ usd }) => usd))).toBeGreaterThan(0.2)
    expect(shop.notes).toEqual([])
    // it holds while the helpers are at work, and not only when they are back
    const why = workflows.record.of('run-credit', 'step.finished').flatMap(({ step, problem }) => (/^assess\//.test(step) && problem ? [problem.message] : []))
    expect(why).toContainEqual(expect.stringContaining('The agent "lead" with its helpers may cost 0.50 US dollars'))
  })
})

describe('the budget of a case', () => {
  const letter = (id: string) => `{ id: ${id}, title: ${id}, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }`
  const list = (...ids: string[]) => ids.map((id) => `- ${letter(id)}`).join('\n')
  const budgetFor = (calls: number) => `budget: { money: { amount: "${(MOST + ONE * (calls - 0.5)).toFixed(6)}", currency: USD } }`
  /** What one call of the agent `letter-reader` costs here, and what it could cost before it leaves. */
  let [ONE, MOST] = [0, 0]
  const played = async (pkg: AgentPackage, stopIn?: number) => {
    const inner = new ScriptedModel(() => says({ amount: '10.00', reason: 'broken' }), { prices: { input: '10', output: '0' } })
    let calls = 0
    const models: ModelClient = {
      async highestCost(request) {
        const cost = await inner.highestCost(request)
        if (cost.kind === 'cost') MOST = Number(cost.usd)
        return cost
      },
      async call(request, signal) {
        if (++calls === stopIn) void workflows.engine.stop()
        return inner.call(request, signal)
      },
    }
    const workflows = new MemoryWorkflows(pkg, { models })
    const result = await workflows.run('flow', { list: ['a', 'b', 'c', 'd', 'e', 'f'] })
    const costs = costsOf(workflows)
    return { result, workflows, calls: costs.length, spent: sum(costs.map(({ usd }) => usd)) }
  }
  beforeAll(async () => {
    const { result, spent, calls } = await played(flow(list('one', 'two', 'three', 'four')))
    expect({ result: result.result, calls }).toEqual({ result: 'done', calls: 4 })
    ONE = spent / 4
    expect(MOST).toBeGreaterThan(ONE)
  })

  test('is for all of its steps, one after the other', async () => {
    const { result, calls } = await played(flow(list('one', 'two', 'three', 'four'), budgetFor(2)))
    expect(result).toMatchObject({ result: 'failed', problem: { code: 'budget_reached', details: { step: 'three' } } })
    expect(calls).toBe(2)
    expect((await played(flow(list('one', 'two', 'three', 'four'), budgetFor(4)))).result.result).toBe('done')
  })

  test('is for steps side by side, which wait for what the others give back', async () => {
    const sides = `- { id: both, title: Both, kind: each, items: "\${input.list}", max: 6, at_once: 6, steps: [${letter('read')}] }`
    const free = await played(flow(sides, budgetFor(6)))
    expect(free).toMatchObject({ result: { result: 'done' }, calls: 6 })
    const { result, calls } = await played(flow(sides, budgetFor(3)))
    expect(result).toMatchObject({ result: 'failed', problem: { message: expect.stringContaining('The case, by the workflow "flow", may cost') } })
    expect(calls).toBe(3)
  })

  test('is for the runs that a step starts too, and each budget on the way counts', async () => {
    const inside = (outer: string, inner: string) =>
      packageWith(
        workflowFile('flow', `${list('one')}\n- { id: in, title: In, kind: workflow, workflow: inner, with: {} }\n${list('two')}`, outer),
        workflowFile('inner', list('three', 'four'), inner),
      )
    expect(await played(inside('', ''))).toMatchObject({ result: { result: 'done' }, calls: 4 })
    expect(await played(inside(budgetFor(4), budgetFor(2)))).toMatchObject({ result: { result: 'done' }, calls: 4 })
    // the budget of the case ends the run inside
    const outer = await played(inside(budgetFor(2), budgetFor(2)))
    expect(outer).toMatchObject({ result: { result: 'failed', problem: { code: 'run_failed', message: expect.stringContaining('The case, by the workflow "flow", may cost') } }, calls: 2 })
    // the one of the run inside ends only that
    const inner = await played(inside(budgetFor(4), budgetFor(1)))
    expect(inner).toMatchObject({ result: { problem: { message: expect.stringContaining('The case, by the workflow "inner", may cost') } }, calls: 2 })
  })

  test('counts a call with the most that it can cost when the program stops in the middle of it', async () => {
    const { result, workflows, calls } = await played(flow(list('one', 'two'), budgetFor(2)), 1)
    // the call whose answer nobody got was paid too, so there is no room for the second step
    expect(result).toMatchObject({ result: 'failed', problem: { code: 'budget_reached' } })
    expect(calls).toBeLessThan(2)
    const state = workflows.budgets.stateOf({ runId: 'run-flow', key: 'case@0' })
    expect(state.cost / 1e9).toBeGreaterThanOrEqual(MOST)
  })

  test('in a currency whose worth nobody wrote down lets no call begin, and neither does a model without a price', async () => {
    const pkg = flow(list('one'), 'budget: { money: { amount: "100.00", currency: GBP } }')
    const agents = (pounds: string | null) => agentRequests({ dollarsFor: (currency) => (currency === 'GBP' ? pounds : '1.10') })
    const { result, workflows } = await run(pkg, { agents: agents(null) })
    expect(result).toMatchObject({ result: 'failed', problem: { code: 'price_unknown', message: expect.stringContaining('The budget is in GBP') } })
    expect(costsOf(workflows)).toEqual([])
    expect((await run(pkg, { agents: agents('1.30') })).result.result).toBe('done')
    // an agent without a budget of money can still work under one of the case
    const shared = [{ runId: 'run-1', key: 'case@0', owner: 'The case', costUsd: '1.00', tokens: null }]
    expect(unweighable(shared, { cost: null, tokens: 5 })).toMatchObject({ code: 'price_unknown', message: expect.stringContaining('The case has a budget of money') })
    expect(unweighable([{ ...shared[0]!, costUsd: null, tokens: 7 }], { cost: null, tokens: 5 })).toBeNull()
  })
})

async function run(pkg: AgentPackage, options: MemoryWorkflowsOptions) {
  const workflows = new MemoryWorkflows(pkg, { models: new ScriptedModel(() => says({ amount: '10.00', reason: 'broken' })), ...options })
  return { result: await workflows.run('flow'), workflows }
}
