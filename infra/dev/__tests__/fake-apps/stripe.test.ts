/** The made-up Stripe (CNX-9, #2017). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { DEV_STRIPE, type FakeApps, startFakeApps, stripeKey, stripeSignature } from '../../fake-apps.ts'
import { ask, form, notRefused, startApp, until, type TestApp, type Wrong } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const HOUR = 3_600_000
let apps: FakeApps
let app: TestApp
let time = START
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }); app = startApp() })
afterAll(() => { apps.stop(); app.stop() })
beforeEach(() => {
  time = START
  apps.reset()
  app.seen.length = 0
  app.answers = null
})
const VERSION = { 'stripe-version': '2026-12-16.endive' }
const get = (path: string, query: string[][] = [], person = 'adam') => ask(`${apps.at('api.stripe.com')}/v1${path}?${new URLSearchParams(query)}`, 'GET', undefined, { ...VERSION, authorization: `Bearer ${stripeKey(person)}` })
const post = (path: string, fields: Record<string, string>, key?: string, person = 'adam') => ask(`${apps.at('api.stripe.com')}/v1${path}`, 'POST', form(fields), { ...VERSION, authorization: `Bearer ${stripeKey(person)}`, ...(key !== undefined && { 'idempotency-key': key }) })
const search = (of: string, query: string) => get(`/${of}/search`, [['query', query]])
const payment = (order: string): any => apps.state('stripe').payments.find(({ metadata }: any) => metadata.order === order)
const refunds = (): any[] => apps.state('stripe').refunds
const names = ({ body }: { body: any }) => body.data.map(({ name }: { name: string }) => name)

it('gives lists with the newest first, page by page', async () => {
  const first = (await get('/charges', [['limit', '4']])).body
  expect([first.object, first.url, first.data.length, first.has_more]).toEqual(['list', '/v1/charges', 4, true])
  expect(first.data.map(({ created }: any) => created)).toEqual(first.data.map(({ created }: any) => created).toSorted((a: number, b: number) => b - a))
  const rest = (await get('/charges', [['limit', '100'], ['starting_after', first.data.at(-1).id]])).body
  expect([rest.data.length, rest.has_more]).toEqual([5, false])
  const day = Date.parse('2027-03-28T00:00:00Z') / 1_000
  expect((await get('/charges', [['created[gte]', String(day)], ['created[lt]', String(day + 86_400)]])).body.data.map(({ id }: any) => id)).toEqual([payment('B-2027-17').id])
  // "email: A case-sensitive filter on the list"
  expect(names(await get('/customers', [['email', 'Kim.Kunde@Northwind.test']]))).toEqual(['Kim Kunde'])
  expect(names(await get('/customers', [['email', 'kim.kunde@northwind.test']]))).toEqual([])
})

it('searches as the documents say, and what is new after a minute', async () => {
  expect(names(await search('customers', 'email:"KIM@kunde.test"'))).toEqual(['Kim Kunde'])
  expect(names(await search('customers', 'name~"o\'nei"'))).toEqual(["Una O'Neill"])
  expect(names(await search('customers', 'metadata["crm"]:"K-1001"'))).toEqual(['Kim Kunde'])
  expect(names(await search('customers', '-name~"kim" AND -name~"una"'))).toEqual(['Percy 100%_*', 'Otto Outside'])
  expect((await search('charges', 'amount=12000 AND currency:"eur"')).body.data.map(({ id }: any) => id)).toEqual([payment('B-2027-17').id])
  expect((await search('charges', 'payment_method_details.card.last4:4444 OR disputed:"true"')).body.data.length).toBe(2)
  const page = await get('/charges/search', [['query', 'currency:"eur"'], ['limit', '4']])
  expect((await get('/charges/search', [['query', 'currency:"eur"'], ['limit', '4'], ['page', page.body.next_page]])).body).toMatchObject({ has_more: false, next_page: null, data: [{}, {}] })
  const made = (await post('/customers', { name: 'Nina "N" Neu', email: 'nina@neu.test' })).body
  expect(names(await search('customers', 'email:"nina@neu.test"'))).toEqual([])
  expect(names(await get('/customers', [['email', 'nina@neu.test']]))).toEqual(['Nina "N" Neu'])
  time = new Date(START.getTime() + 61_000)
  expect((await search('customers', 'name:"nina \\"n\\" neu"')).body.data.map(({ id }: any) => id)).toEqual([made.id])
})
it('keeps a customer as it is written, and says that a deleted one was there', async () => {
  const made = await post('/customers', { 'name': 'Nina Neu', 'email': 'nina@neu.test', 'address[line1]': 'Weg 1', 'address[country]': 'DE', 'metadata[crm]': 'K-7', 'metadata[old]': 'x' })
  expect(made).toMatchObject({ status: 200, body: { object: 'customer', name: 'Nina Neu', phone: null, address: { line1: 'Weg 1', city: null, country: 'DE' }, metadata: { crm: 'K-7', old: 'x' } } })
  const path = `/customers/${made.body.id}`
  expect((await post(path, { 'phone': '+49 1', 'metadata[old]': '', 'metadata[new]': 'y', 'name': '' })).body).toMatchObject({ name: null, phone: '+49 1', email: 'nina@neu.test', metadata: { crm: 'K-7', new: 'y' } })
  const gone = await ask(`${apps.at('api.stripe.com')}/v1${path}`, 'DELETE', undefined, { authorization: `Bearer ${stripeKey('adam')}` })
  expect([gone.body, (await get(path)).body]).toEqual([{ id: made.body.id, object: 'customer', deleted: true }, { id: made.body.id, object: 'customer', deleted: true }])
  expect((await post(path, { name: 'x' })).status).toBe(404)
})

it('refunds as often as it is asked, and with the same key once for a day', async () => {
  const { id } = payment('B-2027-17')
  const once = () => post('/refunds', { charge: id, amount: '1000' }, 'key-1')
  const [first, second] = [await once(), await once()]
  expect([first.status, second.status, second.body.id, second.headers.get('idempotent-replayed')]).toEqual([200, 200, first.body.id, 'true'])
  await post('/refunds', { charge: id, amount: '1000' })
  expect([refunds().filter((one) => one.payment === id).length, payment('B-2027-17').refunded]).toEqual([2, 2_000])
  expect(await post('/refunds', { charge: id, amount: '1001' }, 'key-1')).toMatchObject({ status: 400, body: { error: { type: 'idempotency_error' } } })
  time = new Date(START.getTime() + 25 * HOUR)
  expect((await once()).body.id).not.toBe(first.body.id)
  expect(refunds().filter((one) => one.payment === id).length).toBe(3)
})
it('keeps the refusal of a refund for its key too, and nothing of a request that it could not read', async () => {
  const { id } = payment('B-2027-17')
  expect((await post('/refunds', { charge: id, amount: '12001' }, 'key-2')).status).toBe(400)
  expect((await post('/refunds', { charge: id, amount: '12001' }, 'key-2')).headers.get('idempotent-replayed')).toBe('true')
  expect((await post('/refunds', { charge: id, amount: 'ten' }, 'key-3')).body.error.code).toBe('parameter_invalid_integer')
  expect((await post('/refunds', { charge: id, amount: '10' }, 'key-3')).status).toBe(200)
})
it('refuses what the documents refuse', async () => {
  const [open, reserved] = [payment('B-2027-17').id, payment('B-2027-19').id]
  const partly = payment('B-2027-11')
  const [disputed, failed] = [apps.state('stripe').payments.at(-1).id, apps.state('stripe').payments.find(({ status }: any) => status === 'failed').id]
  const yen = payment('B-2027-18').id
  const dinar = apps.state('stripe').payments.find(({ currency }: any) => currency === 'kwd').id
  await post('/refunds', { charge: yen })
  const done = refunds()[0].id
  const rows: Wrong[] = [
    ['more than was paid', () => post('/refunds', { charge: open, amount: '12001' }), 400, 'Refund amount (€120.01) is greater than charge amount (€120.00)'],
    ['more than what is left', () => post('/refunds', { payment_intent: partly.intent, amount: '3991' }), 400, 'Refund amount (€39.91) is greater than unrefunded amount on charge (€39.90)'],
    ['everything went back', () => post('/refunds', { charge: yen, amount: '1' }), 400, 'charge_already_refunded'],
    ['disputed', () => post('/refunds', { charge: disputed }), 400, 'charge_disputed'],
    ['only reserved', () => post('/refunds', { charge: reserved }), 400, 'not captured'],
    ['a payment that failed', () => post('/refunds', { charge: failed }), 400, 'not captured'],
    ['a dinar with a third place', () => post('/refunds', { charge: dinar, amount: '1001' }), 400, 'last digit'],
    ['nothing', () => post('/refunds', { charge: open, amount: '0' }), 400, 'greater than or equal to 1'],
    ['no payment named', () => post('/refunds', { amount: '1' }), 400, 'payment_intent or charge'],
    ['both named', () => post('/refunds', { charge: open, payment_intent: 'pi_1' }), 400, 'parameters_exclusive'],
    ['an odd reason', () => post('/refunds', { charge: open, reason: 'because' }), 400, 'Invalid reason'],
    ['a refund that is done', () => post(`/refunds/${done}/cancel`, {}), 400, "can't be canceled"],
    ['no such payment', () => post('/refunds', { charge: 'ch_none' }), 404, "No such charge: 'ch_none'"],
    ['no such customer', () => get('/customers/cus_none'), 404, 'resource_missing'],
    ['an unknown field', () => post('/customers', { nickname: 'x' }), 400, 'parameter_unknown'],
    ['no mail address', () => post('/customers', { email: 'kim' }), 400, 'email_invalid'],
    ['a country in words', () => post('/customers', { 'address[country]': 'Germany' }), 400, 'country_code_invalid'],
    ['a long name of a field', () => post('/customers', { [`metadata[${'x'.repeat(41)}]`]: '1' }), 400, 'at most 40'],
    ['a long value', () => post('/customers', { 'metadata[a]': 'x'.repeat(501) }), 400, 'up to 500'],
    ['too large a page', () => get('/charges', [['limit', '101']]), 400, 'less than or equal to 100'],
    ['a place that is not there', () => get('/charges', [['starting_after', 'ch_none']]), 400, 'resource_missing'],
    ['AND with OR', () => search('charges', 'amount>1 AND amount<9 OR amount:5'), 400, 'combine'],
    ['eleven parts', () => search('charges', Array(11).fill('amount>1').join(' AND ')), 400, 'at most 10'],
    ['an unknown field in a search', () => search('charges', 'receipt_email:"a@b.test"'), 400, 'unsupported search field'],
    ['a part of a word that has two letters', () => search('customers', 'name~"ki"'), 400, 'at least 3'],
    ['words that are no search', () => search('customers', 'kim'), 400, 'syntax'],
    ['a refund by somebody who may not', () => post('/refunds', { charge: open }, undefined, 'eddie'), 403, 'rak_charge_write'],
    ['an address that is not there', () => get('/nothing'), 404, 'Unrecognized request URL'],
    ['no key', () => ask(`${apps.at('api.stripe.com')}/v1/charges`), 401, 'did not provide an API key'],
    ['JSON', () => ask(`${apps.at('api.stripe.com')}/v1/customers`, 'POST', { name: 'x' }, { authorization: `Bearer ${stripeKey('adam')}` }), 400, 'form-encoded'],
  ]
  expect(await notRefused(rows)).toEqual([])
  await apps.do('stripe', 'revoke', { person: 'adam' })
  expect(await get('/charges')).toMatchObject({ status: 401, body: { error: { code: 'api_key_expired' } } })
  expect(refunds().length).toBe(2)
})
it('says that there were too many requests, 100 in a second and 20 for the search', async () => {
  const many = await Promise.all(Array.from({ length: 21 }, () => search('customers', 'name~"kim"')))
  expect(many.filter(({ status }) => status === 429).length).toBe(1)
  expect(many.find(({ status }) => status === 429)).toMatchObject({ body: { error: { code: 'rate_limit' } } })
  time = new Date(START.getTime() + 5_000)
  expect((await Promise.all(Array.from({ length: 101 }, () => get('/customers')))).filter(({ status }) => status === 429).length).toBe(1)
})

it('takes money that is reserved in parts, and lets a part of it go back before the last one', async () => {
  const { id } = payment('B-2027-19')
  await apps.do('stripe', 'capture', { payment: id, coins: 5_000, more: true })
  expect((await get(`/charges/${id}`)).body).toMatchObject({ amount: 8_000, amount_captured: 5_000, captured: false, amount_refunded: 0 })
  expect((await post('/refunds', { charge: id, amount: '5001' })).status).toBe(400)
  expect((await post('/refunds', { charge: id, amount: '1000' })).status).toBe(200)
  await apps.do('stripe', 'capture', { payment: id, coins: 1_000 })
  expect((await get(`/charges/${id}`)).body).toMatchObject({ amount_captured: 6_000, captured: true, amount_refunded: 1_000, refunded: false })
})
it('asks a customer without a card for a bank account, and gives the money free again when that ends', async () => {
  const { id } = apps.state('stripe').payments.find(({ id: one }: any) => one.startsWith('py_'))
  const made = (await post('/refunds', { charge: id, amount: '10000', instructions_email: 'kim@kunde.test' })).body
  expect(made).toMatchObject({ status: 'requires_action', next_action: { display_details: { email_sent: { email_sent_to: 'kim@kunde.test' } } } })
  expect(apps.state('stripe').mails).toEqual([{ to: 'kim@kunde.test', about: 'Where should €100.00 go?' }])
  expect((await post(`/refunds/${made.id}/cancel`, {})).body.status).toBe('canceled')
  expect((await get(`/charges/${id}`)).body.amount_refunded).toBe(0)
})

it('lets a refund to a card wait when there is no money left, and another one fail', async () => {
  await apps.do('stripe', 'balance', { empty: true })
  expect((await post('/refunds', { charge: payment('B-2027-17').id })).body.status).toBe('pending')
  const { id } = apps.state('stripe').payments.find(({ id: one }: any) => one.startsWith('py_'))
  expect((await post('/refunds', { charge: id })).body).toMatchObject({ status: 'failed', failure_reason: 'insufficient_funds' })
  expect((await get(`/charges/${id}`)).body.amount_refunded).toBe(0)
})

it('takes what a customer writes to a payment as its description', async () => {
  const { payment } = await apps.do('stripe', 'pay', { customer: 'kim', coins: 1_200, about: 'Nexgile check 4711' })
  expect((await get(`/charges/${payment}`)).body).toMatchObject({ amount: 1_200, description: 'Nexgile check 4711' })
})

it('tells an address what happens, signed with the time in the same header, and with two secrets for a day', async () => {
  await apps.do('stripe', 'app', { request_url: `${app.url}/hook` })
  const { payment: paid } = await apps.do('stripe', 'pay', { customer: 'kim', coins: 2_500, order: 'B-2027-20' })
  await until(() => app.seen.length === 1, 'the payment')
  const { headers, text, body } = app.seen[0]!
  const [, at, ...rest] = /^t=(\d+),(.*)$/.exec(headers.get('stripe-signature')!)!
  expect(rest[0]!.split(',')[0]).toBe(`v1=${stripeSignature(Number(at), text, DEV_STRIPE.signingSecret)}`)
  expect(body).toMatchObject({ object: 'event', type: 'charge.succeeded', data: { object: { id: paid, amount: 2_500 } } })
  const { secret } = await apps.do('stripe', 'roll_secret', {})
  const { refund } = await apps.do('stripe', 'refund', { payment: 'B-2027-20', coins: 500 })
  await until(() => app.seen.length === 3, 'the refund')
  const signed = app.seen[1]!.headers.get('stripe-signature')!
  for (const each of [secret, DEV_STRIPE.signingSecret]) expect(signed).toContain(`v1=${stripeSignature(Number(/t=(\d+)/.exec(signed)![1]), app.seen[1]!.text, each)}`)
  await apps.do('stripe', 'refund_becomes', { refund, status: 'failed' })
  await apps.do('stripe', 'dispute', { payment: 'B-2027-20' })
  const types = [['types[]', 'refund.failed'], ['types[]', 'charge.dispute.created']]
  expect((await get('/events', types)).body.data.map(({ type, data }: any) => [type, data.object.charge])).toEqual([['charge.dispute.created', paid], ['refund.failed', paid]])
  // "events going back 30 days"
  time = new Date(START.getTime() + 31 * 24 * HOUR)
  expect((await get('/events', types)).body.data).toEqual([])
})
it('takes a set of payments to begin with, and refuses a command that it does not know', async () => {
  const world = apps.openWorld({ stripe: { payments: [{ customer: 'una', coins: 700, currency: 'jpy', order: 'J-1' }] } })
  expect(world.state('stripe')).toMatchObject({ payments: [{ amount: 700, currency: 'jpy', metadata: { order: 'J-1' } }], refunds: [] })
  expect(() => apps.openWorld({ stripe: { refunds: [] } })).toThrow('stripe begins with')
  for (const [name, input] of [['pay', { customer: 'nobody' }], ['refund', { payment: 'B-2027-17', coins: 99_999 }], ['capture', { payment: 'B-2027-17' }], ['may', { person: 'mia', permissions: ['all'] }], ['refund_becomes', { refund: 're_x', status: 'failed' }]] as const) await expect(apps.do('stripe', name, input)).rejects.toThrow()
})
