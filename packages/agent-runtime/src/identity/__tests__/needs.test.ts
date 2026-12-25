import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { missingFor, needsOf } from '../index.ts'

const agent = (id: string, title = id) => ({ kind: 'agent', package: 'refunds', id, title }) as const

test('an agent needs the connections of its tools, a workflow those of its own steps, and whoever uses no system needs nothing', () => {
  const pkg = refundsPackage()
  pkg.agents['only-thinks'] = { ...pkg.agents.reader!, id: 'only-thinks', tools: ['rule:refund-allowed'] }
  expect(needsOf(pkg)).toEqual([
    { ...agent('refund-agent'), connections: ['ledgerly', 'own-access'] },
    { ...agent('second-agent'), connections: ['ledgerly'] },
    { ...agent('reader'), connections: ['ledgerly'] },
    { kind: 'workflow', package: 'refunds', id: 'refund', title: 'Refund a customer', connections: ['ledgerly'] },
  ])
})

test('an agent needs the connections of what its helpers use for it, because the gateway asks about both', () => {
  const pkg = refundsPackage()
  pkg.agents.lead = { ...pkg.agents.reader!, id: 'lead', title: 'lead', tools: [], team: { helpers: [{ agent: 'reader' }], tools: ['read:get-invoice', 'action:personal-refund'] } }
  expect(needsOf(pkg)).toContainEqual({ ...agent('lead'), connections: ['ledgerly', 'own-access'] })
})

test('a step inside of another one counts, and one of an agent is the need of the agent', () => {
  const pkg = refundsPackage()
  const [work, , book] = pkg.workflows.refund!.steps
  pkg.workflows.refund!.steps = [work!, { id: 'choose', title: 'Choose', kind: 'choose', branches: [{ when: '${true}', steps: [book] }] }] as unknown as AgentPackage['workflows'][string]['steps']
  expect(needsOf(pkg).at(-1)).toMatchObject({ kind: 'workflow', connections: ['ledgerly'] })
  pkg.workflows.refund!.steps = [work!]
  expect(needsOf(pkg).map(({ kind }) => kind)).toEqual(['agent', 'agent', 'agent'])
})

test('what is missing is what an identity does not have, by its package, kind and id', () => {
  const pkg = refundsPackage()
  const has = (id: string, connections: Record<string, string>, change: object = {}) => ({ kind: 'agent' as const, package: 'refunds', id, connections, ...change })
  const missing = missingFor([pkg], [
    has('refund-agent', { ledgerly: 'ledgerly' }),
    has('second-agent', { ledgerly: 'ledgerly-of-second' }),
    has('reader', { ledgerly: 'ledgerly' }, { package: 'claims' }),
    has('refund', { ledgerly: 'ledgerly' }, { kind: 'agent' }),
    // a name that every object of JavaScript has is no connection
    has('constructor', {}),
  ])
  expect(missing).toEqual([
    { ...agent('refund-agent'), connections: ['own-access'] },
    { ...agent('reader'), connections: ['ledgerly'] },
    { kind: 'workflow', package: 'refunds', id: 'refund', title: 'Refund a customer', connections: ['ledgerly'] },
  ])
  expect(missingFor([], [])).toEqual([])
  // in an area for tests: whoever has no identity may use what the area has
  expect(missingFor([pkg], [has('second-agent', {})], ['ledgerly'])).toEqual([{ ...agent('refund-agent'), connections: ['own-access'] }, { ...agent('second-agent'), connections: ['ledgerly'] }])
})
