/**
 * The order of the twelve checks. One request needs all of them: an agent books 600 euros for a person, a person approved
 * it, and it rests on an invoice that was read. It passes. Then one thing is wrong at a time, and nothing after it runs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionRequest, ActionResult, RunScope } from '../../contracts/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())

/** What each step asks. The third needs nobody: the package is known already. */
const ASKS = ['stops.covering', 'facts.person', 'facts.notUsable', 'content.check', 'policy.decide', 'ledger.findAndLeft', 'approvals.get', 'observations.compare', 'ledger.claim', 'approvals.use', 'system.write', 'system.read'] as const

/** In their order, each once, without what is read again before the write. */
const asked = (): string[] => {
  const seen: string[] = []
  for (const name of w.trace) if ((ASKS as readonly string[]).includes(name) && !seen.includes(name)) seen.push(name)
  return seen
}

let scope: RunScope
let request: ActionRequest
let count = 0

/** 600 euros for Ada, approved by Cora: Ada and Sam cannot, because it is theirs. */
beforeEach(async () => {
  Object.assign(w, { stop: () => null, policy: () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] }), package: refundsPackage(), content: DEFAULT_CONTENT_POLICY })
  w.broken.clear()
  w.restart()
  await w.people.give('ada', 'finance-lead')
  scope = await w.newRun()
  const invoiceId = `step-${++count}`
  w.finance.invoices.set(invoiceId, { invoiceId, amount: '600.00' })
  const seen = await w.gateway.act({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: 'ada', observationIds: [] })
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  // a limit of its own for each test
  w.package.actions['book-refund']!.limit = { sum_of: '${input.amount}', currency: 'EUR', max: '1000.00', per: 'case', for: 'agent' }
  w.restart()
  request = book(scope, { invoiceId, amount: '600.00', forPerson: 'ada', observationIds: [seen.receipt] })
  const waiting = await w.gateway.act(request)
  if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
  const decided = await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })
  expect(decided.kind).toBe('taken')
  request.approvalId = waiting.approvalId
  w.trace.length = 0
  w.finance.reads.length = 0
  w.finance.writes.length = 0
})

const act = (): Promise<ActionResult> => w.gateway.act(request)
const repack = (change: (pkg: GatewayWorld['package']) => void) => () => {
  change(w.package)
  w.restart()
}

test('with nothing wrong it passes all of them, in their order', async () => {
  const result = await act()
  expect(result).toEqual({ kind: 'done', output: { refundId: `rf-${request.input.invoiceId}` }, receipt: expect.any(String) })
  expect(w.finance.writes).toHaveLength(1)
  // the second read is the one of the second check, the last one is the look at the result
  expect(asked()).toEqual(['stops.covering', 'facts.person', 'facts.notUsable', 'content.check', 'policy.decide', 'ledger.findAndLeft', 'approvals.get', 'observations.compare', 'system.read', 'ledger.claim', 'approvals.use', 'system.write'])
  expect(w.trace.lastIndexOf('system.read')).toBeGreaterThan(w.trace.indexOf('system.write'))
  // between taking the amount and the call, the stops are asked once more
  expect(w.trace.lastIndexOf('stops.covering')).toBeGreaterThan(w.trace.indexOf('ledger.claim'))
  expect(w.trace.lastIndexOf('stops.covering')).toBeLessThan(w.trace.indexOf('system.write'))
})

/** What is wrong, what comes back, and the last thing that was asked. */
const STEPS: Array<[step: string, code: string, last: (typeof ASKS)[number], wrong: () => unknown]> = [
  ['1 stop', 'refused stopped', 'stops.covering', () => (w.stop = () => STOP)],
  ['2 who: the person left', 'refused not_valid', 'facts.person', () => w.people.sql`delete from area_roles where person_id = 'ada'`],
  ['3 tool', 'refused not_named', 'facts.person', repack((pkg) => (pkg.agents['refund-agent']!.tools = ['read:get-invoice']))],
  ['4 state: not approved', 'refused not_approved', 'facts.person', repack((pkg) => (pkg.actions['book-refund']!.state = 'tested'))],
  ['4 state: outdated since', 'refused outdated', 'facts.notUsable', () => w.people.sql`insert into entry_states (area_id, package, entry, digest, state, changed_at) values ('finance', 'refunds', 'rule/refund-allowed', 'another', 'outdated', now())`],
  ['5 input: the shape', 'refused bad_input', 'content.check', () => (request = { ...request, input: { ...request.input, extra: 1 } })],
  ['5 input: the content', 'refused content', 'content.check', () => {
    w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, card: 'refuse' } } }
    request = { ...request, input: { ...request.input, note: '4111 1111 1111 1111' } }
  }],
  ['6 policy', 'refused not_allowed', 'policy.decide', () => (w.policy = () => ({ allowed: false, decidedBy: [], errors: [] }))],
  ['7 key: done with another input', 'refused key_reused', 'ledger.findAndLeft', async () => {
    expect((await w.gateway.act({ ...request, requestKey: 'work/before', input: { ...request.input, amount: '10.00' }, observationIds: [] })).kind).toBe('done')
    w.trace.length = 0
    w.finance.writes.length = 0
  }],
  ['8 approval', 'refused approval_refused', 'approvals.get', () => w.people.sql`update approvals set state = 'refused', used_by = null where id = ${request.approvalId!}`],
  ['9 data', 'refused data_changed', 'observations.compare', () => (w.finance.invoices.get(String(request.input.invoiceId))!.amount = '20.00')],
  ['10 limit', 'refused over_limit', 'ledger.claim', async () => {
    expect((await w.gateway.act(book(scope, { amount: '400.01' }))).kind).toBe('done')
    w.trace.length = 0
    w.finance.writes.length = 0
    w.finance.reads.length = 0
  }],
  ['11 do it', 'refused invoice_closed', 'system.write', () => w.finance.next.push('refuses')],
  ['12 look', 'unknown', 'system.write', () => (w.finance.onWrite = () => {
    w.finance.onWrite = () => {}
    w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
  })],
]

describe('only this one is wrong, and nothing after it runs', () => {
  for (const [name, code, last, wrong] of STEPS) {
    test(name, async () => {
      await wrong()
      expect(codeOf(await act())).toBe(code)
      const order = ['stops.covering', 'facts.person', 'facts.notUsable', 'content.check', 'policy.decide', 'ledger.findAndLeft', 'approvals.get', 'observations.compare', 'system.read', 'ledger.claim', 'approvals.use', 'system.write']
      const until = last === 'observations.compare' ? 'system.read' : last
      expect(asked()).toEqual(order.slice(0, order.indexOf(until) + 1))
      if (last !== 'system.write') expect(w.finance.writes).toHaveLength(0)
      w.finance.readsFail = null
      await w.people.sql`delete from entry_states`
      const events = (await w.events(scope.runId)).filter((event) => 'requestKey' in event && event.requestKey === request.requestKey).map(({ type }) => type)
      expect(events.filter((type) => type.startsWith('action.'))).toEqual(['action.asked', code === 'unknown' ? 'action.unknown' : 'action.refused'])
    })
  }
})
