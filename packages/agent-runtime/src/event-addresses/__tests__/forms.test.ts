/** Each way of signing with the example that its vendor has written down, and with everything that can be wrong about it. The page docs/agents/event-addresses.md names the documents. */
import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/json.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import { challengeIn, type Example, eventsIn, exampleOf, isBareSecret, isTaken, type Message, needsCertificate, type NotProven, proofOf, questionOf, secretOfForm } from '../forms.ts'
import { readMessage } from '../message.ts'
import { addressSchema, type Sign } from '../setting.ts'

const NOW = new Date('2027-01-11T09:12:00.000Z')
const OTHER = 'another-secret-that-is-long-enough'
const SECRET = 'a-secret-of-the-made-up-shop-4711'

function message(body: string | Uint8Array, headers: Record<string, string> = {}, query: Record<string, string> = {}, certificate: string | null = null): Message {
  const all = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]))
  return { headerOf: (name) => all.get(name.toLowerCase()) ?? null, query, bytes: typeof body === 'string' ? Buffer.from(body) : body, certificate }
}
const bodyOf = (one: Message): Json | null => {
  const read = readMessage(one.headerOf('content-type'), one.bytes)
  return read.ok ? read.body : null
}
const prove = (sign: Sign, one: Message, secrets: string[] = [SECRET], now = NOW): number | null | NotProven => {
  const proof = proofOf(sign, one, secrets, now, bodyOf(one))
  return proof.ok ? proof.secret : proof.why
}
const at = (seconds: number): Date => new Date(seconds * 1000)

