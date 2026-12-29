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
const EXPECTS = 'expects: { input: { type: object, properties: { customerId: { type: string, maxLength: 40 }, amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" } }, required: [customerId, amount] }, output: { type: object, properties: { onAccount: { type: boolean } }, required: [onAccount] }, changes: true }'
const calls = (id: string) => `- { id: ${id}, title: Check, kind: workflow, package: credit-check, release: ^3.2, workflow: check-customer, ${EXPECTS}, with: { customerId: "\${input.invoiceId}", amount: "1.00" } }`

function needOf(pkg: AgentPackage, other: AgentPackage | null) {
  const there = other && { package: other.manifest.name, version: other.manifest.version, id: 'r1', digest: 'd1', isActive: true }
  const store = { inArea: async () => (there ? [there] : []) } as unknown as Store
  const open = async () => other!
  return new StoredOthers({ store, releases: { open, load: open } }).personNeed('finance', pkg, 'flow')
}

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
})
