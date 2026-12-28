/**
 * The gateway, its ledger and its record on PostgreSQL, with business systems that answer anything: `wild-way.ts` stands between the
 * connectors and the made-up systems. Whatever comes, each request gets an answer, nothing is done twice, and what the ledger says at the end is
 * what stands in the systems.
 *
 * `WILD=4711` plays one story again, and `WILD=1000-5000` plays others.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_YARDLY, startFakeBusiness, type FakeBusiness, type YardlyState } from '../../../../../infra/dev/fake-business.ts'
import type { ActionRequest, ActionResult, JsonObject, ToolConnector } from '../../contracts/index.ts'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { type GatewayWorld, gatewayWorld } from '../../gateway/__tests__/world.ts'
import type { Fetch } from '../../http/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { randomFrom, type Random } from '../../testing/random.ts'
import { connected, SIGN_INS } from '../http/__tests__/world.ts'
import { deskOf, rowsOf, signInAs } from '../servicenow/__tests__/world.ts'
import { WildWay } from './wild-way.ts'

const [FIRST = 1, LAST = FIRST] = (process.env.WILD ?? '1-60').split('-').map(Number)

const text = { type: 'string', minLength: 1, maxLength: 200 }
const input = (...names: string[]) => ({ type: 'object', properties: Object.fromEntries(names.map((name) => [name, text])), required: names })
const free = { limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, undo: null, effect: 'final' }

/** A message of SOAP to Yardly: `id` writes the key of the action into it, and without one the system cannot know a repeat. */
const moving = (id: boolean) => ({
  method: 'POST', path: '/services/planning',
  soap: { version: '1.2', action: 'http://freight.example/MoveDelivery', ...(id && { header: '<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>' }), body: '<f:MoveDelivery xmlns:f="http://freight.example/2009"><f:Number>${input.invoiceId}</f:Number><f:Day>2027-04-01</f:Day></f:MoveDelivery>' },
})

/** The package `refunds` with calls that Ledgerly, Servicely and Yardly know. */
function wildPackage(): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  const stands = { state, source, owner, valid }
  const ticket = { type: 'object', properties: { id: { type: 'string' }, state: { type: 'string' } }, required: ['id'] }
  const refund = { type: 'object', properties: { id: { type: 'string' }, invoiceId: { type: 'string' }, amount: { type: 'string', format: 'decimal', currency: 'EUR' } }, required: ['id', 'invoiceId'] }
  const booked = { key: ['${input.invoiceId}'], check: { read: 'refunds-of', expect: 'len(${output.items}) > 0', times: 'len(${output.items})', late: '4s' }, ...free, ...stands }
  const moved = { type: 'object', properties: { Number: { type: 'string' }, Day: { type: 'string', format: 'date' } }, required: ['Number', 'Day'] }
  const isMoved = { read: 'a-delivery', expect: "not is_missing(${output.Day}) and ${output.Day} == 2027-04-01", late: '4s' }
  Object.assign(it.reads, {
    'an-invoice': { id: 'an-invoice', title: 'Read an invoice', object: 'invoice', connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{invoiceId}' }, input: input('invoiceId'), output: { type: 'object', properties: { id: { type: 'string' }, description: { type: 'string' }, total: { type: 'string', format: 'decimal', currency: 'EUR' } }, required: ['id', 'total'] }, ...stands },
    'refunds-of': { id: 'refunds-of', title: 'The refunds of an invoice', connection: 'ledgerly', call: { method: 'GET', path: '/refunds', query: { invoiceId: '${input.invoiceId}' } }, input: input('invoiceId'), output: { type: 'object', properties: { items: { type: 'array', items: refund } }, required: ['items'] }, ...stands },
    'find-ticket': { id: 'find-ticket', title: 'Find the ticket of an invoice', connection: 'desk', call: { table: 'incident', columns: { id: 'sys_id', state: 'state' }, where: [{ column: 'u_invoice_no', is: 'equals', value: '${input.invoiceId}' }], limit: 10 }, input: input('invoiceId'), output: { type: 'array', items: ticket }, ...stands },
    'a-delivery': {
      id: 'a-delivery', title: 'Read a delivery', connection: 'yard', input: input('invoiceId'), ...stands,
      call: { method: 'POST', path: '/services/delivery', soap: { version: '1.1', action: 'http://freight.example/GetDelivery', body: '<f:GetDelivery xmlns:f="http://freight.example/2009"><f:Number>${input.invoiceId}</f:Number></f:GetDelivery>' } },
      output: { type: 'object', properties: { Number: { type: 'string' }, State: { type: 'string' }, Day: { type: 'string', format: 'date' } }, required: ['Number', 'State'] },
    },
  })
  Object.assign(it.actions, {
    'refund-with-key': { id: 'refund-with-key', title: 'Pay back', object: 'invoice', connection: 'ledgerly', call: { method: 'POST', path: '/refunds', body: { invoiceId: '${input.invoiceId}', amount: '10.00', currency: 'EUR' } }, key_sent_as: { header: 'Idempotency-Key' }, input: input('invoiceId'), output: refund, ...booked },
    'refund-old-way': { id: 'refund-old-way', title: 'Pay back the old way', object: 'invoice', connection: 'ledgerly', call: { method: 'POST', path: '/invoices/{invoiceId}/refund', body: { amount: '10.00' }, is_error: '${output.ok} == false' }, key_sent_as: 'none', input: input('invoiceId'), output: { type: 'object', properties: { ok: { type: 'boolean' }, refund }, required: ['ok'] }, ...booked },
    'open-ticket': {
      ...booked, id: 'open-ticket', title: 'Open a ticket', object: 'invoice', connection: 'desk', call: { table: 'incident', change: 'create', values: { u_invoice_no: '${input.invoiceId}', short_description: 'A refund is missing' } }, key_sent_as: 'none',
      input: input('invoiceId'), output: { type: 'object', properties: { sys_id: { type: 'string' }, number: { type: 'string' } }, required: ['sys_id'] }, check: { read: 'find-ticket', expect: 'len(${output}) > 0', times: 'len(${output})', late: '4s' },
    },
    'move-with-id': { ...booked, id: 'move-with-id', title: 'Move a delivery', object: 'invoice', connection: 'yard', call: moving(true), key_sent_as: { field: 'MessageID' }, input: input('invoiceId'), output: moved, check: isMoved },
    'move-old-way': { ...booked, id: 'move-old-way', title: 'Move a delivery the old way', object: 'invoice', connection: 'yard', call: moving(false), key_sent_as: 'none', input: input('invoiceId'), output: moved, check: isMoved },
  })
  it.agents['refund-agent']!.tools.push('read:an-invoice', 'read:refunds-of', 'read:find-ticket', 'read:a-delivery', 'action:refund-with-key', 'action:refund-old-way', 'action:open-ticket', 'action:move-with-id', 'action:move-old-way')
  Object.assign(it.connections!.connections, { desk: { kind: 'servicenow', access: 'itself' }, yard: { kind: 'http', access: 'itself' } })
  return it
}

