/** A question over several sources (ACR-4): who may use which of them, a stop, and the policy are looked at for each source, before anything leaves. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ActionRequest, PolicyQuestion, RunScope } from '../../contracts/index.ts'
import { deleteIdentity, putIdentity } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { refundsPackage } from './package.ts'
import { codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

const WHO = { kind: 'agent', package: 'refunds', id: 'refund-agent' } as const

/** The agent asks the invoices, and the customers of another source beside them. */
function company(access: { invoices: 'itself' | 'person'; customers: 'itself' | 'person' } = { invoices: 'itself', customers: 'itself' }): AgentPackage {
  const pkg = refundsPackage()
  const stands = { state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } }
  const ask = {
    id: 'ask-company', title: 'Ask about invoices and customers', connection: 'invoices', call: { question: ['invoice'], across: ['customers'], limit: 100 },
    input: { type: 'object', properties: { query: { type: 'string', minLength: 1, maxLength: 4000 } }, required: ['query'] }, output: { type: 'object', properties: { rows: { type: 'array', items: {} } } }, ...stands,
  }
  const sql = (who: 'itself' | 'person') => ({ kind: 'sql', access: who })
  Object.assign(pkg.reads, { 'ask-company': ask })
  Object.assign(pkg.connections!.connections, { invoices: sql(access.invoices), customers: sql(access.customers) })
  pkg.agents['refund-agent']!.tools.push('read:ask-company')
  return pkg
}

let w: GatewayWorld
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
  // each connection of the package is set up in the area
  w.parts.connectors = { of: async () => ({ kind: 'sql', read: async (call) => { w.trace.push('system.read'); return w.finance.read(call) }, write: (call) => w.finance.write(call) }) }
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: company() })
  w.testAreas.clear()
  await w.people.sql`delete from identities`
  await openConnections(w.people.t.store, 'finance', w.package)
  w.restart()
  scope = await w.newRun()
  w.trace.length = 0
})

const ask = (): ActionRequest => ({ scope, requestKey: `ask/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'ask-company' }, input: { query: 'SELECT count(*) FROM invoice' }, agentId: 'refund-agent', forPerson: 'sam', observationIds: [] })
const give = (connections: Record<string, string>) => w.people.t.store.inArea('finance', (tx) => putIdentity(tx, { ...WHO, sponsor: 'ada', until: '2027-11-30', connections, by: 'test', at: new Date('2027-01-04T09:00:00Z') }))
const leaves = () => w.trace.filter((part) => /^(system|policy)/.test(part))

test('an agent needs the right to each of them, and hears which one it lacks', async () => {
  const every = { invoices: 'invoices', customers: 'customers' }
  for (const missing of ['customers', 'invoices'] as const) {
    await w.people.t.store.inArea('finance', (tx) => deleteIdentity(tx, WHO))
    await give(Object.fromEntries(Object.entries(every).filter(([name]) => name !== missing)))
    const result = await w.gateway.act(ask())
    expect(result).toMatchObject({ kind: 'refused', code: 'no_access', message: `You may not use the system "${missing}" in this area, and this question needs it.` })
  }
  expect(leaves()).toEqual([])
  await give(every)
  // it goes on, up to what this version cannot do yet
  expect(codeOf(await w.gateway.act(ask()))).toBe('refused several_sources')
})

test('a stop of any of them holds the question, also by the name that the connection has in the area', async () => {
  for (const held of ['invoices', 'customers', 'customers-eu']) {
    w.stop = ({ connection }) => (connection === held ? STOP : null)
    await give({ invoices: 'invoices', customers: 'customers-eu' })
    const result = await w.gateway.act(ask())
    expect([held, codeOf(result)]).toEqual([held, 'refused stopped'])
  }
  expect(leaves()).toEqual([])
  w.stop = ({ connection }) => (connection === 'ledgerly' ? STOP : null)
  expect(codeOf(await w.gateway.act(ask()))).toBe('refused several_sources')
})

test('the policy hears that it is done for a person only when every source has the access of the person', async () => {
  const modes: string[][] = []
  const answer = w.policy
  w.policy = (question: PolicyQuestion) => {
    modes.at(-1)!.push(question.mode)
    return answer(question)
  }
  try {
    for (const customers of ['itself', 'person'] as const) for (const invoices of ['itself', 'person'] as const) {
      w.package = company({ invoices, customers })
      await openConnections(w.people.t.store, 'finance', w.package)
      w.restart()
      modes.push([])
      await w.gateway.act(ask())
    }
    // the agent is asked about, and the person too
    expect(modes.map((heard) => [...new Set(heard)])).toEqual([['as_itself'], ['as_itself'], ['as_itself'], ['for_person']])
  } finally {
    w.policy = answer
  }
})

test('one source of two is never asked alone: this version says that it cannot do it', async () => {
  expect(await w.gateway.act(ask())).toMatchObject({ kind: 'refused', code: 'several_sources', message: 'This version of the Runtime cannot ask several sources in one question yet.' })
  expect(w.trace.filter((part) => part.startsWith('system'))).toEqual([])
})
