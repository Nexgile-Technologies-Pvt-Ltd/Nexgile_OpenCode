/** The message with which somebody tries an address: in the form in which each system sends it, so that the address takes it (FLW-2, #2063). */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/json.ts'
import { madeUpMessage } from '../example.ts'
import { eventsIn, exampleOf, isTaken, type Message, proofOf } from '../forms.ts'
import { inputOf } from '../input.ts'
import { readMessage } from '../message.ts'
import type { EventAddress, Sign } from '../setting.ts'

const NOW = new Date('2027-01-11T09:12:00.000Z')
const SECRET = 'a-secret-of-the-made-up-shop-4711'
const STANDARD = `whsec_${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}`
const input = { type: 'object', properties: { order: { type: 'string', maxLength: 80 }, pieces: { type: 'integer', minimum: 2 }, note: { type: 'string', format: 'date' }, kind: { type: 'string', enum: ['a', 'b'] } }, required: ['order'] } as const
const pkg = { workflows: { returns: { title: 'Returns', input } } } as unknown as AgentPackage
const KEY = 'shop_returns__k3f9a2xy'
const madeUp = (address: Partial<EventAddress>, id?: string) => madeUpMessage(pkg, KEY, { title: 'Orders', sign: { form: 'standard' }, ...address } as EventAddress, id)!

/** The message as it would arrive, read by the address. */
function arrives(sign: Sign, address: Partial<EventAddress>, secret = SECRET) {
  const { event, contentType, body } = madeUp({ sign, ...address }, 'evt-1')
  const headers = address.event?.startsWith('headers.') ? { [address.event.slice('headers.'.length)]: event } : {}
  const sent = exampleOf(sign, secret, { id: 'evt-1', event, contentType, body, headers }, NOW)!
  const message: Message = { headerOf: (name) => sent.headers[name] ?? null, query: sent.query, bytes: Buffer.from(sent.body), certificate: null }
  const read = readMessage(contentType, message.bytes)
  if (!read.ok) throw new Error(read.why)
  const [one, ...others] = eventsIn(sign, read.body, message, address)
  return { proof: proofOf(sign, message, [secret], NOW, read.body), isTaken: isTaken(address.take, one!.names), names: one!.names, id: one!.id, input: inputOf(address.input, one!, message, input as never), others }
}

describe('each system takes its own example', () => {
  const mapped = { input: { order: { from: 'body.data.order.id' }, pieces: { from: 'body.data.pieces' }, note: { from: 'body.data.day' }, kind: { value: 'a' } } } as const
  const right = { order: 'evt-1', pieces: 2, note: '2027-01-11', kind: 'a' }
  test.each<[string, Sign, string, string]>([
    ['Standard Webhooks', { form: 'standard' }, 'order.returned', STANDARD],
    ['GitHub', { form: 'github' }, 'issues.opened', SECRET],
    ['GitHub, without an action', { form: 'github' }, 'push', SECRET],
    ['GitLab with a signing token', { form: 'gitlab' }, 'merge_request.open', STANDARD],
    ['GitLab with a secret token', { form: 'gitlab' }, 'push', SECRET],
    ['Jira', { form: 'jira' }, 'jira:issue_updated', SECRET],
    ['Shopify', { form: 'shopify' }, 'orders/create', SECRET],
    ['Slack', { form: 'slack' }, 'app_mention', SECRET],
    ['Stripe', { form: 'stripe' }, 'charge.refunded', STANDARD],
    ['Microsoft Graph', { form: 'graph' }, 'message.created', SECRET],
    ['Microsoft Graph, any change', { form: 'graph' }, 'updated', SECRET],
  ])('%s', (_, sign, event, secret) => {
    expect(arrives(sign, { take: [event], ...mapped }, secret)).toMatchObject({ proof: { ok: true, secret: 0 }, isTaken: true, id: 'evt-1', input: right, others: [] })
  })

  test('Salesforce, with SOAP', () => {
    const sign = { form: 'salesforce', organization: '00D000000000001AAA' } as const
    const at = 'body.Notification.sObject'
    const address = { take: ['Order'], input: { order: { from: `${at}.OrderNumber` }, pieces: { from: `${at}.Lines.Count` }, note: { from: `${at}.Day` } } }
    expect(arrives(sign, address)).toMatchObject({ proof: { ok: true }, isTaken: true, names: ['Order'], id: 'evt-1', input: { order: 'evt-1', pieces: 2, note: '2027-01-11' }, others: [] })
    // nothing that stands in a setting can write a tag of its own
    const { body } = madeUp({ sign, take: ['A"><Id>x</Id>'], input: { order: { from: `${at}["<b>"]` } } })
    expect(body).toContain('xsi:type="sf:A&quot;&gt;&lt;Id&gt;x&lt;/Id&gt;"')
    expect(body).not.toContain('<b>')
  })

  test.each<[string, string, string]>([['in the message', 'body.kind.name', 'body.no'], ['in a header', 'headers.x-topic', 'body.no']])('any other system, with the name %s', (_, event, id) => {
    expect(arrives({ form: 'hmac', header: 'x-signature' }, { event, id, take: ['order.*'], ...mapped })).toMatchObject({ proof: { ok: true }, isTaken: true, names: ['order.example'], id: 'evt-1', input: right })
  })
})

