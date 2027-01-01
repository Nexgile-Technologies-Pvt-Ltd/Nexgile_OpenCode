/** Every step of a workflow has its name, however deep it stands, with the step and the branch around it. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import { walkSteps, type AgentPackage } from '@nexgile/agent-spec/schema'
import { namesOfPackage, PackageNames } from '../package-names.ts'

const FIXTURES = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1')
function fixture(name: string): AgentPackage {
  const folder = join(FIXTURES, name)
  const paths = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(folder, path)).isFile())
  const read = readPackage(new Map(paths.map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, path)))])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}

test('the refund', () => {
  const names = namesOfPackage(fixture('refund'), 'refund')
  expect(names.workflows).toEqual({ refund: 'Refund a customer' })
  expect(names.steps).toEqual({
    'read-letter': { title: 'Read the letter', kind: 'agent', parent: null },
    invoice: { title: 'Look at the invoice', kind: 'read', parent: null },
    decide: { title: 'Is the refund allowed?', kind: 'rule', parent: null },
    allowed: { title: 'Allowed or not', kind: 'choose', parent: null },
    book: { title: 'Book the refund', kind: 'action', parent: 'allowed', branch: 'The refund is allowed' },
    'ask-finance': { title: 'Ask finance what to do', kind: 'ask', parent: 'allowed', branch: 'The refund is allowed' },
    booked: { title: 'The refund is booked', kind: 'end', parent: 'allowed', branch: 'The refund is allowed' },
    refused: { title: 'No refund', kind: 'end', parent: 'allowed' },
  })
  expect(Object.keys(names.tools).sort()).toEqual(['action:book-refund', 'read:get-invoice', 'read:get-refund'])
  expect(names.agents).toHaveProperty('letter-reader')
  expect(names.rules).toHaveProperty('refund-allowed')
  // the systems as people call them, never an address
  expect(names.connections).toEqual({ ledgerly: 'Ledgerly, the finance system' })
})

test('no step is left out, in a workflow with every kind of step', () => {
  const pack = fixture('everything')
  for (const [id, workflow] of Object.entries(pack.workflows)) {
    const { steps } = namesOfPackage(pack, id)
    const all: string[] = []
    walkSteps(workflow, (step) => void all.push(step.id))
    expect(Object.keys(steps).sort()).toEqual(all.sort())
    for (const { parent } of Object.values(steps)) if (parent !== null) expect(steps).toHaveProperty(parent)
  }
  expect(PackageNames.parse(namesOfPackage(pack, 'everything'))).toEqual(namesOfPackage(pack, 'everything'))
})

test('a step that decides between classes brings their titles, and no other step does', () => {
  const { steps } = namesOfPackage(fixture('incoming-letters'), 'letter')
  expect(steps.about?.classes).toEqual({ order: 'Order', question: 'Question', complaint: 'Complaint', invoice: 'Invoice', other: 'Something else' })
  expect(Object.values(steps).filter(({ classes }) => classes)).toHaveLength(1)
})

test('a step that plans its own work brings its goal and its limits', () => {
  const { steps } = namesOfPackage(fixture('parts-offer'), 'offer')
  const { goal, ...limits } = Object.values(steps).find(({ kind }) => kind === 'plan')!.plan!
  expect(goal).toContain('offer')
  expect(limits).toEqual({ max: 40, atOnce: 8, rounds: 3, money: { amount: '2.00', currency: 'EUR' }, timeoutMs: 30 * 60_000 })
  expect(Object.values(steps).filter(({ plan }) => plan)).toHaveLength(1)
})

test('a workflow that the package does not have', () => {
  for (const id of ['another', 'constructor']) expect(namesOfPackage(fixture('refund'), id)).toMatchObject({ steps: {}, workflows: { refund: 'Refund a customer' } })
})

test('a table with variants gives the name of each, by which field they are chosen, and the notes of their rows (STP-2)', () => {
  const { rules } = namesOfPackage(fixture('countries'), 'refund-request')
  expect(rules['refund-by-country']!.variants).toEqual({
    by: { field: 'customer.region', title: 'Region' },
    of: {
      austria: { title: 'Austria', note: 'The team of Austria is small, so it looks at more of them.', notes: { medium: 'Austria asks its own people.' } },
      switzerland: { title: 'Switzerland and Liechtenstein', notes: { 'late-small': 'Cheaper than a letter.' } },
      // what it has from the basis stands with the basis
      france: { title: 'France', notes: {} },
    },
  })
  expect(namesOfPackage(fixture('refund'), 'refund').rules['refund-allowed']).not.toHaveProperty('variants')
})