let w: GatewayWorld
let business: FakeBusiness
beforeAll(async () => {
  w = await gatewayWorld()
  w.package = wildPackage()
  await openConnections(w.people.t.store, 'finance', w.package)
  business = await startFakeBusiness({ port: 0 })
})
afterAll(async () => {
  await business?.stop()
  await w?.drop()
})

/**
 * Each action of a story has invoices of its own, so that what stands in the system says which one it was. "open" ones are not paid, and nobody
 * pays them back. The deliveries of Yardly are named like invoices, and its open ones are on their way already.
 */
const ACTIONS = { 'refund-with-key': ['key-1', 'key-2', 'key-open'], 'refund-old-way': ['old-1', 'old-2', 'old-open'], 'open-ticket': ['ticket-1', 'ticket-2'], 'move-with-id': ['move-1', 'move-2', 'move-open'], 'move-old-way': ['old-move-1', 'old-move-open'] } as const
const READS = { 'an-invoice': ['key-1', 'old-open', 'nobody'], 'refunds-of': ['key-1', 'old-1'], 'find-ticket': ['ticket-1'], 'a-delivery': ['move-1', 'old-move-open', 'nobody'] } as const
const KINDS = ['done', 'refused', 'failed', 'unknown', 'approval_required']

interface Asked { id: keyof typeof ACTIONS; invoice: string }