const bodyOf = (address: Partial<EventAddress>, id?: string): Json => JSON.parse(madeUp(address, id).body) as Json
test('a workflow that the release does not have any more gets none', () => {
  expect(madeUpMessage(pkg, 'shop_others__k3f9a2xy', { title: 'Orders', sign: { form: 'github' } } as EventAddress)).toBeNull()
})
test('each example has an id of its own', () => {
  const address: Partial<EventAddress> = { sign: { form: 'stripe' }, take: ['charge.refunded'] }
  expect(new Set([1, 2, 3].map(() => (bodyOf(address) as { id: string }).id)).size).toBe(3)
})
test('a text is that of the example, as long as the workflow takes it, so that each example is a case of its own', () => {
  const textFor = (more: object, id = 'example-ab12cd34') => {
    const fits = { workflows: { returns: { title: 'Returns', input: { type: 'object', properties: { order: { type: 'string', ...more } } } } } } as unknown as AgentPackage
    return (JSON.parse(madeUpMessage(fits, KEY, { sign: { form: 'github' } }, id)!.body) as { order: string }).order
  }
  expect([textFor({}), textFor({ maxLength: 16 }), textFor({ maxLength: 8 }), textFor({ minLength: 20 })]).toEqual(['example-ab12cd34', 'example-ab12cd34', 'ab12cd34', 'example-ab12cd34xxxx'])
})
test('where the run takes a value from the place of the id or the name, it gets one that fits', () => {
  const sign = { form: 'hmac', header: 'x-signature' } as const
  expect(bodyOf({ sign, id: 'body.id', event: 'body.type', input: { order: { from: 'body.id' }, kind: { from: 'body.type' } } }, 'evt-1')).toEqual({ id: 'evt-1', type: 'a' })
  expect(bodyOf({ sign, id: 'body.count', input: { pieces: { from: 'body.count' } } }, 'evt-1')).toEqual({ count: 2 })
})
test('without a mapping, the message is the input and has nothing else in it', () => {
  expect(bodyOf({ sign: { form: 'github' } }, 'evt-1')).toEqual({ order: 'evt-1', pieces: 2, note: '2027-01-11', kind: 'a' })
  // whoever wants only some events needs their name all the same
  expect(bodyOf({ take: ['order.returned'] }, 'evt-1')).toMatchObject({ type: 'order.returned', order: 'evt-1' })
})

test('an example that is no JSON is sent as it is, and the address says what is wrong with it', () => {
  for (const form of ['github', 'graph'] as const) expect(exampleOf({ form }, SECRET, { id: 'evt-1', event: 'push', contentType: 'application/json', body: '{"id":' }, NOW)!.body).toBe('{"id":')
})