describe('the examples that the vendors have written down', () => {
  test('GitHub', () => {
    const headers = { 'X-Hub-Signature-256': 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17' }
    expect(prove({ form: 'github' }, message('Hello, World!', headers), ["It's a Secret to Everybody"])).toBe(0)
    expect(prove({ form: 'github' }, message('Hello, World?', headers), ["It's a Secret to Everybody"])).toBe('wrong_signature')
  })
  test('Jira', () => {
    const headers = { 'X-Hub-Signature': 'sha256=a4771c39fbe90f317c7824e83ddef3caae9cb3d976c214ace1f2937e133263c9' }
    expect(prove({ form: 'jira' }, message('Hello World!', headers), ["It's a Secret to Everybody"])).toBe(0)
    expect(prove({ form: 'jira' }, message('Hello World', headers), ["It's a Secret to Everybody"])).toBe('wrong_signature')
  })
  test('Slack', () => {
    const body = 'token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c'
    const headers = { 'X-Slack-Signature': 'v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503', 'X-Slack-Request-Timestamp': '1531420618', 'content-type': 'application/x-www-form-urlencoded' }
    const one = message(body, headers)
    expect(prove({ form: 'slack' }, one, ['8f742231b10e8888abcd99yyyzzz85a5'], at(1531420618))).toBe(0)
    expect(prove({ form: 'slack' }, one, ['8f742231b10e8888abcd99yyyzzz85a5'], at(1531420618 + 301))).toBe('old_time')
    expect(eventsIn({ form: 'slack' }, bodyOf(one)!, one)).toMatchObject([{ names: ['/webhook-collect'], id: '398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c' }])
  })
  test('Standard Webhooks', () => {
    const headers = { 'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek', 'webhook-timestamp': '1614265330', 'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=' }
    const one = message('{"test": 2432232314}', headers)
    expect(prove({ form: 'standard' }, one, ['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'], at(1614265330))).toBe(0)
    // GitLab's signing token has the same form
    expect(prove({ form: 'gitlab' }, one, ['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'], at(1614265330))).toBe(0)
  })
})

/** Of each way, what a system would send, and which part of it holds the proof. */
const WAYS: Array<{ name: string; sign: Sign; secret?: string; proof: string | 'body' | 'query'; hasTime?: true; isBare?: true; example?: Partial<Example> }> = [
  { name: 'Standard Webhooks', sign: { form: 'standard' }, secret: `whsec_${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}`, proof: 'webhook-signature', hasTime: true },
  { name: 'GitHub', sign: { form: 'github' }, proof: 'x-hub-signature-256' },
  { name: 'GitLab with a signing token', sign: { form: 'gitlab' }, secret: `whsec_${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}`, proof: 'webhook-signature', hasTime: true },
  { name: 'GitLab with a secret token', sign: { form: 'gitlab' }, proof: 'x-gitlab-token', isBare: true },
  { name: 'Stripe', sign: { form: 'stripe' }, secret: 'whsec_12345678901234567890123456789012', proof: 'stripe-signature', hasTime: true }, // gitleaks:allow: a test value, not a secret (OPS-05)
  { name: 'Shopify', sign: { form: 'shopify' }, proof: 'x-shopify-hmac-sha256' },
  { name: 'Slack', sign: { form: 'slack' }, proof: 'x-slack-signature', hasTime: true },
  { name: 'Jira', sign: { form: 'jira' }, proof: 'x-hub-signature' },
  { name: 'Salesforce with a key', sign: { form: 'salesforce', organization: '00D000000000001AAA' }, proof: 'query', isBare: true, example: { contentType: 'text/xml', body: soap() } },
  { name: 'Microsoft Graph', sign: { form: 'graph' }, proof: 'body', isBare: true },
  { name: 'by hand', sign: { form: 'hmac', header: 'x-acme-signature' }, proof: 'x-acme-signature' },
  { name: 'by hand with everything', sign: { form: 'hmac', header: 'x-acme-signature', hash: 'sha512', encoding: 'base64', before: 'v2=', signs: '{headers.x-acme-id}:{headers.x-acme-time}.{body}', time: 'headers.x-acme-time' }, proof: 'x-acme-signature', hasTime: true },
  { name: 'a key in a header', sign: { form: 'header', header: 'x-api-key' }, proof: 'x-api-key', isBare: true },
  { name: 'a key as a bearer', sign: { form: 'header', header: 'authorization', before: 'Bearer ' }, proof: 'authorization', isBare: true },
  { name: 'basic sign-in', sign: { form: 'basic', user: 'shop' }, proof: 'authorization', isBare: true },
]

function soap({ organization = '00D000000000001AAA', ids = ['04l000000000001AAA'] }: { organization?: string; ids?: string[] } = {}): string {
  const told = ids.map((id) => `<Notification><Id>${id}</Id><sObject xsi:type="sf:Order" xmlns:sf="urn:sobject.enterprise.soap.sforce.com"><sf:Id>801000000000001AAA</sf:Id><sf:OrderNumber>88213</sf:OrderNumber></sObject></Notification>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
 <soapenv:Body><notifications xmlns="http://soap.sforce.com/2005/09/outbound"><OrganizationId>${organization}</OrganizationId><ActionId>04k000000000001AAA</ActionId>
 <SessionId>00D-a-key-with-which-one-can-act</SessionId><EnterpriseUrl>https://made-up.my.salesforce.test/services/Soap/c/1</EnterpriseUrl>${told}</notifications></soapenv:Body></soapenv:Envelope>`
}

describe.each(WAYS)('$name', ({ sign, secret = SECRET, proof, hasTime, isBare, example: own }) => {
  const example: Example = { id: 'evt-1', event: 'order.returned', body: '{"type":"order.returned","id":"evt-1","note":"Grüße"}', contentType: 'application/json', ...own }
  const sent = (now = NOW, by = secret) => {
    const made = exampleOf(sign, by, example, now)!
    return { headers: made.headers, query: made.query, body: made.body, whole: () => message(made.body, made.headers, made.query) }
  }
  const other = secret.startsWith('whsec_') ? `whsec_${Buffer.from('another secret that is long enough').toString('base64')}` : OTHER

  test('the setting is one that an area can write down', () => expect(addressSchema.safeParse({ title: 'Orders', sign }).error?.issues ?? []).toEqual([]))
  test('what is signed with the secret is right', () => expect(prove(sign, sent().whole(), [secret])).toBe(0))
  test('while a secret is renewed, both are right, and it is known which one the sender has', () => {
    expect(prove(sign, sent().whole(), [other, secret])).toBe(1)
    expect(prove(sign, sent(NOW, other).whole(), [other, secret])).toBe(0)
  })
  test('another secret is wrong', () => expect(prove(sign, sent().whole(), [other])).toBe(['x-api-key', 'authorization', 'query', 'body'].includes(proof) ? 'wrong_key' : 'wrong_signature'))
  test('without a secret nothing is right, and a short one is none', () => {
    expect(prove(sign, sent().whole(), [])).toBe('no_secret')
    expect(prove(sign, sent().whole(), ['short'])).toBe('short_secret')
    // also when the other system signs with that one
    if (sign.form !== 'standard' && !secret.startsWith('whsec_')) expect(prove(sign, sent(NOW, 'short').whole(), ['short'])).toBe('short_secret')
  })
  test('without the proof it is wrong', () => {
    const { headers, query, body } = sent()
    const { [proof]: _, ...others } = headers
    const bare = proof === 'body' ? body.replace(secret, '') : body
    expect(prove(sign, message(bare, others, proof === 'query' ? {} : query), [secret])).toStartWith('wrong')
  })
  test('of the proof, no sign may be another one', () => {
    if (proof === 'body' || proof === 'query') return
    const { headers, query, body } = sent()
    const value = headers[proof]!
    for (const place of [0, Math.floor(value.length / 2), value.length - 3]) {
      const changed = value.slice(0, place) + (value[place] === '1' ? '2' : '1') + value.slice(place + 1)
      expect(prove(sign, message(body, { ...headers, [proof]: changed }, query), [secret])).not.toBe(0)
    }
    expect(prove(sign, message(body, { ...headers, [proof]: '' }, query), [secret])).not.toBe(0)
  })
  if (!isBare) {
    test('of the body, no byte may be another one', () => {
      const { headers, query, body } = sent()
      expect(prove(sign, message(`${body} `, headers, query), [secret])).toBe('wrong_signature')
      expect(prove(sign, message(body.replace('returned', 'refunded'), headers, query), [secret])).toBe('wrong_signature')
    })
  }
  if (hasTime) {
    test('five minutes are the limit, in both directions', () => {
      const one = sent().whole()
      const later = (ms: number) => prove(sign, one, [secret], new Date(NOW.getTime() + ms))
      expect([later(299_000), later(-299_000), later(301_000), later(-301_000)]).toEqual([0, 0, 'old_time', 'old_time'])
    })
    test('a time that is changed is wrong, and not old', () => {
      const { headers, query, body } = sent()
      const time = String(NOW.getTime() / 1000)
      const changed = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, value.replace(time, String(Number(time) + 1))]))
      expect(changed).not.toEqual(headers)
      expect(prove(sign, message(body, changed, query), [secret])).toBe('wrong_signature')
    })
  }
})

