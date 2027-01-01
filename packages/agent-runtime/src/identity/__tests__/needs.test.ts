import { readPackage } from '@nexgile/agent-spec/files'
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { exampleFiles } from '../../releases/testing/index.ts'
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

test('a step that calls a function of a worker needs the connection of the worker', () => {
  const pkg = refundsPackage()
  const step = { id: 'tax', title: 'Compute the tax', kind: 'code', connection: 'prices', function: 'computeTax', version: '1', with: {}, output: { type: 'object', properties: {} } }
  pkg.workflows.refund!.steps = [{ id: 'both', title: 'Both', kind: 'parallel', branches: [{ steps: [step] }, { steps: [{ ...step, id: 'again' }] }] }] as unknown as AgentPackage['workflows'][string]['steps']
  expect(needsOf(pkg).at(-1)).toMatchObject({ kind: 'workflow', connections: ['prices'] })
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

test('one question over several sources needs each of them, and not the tables that came with the package', () => {
  const files = readPackage(exampleFiles('one-customer'))
  if (!files.ok) throw new Error('the example is broken')
  const pkg = structuredClone(files.package.model) as AgentPackage
  pkg.agents.asker = { ...refundsPackage().agents.reader!, id: 'asker', title: 'asker', tools: ['read:ask-company'] }
  const need = { kind: 'agent', package: 'one-customer', id: 'asker', title: 'asker' } as const
  expect(needsOf(pkg)).toEqual([{ ...need, connections: ['crm', 'erp', 'support'] }])
  expect(missingFor([pkg], [{ kind: 'agent', package: 'one-customer', id: 'asker', connections: { crm: 'crm', support: 'support' } }])).toEqual([{ ...need, connections: ['erp'] }])
  pkg.connections!.connections.support = { kind: 'tables', access: 'itself' } as never
  expect(needsOf(pkg)).toEqual([{ ...need, connections: ['crm', 'erp'] }])
})
