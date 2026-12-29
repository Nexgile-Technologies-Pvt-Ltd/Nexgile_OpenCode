/** The workflow around a test of one action, for an action that says for whom it is (FIN-7, docs/agents/tests.md). */
import { expect, test } from 'bun:test'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { runnableOf } from '../agent-alone.ts'

test('the person is no input of the test: the Runtime writes them in, as in every run', () => {
  const pkg = structuredClone(packageWith())
  const { input } = pkg.actions['book-refund']!
  Object.assign(input.properties, { askedBy: { type: 'string', from_person: 'email' } })
  input.required!.push('askedBy')
  const alone = runnableOf(pkg, { id: 'one', title: 'One', action: 'book-refund', input: { invoiceId: 'INV-1', amount: '10.00' }, expect: {} } as PackageTest)
  const workflow = alone.pkg.workflows[alone.workflow]!
  expect(Object.keys(workflow.input.properties)).toEqual(Object.keys(input.properties).filter((name) => name !== 'askedBy'))
  expect((workflow.steps[0] as { with: object }).with).not.toHaveProperty('askedBy')
  // the action itself still has it
  expect(alone.pkg.actions['book-refund']!.input.properties).toHaveProperty('askedBy')
})
