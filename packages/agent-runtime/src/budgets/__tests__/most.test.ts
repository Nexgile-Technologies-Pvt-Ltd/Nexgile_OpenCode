import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type LimitsOfPackages, mostOfRun } from '../most.ts'

const step = (agent: string, more: object = {}) => ({ id: `ask-${agent}`, title: 'Ask', kind: 'agent', agent, with: {}, ...more })
const agent = (amount: string | null, more: object = {}) => ({ budget: amount === null ? { tokens: 100 } : { money: { amount, currency: 'USD' } }, max_model_calls: 5, model: 'main', ...more })
const LIMITS: LimitsOfPackages = {
  budgetOf: (budget) => ({ costUsd: budget.money?.amount ?? null, tokens: budget.tokens ?? null, ...(budget.money?.currency !== 'USD' && budget.money && { blocked: {} }) }),
  mostTokens: (_, usd) => Number(usd) * 1000,
}
const pkg = (name: string, parts: { agents: object; workflows: object }) => ({ manifest: { name }, ...parts }) as unknown as Pick<AgentPackage, 'manifest' | 'agents' | 'workflows'>
const call = (name: string, workflow: string, release = '^1.0') => ({ id: `call-${workflow}`, title: 'Call', kind: 'workflow', package: name, release, workflow, expects: {}, with: {} })
const OTHERS: Record<string, ReturnType<typeof pkg>> = {
  // an agent with the name of one of ours, and flows that go on to a third package, and back
  credit: pkg('credit', { agents: { a: agent('0.10') }, workflows: { flow: { steps: [step('a')] }, twice: { steps: [step('a'), step('a')], budget: { money: { amount: '0.15', currency: 'USD' } } }, deep: { steps: [call('ledger', 'look')] }, back: { steps: [call('own', 'flow')] } } }),
  ledger: pkg('ledger', { agents: { c: agent('0.01') }, workflows: { look: { steps: [step('c')] } } }),
}
const most = (steps: object[], { agents = { a: agent('1.00'), b: agent('0.25') }, workflows = {}, ...more }: { agents?: object; workflows?: object; budget?: object; on_failure?: object } = {}) =>
  mostOfRun(pkg('own', { agents, workflows: { flow: { steps, ...more }, ...workflows } }), 'flow', LIMITS, (call) => {
    // 3.0 has never been there
    if (call.release === '^3.0') return null
    return OTHERS[call.package]!
  })
const usd = (...args: Parameters<typeof most>): string => most(...args).usd

test('the steps one after the other, and each as often as it is tried', () => {
  expect(most([step('a'), step('b'), { id: 'x', kind: 'action' }])).toEqual({ usd: '1.25', tokens: 1250, agents: { a: { usd: '1.00', tokens: 1000 }, b: { usd: '0.25', tokens: 250 } } })
  expect(usd([step('a', { retry: { attempts: 3 } })])).toBe('3.00')
  expect(most([{ id: 'end', kind: 'end' }])).toEqual({ usd: '0.00', tokens: 0, agents: {} })
})

test('of the branches of a choice the dearest one, of those side by side all of them', () => {
  const branches = [{ steps: [step('a')] }, { steps: [step('b'), step('b')] }]
  expect([usd([{ id: 'c', kind: 'choose', branches }]), usd([{ id: 'c', kind: 'choose', branches, otherwise: { steps: [step('a'), step('b')] } }]), usd([{ id: 'p', kind: 'parallel', branches }])]).toEqual(['1.00', '1.25', '1.50'])
  // the dearest one for each agent, too
  expect(most([{ id: 'c', kind: 'choose', branches }]).agents).toEqual({ a: { usd: '1.00', tokens: 1000 }, b: { usd: '0.50', tokens: 500 } })
})

test('a list and a loop as often as they may go round, also one in the other', () => {
  expect(usd([{ id: 'e', kind: 'each', max: 20, steps: [step('b')] }])).toBe('5.00')
  expect(usd([{ id: 'e', kind: 'each', max: 20, steps: [{ id: 'r', kind: 'repeat', max: 3, steps: [step('b')] }] }])).toBe('15.00')
  // and never more than a number holds exactly
  const huge = most([{ id: 'e', kind: 'each', max: 100_000, steps: [{ id: 'r', kind: 'each', max: 100_000, steps: [{ id: 's', kind: 'each', max: 100_000, steps: [step('a')] }] }] }])
  expect([Number.isSafeInteger(huge.tokens), Number(huge.usd)]).toEqual([true, 1_000_000])
})

