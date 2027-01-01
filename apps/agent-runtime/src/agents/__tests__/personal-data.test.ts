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

test('through a ranking, a function, and what the workflow remembers', () => {
  const each = (items: string) => (inside: object[]) => [{ id: 'loop', title: 'Loop', kind: 'each', items, at_once: 1, max: 5, steps: inside }]
  const rank = [{ id: 'first', title: 'First', kind: 'rank', items: '${steps.all.output.rows}', by: 'Who waits longest.', max: 5, model: 'main' }]
  expect(given('${steps.first.output.best.name}', rank)).toEqual([ALL])
  expect(given('${steps.first.output.best.customerId}', rank)).toEqual([])
  expect(given('${steps.first.output.entries}', rank)).toEqual([ALL])
  expect(given('${item.entry.name}', rank, each('${steps.first.output.entries}'))).toEqual([ALL])
  expect(given('${item.entry.customerId}', rank, each('${steps.first.output.entries}'))).toEqual([])
  // nobody can see into a function: what goes in may come out
  const code = (value: string) => [{ id: 'own', title: 'Own', kind: 'code', connection: 'code', function: 'sort', version: '1', with: { value }, output: { type: 'object', properties: {} } }]
  expect(given('${steps.own.output}', code('${steps.one.output.name}'))).toEqual([ONE])
  expect(given('${steps.own.output}', code('${steps.one.output.customerId}'))).toEqual([])
  const remember = (rest: object) => [{ id: 'keep', title: 'Keep', kind: 'remember', name: 'last', ...rest }]
  expect(given('${kept.last}', remember({ set: '${steps.one.output.name}' }))).toEqual([ONE])
  expect(given('${steps.keep.output}', remember({ put: '${steps.one.output.name}' }))).toEqual([ONE])
  expect(given('${kept.last}', remember({ set: '${steps.one.output.customerId}' }))).toEqual([])
  expect(given('${kept.other}', remember({ set: '${steps.one.output.name}' }))).toEqual([])
  // a value that is made of itself ends
  expect(given('${kept.last}', remember({ set: '${kept.last}' }))).toEqual([])
})

test('through the key and the title of a document that a step keeps in a knowledge base', () => {
  const keep = { id: 'keep', title: 'Keep', kind: 'keep-in-knowledge', connection: 'solved', text: '${steps.all.output.rows}' }
  expect(given('${steps.keep.output.key}', [{ ...keep, key: 'about-${steps.one.output.name}' }])).toEqual([ONE])
  // its text does not come back
  expect(given('${steps.keep.output}', [{ ...keep, key: 'about-${steps.one.output.customerId}' }])).toEqual([])
  expect(given('${steps.keep.output.documents}', [{ ...keep, items: '${steps.all.output.rows}', key: '${item.name}' }])).toEqual([ALL])
  // another step has written the title that a look finds
  const look = { id: 'look', title: 'Look', kind: 'keep-in-knowledge', connection: 'solved', key: 'about', look: true }
  expect(given('${steps.look.output.title}', [{ ...keep, key: 'about', name: 'About ${steps.one.output.name}' }, look])).toEqual([ONE])
  expect(given('${steps.look.output.title}', [{ ...keep, connection: 'other', key: 'about', name: 'About ${steps.one.output.name}' }, look])).toEqual([])
})

test('through a step that encrypts: an agent reads what is behind the sign only where the step lets it, and what stays open stands there as before', () => {
  const protect = (rest: object) => [{ id: 'locked', title: 'Locked', kind: 'protect', way: 'aes-256-gcm', key: 'north', value: '${steps.one.output}', ...rest }]
  const decrypt = (rest: object = {}) => protect({ do: 'decrypt', ...rest })
  expect(given('${steps.locked.output.value}', decrypt())).toEqual([])
  expect(given('${steps.locked.output.value.name}', decrypt({ agents_may_read: true }))).toEqual([ONE])
  expect(given('${steps.locked.output.value.customerId}', decrypt({ agents_may_read: true }))).toEqual([])
  // only one field of it was locked, so the others are read by everybody
  expect(given('${steps.locked.output.value.name}', protect({ do: 'encrypt', fields: ['customerId'] }))).toEqual([ONE])
  expect(given('${steps.locked.output.value.name}', decrypt({ fields: ['customerId'] }))).toEqual([ONE])
  // which key it was says nothing about anybody
  expect(given('${steps.locked.output.key}', decrypt({ agents_may_read: true }))).toEqual([])
})

test('from one workflow into another, and back', () => {
  /** `outer` reads a customer, starts `inner` with `hands`, and gives the agent `value`. `inner` gives its agent `takes`. */
  const between = ({ hands = {}, takes = 'Nothing', gives, value = 'Nothing' }: { hands?: object; takes?: unknown; gives?: object; value?: unknown }) => {
    const pkg = structuredClone(fixture('credit-check'))
    const base = pkg.workflows['check-customer']!
    const ask = (one: unknown) => ({ id: 'ask', title: 'Ask', kind: 'agent', agent: 'payment-reader', with: { value: one } })
    const read = { id: 'one', title: 'One', kind: 'read', read: 'get-customer', with: {} }
    pkg.workflows = {
      outer: { ...base, id: 'outer', steps: [read, { id: 'start', title: 'Start', kind: 'workflow', workflow: 'inner', with: hands }, ask(value)] as Step[] },
      inner: { ...base, id: 'inner', steps: [{ ...read, id: 'own' }, ask(takes)] as Step[], ...(gives && { output: gives as never }) },
    }
    return of(pkg, 'payment-reader').may.map(({ title, fields }) => `${title}: ${fields.join(', ')}`)
  }
  expect(between({ hands: { who: '${steps.one.output.name}' }, takes: '${input.who}' })).toEqual(['Customer: name'])
  expect(between({ hands: { who: '${steps.one.output}' }, takes: '${input.who.customerId}' })).toEqual([])
  expect(between({ hands: { who: '${steps.one.output.name}', number: '${steps.one.output.customerId}' }, takes: '${input.number}' })).toEqual([])
  expect(between({ hands: { who: '${steps.one.output.name}' }, takes: '${input}' })).toEqual(['Customer: name'])
  expect(between({ gives: { name: '${steps.own.output.name}' }, value: '${steps.start.output.name}' })).toEqual(['Customer: name'])
  expect(between({ gives: { name: '${steps.own.output.name}', number: '${steps.own.output.customerId}' }, value: '${steps.start.output.number}' })).toEqual([])
  // there and back again
  expect(between({ hands: { who: '${steps.one.output.name}' }, gives: { same: '${input.who}' }, value: '${steps.start.output.same}' })).toEqual(['Customer: name'])
  expect(between({ hands: { who: '${steps.one.output.name}' } })).toEqual([])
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

test('nobody can say what stands in a file that somebody adds', () => {
  const pkg = fixture('targets')
  expect(of(pkg, 'targets')).toEqual({ may: [], unsaid: ['Ask about targets and offices'] })
  const alone = structuredClone(pkg)
  delete (alone.reads['ask-targets']!.call as { given_tables?: true }).given_tables
  expect(of(alone, 'targets')).toEqual({ may: [], unsaid: [] })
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
