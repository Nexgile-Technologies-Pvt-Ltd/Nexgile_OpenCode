import { expect, test } from 'bun:test'
import { good } from '../../check/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import { IdSchema } from '../../schema/index.ts'
import { chatAgentOf, chatAgents, chatWorkflowId, withChats } from '../index.ts'

const read = (name: Parameters<typeof good>[0]) => {
  const result = readPackage(good(name))
  if (!result.ok) throw new Error(`${name} has problems.`)
  return result.package.model
}

test('an agent that people talk with has a workflow of one step', () => {
  const pkg = read('helpdesk')
  const before = structuredClone(pkg)
  const { workflows, ...rest } = withChats(pkg)
  expect(Object.keys(workflows)).toEqual(['chat:refunds'])
  expect(workflows['chat:refunds']).toEqual({
    id: 'chat:refunds', title: 'Conversation with Refunds', description: 'Answers questions about invoices and returns, and books refunds.',
    time_zone: 'Europe/Berlin', case: { key: '${run.id}', keep: '30d' }, triggers: [], input: { type: 'object', properties: {} },
    steps: [{ id: 'answer', title: 'Refunds', kind: 'agent', agent: 'refunds' }], deadline: '800d',
    budget: { money: { amount: '2.00', currency: 'EUR' }, tokens: 400_000 },
  })
  // nothing else is different, and what was read stays as it was
  expect({ ...rest, workflows: pkg.workflows }).toEqual(pkg)
  expect(pkg).toEqual(before)
})

test('a package that nobody talks with is the same object', () => {
  for (const name of ['smallest', 'refund', 'complaints', 'credit', 'everything'] as const) {
    const pkg = read(name)
    expect(chatAgents(pkg)).toEqual([])
    expect(withChats(pkg)).toBe(pkg)
  }
})

test('no file can take the name of a conversation', () => {
  expect(chatWorkflowId('refunds')).toBe('chat:refunds')
  expect(chatAgentOf('chat:refunds')).toBe('refunds')
  for (const other of ['refunds', 'chat', 'chat-refunds', '']) expect(chatAgentOf(other)).toBeNull()
  expect(IdSchema.safeParse(chatWorkflowId('refunds')).success).toBeFalse()
})