test('what is done after a failure, of a step and of the workflow', () => {
  expect(usd([step('b', { on_failure: { steps: [step('a')] } })])).toBe('1.25')
  expect(usd([step('b', { on_failure: 'go_on' })], { on_failure: { steps: [step('a')] } })).toBe('1.25')
})

test('the runs that a step starts, and never one in itself', () => {
  const workflows = { inner: { steps: [step('a')] }, circle: { steps: [step('b'), { id: 'w', kind: 'workflow', workflow: 'circle' }] } }
  expect(usd([{ id: 'w', kind: 'workflow', workflow: 'inner' }, step('b')], { workflows })).toBe('1.25')
  expect(usd([{ id: 'w', kind: 'workflow', workflow: 'circle' }], { workflows })).toBe('0.25')
  expect(usd([{ id: 'w', kind: 'workflow', workflow: 'nowhere' }], { workflows })).toBe('0.00')
})

test('the budget of the workflow holds the whole of it', () => {
  expect(most([{ id: 'e', kind: 'each', max: 20, steps: [step('b')] }, step('a')], { budget: { money: { amount: '2.00', currency: 'USD' } } })).toEqual({ usd: '2.00', tokens: 6000, agents: { a: { usd: '1.00', tokens: 1000 }, b: { usd: '2.00', tokens: 5000 } } })
  expect(most([step('a')], { budget: { tokens: 300 } })).toEqual({ usd: '1.00', tokens: 300, agents: { a: { usd: '1.00', tokens: 300 } } })
})

test('helpers work with the budget of the agent that asks them', () => {
  const agents = { a: agent('1.00', { team: { helpers: [{ agent: 'b' }, { agent: 'gone' }] } }), b: agent('9.00', { team: { helpers: [{ agent: 'a' }] } }) }
  expect(most([step('a')], { agents })).toEqual({ usd: '1.00', tokens: 1000, agents: { a: { usd: '1.00', tokens: 1000 }, b: { usd: '1.00', tokens: 1000 } } })
})

test('an agent whose money nobody can count makes no call, and one with tokens alone has these', () => {
  expect(most([step('a')], { agents: { a: { ...agent('1.00'), budget: { money: { amount: '1.00', currency: 'CHF' } } } } })).toMatchObject({ usd: '0.00', tokens: 0 })
  expect(most([step('a')], { agents: { a: agent(null) } })).toMatchObject({ usd: '0.00', tokens: 100 })
})

test('a flow of another package belongs to the run too, and its agents are none of ours', () => {
  const [other, both] = [most([call('credit', 'flow')]), most([step('a'), call('credit', 'flow')])]
  expect(other).toEqual({ usd: '0.10', tokens: 100, agents: {} })
  expect(both).toEqual({ usd: '1.10', tokens: 1100, agents: { a: { usd: '1.00', tokens: 1000 } } })
  // it keeps to its own budget, in a loop as often as it can be called, and further down in a third package
  expect(usd([{ id: 'e', kind: 'each', max: 100, steps: [call('credit', 'twice')] }])).toBe('15.00')
  expect(usd([call('credit', 'deep')])).toBe('0.01')
  // our own budget holds above it
  expect(usd([call('credit', 'flow')], { budget: { money: { amount: '0.05', currency: 'USD' } } })).toBe('0.05')
})

test('nothing for a package that is not there, and nothing without an end when one calls back', () => {
  expect(usd([step('b'), call('credit', 'flow', '^3.0')])).toBe('0.25')
  expect(usd([call('credit', 'back')])).toBe('0.00')
})

test('helpers of helpers work with the budget of the step, and a helper of another package is not one of our agents', () => {
  const agents = { a: agent('1.00', { team: { helpers: [{ agent: 'b' }, { package: 'credit', release: '^1.0', agent: 'c', expects: {} }] } }), b: agent('0.25', { team: { helpers: [{ agent: 'd' }] } }), c: agent('9.00'), d: agent('0.10') }
  expect(most([step('a')], { agents })).toEqual({ usd: '1.00', tokens: 1000, agents: { a: { usd: '1.00', tokens: 1000 }, b: { usd: '1.00', tokens: 1000 }, d: { usd: '1.00', tokens: 1000 } } })
})
