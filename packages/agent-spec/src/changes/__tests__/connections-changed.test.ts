/** Through which connections a workflow can change something: an action counts, a step with a program of its own too, and what only reads does not. */
import { expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import type { Step, Workflow } from '../../schema/index.ts'
import { connectionsChanged, connectionsReached } from '../index.ts'

const model = readPackage(example('v1/refund')).package.model
const flow = model.workflows.refund!
const workflow = (id: string, ...steps: object[]): Workflow => ({ ...flow, id, steps: steps as Step[], output: {} })
const changedBy = (...all: Workflow[]): string[] => [...connectionsChanged({ ...model, workflows: Object.fromEntries(all.map((one) => [one.id, one])) }, { part: 'workflows', id: all[0]!.id })].sort()

const read = { id: 'look', title: 'Look', kind: 'read', read: 'get-invoice', with: { invoiceId: '1' } }
const book = { id: 'book', title: 'Book', kind: 'action', action: 'book-refund', with: { invoiceId: '1' } }
const code = { id: 'sum', title: 'Sum', kind: 'code', connection: 'counter', function: 'sum', version: '1', output: { type: 'object', properties: {} } }

test('the whole example books in the system of finance, and its reading alone changes nothing there', () => {
  expect([...connectionsChanged(model, { part: 'workflows', id: 'refund' })]).toEqual(['ledgerly'])
  expect(changedBy(workflow('only-reads', read))).toEqual([])
  expect([...connectionsReached({ ...model, workflows: { one: workflow('one', read) } }, { part: 'workflows', id: 'one' })]).toEqual(['ledgerly'])
})

test('a program of the package counts, and an action behind a condition or in a workflow that this one starts', () => {
  expect(changedBy(workflow('one', code))).toEqual(['counter'])
  expect(changedBy(workflow('one', { id: 'maybe', title: 'Maybe', kind: 'choose', branches: [{ id: 'yes', title: 'Yes', when: '${input.invoiceId}', steps: [book] }], otherwise: { steps: [] } }))).toEqual(['ledgerly'])
  expect(changedBy(workflow('one', { id: 'inner', title: 'Inner', kind: 'workflow', workflow: 'two', with: {} }), workflow('two', book, code))).toEqual(['counter', 'ledgerly'])
  // it is there, and this workflow does not come to it
  expect(changedBy(workflow('one', read), workflow('two', book))).toEqual([])
})
