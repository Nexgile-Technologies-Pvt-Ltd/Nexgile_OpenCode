import { describe, expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import { PACKAGE_PARTS, type AgentPackage, type PartName } from '../../schema/index.ts'
import { namedBy, usesIn, usesOf } from '../index.ts'
import { referencesOf } from '../references.ts'
import { models } from './every-change/index.ts'
import { schemasOf, type Schema } from './schemas.ts'

const refund = readPackage(example('v1/refund')).package.model as AgentPackage
const everything = models[1]!.model
const says = (model: AgentPackage, part: PartName, id: string) => usesOf(model, { part, id }).map(({ part, id, through }) => [...through.map((one) => `${one.part}/${one.id}`), `${part}/${id}`].join(' > '))

describe('who uses it', () => {
  test('a rule: the workflow, and the tests through it', () => {
    expect(says(refund, 'rules', 'refund-allowed')).toEqual(['workflows/refund', 'workflows/refund > policies/refund', 'workflows/refund > tests/large-refund-refused', 'workflows/refund > tests/small-refund'])
    const [workflow, , tested] = usesOf(refund, { part: 'rules', id: 'refund-allowed' })
    expect(workflow).toEqual({ part: 'workflows', id: 'refund', title: 'Refund a customer', file: 'workflows/refund.yaml', places: [{ path: ['steps', 2, 'rule'], step: { id: 'decide', title: 'Is the refund allowed?' } }], through: [] })
    expect(tested!.through).toEqual([{ part: 'workflows', id: 'refund', title: 'Refund a customer' }])
  })

  test('a table: the numbers that are worked out over it, and a database: the tables that are asked', () => {
    const sales = readPackage(example('v1/sales')).package.model as AgentPackage
    expect(says(sales, 'objects', 'order')).toEqual(['links/order-customer', 'links/order-product', 'numbers/orders-on-time', 'numbers/turnover'])
    expect(says(sales, 'connections', 'warehouse')).toEqual(expect.arrayContaining(['objects/customer', 'objects/order', 'objects/product', 'objects/order > numbers/turnover']))
    expect(namedBy(sales, { part: 'numbers', id: 'turnover' })).toEqual([{ part: 'objects', id: 'order', title: 'Orders' }])
  })

  test('the tests of a rule or an action alone', () => {
    const alone = { title: 'T', input: {}, expect: { state: 'done' as const } }
    const model = { ...refund, tests: { ...refund.tests, one: { id: 'one', rule: 'refund-allowed', ...alone }, two: { id: 'two', action: 'book-refund', ...alone } } }
    expect(says(model, 'rules', 'refund-allowed')).toContain('tests/one')
    expect(says(model, 'actions', 'book-refund')).toContain('tests/two')
    expect(says(model, 'rules', 'refund-allowed')).not.toContain('tests/two')
  })

  test('many things of one package, and the opposite: what one of them names', () => {
    const uses = usesIn(refund)
    for (const id of ['refund-allowed', 'nothing']) expect(uses({ part: 'rules', id })).toEqual(usesOf(refund, { part: 'rules', id }))
    expect(namedBy(refund, { part: 'policies', id: 'refund' })).toEqual([
      { part: 'workflows', id: 'refund', title: 'Refund a customer' }, { part: 'reads', id: 'get-invoice', title: refund.reads['get-invoice']!.title },
      { part: 'actions', id: 'book-refund', title: 'Book a refund' }, { part: 'agents', id: 'letter-reader', title: 'Reads the letter of the customer' },
    ])
    expect(namedBy(refund, { part: 'actions', id: 'book-refund' })).toContainEqual({ part: 'connections', id: 'ledgerly', title: refund.connections!.connections.ledgerly!.title! })
    // not there, or the name of something that is not there
    expect(namedBy(refund, { part: 'policies', id: 'none' })).toEqual([])
    expect(namedBy({ ...refund, agents: {} }, { part: 'policies', id: 'refund' }).some(({ part }) => part === 'agents')).toBe(false)
  })

  test('an action, an object, a read, a connection and a model', () => {
    expect(says(refund, 'actions', 'book-refund').slice(0, 3)).toEqual(['workflows/refund', 'policies/refund', 'tests/large-refund-refused'])
    // the agent reads the invoice and knows it too: the short way counts
    expect(says(refund, 'objects', 'invoice').slice(0, 4)).toEqual(['agents/letter-reader', 'reads/get-invoice', 'actions/book-refund', 'agents/letter-reader > workflows/refund'])
    expect(says(refund, 'reads', 'get-refund')).toContain('actions/book-refund')
    expect(says(refund, 'connections', 'ledgerly').slice(0, 4)).toEqual(['reads/get-invoice', 'reads/get-refund', 'actions/book-refund', 'tests/large-refund-refused'])
    expect(says(refund, 'models', 'reserve').slice(0, 2)).toEqual(['models/main', 'models/main > agents/letter-reader'])
    expect(says(refund, 'skills', 'refund-letters')[0]).toBe('agents/letter-reader')
  })

  test('a long way names everything between, and a circle ends', () => {
    const step = (id: string, one: object) => ({ id, title: id, ...one })
    const workflow = (id: string, one: object) => ({ ...refund.workflows.refund!, id, title: id, steps: [step('s', one)] }) as AgentPackage['workflows'][string]
    const model: AgentPackage = {
      ...refund, tests: {}, policies: {},
      agents: { clerk: { ...refund.agents['letter-reader']!, id: 'clerk', title: 'Clerk', tools: ['rule:refund-allowed'] } },
      workflows: { inner: workflow('inner', { kind: 'agent', agent: 'clerk' }), outer: workflow('outer', { kind: 'workflow', workflow: 'inner' }), again: workflow('again', { kind: 'workflow', workflow: 'outer' }) },
    }
    model.workflows.inner = { ...model.workflows.inner!, steps: [...model.workflows.inner!.steps, step('t', { kind: 'workflow', workflow: 'again' }) as never] }
    expect(says(model, 'rules', 'refund-allowed')).toEqual(['agents/clerk', 'agents/clerk > workflows/inner', 'agents/clerk > workflows/inner > workflows/outer', 'agents/clerk > workflows/inner > workflows/outer > workflows/again'])
    expect(says(model, 'workflows', 'inner')).toEqual(['workflows/outer', 'workflows/outer > workflows/again'])
  })

  test('several places in one file are one use, and nothing uses a test', () => {
    const uses = usesOf(everything, { part: 'reads', id: 'one-order' })
    expect(new Set(uses.map(({ file, id }) => `${file} ${id}`)).size).toBe(uses.length)
    expect(uses.some(({ places }) => places.length > 1)).toBe(true)
    expect(usesOf(refund, { part: 'tests', id: 'small-refund' })).toEqual([])
    expect(usesOf(refund, { part: 'rules', id: 'not-there' })).toEqual([])
    expect(usesOf(refund, { part: 'rules', id: 'constructor' })).toEqual([])
  })

  test('a name in a comment or in a text of a policy uses nothing', () => {
    const policy = (text: string) => referencesOf('policies', text).map(({ part, id }) => `${part}/${id}`)
    expect(policy('// Agent::"a"\npermit (principal == Agent::"b", action, resource) when { resource.name == "Workflow::\\"c\\"" };')).toEqual(['agents/b'])
  })
})

/** A field that names another file is a field that can only hold an id. Those that name something else are listed here. */
test('no field of the format that names a file is forgotten', () => {
  const OWN = new Set(['id', 'name', 'step', 'result', 'event', 'after', 'from', 'to', 'before', 'without', 'in'])
  // these name something of the catalogue of ready connections or of the area, not of the package
  // and these something of the settings of an area: a label of a connection for models
  const known = new Set<string>(['connections connections.app', 'connections connections.base', 'connections connections.bases', 'connections connections.label', 'reads call.action', 'actions call.action', 'workflows triggers.start', 'agents .model_labels'])
  // which account of the area the runs of another workflow work with
  known.add('workflows steps.connections')
  // the design of an email is one of the organization, not of the package
  for (const part of ['actions', 'workflows']) known.add(`${part} mail.design`)
  // which part of the thing counts for a field: it stands in the same file
  known.add('things .leads')
  // which match finds the partners of a part: an entry of the company map, which a package does not hold
  known.add('things in.match')
  // and these another package, or something of it, which is none of the files of this one
  for (const place of ['workflows steps.package', 'workflows .open_to', 'agents helpers.package', 'agents .open_to', 'tests others.package', 'tests others.workflow', 'tests others.agent']) known.add(place)
  for (const read of [...models.map(({ model }) => model), readPackage(example('v1/notes')).package.model, readPackage(example('v1/lending')).package.model, readPackage(example('v1/countries')).package.model]) for (const part of Object.keys(PACKAGE_PARTS) as PartName[]) {
    const model: Record<string, unknown> = read as never
    if (part === 'policies' || part === 'manifest') continue
    const files = PACKAGE_PARTS[part].after === undefined ? [model[part]].filter((file) => file !== undefined) : Object.values(model[part] as object)
    for (const file of files) for (const { path } of referencesOf(part, file as never)) {
      // "faults.connection", and for the reserve of a model also without the name of the model: "models.reserve"
      const names = path.filter((name) => typeof name === 'string')
      for (const before of [names.at(-2), names.at(-3)]) known.add(`${part} ${before ?? ''}.${names.at(-1)}`)
    }
  }
  const missing = new Set<string>()
  const seen = new Map<Schema, Set<string>>()
  const walk = (schema: Schema, part: string, name: string, around = '') => {
    const inner = schemasOf.open(schema)
    const pattern = schemasOf.pattern(inner)
    if (pattern !== undefined && /\[a-z0-9\]\[a-z0-9-\]\*/.test(pattern) && !pattern.startsWith('^(role') && !OWN.has(name) && !known.has(`${part} ${around}.${name}`)) missing.add(`${part} ${around}.${name}`)
    const place = `${around}.${name}`
    if (seen.get(inner)?.has(place)) return
    seen.set(inner, new Set([...(seen.get(inner) ?? []), place]))
    for (const [field, value] of schemasOf.children(inner)) walk(value, part, field ?? name, field === undefined ? around : name)
  }
  for (const part of Object.keys(PACKAGE_PARTS) as PartName[]) {
    seen.clear()
    if (part !== 'manifest') walk(PACKAGE_PARTS[part].schema, part, '')
  }
  expect([...missing].sort()).toEqual([])
})