describe('what is special about one of them', () => {
  const hex = (secret: string, ...parts: string[]) => createHmac('sha256', secret).update(parts.join('')).digest('hex')

  test('GitHub: a signature of the old kind, with SHA-1, is none', () => {
    const old = createHmac('sha1', SECRET).update('{}').digest('hex')
    expect(prove({ form: 'github' }, message('{}', { 'x-hub-signature': `sha1=${old}`, 'x-hub-signature-256': `sha1=${old}` }))).toBe('wrong_signature')
  })
  test('GitHub: the name of what happened has the action, and "ping" starts nothing', () => {
    const one = message('{"action":"opened"}', { 'x-github-event': 'issues', 'x-github-delivery': '72d3162e' })
    expect(eventsIn({ form: 'github' }, { action: 'opened' }, one)).toEqual([{ names: ['issues.opened', 'issues'], id: '72d3162e', at: null, body: { action: 'opened' } }])
    expect(eventsIn({ form: 'github' }, { zen: 'x' }, message('{}', { 'x-github-event': 'ping', 'x-github-delivery': '1' }))).toMatchObject([{ names: ['ping'], isHello: true }])
  })
  test('GitLab: of a signing token, the signature counts and never the token itself in the old header', () => {
    const secret = `whsec_${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}`
    expect(prove({ form: 'gitlab' }, message('{}', { 'x-gitlab-token': secret }), [secret])).toBe('wrong_signature')
    // it sends both when both are set, and while people change from one to the other both hold
    expect(prove({ form: 'gitlab' }, message('{}', { 'x-gitlab-token': SECRET, 'webhook-signature': 'v1,wrong', 'webhook-id': 'a', 'webhook-timestamp': '1' }), [secret, SECRET])).toBe(1)
  })
  test('GitLab: the name of what happened', () => {
    const body = { object_kind: 'merge_request', object_attributes: { action: 'open' } }
    expect(eventsIn({ form: 'gitlab' }, body, message('', { 'idempotency-key': 'k-1', 'x-gitlab-event': 'Merge Request Hook' }))).toMatchObject([{ names: ['merge_request.open', 'merge_request'], id: 'k-1' }])
    expect(eventsIn({ form: 'gitlab' }, {}, message('', { 'x-gitlab-event': 'Push Hook' }))).toMatchObject([{ names: ['Push Hook'], id: null }])
  })
  test('Stripe: two signatures while a secret is renewed, others that say nothing, and only "v1"', () => {
    const time = String(NOW.getTime() / 1000)
    const right = hex(SECRET, `${time}.{}`)
    const header = (text: string) => prove({ form: 'stripe' }, message('{}', { 'stripe-signature': text }))
    expect(header(`t=${time},v1=${'0'.repeat(64)},v1=${right},v0=${'1'.repeat(64)},secret=we_1,destination=x`)).toBe(0)
    expect(header(`t=${time},v0=${right}`)).toBe('wrong_signature')
    expect(header(`v1=${right}`)).toBe('wrong_signature')
    expect(header(`t=${time}`)).toBe('wrong_signature')
    expect(header(`t=x,v1=${right}`)).toBe('wrong_signature')
    // the id and the kind stand in the body
    expect(eventsIn({ form: 'stripe' }, { id: 'evt_1', type: 'customer.subscription.deleted', created: 1_736_586_720 }, message(''))).toEqual([{ names: ['customer.subscription.deleted'], id: 'evt_1', at: new Date(1_736_586_720_000), body: { id: 'evt_1', type: 'customer.subscription.deleted', created: 1_736_586_720 } }])
  })
  test('Shopify: the headers of the newer events have no "X"', () => {
    const digest = createHmac('sha256', SECRET).update('{}').digest('base64')
    const one = message('{}', { 'shopify-hmac-sha256': digest, 'shopify-topic': 'orders/create', 'shopify-webhook-id': 'b54557e4' })
    expect(prove({ form: 'shopify' }, one)).toBe(0)
    expect(eventsIn({ form: 'shopify' }, {}, one)).toMatchObject([{ names: ['orders/create'], id: 'b54557e4' }])
  })
  test('Slack: its question, and the kind of what happened inside', () => {
    const question = { type: 'url_verification', challenge: '3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P' }
    expect(eventsIn({ form: 'slack' }, question, message(''))).toMatchObject([{ isHello: true }])
    expect([challengeIn({ form: 'slack' }, question), challengeIn({ form: 'slack' }, { type: 'event_callback', challenge: 'x' }), challengeIn({ form: 'github' }, question)]).toEqual([question.challenge, null, null])
    expect(eventsIn({ form: 'slack' }, { type: 'event_callback', event_id: 'Ev08', event: { type: 'app_mention' } }, message(''))).toMatchObject([{ names: ['app_mention'], id: 'Ev08' }])
  })
  test('Microsoft Graph: its question is given back, and no other system is answered so', () => {
    expect(questionOf({ form: 'graph' }, { validationToken: 'Validation: Testing <b>' })).toBe('Validation: Testing <b>')
    expect([questionOf({ form: 'graph' }, {}), questionOf({ form: 'graph' }, { validationToken: 'x'.repeat(5_000) }), questionOf({ form: 'standard' }, { validationToken: 'x' })]).toEqual([null, null, null])
  })
  test('Microsoft Graph: every entry needs the secret, and it goes no further', () => {
    const entry = (id: string, clientState: string) => ({ id, subscriptionId: 's', changeType: 'created', clientState, resource: `Users/1/Messages/${id}`, resourceData: { '@odata.type': '#Microsoft.Graph.Message', id } })
    const sent = (...value: Json[]) => message(JSON.stringify({ value }), { 'content-type': 'application/json' })
    expect(prove({ form: 'graph' }, sent(entry('a', SECRET), entry('b', SECRET)))).toBe(0)
    expect(prove({ form: 'graph' }, sent(entry('a', SECRET), entry('b', OTHER)))).toBe('wrong_key')
    expect(prove({ form: 'graph' }, sent())).toBe('wrong_key')
    const all = eventsIn({ form: 'graph' }, bodyOf(sent(entry('a', SECRET), entry('b', SECRET)))!, message(''))
    expect(all).toMatchObject([{ names: ['message.created', 'created'], id: 'a' }, { names: ['message.created', 'created'], id: 'b' }])
    expect(JSON.stringify(all)).not.toContain(SECRET)
    expect(eventsIn({ form: 'graph' }, { value: [{ lifecycleEvent: 'missed', clientState: SECRET }] }, message(''))).toMatchObject([{ names: ['missed'], isHello: true }])
  })
  test('Salesforce: many in one message, one organisation, and its key for the session goes no further', () => {
    const sign: Sign = { form: 'salesforce', organization: '00D000000000001' }
    const one = (text: string) => message(text, { 'content-type': 'text/xml; charset=UTF-8' }, { key: SECRET })
    expect(prove(sign, one(soap()))).toBe(0)
    expect(prove(sign, one(soap({ organization: '00D000000000002AAA' })))).toBe('wrong_organization')
    expect(prove(sign, one('<a/>'))).toBe('wrong_organization')
    const all = eventsIn(sign, bodyOf(one(soap({ ids: ['04l1', '04l2'] })))!, one(''))
    expect(all).toMatchObject([{ names: ['Order'], id: '04l1', body: { OrganizationId: '00D000000000001AAA', Notification: { Id: '04l1', sObject: { OrderNumber: '88213' } } } }, { names: ['Order'], id: '04l2' }])
    expect(JSON.stringify(all)).not.toContain('a-key-with-which')
    expect(eventsIn(sign, bodyOf(one(soap()))!, one(''))).toHaveLength(1)
  })
  test('by hand: the name and the id stand where the area says', () => {
    const sign: Sign = { form: 'hmac', header: 'x-sig' }
    const body = { kind: 'order.returned', order: { number: 88213 } }
    const one = message('', { 'x-event-id': 'e-1' })
    expect(eventsIn(sign, body, one, { event: 'body.kind', id: 'headers.x-event-id' })).toMatchObject([{ names: ['order.returned'], id: 'e-1' }])
    expect(eventsIn(sign, body, one, { event: 'body.nothing', id: 'body.order.number' })).toMatchObject([{ names: [], id: '88213' }])
    expect(eventsIn(sign, body, one)).toMatchObject([{ names: [], id: null }])
  })
  test('by hand: a time as a text, in thousandths, and one that is none', () => {
    const sign = (time: string): Sign => ({ form: 'hmac', header: 'x-sig', time })
    const signed = (body: string) => message(body, { 'x-sig': hex(SECRET, body), 'content-type': 'application/json' })
    for (const [value, wanted] of [[NOW.toISOString(), 0], [NOW.getTime(), 0], [NOW.getTime() / 1000, 0], ['yesterday', 'old_time'], [null, 'old_time'], ['2020-01-01T00:00:00Z', 'old_time']] as const) expect(prove(sign('body.at'), signed(JSON.stringify({ at: value })))).toBe(wanted)
    expect(prove(sign('body.at'), signed('no json'))).toBe('old_time')
  })
  test('basic: a password with a colon and with letters that ASCII does not have', () => {
    const password = 'Grüße:aus:dem:Laden:Nummer:4711'
    expect(prove({ form: 'basic', user: 'shop' }, message('{}', { authorization: `basic ${Buffer.from(`shop:${password}`).toString('base64')}` }), [password])).toBe(0)
    expect(prove({ form: 'basic', user: 'shop' }, message('{}', { authorization: `Basic ${Buffer.from(`other:${password}`).toString('base64')}` }), [password])).toBe('wrong_key')
    expect(prove({ form: 'basic', user: 'shop' }, message('{}', { authorization: `Bearer ${password}` }), [password])).toBe('wrong_key')
  })
})

test('which events are taken', () => {
  expect(isTaken(undefined, [])).toBe(true)
  expect(isTaken(['issues'], ['issues.opened', 'issues'])).toBe(true)
  expect(isTaken(['issues.closed'], ['issues.opened', 'issues'])).toBe(false)
  expect(isTaken(['customer.*'], ['customer.subscription.deleted'])).toBe(true)
  expect(isTaken(['customer.*', 'invoice.paid'], ['customers'])).toBe(false)
  expect(isTaken(['order.returned'], [])).toBe(false)
  expect(isTaken(['*'], [])).toBe(false)
  expect(isTaken(['order.returned'], ['Order.Returned'])).toBe(false)
})

test('a way that only a newer version of the Runtime knows: nobody is believed, the sender comes again, and the pages go on', () => {
  const sign = { form: 'carrier_pigeon' } as unknown as Sign
  expect(() => prove(sign, message('{}'))).toThrow(SecretUnreadable)
  expect([secretOfForm(sign), needsCertificate(sign), isBareSecret(sign), questionOf(sign, {}), exampleOf(sign, SECRET, { type: 'application/json', body: '{}' } as never, NOW)]).toEqual(['there', false, false, null, null])
})
