/** Which personal data an agent may read: through its own tools, and through what a step of a workflow hands on to it. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, Step } from '@nexgile/agent-spec/schema'
import { personalDataOf } from '../personal-data.ts'

const FIXTURES = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1')
function fixture(name: string): AgentPackage {
  const folder = join(FIXTURES, name)
  const paths = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(folder, path)).isFile())
  const read = readPackage(new Map(paths.map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, path)))])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const of = (pkg: AgentPackage, agent: string) => personalDataOf({ pkg, agent: pkg.agents[agent]! })
const NAME = { id: 'customer', title: 'Customer', fields: ['name'], from: ['Read a customer'] }

test('an agent reads what its own tool gives, and what is no field of the answer is not named', () => {
  const pkg = fixture('credit-check')
  expect(of(pkg, 'credit-expert')).toEqual({ may: [NAME], unsaid: [] })
  // its helper has a read of the same object that gives payments alone
  expect(of(pkg, 'payment-reader')).toEqual({ may: [], unsaid: [] })
  // the same package is looked at once
  expect(of(pkg, 'credit-expert')).toBe(of(pkg, 'credit-expert'))
})

test('a read that names no business object is said by its title, and a rule is not', () => {
  expect(of(fixture('knowledge'), 'refund-answers')).toEqual({ may: [], unsaid: ['Find the rule for a refund', 'Look into the handbook'] })
  expect(of(fixture('refund'), 'letter-reader')).toEqual({ may: [], unsaid: [] })
})

/** The agent `payment-reader` has no personal data of its own. Here a workflow gives it `value`, behind these steps. */
function given(value: unknown, steps: object[] = [], wrap: (steps: object[]) => object[] = (inside) => inside) {
  const pkg = structuredClone(fixture('credit-check'))
  const customer = pkg.reads['get-customer']!
  pkg.reads['list-customers'] = { ...customer, id: 'list-customers', title: 'List the customers', output: { type: 'object', properties: { rows: { type: 'array', items: customer.output } }, required: ['rows'] } }
  const asked = { id: 'ask', title: 'Ask', kind: 'agent', agent: 'payment-reader', with: { value } }
  const read = [{ id: 'one', title: 'One', kind: 'read', read: 'get-customer', with: {} }, { id: 'all', title: 'All', kind: 'read', read: 'list-customers', with: {} }]
  pkg.workflows['made-up'] = { ...pkg.workflows['check-customer']!, id: 'made-up', steps: [...read, ...steps, ...wrap([asked])] as Step[] }
  const { may, unsaid } = of(pkg, 'payment-reader')
  expect(unsaid).toEqual([])
  return may.map(({ title, fields, from }) => `${title}: ${fields.join(', ')} | ${from.join(', ')}`)
}
const [ONE, ALL] = ['Customer: name | Read a customer', 'Customer: name | List the customers']

test('what a step hands on counts too, and only the part that it hands on', () => {
  expect(given('${steps.one.output.name}')).toEqual([ONE])
  expect(given('Dear ${steps.one.output.name}, thank you')).toEqual([ONE])
  expect(given({ deep: ['${steps.one.output}'] })).toEqual([ONE])
  expect(given('${steps.one.output.customerId}')).toEqual([])
  expect(given('${steps.one.output.note}')).toEqual([])
  expect(given('${input.customerId}')).toEqual([])
  expect(given('Say hello')).toEqual([])
  // a part that the answer does not have: rather one line too many
  expect(given('${steps.one.output.nobody}')).toEqual([ONE])
  // two ways to the same field are one line
  expect(given(['${steps.one.output.name}', '${steps.all.output.rows}'])).toEqual(['Customer: name | Read a customer, List the customers'])
})

test('through a list, an item, a calculation and a file', () => {
  const each = (items: string) => (inside: object[]) => [{ id: 'loop', title: 'Loop', kind: 'each', items, at_once: 1, max: 5, steps: inside }]
  expect(given('${item.name}', [], each('${steps.all.output.rows}'))).toEqual([ALL])
  expect(given('${item.customerId}', [], each('${steps.all.output.rows}'))).toEqual([])
  expect(given('${item}', [], each('${steps.all.output.rows}'))).toEqual([ALL])
  // an `each` in an `each`, and in a branch
  const inBranch = (inside: object[]) => [{ id: 'choose', title: 'Choose', kind: 'choose', branches: [{ id: 'a', title: 'A', when: 'true', steps: each('${steps.all.output.rows}')(inside) }] }]
  expect(given('${item.name}', [], inBranch)).toEqual([ALL])

  const data = (results: object) => [{ id: 'sum', title: 'Sum', kind: 'data', results }]
  const both = data({ who: '${steps.one.output.name}', number: '${steps.one.output.customerId}' })
  expect(given('${steps.sum.output.who}', both)).toEqual([ONE])
  expect(given('${steps.sum.output.number}', both)).toEqual([])
  expect(given('${steps.sum.output}', both)).toEqual([ONE])
  const list = data({ people: { each: '${steps.all.output.rows}', fields: { called: '${item.name}', number: '${item.customerId}' } } })
  expect(given('${steps.sum.output.people}', list)).toEqual([ALL])
  expect(given('${item.called}', list, each('${steps.sum.output.people}'))).toEqual([ALL])
  expect(given('${item.number}', list, each('${steps.sum.output.people}'))).toEqual([])
  // a result that is worked out from another one of the same step, and one from itself
  expect(given('${steps.sum.output.b}', data({ a: '${steps.one.output.name}', b: '${steps.sum.output.a}' }))).toEqual([ONE])
  expect(given('${steps.sum.output.a}', data({ a: '${steps.sum.output.a}' }))).toEqual([])

  expect(given('${steps.file.output}', [{ id: 'file', title: 'File', kind: 'write-file', with: {}, rows: '${steps.all.output.rows}' }])).toEqual([ALL])
  // what another agent answers is a text of its own
  expect(given('${steps.first.output}', [{ id: 'first', title: 'First', kind: 'agent', agent: 'credit-expert', with: { name: '${steps.one.output.name}' } }])).toEqual([])
})

test('a question over tables gives only the personal columns that agents may use', () => {
  const pkg = structuredClone(fixture('figures'))
  const [agent] = Object.keys(pkg.agents) as [string]
  const asked = Object.values(pkg.reads).find(({ call }) => 'question' in call)!
  expect(of(pkg, agent)).toEqual({ may: [], unsaid: [] })
  const open = structuredClone(pkg)
  const id = (asked.call as { question: string[] }).question.find((one) => Object.values(open.objects[one]!.fields).some(({ personal }) => personal === true))!
  const [name, field] = Object.entries(open.objects[id]!.fields).find(([, { personal }]) => personal === true)!
  field.agents_may = ['show']
  expect(of(open, agent).may).toEqual([{ id, title: open.objects[id]!.title, fields: [field.title ?? name], from: [asked.title] }])
})

test('every package of the fixtures can be read, and names only fields that are personal', () => {
  for (const name of readdirSync(FIXTURES)) {
    const pkg = fixture(name)
    for (const agent of Object.keys(pkg.agents)) {
      for (const { id, fields } of of(pkg, agent).may) {
        const personal = Object.entries(pkg.objects[id]!.fields).filter(([, field]) => field.personal === true).map(([one, field]) => field.title ?? one)
        expect(personal).toEqual(expect.arrayContaining(fields))
      }
    }
  }
})
