/**
 * The example "returned-goods" (packages/adk/examples), company B of the acceptance (SHP-6). The journey through it with everything around
 * is apps/agent-console/e2e/journey.e2e.ts; here is what needs no Runtime.
 */
import { expect, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import { build } from '@nexgile/adk'
import { FunctionFailure } from '@nexgile/adk/worker'
import returnedGoods from '../../../examples/returned-goods/src/index.ts'
import { valueOf, valueOfReturn, type Goods } from '../../../examples/returned-goods/src/value-of-return.ts'

const files = () => {
  const built = build(returnedGoods)
  if (!built.ok) throw new Error(built.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return built.files
}

test('the package has no findings, and asks for the function in the form in which the worker has it', () => {
  const made = files()
  expect(checkPackage(made).findings).toEqual([])
  const read = readPackage(made)
  if (!read.ok) throw new Error('It cannot be read.')
  const { steps } = read.package.model.workflows['returned-goods']!
  const step = steps.find(({ id }) => id === 'value') as unknown as { function: string; version: string; with: object; output: { properties: object } }
  expect([step.function, step.version]).toEqual([valueOfReturn.name, valueOfReturn.version])
  expect(Object.keys(step.with).sort()).toEqual(['deliveredOn', 'listPrice', 'quantity', 'reason', 'receivedOn'])
  expect(Object.keys(step.output.properties).sort()).toEqual(['amount', 'because'])
})

test('only the workflow and the clerk may book, and nobody who only looks', () => {
  const policy = new TextDecoder().decode(files().get('policies/returns.cedar'))
  const mayBook = policy.split(';').filter((rule) => rule.includes('Action::"book-refund"')).map((rule) => /principal == (\S+),/.exec(rule)![1])
  expect(mayBook).toEqual(['Workflow::"returned-goods"', 'Agent::"shop-clerk"'])
})

const goods = (more: Partial<Goods>): Goods => ({ listPrice: '10.00', quantity: 1, reason: 'not needed', deliveredOn: '2026-11-01', receivedOn: '2026-11-10', ...more })

test.each([
  ['damaged goods, however late', { reason: 'damaged', receivedOn: '2027-02-01' }, '10.00'],
  ['the wrong item, three of them', { reason: 'wrong item', quantity: 3 }, '30.00'],
  ['not needed', {}, '8.00'],
  ['the last day', { receivedOn: '2026-12-01' }, '8.00'],
  ['one day later', { receivedOn: '2026-12-02' }, '0.00'],
  ['parts of a cent are rounded', { listPrice: '0.07' }, '0.06'],
  ['more than a number of JavaScript holds', { reason: 'damaged', listPrice: '90071992547409.93', quantity: 3 }, '270215977642229.79'],
  ['a price without cents', { reason: 'damaged', listPrice: '12' }, '12.00'],
] satisfies Array<[string, Partial<Goods>, string]>)('what the goods are worth: %s', (_, more, amount) => {
  expect(valueOf(goods(more)).amount).toBe(amount)
})

test('a price that is none is a failure that no second try repairs', () => {
  for (const listPrice of ['', '-1.00', '1,00', '1.005', '1e3']) expect(() => valueOf(goods({ listPrice }))).toThrow(FunctionFailure)
})
