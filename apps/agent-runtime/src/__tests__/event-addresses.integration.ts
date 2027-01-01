/**
 * Addresses for events of any system (FLW-2, #2063) in the running program, over HTTP: what another system is answered, what the page shows, what an
 * administrator changes by a setting, the secret, and what nobody can do. How each way of signing works is tested in packages/agent-runtime/src/event-addresses.
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SHOP_CERTIFICATE } from '@nexgile/agent-runtime/testing'
import { packageTest, workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { ADDRESSES, BY_SHOP, shopFiles } from './event-address-things.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const NAME = 'shop_returns_shop'
const OWN = 'shop_returns__k3f9a2xy'
const OWN_ID = 'shop.returns._k3f9a2xy'
const SECRET = 'a-secret-of-the-made-up-shop-4711'
const INPUT = { order: { from: 'body.id' }, note: { from: 'body.note', or: 'none' } }
const VALUE = { sign: { form: 'hmac', header: 'x-shop-signature', before: 'sha256=' }, event: 'body.type', id: 'headers.x-shop-id', input: INPUT }

let t: TestInstallation
let program: Program
let ada: TestCaller
let otto: TestCaller
let key: TestCaller
let release: string
beforeAll(async () => {
  t = await createInstallation((text) => `${text.replace('    timeZone: ', '    features: [event_addresses, settings]\n    timeZone: ')}\nclientCertificateHeader: Client-Cert\n`, undefined, { off: ['files'] })
  program = await t.start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  key = await addKey(program, 'finance', 'operator')
  release = await activate(program, shopFiles(), 'finance', 'shop')
})
afterAll(() => t?.drop())

const ask = (method: string, path = '', body?: unknown, who = ada, headers: Record<string, string> = {}) => call(program, who, method, path.startsWith('/api') ? path : `${ADDRESSES}${path}`, body, headers)
const one = async (id = BY_SHOP) => (await ask('GET', `/${id}`)).body
const set = async (name: string, value: unknown, more: object = {}, who = ada) => {
  const [{ n }] = await t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = ${`eventAddresses.${name}`}`
  return call(program, who, 'PUT', `/api/v1/areas/finance/settings/eventAddresses.${name}`, { value, replaces: n, reason: 'The shop is new', ...more })
}
const back = async (name: string) => {
  const [{ n }] = await t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = ${`eventAddresses.${name}`}`
  if (n !== null) await call(program, ada, 'POST', `/api/v1/areas/finance/settings/eventAddresses.${name}/back`, { to: 0, replaces: n, reason: 'The next test' })
}
const secretFor = async (id = BY_SHOP, value = SECRET) => ask('POST', `/${id}/secret`, { value, endsOld: true })
const setUp = async (value: object = VALUE) => {
  expect((await set(NAME, value)).status).toBe(200)
  await secretFor()
}
beforeEach(async () => {
  for (const name of [NAME, OWN]) await back(name)
  await t.owner`delete from event_arrivals`
  await t.owner`delete from event_messages`
  await t.owner`delete from event_secrets`
})

/** As the shop does it: it knows the address, its secret, and nothing else. */
async function post(body: string | Uint8Array, headers: Record<string, string>, { id = BY_SHOP, query = '' } = {}): Promise<{ status: number; headers: Headers; text: string; body: any }> {
  const response = await fetch(`${program.url}/api/v1/events/finance.${id}${query}`, { method: 'POST', headers, body: body as string })
  const text = await response.text()
  return { status: response.status, headers: response.headers, text, body: text.startsWith('{') ? JSON.parse(text) : null }
}
const send = (value: unknown, { id = `evt-${crypto.randomUUID()}`, secret = SECRET, type = 'application/json', to = BY_SHOP } = {}) => {
  const body = typeof value === 'string' ? value : JSON.stringify(value)
  return post(body, { 'content-type': type, 'x-shop-id': id, 'x-shop-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` }, { id: to })
}
const order = (more: object = {}) => ({ type: 'order.returned', id: `A-${crypto.randomUUID().slice(0, 8)}`, ...more })
const arrivals = async (query = '', who = ada) => (await ask('GET', `/${BY_SHOP}/arrivals${query}`, undefined, who)).body.arrivals

describe('another system', () => {
  test('gets 202 and the run before its work begins, and the same run for the same event', async () => {
    await setUp()
    const event = order({ note: 'broken' })
    const first = await send(event, { id: 'evt-1' })
    expect([first.status, first.body.isNew]).toEqual([202, true])
    expect(await send(event, { id: 'evt-1' })).toMatchObject({ status: 202, body: { runId: first.body.runId, isNew: false } })
    await until('the end of the run', async () => (await call(program, otto, 'GET', `/api/v1/areas/finance/runs/${first.body.runId}`)).body.state === 'done')
    expect(await arrivals()).toMatchObject([
      { outcome: 'again', status: 202, run: { id: first.body.runId, state: 'done' } },
      { outcome: 'started', status: 202, event: 'order.returned', eventId: 'evt-1', by: null, isExample: false, hasMessage: true, secret: 1 },
    ])
  })

  test('hears what is wrong with its message, by the field, and no value', async () => {
    await setUp()
    const refused = await send({ type: 'order.returned', customer: 'Ada Example' })
    expect(refused).toMatchObject({ status: 422, body: { error: { code: 'unprocessable', reason: 'input_wrong', fields: [{ field: 'order' }] } } })
    expect(refused.text).not.toContain('Ada')
    expect(await send('{"id":')).toMatchObject({ status: 400, body: { error: { code: 'bad_request' } } })
    expect(await send('x', { type: 'image/png' })).toMatchObject({ status: 415 })
    expect(await send('x'.repeat(1024 * 1024 + 10))).toMatchObject({ status: 413 })
    expect((await arrivals()).map(({ status }: { status: number }) => status)).toEqual([413, 415, 400, 422])
  })

  test('that does not prove who it is gets the same answer as for an address that is not there', async () => {
    await setUp()
    const answers = [await send(order(), { secret: 'another secret with enough bytes' }), await send(order(), { to: 'shop.returns.other' }), await send(order(), { to: 'shop.returns._zzzzzzzz' }), await post('{}', { 'content-type': 'application/json', authorization: 'Bearer nothing' })]
    expect(new Set(answers.map(({ status, body }) => JSON.stringify([status, body.error.code, body.error.message]))).size).toBe(1)
    expect(answers[0]!.status).toBe(401)
    expect(await fetch(`${program.url}/api/v1/events/finance.${BY_SHOP}`).then(({ status }) => status)).toBe(405)
  })

  test('that sends more than the address takes is told when to come again', async () => {
    await setUp({ ...VALUE, most: { perMinute: 2 } })
    const answers = await Promise.all(Array.from({ length: 6 }, () => send(order())))
    const full = answers.filter(({ status }) => status === 429)
    expect(full.length).toBeGreaterThanOrEqual(2)
    expect(Number(full[0]!.headers.get('retry-after'))).toBeWithin(1, 61)
  })

  test('gets the answer that its documents ask for', async () => {
    // Slack: its question as a text, and an event without words
    await setUp({ sign: { form: 'slack' }, input: { order: { from: 'body.event.ts' } } })
    const slack = (body: string) => {
      const time = String(Math.floor(Date.now() / 1000))
      return post(body, { 'content-type': 'application/json', 'x-slack-request-timestamp': time, 'x-slack-signature': `v0=${createHmac('sha256', SECRET).update(`v0:${time}:${body}`).digest('hex')}` })
    }
    const question = await slack('{"type":"url_verification","challenge":"3eZbrw"}')
    expect([question.status, question.text, question.headers.get('content-type')]).toEqual([200, '3eZbrw', 'text/plain; charset=utf-8'])
    expect(await slack('{"type":"event_callback","event_id":"Ev1","event":{"type":"app_mention","ts":"1.2"}}')).toMatchObject({ status: 200, text: '' })
    // Microsoft Graph: its question is no page, whatever stands in it
    await setUp({ sign: { form: 'graph' }, input: { order: { from: 'body.resourceData.id' } } })
    const token = '<script>alert(1)</script>'
    const graph = await post('', {}, { query: `?validationToken=${encodeURIComponent(token)}` })
    expect([graph.status, graph.text, graph.headers.get('content-type'), graph.headers.get('x-content-type-options')]).toEqual([200, token, 'text/plain; charset=utf-8', 'nosniff'])
    // Salesforce: a word in XML, else it sends the message for a day
    const organization = '00D000000000001EAA'
    await setUp({ sign: { form: 'salesforce', organization }, input: { order: { from: 'body.Notification.sObject.Id' } } })
    const text = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><notifications xmlns="http://soap.sforce.com/2005/09/outbound"><OrganizationId>${organization}</OrganizationId>${['a', 'b'].map((id) => `<Notification><Id>04l${id}</Id><sObject><Id>500${id}</Id></sObject></Notification>`).join('')}</notifications></soapenv:Body></soapenv:Envelope>`
    const soap = await post(text, { 'content-type': 'text/xml; charset=UTF-8', soapaction: '""' }, { query: `?key=${encodeURIComponent(SECRET)}` })
    expect(soap).toMatchObject({ status: 200, text: expect.stringContaining('<Ack>true</Ack>') })
    expect((await arrivals('?only=started')).slice(0, 2).map(({ part }: { part: number }) => part).sort()).toEqual([1, 2])
    // GitLab counts what is no 200 or 201
    await setUp({ sign: { form: 'gitlab' }, input: { order: { from: 'body.object_kind' } } })
    expect(await post('{"object_kind":"issue"}', { 'content-type': 'application/json', 'x-gitlab-token': SECRET, 'x-gitlab-event': 'Issue Hook' })).toMatchObject({ status: 200 })
  })

  test('shows a certificate in the header that the settings name, and in no other', async () => {
    expect((await set(NAME, { ...VALUE, sign: { form: 'certificate', certificates: [SHOP_CERTIFICATE] } })).status).toBe(200)
    const type = { 'content-type': 'application/json' }
    expect((await post(JSON.stringify(order()), { ...type, 'x-client-cert': encodeURIComponent(SHOP_CERTIFICATE) })).status).toBe(401)
    expect((await post(JSON.stringify(order()), { ...type, 'client-cert': encodeURIComponent(SHOP_CERTIFICATE) })).status).toBe(202)
    const [{ id }] = await arrivals()
    expect((await ask('GET', `/${BY_SHOP}/arrivals/${id}`, undefined, otto)).body.message.headers).not.toHaveProperty('client-cert')
  })

  test('with an event as its package says is taken as before', async () => {
    const { signatureOf, keyOfSecret } = await import('@nexgile/agent-runtime/triggers')
    const { body: { secret } } = await ask('POST', `/${BY_SHOP}/secret`, {})
    const [body, id, timestamp] = [new TextEncoder().encode('{"order":"A-1"}'), 'evt-9', String(Math.floor(Date.now() / 1000))]
    const headers = { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signatureOf(keyOfSecret(secret)!, { id, timestamp, body }) }
    expect(await post(body, headers)).toMatchObject({ status: 202, body: { isNew: true } })
    expect((await one()).address).toMatchObject({ form: 'standard', isChanged: false, state: 'on' })
  })
})

describe('the page', () => {
  test('shows the addresses with how they sign, their secret without its text, and what came', async () => {
    expect((await ask('GET')).body).toEqual({
      next: null, count: 1, noSecret: 1, mayChange: true, mayAct: true,
      addresses: [{
        id: BY_SHOP, name: NAME, title: 'Returned orders', isOwn: false, isChanged: false, address: expect.stringMatching(/\/api\/v1\/events\/finance\.shop\.returns\.shop$/), package: 'shop', packageTitle: 'Orders', version: '1.0.0', workflow: 'returns',
        workflowTitle: 'Take back an order', form: 'standard', state: 'no_secret', lacks: null, lacksChoice: null, secret: { madeBy: 'here', named: null, all: [], inFile: false }, came: 0, failed: 0, last: null,
      }],
    })
    expect((await set(OWN, { ...VALUE, title: 'From the shop in Berlin' })).status).toBe(200)
    expect((await ask('GET', '?search=BERLIN')).body).toMatchObject({ count: 2, addresses: [{ id: OWN_ID, isOwn: true, isChanged: true, form: 'hmac' }] })
    expect((await ask('GET', '?limit=1')).body).toMatchObject({ next: `${OWN_ID}~From the shop in Berlin`, addresses: [{ title: 'From the shop in Berlin' }] })
    // it goes on behind its place, also when it is gone meanwhile, and with its id alone, as a page that is open since before today asks
    for (const last of [OWN_ID, `${OWN_ID}~From the shop in Berlin`, 'gone~From the shop in Bonn']) expect((await ask('GET', `?limit=1&after=${encodeURIComponent(last)}`)).body).toMatchObject({ next: null, addresses: [{ id: BY_SHOP }] })
    expect((await ask('GET', `?after=${encodeURIComponent('gone~Returns')}`)).body.addresses).toEqual([])
    expect((await ask('GET', '?state=on')).body).toMatchObject({ addresses: [], count: 2 })
    expect((await ask('GET', '', undefined, otto)).body).toMatchObject({ mayChange: false, mayAct: true })
    expect((await ask('GET', '', undefined, key)).body).toMatchObject({ mayChange: false, mayAct: true })
    expect((await ask('GET', `/${OWN_ID}`)).body).toMatchObject({ value: { title: 'From the shop in Berlin' }, setting: { value: { event: 'body.type' }, second: 'never', may: 'free' }, input: { properties: { order: {} } }, waits: null, maySeeValues: false })
    const { starts } = (await ask('GET', '/api/v1/areas/finance/starts')).body
    expect(starts.filter(({ kind }: { kind: string }) => kind === 'event')).toMatchObject([{ id: OWN_ID, event: { form: 'hmac', hasSecret: false } }, { id: BY_SHOP, event: { form: null, hasSecret: false } }])
  })

  test('says before an event comes that a new release asks for a value that nobody takes out of the message', async () => {
    await setUp()
    expect(await one()).toMatchObject({ address: { state: 'on', lacks: null } })
    const more = { ...workflow({ triggers: '- { id: by-hand, kind: manual }\n  - { id: shop, kind: event, title: Returned orders, proof: signature }', more: '    customer: { type: string, maxLength: 80 }\n', needs: 'order, customer' }), ...packageTest('returns', '{ order: "A-1", customer: "C-1" }') }
    await activate(program, more, 'finance', 'shop')
    try {
      expect(await one()).toMatchObject({ address: { state: 'on', lacks: 'customer' } })
      expect(await send(order())).toMatchObject({ status: 422, body: { error: { fields: [{ field: 'customer' }] } } })
      expect((await set(NAME, { ...VALUE, input: { ...INPUT, customer: { from: 'body.customer.id' } } })).status).toBe(200)
      // where it stands is said now. Whether a message has it there, only the message can show
      expect(await one()).toMatchObject({ address: { lacks: null } })
      expect((await send(order({ customer: { id: 'C-7' } }))).status).toBe(202)
      // the message itself is the input: nobody has said what it holds
      expect((await set(NAME, { ...VALUE, input: undefined })).status).toBe(200)
      expect(await one()).toMatchObject({ address: { lacks: null } })
    } finally {
      await program.runtime.releases.activate({ areaId: 'finance', releaseId: release, actor: { kind: 'person', id: 'test' }, reason: 'The next test' })
    }
  })

  test('offers the workflows, the ways and the limits', async () => {
    expect((await ask('GET', '/choices')).body).toMatchObject({ workflows: [{ workflow: 'returns', whyNot: null }], certificates: true, limits: { kilobytes: 1024, perMinute: 6000, keepDays: 14 }, twoPeople: false, forms: expect.arrayContaining([{ form: 'slack', secret: 'there' }, { form: 'github', secret: 'here' }, { form: 'certificate', secret: 'none' }]) })
  })

  test('hears what is wrong with its field, and nothing is saved', async () => {
    const problems = async (value: unknown, name = OWN) => {
      const { status, body } = await set(name, value)
      return [status, ...(body.error?.fields ?? []).map(({ field }: { field: string }) => field)]
    }
    const own = { ...VALUE, title: 'Shop' }
    expect(await problems(VALUE)).toEqual([400, 'value.title'])
    expect(await problems({ ...own, sign: { form: 'md5' } })).toEqual([400, 'value.sign.form'])
    expect(await problems({ ...own, input: { order: { from: 'customer.id' } } })).toEqual([400, 'value.input.order.from'])
    expect(await problems({ ...own, input: {} })).toEqual([400, 'value.input.order'])
    expect(await problems({ ...own, secret: SECRET })).toEqual([400, 'value.secret'])
    expect(await problems({ ...VALUE, case: 'each_event' }, NAME)).toEqual([400, 'value.case'])
    for (const name of ['shop_returns__short', 'shop_nothing__k3f9a2xy', 'shop_returns_by-hand']) expect((await set(name, own)).status).toBeOneOf([400, 404])
    expect((await ask('GET')).body.count).toBe(1)
    expect(await ask('POST', '/look', { name: OWN, value: { ...own, input: {} } })).toMatchObject({ status: 200, body: { problems: [{ field: 'input.order' }], events: null } })
  })

  test('shows what the run would get of a message, and whoever may not see values sees only what kind they are', async () => {
    await setUp()
    await send(order({ note: 'geheim' }), { id: 'evt-1' })
    const [{ id }] = await arrivals()
    const look = async (who: TestCaller) => (await ask('POST', '/look', { name: NAME, value: VALUE, arrival: id }, who)).body
    expect(await look(ada)).toMatchObject({ problems: [], events: [{ event: 'order.returned', eventId: null, isTaken: true, input: { order: 'text', note: 'text' }, caseKey: null, hasCase: true }] })
    const both = await addPerson(program, 'Bea', { finance: ['administrator', 'operator'] })
    expect(await look(both)).toMatchObject({ events: [{ eventId: 'evt-1', input: { note: 'geheim' } }] })
    // of a message that arrived only its own route tells the body
    expect((await look(both)).events[0].body).toBeNull()
    expect((await ask('POST', '/look', { name: NAME, value: VALUE, text: '{"id":"B-1"}' })).body).toMatchObject({ noMessage: null, events: [{ body: { id: 'B-1' }, input: { order: 'B-1', note: 'none' }, caseKey: 'B-1' }] })
    expect((await ask('POST', '/look', { name: NAME, value: VALUE, text: '{"id":' })).body).toEqual({ problems: [], events: null, noMessage: 'not_read' })
    expect((await ask('POST', '/look', { name: NAME, value: VALUE, text: '{}', arrival: id })).status).toBe(400)
    // the same for the message itself
    const seen = async (who: TestCaller) => (await ask('GET', `/${BY_SHOP}/arrivals/${id}`, undefined, who)).body
    expect(await seen(ada)).toMatchObject({ message: { isShape: true, body: { type: 'text', note: 'text' } }, canAgain: true, keepDays: 14 })
    expect(await seen(otto)).toMatchObject({ message: { isShape: false, body: { note: 'geheim' } } })
    expect(JSON.stringify(await seen(ada))).not.toContain('geheim')
    expect(await seen(await addPerson(program, 'Bob', { finance: ['builder'] }))).toMatchObject({ message: { isShape: true }, canAgain: false })
  })

  test('a list of 60 lines has pages and filters', async () => {
    await setUp({ ...VALUE, take: ['order.*'] })
    for (let at = 0; at < 60; at += 10) await Promise.all(Array.from({ length: 10 }, (_, i) => send(at + i < 5 ? { type: 'refund.made' } : at + i < 8 ? { type: 'order.returned' } : order(), { id: `evt-${at + i}` })))
    const first = (await ask('GET', `/${BY_SHOP}/arrivals?limit=50`)).body
    const second = (await ask('GET', `/${BY_SHOP}/arrivals?limit=50&before=${encodeURIComponent(first.next)}`)).body
    expect([first.arrivals.length, second.arrivals.length, second.next]).toEqual([50, 10, null])
    expect(new Set([...first.arrivals, ...second.arrivals].map(({ id }: { id: string }) => id)).size).toBe(60)
    expect([(await arrivals('?only=not_wanted')).length, (await arrivals('?only=none')).length, (await arrivals('?find=refund')).length]).toEqual([5, 3, 5])
    expect((await ask('GET', `/${BY_SHOP}/arrivals?only=odd`)).status).toBe(400)
  })
})

describe('the secret', () => {
  test('is in one answer and in no other, and in no log', async () => {
    expect((await set(NAME, VALUE)).status).toBe(200)
    const made = await ask('POST', `/${BY_SHOP}/secret`, {})
    const { secret } = made.body
    expect(made).toMatchObject({ status: 201, body: { secret: expect.stringMatching(/^[\w-]{43}$/), address: { state: 'on', secret: { all: [{ number: 1, madeHere: true, madeBy: { name: 'Ada' }, goodUntil: null }] } } } })
    expect((await send(order(), { secret })).status).toBe(202)
    const renewed = (await ask('POST', `/${BY_SHOP}/secret`, {})).body
    expect(renewed.address.secret.all).toMatchObject([{ number: 2, goodUntil: null }, { number: 1, goodUntil: expect.any(String), isUsed: true }])
    expect([(await send(order(), { secret })).status, (await send(order(), { secret: renewed.secret })).status]).toEqual([202, 202])
    expect((await ask('POST', `/${BY_SHOP}/secret/end-old`)).body.address.secret.all).toHaveLength(1)
    expect([(await send(order(), { secret })).status, (await send(order(), { secret: renewed.secret })).status]).toEqual([401, 202])
    const all = [await ask('GET'), await one(), await arrivals(), await ask('GET', '/api/v1/areas/finance/settings'), await ask('GET', '/api/v1/areas/finance/starts'), (await call(program, ada, 'GET', '/api/v1/areas/finance/audit')).body]
    for (const text of [JSON.stringify(all), JSON.stringify(t.lines)]) for (const one of [secret, renewed.secret]) expect(text).not.toContain(one)
  })

  test('is only for administrators who are signed in, and is refused when it could be guessed', async () => {
    expect((await ask('POST', `/${BY_SHOP}/secret`, {}, otto)).status).toBe(403)
    expect((await ask('POST', `/${BY_SHOP}/secret`, {}, key)).status).toBe(403)
    expect(await ask('POST', `/${BY_SHOP}/secret`, { value: 'short' })).toMatchObject({ status: 400, body: { error: { reason: 'too_short', fields: [{ field: 'value' }] } } })
    expect((await ask('POST', '/shop.returns.other/secret', {})).status).toBe(404)
    await set(NAME, { sign: { form: 'slack' } })
    expect(await ask('POST', `/${BY_SHOP}/secret`, {})).toMatchObject({ status: 400, body: { error: { reason: 'made_there' } } })
  })
})

describe('the buttons', () => {
  test('"Take again" reads a message with the settings of now, and an operator may press it', async () => {
    await setUp({ ...VALUE, input: { order: { from: 'body.number' } } })
    expect((await send(order())).status).toBe(422)
    const [{ id }] = await arrivals()
    expect((await set(NAME, VALUE)).status).toBe(200)
    const again = await ask('POST', `/${BY_SHOP}/arrivals/${id}/again`, undefined, otto)
    expect(again).toMatchObject({ status: 200, body: { outcome: 'started', runId: expect.any(String) } })
    expect((await arrivals())[0]).toMatchObject({ by: { name: 'Otto' }, againOf: id, outcome: 'started' })
    expect((await ask('POST', `/${BY_SHOP}/arrivals/${id}/again`, undefined, otto)).body).toMatchObject({ outcome: 'again', runId: again.body.runId })
    await t.owner`delete from event_messages`
    expect(await ask('POST', `/${BY_SHOP}/arrivals/${id}/again`, undefined, otto)).toMatchObject({ status: 409, body: { error: { reason: 'not_kept' } } })
    expect((await ask('POST', `/${BY_SHOP}/arrivals/${crypto.randomUUID()}/again`, undefined, otto)).status).toBe(404)
  })

  test('"Send an example" goes the way of every other event, and the same request twice is the same event', async () => {
    await set(NAME, { ...VALUE, take: ['order.returned'] })
    const body = { event: 'order.returned', body: '{"type":"order.returned","id":"X-1"}' }
    expect(await ask('POST', `/${BY_SHOP}/example`, body)).toMatchObject({ status: 409, body: { error: { reason: 'no_secret' } } })
    await secretFor()
    const headers = { 'idempotency-key': 'one' }
    const [first, second] = [await ask('POST', `/${BY_SHOP}/example`, body, otto, headers), await ask('POST', `/${BY_SHOP}/example`, body, otto, headers)]
    expect(first.body.results).toMatchObject([{ outcome: 'started', runId: expect.any(String) }])
    expect(second.body.results).toMatchObject([{ outcome: 'again', runId: first.body.results[0].runId }])
    expect((await ask('POST', `/${BY_SHOP}/example`, { ...body, body: '{"type":"order.returned"}' }, otto)).body.results).toMatchObject([{ outcome: 'refused', status: 422, place: 'body.id', field: 'order' }])
    expect((await arrivals())[2]).toMatchObject({ isExample: true, by: { name: 'Otto' }, run: { id: first.body.results[0].runId, caseKey: 'X-1', subject: null } })
    // the one that the page writes for the address is taken by it
    const { example } = await one()
    expect(example).toMatchObject({ event: 'order.returned', contentType: 'application/json' })
    expect((await ask('POST', `/${BY_SHOP}/example`, example, otto)).body.results).toMatchObject([{ outcome: 'started' }])
  })
})

describe('with the part switched off', () => {
  test('its pages are not there, an address of the area takes nothing, and one of a package is as before', async () => {
    // sales has the same package without the part
    await activate(program, shopFiles(), 'sales', 'shop')
    for (const path of ['', '/choices', `/${BY_SHOP}`, `/${BY_SHOP}/arrivals`]) expect((await ask('GET', `/api/v1/areas/sales/event-addresses${path}`)).status).toBe(404)
    expect((await call(program, ada, 'PUT', `/api/v1/areas/sales/settings/eventAddresses.${NAME}`, { value: VALUE, replaces: null, reason: 'x' })).status).toBe(404)
    const response = await fetch(`${program.url}/api/v1/events/sales.${BY_SHOP}`, { method: 'POST', headers: { 'content-type': 'text/xml' }, body: '<a/>' })
    expect(response.status).toBe(415)
    expect(await t.owner`select 1 from event_arrivals where area_id = 'sales'`).toHaveLength(0)
  })
})
