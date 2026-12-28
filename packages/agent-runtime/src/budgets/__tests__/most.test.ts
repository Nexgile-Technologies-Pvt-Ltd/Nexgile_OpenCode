import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type LimitsOfPackages, mostOfRun } from '../most.ts'

const step = (agent: string, more: object = {}) => ({ id: `ask-${agent}`, title: 'Ask', kind: 'agent', agent, with: {}, ...more })
const agent = (amount: string | null, more: object = {}) => ({ budget: amount === null ? { tokens: 100 } : { money: { amount, currency: 'USD' } }, max_model_calls: 5, model: 'main', ...more })
const LIMITS: LimitsOfPackages = {
  budgetOf: (budget) => ({ costUsd: budget.money?.amount ?? null, tokens: budget.tokens ?? null, ...(budget.money?.currency !== 'USD' && budget.money && { blocked: {} }) }),
  mostTokens: (_, usd) => Number(usd) * 1000,
}
const most = (steps: object[], { agents = { a: agent('1.00'), b: agent('0.25') }, workflows = {}, ...more }: { agents?: object; workflows?: object; budget?: object; on_failure?: object } = {}) =>
  mostOfRun({ agents, workflows: { flow: { steps, ...more }, ...workflows } } as unknown as Pick<AgentPackage, 'agents' | 'workflows'>, 'flow', LIMITS)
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