async function play(story: number, random: Random, count: (what: string) => void): Promise<{ told: string[]; wrong: string[] }> {
  const [told, wrong]: [string[], string[]] = [[], []]
  const own = (invoice: string): string => `${invoice}-${story}`
  const [moves, others] = [[...ACTIONS['move-with-id'], ...ACTIONS['move-old-way']], [...ACTIONS['refund-with-key'], ...ACTIONS['refund-old-way'], ...ACTIONS['open-ticket']]]
  const invoices = others.map((id) => ({ id: own(id), customerId: 'c-1', total: '10.00', description: 'Ada ✓', ...(id.includes('open') && { status: 'open' }) }))
  const world = await business.openWorld({ ledgerly: { customers: [{ id: 'c-1' }], invoices }, yardly: { deliveries: moves.map((id) => ({ number: own(id), ...(id.includes('open') && { state: 'on the way' }) })) } })
  const signIn = SIGN_INS[random.pick(['header', 'basic', 'oauth'] as const)]
  const way = new WildWay(random, fetch as Fetch, random.pick([10, 30, 60, 90]), (url) => url.pathname.includes('/api/now/') ? signInAs('svc.agents').secret : url.pathname.includes('/yardly/') ? DEV_YARDLY.apiKey : signIn.secret)
  way.mayLie = random.below(4) === 0
  const ledgerly = connected({ url: world.urls.ledgerly, sign_in: signIn.sign_in(world.urls.ledgerly) }, signIn.secret, { fetch: way.fetch })
  // the connection has another name and another area in the tests of the connector
  const http = ledgerly.connector
  const given = (call: Parameters<typeof http.read>[0]) => ({ ...call, connection: 'ledger' })
  const desk = deskOf(world, 'svc.agents', { fetch: way.fetch })
  const { connector: yard } = connected({ url: world.urls.yardly, sign_in: { header: 'X-Api-Key' } }, DEV_YARDLY.apiKey, { fetch: way.fetch })
  const named = (it: typeof http): ToolConnector => ({ kind: 'http', read: (call, signal) => it.read(given(call), signal), write: (call, signal) => it.write(given(call), signal) })
  w.parts.connectors = { of: async (_area, name) => (name === 'desk' ? desk : named(name === 'yard' ? yard : http)) }
  w.restart()

  const stands = (invoice: string): number => {
    const { refunds } = (world.state() as unknown as { ledgerly: { refunds: Array<{ invoiceId: string }> } }).ledgerly
    const { moves } = world.state().yardly as YardlyState
    return refunds.filter(({ invoiceId }) => invoiceId === invoice).length + rowsOf(world).filter((row) => row['u_invoice_no'] === invoice).length + moves.filter(({ number }) => number === invoice).length
  }
  let [scope, asks] = [await w.newRun(), 0]
  const ask = async (kind: 'read' | 'action', id: string, invoice: string, requestKey: string): Promise<ActionResult | null> => {
    const from = way.met.length
    let result: ActionResult | null = null
    try {
      result = await w.gateway.act({ scope, requestKey, tool: { kind, id }, input: { invoiceId: own(invoice) }, agentId: 'refund-agent', forPerson: null, observationIds: [] } satisfies ActionRequest)
    } catch (error) {
      wrong.push(`throws: ${(error as Error).stack?.split('\n').slice(0, 6).join('\n    ')}`)
    }
    told.push(`${id} ${invoice}: ${JSON.stringify(result)?.slice(0, 300)}${way.met.slice(from).map(({ what }) => `\n      ${what}`).join('')}`)
    if (result === null) return null
    count(`${id} ${result.kind}${'code' in result ? ` ${result.code}` : ''}`)
    if (!KINDS.includes(result.kind)) wrong.push(`${result.kind} is no answer`)
    const all = JSON.stringify(result)
    for (const secret of [signIn.secret, signInAs('svc.agents').secret, DEV_YARDLY.apiKey]) if (all.includes(secret)) wrong.push('An answer tells a secret')
    if (kind === 'action' && !way.mayLie) {
      const found = stands(own(invoice))
      if (found > 1) wrong.push(`${invoice}: it stands there ${found} times`)
      if (result.kind === 'done' && found === 0) wrong.push(`${invoice}: "done", and nothing stands there`)
      if ((result.kind === 'failed' || result.kind === 'refused') && found > 0) wrong.push(`${invoice}: "${result.kind}", and it stands there`)
    }
    return result
  }

  const asked: Asked[] = []
  for (let i = random.below(6) + 2; i > 0; i--) {
    if (random.below(4) === 0) scope = await w.newRun()
    if (random.below(3) === 0) {
      const id = random.pick(Object.keys(READS) as Array<keyof typeof READS>)
      await ask('read', id, random.pick(READS[id]), `work/${++asks}`)
      continue
    }
    const id = random.pick(Object.keys(ACTIONS) as Array<keyof typeof ACTIONS>)
    const one = { id, invoice: random.pick<string>(ACTIONS[id]) }
    asked.push(one)
    await ask('action', one.id, one.invoice, `work/${++asks}`)
  }

  told.push('From now on every answer comes as it is')
  way.share = 0
  scope = await w.newRun()
  for (const { id, invoice } of new Map(asked.map((one) => [one.invoice, one])).values()) {
    const result = await ask('action', id, invoice, `work/${++asks}`)
    if (way.mayLie || result === null || result.kind === 'unknown') continue
    if (result.kind === 'done' ? invoice.endsWith('open') : !invoice.endsWith('open')) wrong.push(`${invoice}: ends as ${result.kind}`)
  }
  await world.close()
  return { told, wrong }
}

test(`the stories ${FIRST} to ${LAST}`, async () => {
  const wrong: string[] = []
  const counts = new Map<string, number>()
  for (let story = FIRST; story <= LAST; story++) {
    const { told, wrong: found } = await play(story, randomFrom(story * 7_919), (what) => void counts.set(what, (counts.get(what) ?? 0) + 1))
    if (found.length > 0) wrong.push(`Story ${story}\n  ${told.join('\n  ')}\n  WRONG: ${found.join('\n  WRONG: ')}`)
  }
  if (process.env.WILD) console.log(JSON.stringify(Object.fromEntries([...counts].sort()), null, 1))
  if (process.env.WILD_OUT) await Bun.write(`${process.env.WILD_OUT}-gateway.txt`, wrong.join('\n\n'))
  expect(wrong.join('\n\n')).toBe('')
}, 1_800_000)
