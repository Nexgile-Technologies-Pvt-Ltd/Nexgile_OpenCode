/** Whether a run has to work for somebody, when the flows and agents of other packages count that it calls: for the form in which a person begins it. */
import { describe, expect, test } from 'bun:test'
import { withAsked } from '@nexgile/agent-spec/others'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { fixtureWith, flow } from '../../interpreter/__tests__/made-up.ts'
import { asksExpert, experts } from '../../interpreter/__tests__/two-packages.ts'
import type { Store } from '../../store/index.ts'
import { StoredOthers } from '../index.ts'

/** The connection of the other package is one that each person uses with their own access, or its action has a limit for each. */
const OF_EACH = { 'connections.yaml': (text: string) => text.replace('access: itself', 'access: person') }
const LIMITED = { 'ontology/actions/write-note.yaml': (text: string) => text.replace(/^limit: .*$/m, 'limit: { sum_of: "1.00", currency: EUR, max: "3.00", per: day, for: person }') }
const offered = (change: object, id = 'check-customer'): AgentPackage => fixtureWith('credit-check', { ...change, [`workflows/${id}.yaml`]: (text: string) => text.replace('open_to: [new-offer]', 'open_to: [refund]') })
const EXPECTS = 'expects: { input: { type: object, properties: { customerId: { type: string, minLength: 1, maxLength: 40 }, amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" } }, required: [customerId, amount] }, output: { type: object, properties: { onAccount: { type: boolean } }, required: [onAccount] }, changes: true }'
const calls = (id: string) => `- { id: ${id}, title: Check, kind: workflow, package: credit-check, release: ^3.2, workflow: check-customer, ${EXPECTS}, with: { customerId: "\${input.invoiceId}", amount: "1.00" } }`

function storedOf(pkg: AgentPackage, ...others: Array<AgentPackage | null>) {
  const there = others.flatMap((other) => (other ? [{ package: other.manifest.name, version: other.manifest.version, id: other.manifest.name, digest: other.manifest.name, isActive: true }] : []))
  const store = { inArea: async () => there } as unknown as Store
  const open = async (_area: string, digest: string) => others.find((other) => other?.manifest.name === digest)!
  const stored = new StoredOthers({ store, releases: { open, load: open } })
  return { need: () => stored.personNeed('finance', pkg, 'flow'), changed: () => stored.changedBy('finance', pkg, 'flow') }
}
const needOf = (pkg: AgentPackage, ...others: Array<AgentPackage | null>) => storedOf(pkg, ...others).need()

describe('a run that calls another package', () => {
  test('needs nobody when both need nobody, and when there is no release', async () => {
    expect(await needOf(flow(calls('check')), offered({}))).toBeNull()
    expect(await needOf(flow(calls('check')), null)).toBeNull()
  })

  test('needs somebody for a system of the other one that each person uses with their own access, and says so once', async () => {
    expect(await needOf(flow(`${calls('check')}\n${calls('again')}`), offered(OF_EACH))).toEqual({ connections: [{ id: 'ledgerly', title: 'Ledgerly, the finance system' }], limits: [] })
  })

  test('needs somebody for an action of the other one with a limit for each person', async () => {
    expect(await needOf(flow(calls('check')), offered(LIMITED))).toMatchObject({ connections: [], limits: [{ id: 'write-note' }] })
  })

  test('needs somebody for what an agent of the other one does that an agent asks', async () => {
    const withPerson = withAsked({ ...experts(), connections: offered(OF_EACH).connections })
    expect(await needOf(asksExpert(), withPerson)).toMatchObject({ connections: [{ id: 'ledgerly' }] })
    expect(await needOf(asksExpert(), withAsked(experts()))).toBeNull()
  })
  test('needs somebody for what a third one does, which the other one calls', async () => {
    const bank = (change: object) => fixtureWith('credit-check', { ...change, 'agent-package.yaml': (text: string) => text.replace(/^name: .*$/m, 'name: bank'), 'workflows/check-customer.yaml': (text: string) => text.replace('open_to: [new-offer]', 'open_to: [credit-check]') })
    const asksBank = offered({ 'workflows/more.yaml': `id: more\ntitle: More\ntime_zone: Europe/Berlin\ncase: { key: "\${input.invoiceId}" }\nopen_to: [refund]\ntriggers: []\ninput: { type: object, properties: { invoiceId: { type: string, maxLength: 40 } }, required: [invoiceId] }\nsteps:\n  ${calls('ask').replace('package: credit-check', 'package: bank')}\ndeadline: 5d\n` })
    const start = flow('- { id: check, title: Check, kind: workflow, package: credit-check, release: ^3.2, workflow: more, expects: { input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 } }, required: [invoiceId] }, changes: true }, with: { invoiceId: "${input.invoiceId}" } }')
    expect(await needOf(start, asksBank, bank({}))).toBeNull()
    expect(await needOf(start, asksBank, bank(OF_EACH))).toMatchObject({ connections: [{ id: 'ledgerly' }] })
  })

  test('two that call each other in a circle: it comes to an end, and the run says what is wrong when it begins', async () => {
    const back = '  - { id: back, title: Back, kind: workflow, package: refund, release: ^1, workflow: flow, expects: { input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 } }, required: [invoiceId] }, changes: true }, with: { invoiceId: "${input.customerId}" } }\n'
    const other = fixtureWith('credit-check', { ...OF_EACH, 'workflows/check-customer.yaml': (text: string) => text.replace('open_to: [new-offer]', 'open_to: [refund]').replace('steps:\n', `steps:\n${back}`) })
    const pkg = flow(calls('check'), 'open_to: [credit-check]')
    expect(await needOf(pkg, other, pkg)).toMatchObject({ connections: [{ id: 'ledgerly' }] })
  })
})

describe('through what a run can change something outside', () => {
  test('the actions of the other package count, by the name that it has for its system, and those of an agent that is asked', async () => {
    const at = { package: 'credit-check', connection: 'ledgerly' }
    expect(await storedOf(flow(calls('check')), offered({})).changed()).toEqual([at])
    expect(await storedOf(asksExpert(), withAsked(experts())).changed()).toContainEqual(at)
  })

  test('nothing is said of a package without a release', async () => {
    expect(await storedOf(flow(calls('check')), null).changed()).toEqual([])
  })
})
