/** Addresses for events of any system (FLW-2, #2063), with the real store: what is taken, what a run gets of it, the line that says it, secrets, "Take again" and examples. */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spending } from '../../budgets/testing/index.ts'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { CONTENT_PLACES } from '../../contracts/index.ts'
import { deleteEndedEventSecrets, deleteOldEventArrivals, deleteOldEventMessages, getTrigger, holdEventAddresses, holdSettings, listAreaEvents } from '../../store/index.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from '../../triggers/__tests__/world.ts'
import type { Arrived, EventAnswer, EventResultOfOne } from '../door.ts'
import { exampleOf } from '../forms.ts'
import type { AddressActor, EventAddress, Sign } from '../index.ts'
import { shop as SHOP_CERTIFICATE } from '../../testing/certificates-of-senders.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SECRET = 'a-secret-of-the-made-up-shop-4711'
const OLGA: AddressActor = { kind: 'person', id: 'olga' }
/** Of the package, and one that the area makes. */
const SHOP = 'orders.returns.shop'
const NAME = 'orders_returns_shop'
const OWN = 'orders_returns__k3f9a2xy'
const OWN_ID = 'orders.returns._k3f9a2xy'
const HMAC: Sign = { form: 'hmac', header: 'x-shop-signature', before: 'sha256=' }
const ORDER: EventAddress = { sign: HMAC, event: 'body.type', id: 'headers.x-shop-id', input: { order: { from: 'body.id' }, note: { from: 'body.note', or: 'none' }, pieces: { from: 'body.lines[0].count', or: 1 } } }

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

const files = (more: Parameters<typeof workflow>[0] = {}) => workflow({ triggers: '- { id: by-hand, kind: manual }\n  - { id: shop, kind: event, proof: signature, title: Returned orders }', ...more })
beforeEach(async () => {
  area = await world.area()
  await area.activate(files())
})

/** What the shop sends, signed as `ORDER` says. */
function sent(value: unknown, { id = `evt-${crypto.randomUUID()}`, secret = SECRET, trigger = SHOP, headers = {}, type = 'application/json' }: { id?: string; secret?: string; trigger?: string; headers?: Record<string, string>; type?: string } = {}): Arrived {
  const bytes = value instanceof Uint8Array ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
  return arrived({ 'content-type': type, 'x-shop-id': id, 'x-shop-signature': `sha256=${createHmac('sha256', secret).update(bytes).digest('hex')}`, ...headers }, bytes, trigger)
}
function arrived(headers: Record<string, string>, bytes: Uint8Array, trigger = SHOP, more: { query?: Record<string, string>; certificate?: string } = {}): Arrived {
  const all = new Headers(headers)
  return { areaId: area.id, trigger, message: { headerOf: (name) => all.get(name), query: more.query ?? {}, bytes, certificate: more.certificate ?? null }, headers: [...all] }
}
const take = (event: Arrived, program: TestProgram = area.program): Promise<EventAnswer | null> => program.door.take(event)
/** The one event of an answer. */
async function taken(event: Arrived, program?: TestProgram): Promise<EventResultOfOne> {
  const answer = await take(event, program)
  if (answer?.kind !== 'taken' || answer.events.length !== 1) throw new Error(`Not one event: ${JSON.stringify(answer)}`)
  return answer.events[0]!
}
const desk = () => area.program.addresses
const secretOf = async (id: string, value = SECRET): Promise<void> => {
  const { kind } = await desk().putSecret(area.id, id, OLGA, { value })
  if (kind !== 'done' && kind !== 'same') throw new Error(kind)
}
/** One that is made here. */
async function newSecret(id = SHOP, more: { endsOld?: boolean } = {}): Promise<string> {
  const done = await desk().putSecret(area.id, id, OLGA, more)
  if (done.kind !== 'done' || done.secret === null) throw new Error(done.kind)
  return done.secret
}
async function setUp(value: EventAddress = ORDER, name = NAME): Promise<void> {
  await area.saysOfAddress(name, value)
  await secretOf(name === NAME ? SHOP : OWN_ID)
}
/** As the page shows it, the newest first. */
async function lines(id = SHOP): Promise<string[]> {
  return (await desk().arrivals(area.id, id, { limit: 200 }))!.map(({ event, eventId, status, outcome, why, place, field, times, runId, by, isExample }) =>
    [event, eventId, status, outcome, why, place, field && `for ${field}`, times > 1 && `${times} times`, runId && 'with a run', by && `by ${by}`, isExample && 'an example'].filter(Boolean).join(' '))
}
const inputOf = async (runId: string | null) => ((await area.run(runId!)).input as { inline: unknown }).inline
const told = async () => (await area.troubles()).map(({ code, about, times }) => `${code} ${Object.values(about).sort().join(' ')} ${times}`).sort()
const events = async (): Promise<Array<Record<string, unknown>>> => (await area.inArea((tx) => listAreaEvents(tx, { limit: 200 }))).filter(({ type }) => type.startsWith('event_address.')).map(({ type, actor, details }) => ({ type, by: 'id' in actor ? actor.id : null, ...details as object }))

describe('an event at an address that the area has set up', () => {
  beforeEach(() => setUp())

  test('begins a run with what the setting takes out of it, and has a line that says so', async () => {
    const result = await taken(sent({ type: 'order.returned', id: 88213, lines: [{ count: '2' }], customer: { name: 'Ada Example' } }, { id: 'evt-1' }))
    expect(result).toMatchObject({ outcome: 'started', status: 202, event: 'order.returned', why: null })
    const run = await area.run(result.runId!)
    expect(run).toMatchObject({ workflow: 'returns', caseKey: '88213', startedBy: { kind: 'event', id: SHOP }, input: { inline: { order: '88213', note: 'none', pieces: 2 } } })
    await area.program.keeper.idle()
    expect(area.program.given.map(({ scope }) => scope.runId)).toEqual([run.id])
    expect(await lines()).toEqual(['order.returned evt-1 202 started with a run'])
    expect(await area.troubles()).toEqual([])
    expect(await desk().one(area.id, SHOP)).toMatchObject({ title: 'Returned orders', isOwn: false, state: 'on', came: 1, failed: 0, last: { outcome: 'started' }, secret: { madeBy: 'here', all: [{ number: 1, madeHere: false, madeBy: 'olga', goodUntil: null, isUsed: true }] } })
  })

  test('that comes ten times makes one run, whoever takes it, also at the same time', async () => {
    const event = sent({ type: 'order.returned', id: 'A-1' }, { id: 'evt-1' })
    const other = area.newProgram({ isNewProcess: true })
    const results = await Promise.all(Array.from({ length: 10 }, (_, at) => taken(event, at % 2 ? other : area.program)))
    expect(new Set(results.map(({ runId }) => runId)).size).toBe(1)
    expect(results.map(({ outcome }) => outcome).sort()).toEqual([...Array(9).fill('again'), 'started'])
    expect(await area.runs()).toBe(1)
    expect((await lines()).sort()).toEqual([...Array<string>(9).fill('order.returned evt-1 202 again with a run'), 'order.returned evt-1 202 started with a run'])
  })

  test('that says nothing but thanks begins no run where the package says so, and begins one when a person has it read once more', async () => {
    await area.activate(files({ triggers: '- { id: shop, kind: event, proof: signature, thanks: nothing }' }))
    const thanks = sent({ type: 'customer.wrote', id: 'A-7', note: 'Thank you for the quick help!' }, { id: 'evt-1' })
    // `pieces` is 1 for everybody, so it says nothing
    expect(await taken(thanks)).toMatchObject({ outcome: 'not_wanted', status: 202, why: 'only_thanks', runId: null, message: null })
    expect([await area.runs(), await lines(), await told()]).toEqual([0, ['customer.wrote evt-1 202 not_wanted only_thanks'], []])
    const [line] = (await desk().arrivals(area.id, SHOP, { limit: 1 }))!
    expect(await desk().again(area.id, SHOP, line!.id, OLGA)).toMatchObject({ outcome: 'started' })
    expect(await area.runs()).toBe(1)
  })

  test('without an id is known by what stands in it', async () => {
    await setUp({ sign: ORDER.sign, input: ORDER.input! })
    const [first, second, third] = [await taken(sent({ id: 'A-1' })), await taken(sent({ id: 'A-1' })), await taken(sent({ id: 'A-1', note: 'x' }))]
    expect([first.outcome, second.outcome, third.outcome]).toEqual(['started', 'again', 'joined'])
  })

  test('keeps each digit of a long number, and two that differ in the last one are two events', async () => {
    await setUp({ sign: ORDER.sign, input: ORDER.input! })
    const [first, second, again] = [await taken(sent('{"id":1234567890123456789}')), await taken(sent('{"id":1234567890123456788}')), await taken(sent('{"id":1234567890123456789}'))]
    expect([first.outcome, second.outcome, again.outcome]).toEqual(['started', 'started', 'again'])
    expect(await Promise.all([first, second].map(async ({ runId }) => (await area.run(runId!))!.input))).toMatchObject(['1234567890123456789', '1234567890123456788'].map((order) => ({ inline: { order } })))
    // also as the id of the event
    await setUp({ ...ORDER, id: 'body.nr' })
    const [one, other] = [await taken(sent('{"type":"a","nr":9007199254740993,"id":"B-1"}')), await taken(sent('{"type":"a","nr":9007199254740992,"id":"B-2"}'))]
    expect([one.outcome, other.outcome]).toEqual(['started', 'started'])
    expect((await lines()).slice(0, 2)).toEqual(['a 9007199254740992 202 started with a run', 'a 9007199254740993 202 started with a run'])
  })

  test('of the same case joins its run, and the line says so', async () => {
    const first = await taken(sent({ type: 'order.returned', id: 'A-1' }, { id: 'evt-1' }))
    expect(await taken(sent({ type: 'order.returned', id: 'A-1', note: 'once more' }, { id: 'evt-2' }))).toMatchObject({ outcome: 'joined', runId: first.runId, status: 202 })
    expect(await area.runs()).toBe(1)
  })

  test('of the same case that says something else: the line says which number it has there, and the same once more has none', async () => {
    const first = await taken(sent({ type: 'order.returned', id: 'A-1' }, { id: 'evt-1' }))
    const later = { type: 'order.returned', id: 'A-1', note: 'It was the other chair.' }
    expect(await taken(sent(later, { id: 'evt-2' }))).toMatchObject({ outcome: 'joined', runId: first.runId, cameAs: 1 })
    // the system repeats its event, and then sends another one that says nothing new
    for (const id of ['evt-2', 'evt-3']) expect((await taken(sent(later, { id }))).cameAs).toBeUndefined()
    expect(await taken(sent({ ...later, note: 'No, it was the first one.' }, { id: 'evt-4' }))).toMatchObject({ outcome: 'joined', cameAs: 2 })
    expect((await desk().arrivals(area.id, SHOP, { limit: 9 }))!.map(({ eventId, outcome, cameAs }) => [eventId, outcome, cameAs])).toEqual([
      ['evt-4', 'joined', 2], ['evt-3', 'joined', null], ['evt-2', 'again', null], ['evt-2', 'joined', 1], ['evt-1', 'started', null],
    ])
  })

  test('that does not fit is refused with the place in the message, and no value of it leaves', async () => {
    const result = await taken(sent({ type: 'order.returned', lines: [{ count: 'many Ada' }] }, { id: 'evt-1' }))
    expect(result).toMatchObject({ outcome: 'refused', status: 422, why: 'missing', place: 'body.id', field: 'order', runId: null })
    expect(await lines()).toEqual(['order.returned evt-1 422 refused missing body.id for order'])
    expect(JSON.stringify([result, await area.troubles(), await desk().arrivals(area.id, SHOP, {})])).not.toContain('Ada')
    expect(await told()).toEqual([`start.refused input_wrong ${SHOP} 1`])
    expect(await taken(sent({ type: 'order.returned', id: 'A-1', lines: [{ count: 'many' }] }))).toMatchObject({ why: expect.any(String), place: 'body.lines[0].count', field: 'pieces', status: 422 })
    expect(await area.runs()).toBe(0)
  })

  test('that nobody wants, a question, and what cannot be read have a line and no run', async () => {
    await setUp({ ...ORDER, take: ['order.*'] })
    expect(await taken(sent({ type: 'refund.made', id: 'A-1' }, { id: 'evt-1' }))).toMatchObject({ outcome: 'not_wanted', status: 202, runId: null })
    expect(await taken(sent('{"id": ', { id: 'evt-2' }))).toMatchObject({ outcome: 'refused', status: 400, why: 'not_json' })
    expect(await taken(sent('hello', { id: 'evt-3', type: 'image/png' }))).toMatchObject({ outcome: 'refused', status: 415, why: 'other_type' })
    expect(await taken(sent('', { id: 'evt-4' }))).toMatchObject({ outcome: 'refused', status: 400, why: 'empty' })
    expect(await lines()).toEqual(['400 refused empty', '415 refused other_type', '400 refused not_json', 'refund.made evt-1 202 not_wanted'])
    expect(await area.runs()).toBe(0)
  })

  test('comes as a form and as XML too', async () => {
    const form = await taken(sent('type=order.returned&id=A-1&lines[0][count]=3&note=b%C3%BCro', { type: 'application/x-www-form-urlencoded' }))
    expect(form).toMatchObject({ outcome: 'started' })
    await setUp({ ...ORDER, event: 'body.order.kind', input: { order: { from: 'body.order._id' }, note: { from: 'body.order.note' }, pieces: { from: 'body.order.count' } } })
    const xml = await taken(sent('<order id="A-2"><kind>order.returned</kind><note>a &amp; b</note><count>4</count></order>', { type: 'text/xml' }))
    expect(await inputOf(xml.runId)).toEqual({ order: 'A-2', note: 'a & b', pieces: 4 })
  })

  test('goes through the same rules as every other start: what the area hides is hidden, also in its line', async () => {
    area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'hide' } } }
    const result = await taken(sent({ type: 'order.returned', id: 'A-1', note: 'write to ada@acme.test' }, { id: 'ada@acme.test' }))
    expect(JSON.stringify(await inputOf(result.runId))).not.toContain('ada@acme.test')
    const [line] = (await desk().arrivals(area.id, SHOP, {}))!
    expect(line).toMatchObject({ event: 'order.returned', eventId: null })
    const seen = (await desk().arrival(area.id, SHOP, line!.id, { seesValues: true }))!
    expect(seen.message).toMatchObject({ isHidden: true, isShape: false })
    expect(JSON.stringify(seen)).not.toContain('ada@acme.test')
    // and nothing of it stays as a sign of a case
    expect(Number((await world.sql`select count(*) as n from hidden_values where area_id = ${area.id} and case_id like 'event %'`)[0]!.n)).toBe(0)
  })

  test('waits for the budget and the limit of its start as every other run, and is refused when the budget says so', async () => {
    const [name, id] = ['costs_ask__k3f9a2xy', 'costs.ask._k3f9a2xy']
    await area.activate(spending({ id: 'ask' }), { name: 'costs' })
    await area.saysOfAddress(name, { title: 'Questions', sign: HMAC, input: { order: { from: 'body.id' } } })
    await secretOf(id)
    const send = (order: string) => take(sent({ id: order }, { trigger: id }))
    area.budgets = { all: { for: 'area', per: 'day', money: '1.00', atEnd: 'wait' } }
    expect(await send('A-1')).toMatchObject({ status: 202, events: [{ outcome: 'started' }] })
    expect(await send('A-2')).toMatchObject({ status: 202, events: [{ outcome: 'started', waitsFor: expect.any(Object) }] })
    area.budgets = { all: { for: 'area', per: 'day', money: '1.00', atEnd: 'refuse' } }
    expect(await send('A-3')).toMatchObject({ status: 429, events: [{ outcome: 'refused', why: 'budget_over', runId: null }] })
  })
})

describe('who may send', () => {
  test('nobody, as long as the address has no secret, and the operators hear it', async () => {
    await area.saysOfAddress(NAME, ORDER)
    // the settings file names one still
    expect(await desk().one(area.id, SHOP)).toMatchObject({ state: 'on', secret: { all: [], inFile: true } })
    area.secrets.clear()
    expect(await take(sent({ id: 'A-1' }))).toEqual({ kind: 'not_proven' })
    expect(await desk().one(area.id, SHOP)).toMatchObject({ state: 'no_secret', secret: { all: [], inFile: false }, last: { outcome: 'not_proven', why: 'no_secret' } })
    expect(await told()).toEqual([`event.refused no_secret ${SHOP} 1`])
  })

  test('a wrong signature gets one answer, one line, and no run', async () => {
    await setUp()
    const right = sent({ type: 'order.returned', id: 'A-1' }, { id: 'evt-1' })
    expect(await take(sent({ type: 'order.returned', id: 'A-1' }, { secret: 'another secret with enough bytes' }))).toEqual({ kind: 'not_proven' })
    expect(await take({ ...right, message: { ...right.message, bytes: Buffer.from('{"type":"order.returned","id":"A-2"}') } })).toEqual({ kind: 'not_proven' })
    expect(await area.runs()).toBe(0)
    expect(await lines()).toEqual(['401 not_proven wrong_signature', '401 not_proven wrong_signature'])
    expect(await told()).toEqual([`event.refused ${SHOP} wrong_signature 1`])
    expect(await taken(right)).toMatchObject({ outcome: 'started' })
  })

  test('there is no such address: nobody is told', async () => {
    await setUp()
    for (const trigger of ['orders.returns.other', 'orders.returns.by-hand', OWN_ID]) expect(await take(sent({ id: 'A-1' }, { trigger }))).toBeNull()
  })

  test('whoever tries a thousand times is told to wait, writes a few lines, and does not hold up the right one', async () => {
    await setUp()
    const wrong = sent({ type: 'order.returned', id: 'A-1' }, { secret: 'another secret with enough bytes' })
    const answers: string[] = []
    for (let at = 0; at < 1_000; at++) answers.push((await take(wrong))!.kind)
    expect(answers.filter((one) => one === 'not_proven')).toHaveLength(20)
    expect(answers.at(-1)).toBe('too_many')
    expect(await taken(sent({ type: 'order.returned', id: 'A-1' }))).toMatchObject({ outcome: 'started' })
    // for an hour, the messages of thirty are kept, and then one line for each minute counts
    for (let minute = 0; minute < 3; minute++) {
      await area.clock.advance(MINUTE)
      for (let at = 0; at < 25; at++) await take(wrong)
    }
    const all = (await desk().arrivals(area.id, SHOP, { outcomes: ['not_proven'], limit: 200 }))!
    expect(all.filter(({ messageId }) => messageId !== null)).toHaveLength(30)
    expect(all.reduce((sum, { times }) => sum + times, 0)).toBe(80)
    expect(all.length).toBeLessThanOrEqual(33)
  })

  test('more than the address takes in a minute is told when to come again, and is counted in one line', async () => {
    await setUp({ ...ORDER, most: { perMinute: 3 } })
    const answers = []
    for (let at = 0; at < 10; at++) answers.push(await take(sent({ type: 'order.returned', id: `A-${at}` })))
    expect(answers.map((one) => one!.kind)).toEqual([...Array(3).fill('taken'), ...Array(7).fill('too_many')])
    expect(answers.at(-1)).toMatchObject({ seconds: expect.any(Number) })
    expect((await lines()).filter((line) => line.includes('too_many'))).toEqual(['429 too_many per_minute 7 times'])
    await area.clock.advance(MINUTE)
    expect(await taken(sent({ type: 'order.returned', id: 'A-9' }))).toMatchObject({ outcome: 'started' })
  })

  test('a message that is too large is refused, by the limit of the address or the usual one', async () => {
    await setUp({ ...ORDER, most: { kilobytes: 1 } })
    expect(await taken(sent({ id: 'A-1', note: 'x'.repeat(1_100) }))).toMatchObject({ status: 413, why: 'too_large', outcome: 'refused' })
    await setUp()
    area.mostOfAnEvent = 2_048
    expect(await taken(sent({ id: 'A-1', note: 'x'.repeat(2_100) }))).toMatchObject({ status: 413 })
    expect((await desk().arrivals(area.id, SHOP, {}))!.every(({ messageId }) => messageId === null)).toBe(true)
    expect(await area.runs()).toBe(0)
  })

  test('a certificate is enough where the address asks for one, and a key in a header where it asks for that', async () => {
    await area.saysOfAddress(NAME, { ...ORDER, sign: { form: 'certificate', certificates: [SHOP_CERTIFICATE] } })
    const body = Buffer.from('{"type":"order.returned","id":"A-1"}')
    const type = { 'content-type': 'application/json' }
    expect(await take(arrived(type, body))).toEqual({ kind: 'not_proven' })
    expect(await taken(arrived(type, body, SHOP, { certificate: encodeURIComponent(SHOP_CERTIFICATE) }))).toMatchObject({ outcome: 'started' })
    await setUp({ ...ORDER, sign: { form: 'header', header: 'x-key' } })
    expect(await take(arrived({ ...type, 'x-key': `${SECRET}!` }, body))).toEqual({ kind: 'not_proven' })
    expect(await taken(arrived({ ...type, 'x-key': SECRET, 'x-shop-id': 'evt-9' }, body))).toMatchObject({ outcome: 'joined' })
    // neither the key nor what a wrong one was is anywhere
    const [, line] = (await desk().arrivals(area.id, SHOP, {}))!
    expect(await desk().arrival(area.id, SHOP, line!.id, { seesValues: true })).toMatchObject({ message: null, whyNoMessage: 'not_kept', canAgain: false })
  })
})

describe('the ways of the systems that are known', () => {
  const body = '{"id":"A-1","type":"order.returned","action":"opened"}'
  const WAYS: Array<[Sign, status: number]> = [[{ form: 'standard' }, 202], [{ form: 'github' }, 202], [{ form: 'gitlab' }, 200], [{ form: 'stripe' }, 202], [{ form: 'shopify' }, 200], [{ form: 'jira' }, 200], [{ form: 'basic', user: 'shop' }, 202]]
  for (const [sign, status] of WAYS) {
    test(`${sign.form}: the right one begins a run, a wrong one nothing, and the same one again nothing more`, async () => {
      const input = { order: { from: 'body.id' } }
      await area.saysOfAddress(NAME, { sign, input })
      const secret = sign.form === 'standard' ? `whsec_${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}` : SECRET
      await secretOf(SHOP, secret)
      const example = (with_: string) => {
        const made = exampleOf(sign, with_, { id: 'evt-1', event: 'issues', body, contentType: 'application/json' }, area.clock.now())!
        return arrived(made.headers, Buffer.from(made.body), SHOP, { query: made.query })
      }
      expect(await take(example(`${secret.slice(0, -4)}AAA=`))).toEqual({ kind: 'not_proven' })
      expect(await taken(example(secret))).toMatchObject({ outcome: 'started', status })
      expect(await taken(example(secret))).toMatchObject({ outcome: 'again', status })
      expect(await area.runs()).toBe(1)
    })
  }

  test('Slack: its question gets its answer once, and an event gets an answer without words', async () => {
    await area.saysOfAddress(NAME, { sign: { form: 'slack' }, input: { order: { from: 'body.event.ts' } } })
    await secretOf(SHOP)
    const say = (text: string) => {
      const made = exampleOf({ form: 'slack' }, SECRET, { id: 'Ev1', event: 'app_mention', body: text, contentType: 'application/json' }, area.clock.now())!
      return arrived(made.headers, Buffer.from(text))
    }
    expect(await take(say('{"type":"url_verification","challenge":"3eZbrw"}'))).toEqual({ kind: 'question', text: '3eZbrw', status: 200 })
    expect((await lines())[0]).toBe('url_verification 200 hello question')
    expect(await take(say('{"type":"event_callback","event_id":"Ev1","event":{"type":"app_mention","ts":"1736586720.1"}}'))).toMatchObject({ kind: 'taken', form: 'slack', status: 200, events: [{ outcome: 'started', event: 'app_mention' }] })
  })

  test('Microsoft Graph: its question gets its answer before there is a secret, and each entry of a message is an event', async () => {
    await area.saysOfAddress(NAME, { sign: { form: 'graph' }, input: { order: { from: 'body.resourceData.id' } } })
    expect(await take(arrived({}, new Uint8Array(), SHOP, { query: { validationToken: 'a b' } }))).toEqual({ kind: 'question', text: 'a b', status: 200 })
    await secretOf(SHOP)
    const entry = (id: string, clientState = SECRET) => ({ subscriptionId: 'sub', changeType: 'created', resource: `messages/${id}`, clientState, resourceData: { id } })
    const send = (value: object[]) => arrived({ 'content-type': 'application/json' }, Buffer.from(JSON.stringify({ value })))
    expect(await take(send([entry('m1'), entry('m2', 'wrong')]))).toEqual({ kind: 'not_proven' })
    const answer = await take(send([entry('m1'), entry('m2'), entry('m3')]))
    expect(answer).toMatchObject({ kind: 'taken', status: 202, events: [{ outcome: 'started' }, { outcome: 'started' }, { outcome: 'started' }] })
    expect(await area.runs()).toBe(3)
    const all = (await desk().arrivals(area.id, SHOP, { outcomes: ['started'] }))!
    expect(all.map(({ part }) => part).sort()).toEqual([1, 2, 3])
    expect(new Set(all.map(({ messageId }) => messageId)).size).toBe(1)
    // what is kept has no secret in it
    expect(JSON.stringify(await desk().arrival(area.id, SHOP, all[0]!.id, { seesValues: true }))).not.toContain(SECRET)
  })

  test('Salesforce: a hundred notifications of one message are a hundred runs', async () => {
    const organization = '00D000000000001EAA'
    await area.saysOfAddress(NAME, { sign: { form: 'salesforce', organization }, input: { order: { from: 'body.Notification.sObject.Id' } } })
    await secretOf(SHOP)
    const one = (at: number) => `<Notification><Id>04l${String(at).padStart(15, '0')}</Id><sObject xsi:type="sf:Case" xmlns:sf="urn:sobject.enterprise.soap.sforce.com"><sf:Id>500${String(at).padStart(15, '0')}</sf:Id></sObject></Notification>`
    const text = `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body><notifications xmlns="http://soap.sforce.com/2005/09/outbound"><OrganizationId>${organization}</OrganizationId><ActionId>04k000000000001</ActionId>${Array.from({ length: 100 }, (_, at) => one(at)).join('')}</notifications></soapenv:Body></soapenv:Envelope>`
    const send = (key: string) => arrived({ 'content-type': 'text/xml; charset=utf-8' }, Buffer.from(text), SHOP, { query: { key } })
    expect(await take(send('wrong key that is long enough'))).toEqual({ kind: 'not_proven' })
    const answer = await take(send(SECRET))
    expect(answer).toMatchObject({ kind: 'taken', form: 'salesforce', status: 200 })
    expect(answer?.kind === 'taken' && answer.events.filter(({ outcome }) => outcome === 'started')).toHaveLength(100)
    expect((await area.inArea((tx) => getTrigger(tx, SHOP)))!.kind).toBe('event')
  })
})

describe('the secret', () => {
  beforeEach(() => area.saysOfAddress(NAME, ORDER))
  const with_ = (secret: string) => take(sent({ type: 'order.returned', id: crypto.randomUUID() }, { secret })).then((answer) => (answer!.kind === 'taken' ? (answer!.events[0]!.outcome) : answer!.kind))

  test('is made here, is said once, and its text is nowhere in the database', async () => {
    area.secrets.clear()
    const secret = await newSecret()
    expect(secret).toMatch(/^[\w-]{43}$/)
    expect(await with_(secret)).toBe('started')
    const everything = await world.sql`select encode(ciphertext, 'escape') as c, t::text from event_secrets t`
    expect(JSON.stringify([everything, await desk().list(area.id), await events()])).not.toContain(secret)
    expect(await events()).toEqual([{ type: 'event_address.secret_made', by: 'olga', address: SHOP, number: 1, madeHere: true, endsOld: false }])
  })

  test('is renewed without the loss of one event: the one before holds for 24 hours more', async () => {
    const first = await newSecret()
    const second = await newSecret()
    expect([await with_(first), await with_(second)]).toEqual(['started', 'started'])
    // whoever renews twice in a day has not taken away the one that is in use
    await area.clock.advance(HOUR)
    const third = await newSecret()
    expect([await with_(first), await with_(second), await with_(third)]).toEqual(['started', 'started', 'started'])
    expect((await desk().one(area.id, SHOP))!.secret.all.map(({ number, isUsed }) => [number, isUsed])).toEqual([[3, true], [2, false], [1, false]])
    await area.clock.advance(23 * HOUR)
    expect([await with_(first), await with_(second), await with_(third)]).toEqual(['not_proven', 'started', 'started'])
    await area.clock.advance(HOUR)
    expect([await with_(second), await with_(third)]).toEqual(['not_proven', 'started'])
  })

  test('ends at once where somebody has seen it', async () => {
    const first = await newSecret()
    const second = await newSecret(SHOP, { endsOld: true })
    expect([await with_(first), await with_(second)]).toEqual(['not_proven', 'started'])
    const third = await newSecret()
    await desk().endOldSecrets(area.id, SHOP, OLGA)
    expect([await with_(second), await with_(third)]).toEqual(['not_proven', 'started'])
    expect((await events()).map(({ type }) => type)).toContain('event_address.old_secret_ended')
    // and what holds no longer goes out of the database too
    expect(await area.inArea((tx) => deleteEndedEventSecrets(tx, area.clock.now()))).toBe(1)
    expect((await world.sql`select number from event_secrets where area_id = ${area.id}`).map(({ number }: { number: number }) => number)).toEqual([3])
    expect(await with_(third)).toBe('started')
  })

  test.each([['makes a new one', () => newSecret()], ['ends the old ones', () => desk().endOldSecrets(area.id, SHOP, OLGA)]])('and a program that brings the settings while somebody %s do not wait for each other', async (_, does) => {
    await newSecret()
    await newSecret()
    const isHeld = Promise.withResolvers<void>()
    const brings = area.inArea(async (tx) => {
      await holdSettings(tx)
      isHeld.resolve()
      await Bun.sleep(300)
      expect((await holdEventAddresses(tx, 'all')).map(({ id }) => id)).toContain(SHOP)
    })
    await isHeld.promise
    await Promise.all([brings, does()])
  })

  test('of the settings file holds beside it', async () => {
    area.secrets.set(SHOP, [() => Promise.resolve('the one of the settings file, long enough')])
    expect(await with_('the one of the settings file, long enough')).toBe('started')
    await secretOf(SHOP)
    expect([await with_('the one of the settings file, long enough'), await with_(SECRET)]).toEqual(['started', 'started'])
  })

  test('has to be long, new, and of the one who makes it', async () => {
    const put = async (value?: string) => (await desk().putSecret(area.id, SHOP, OLGA, value === undefined ? {} : { value })).kind
    expect([await put('short'), await put('a'.repeat(1_001)), await put('0'.repeat(64)), await put(SECRET), await put(SECRET)]).toEqual(['too_short', 'too_long', 'too_short', 'done', 'same'])
    for (let at = 0; at < 9; at++) expect(await put()).toBe('done')
    expect(await put()).toBe('too_many')
    await area.saysOfAddress(NAME, { sign: { form: 'slack' } })
    expect(await put()).toBe('made_there')
    await area.saysOfAddress(NAME, { sign: { form: 'certificate', certificates: [SHOP_CERTIFICATE] } })
    expect(await put(SECRET)).toBe('no_secret_here')
    expect((await desk().putSecret(area.id, 'orders.returns.other', OLGA)).kind).toBe('not_there')
  })

  test('goes with an address that the area takes away, and does not come back with one of the same name', async () => {
    await setUp({ ...ORDER, title: 'Shop' }, OWN)
    await area.saysOfAddress(OWN, null)
    expect(await take(sent({ id: 'A-1' }, { trigger: OWN_ID }))).toBeNull()
    await area.saysOfAddress(OWN, { ...ORDER, title: 'Shop' })
    expect(await desk().one(area.id, OWN_ID)).toMatchObject({ state: 'no_secret', secret: { all: [] } })
  })
})

describe('an address that the area has made', () => {
  test('starts a workflow that has no start by events, with the case of the workflow or one for each event', async () => {
    await area.activate(workflow({ id: 'refund', triggers: '- { id: by-hand, kind: manual }' }), { name: 'money' })
    const [name, id] = ['money_refund__k3f9a2xy', 'money.refund._k3f9a2xy']
    await area.saysOfAddress(name, { ...ORDER, title: 'Refunds of the shop' })
    await secretOf(id)
    const send = (event: string) => taken(sent({ type: 'order.returned', id: 'A-1' }, { id: event, trigger: id }))
    const first = await send('evt-1')
    expect(await area.run(first.runId!)).toMatchObject({ workflow: 'refund', caseKey: 'A-1', startedBy: { kind: 'event', id } })
    expect((await send('evt-2')).outcome).toBe('joined')
    await area.saysOfAddress(name, { ...ORDER, title: 'Refunds of the shop', case: 'each_event' })
    const third = await send('evt-3')
    expect([third.outcome, (await area.run(third.runId!)).caseKey]).toEqual(['started', 'k3f9a2xy evt-3'])
    expect((await send('evt-3')).outcome).toBe('again')
    expect(await desk().one(area.id, id)).toMatchObject({ title: 'Refunds of the shop', isOwn: true, proof: null, workflowTitle: 'Take back an order', packageTitle: 'Orders', state: 'on' })
  })

  test('waits when its workflow goes, the operators hear it, and goes on when it comes back', async () => {
    await setUp({ ...ORDER, title: 'Shop' }, OWN)
    await area.activate(workflow({ id: 'other', triggers: '- { id: by-hand, kind: manual }' }))
    expect(await desk().one(area.id, OWN_ID)).toMatchObject({ state: 'gone' })
    expect(await told()).toEqual([`event_address.workflow_gone ${OWN_ID} 1`])
    expect(await taken(sent({ type: 'x', id: 'A-1' }, { trigger: OWN_ID }))).toMatchObject({ outcome: 'refused', status: 404, why: 'no_such_workflow' })
    await area.activate(files())
    expect(await desk().one(area.id, OWN_ID)).toMatchObject({ state: 'on' })
    expect((await told()).filter((one) => one.startsWith('event_address'))).toEqual([])
    expect(await taken(sent({ type: 'x', id: 'A-1' }, { trigger: OWN_ID }))).toMatchObject({ outcome: 'started' })
  })
})

describe('a start of a package about which the area says nothing', () => {
  test('takes events as its package says, with the secret of the file or one that was made here, and has its lines', async () => {
    const signed = area.signed({ order: 'A-1' }, { id: 'evt-1' })
    const proof = signed.proof as { id: string; timestamp: string; signature: string }
    const event = arrived({ 'content-type': 'application/json', 'webhook-id': proof.id, 'webhook-timestamp': proof.timestamp, 'webhook-signature': proof.signature }, signed.body)
    expect(await taken(event)).toMatchObject({ outcome: 'started', status: 202 })
    expect(await lines()).toEqual(['evt-1 202 started with a run'])
    const secret = await newSecret()
    expect(secret).toMatch(/^whsec_/)
    const made = exampleOf({ form: 'standard' }, secret, { id: 'evt-2', event: 'x', body: '{"order":"A-2"}', contentType: 'application/json' }, area.clock.now())!
    expect(await taken(arrived(made.headers, Buffer.from(made.body)))).toMatchObject({ outcome: 'started' })
    expect(await desk().one(area.id, SHOP)).toMatchObject({ value: null, proof: 'signature' })
  })

  test('that asks for an access key takes one, and only that', async () => {
    await area.activate(files({ triggers: '- { id: by-hand, kind: manual }\n  - { id: shop, kind: event, proof: access_key }' }))
    await area.addKey('key-1', 'olga')
    const event = arrived({ 'content-type': 'application/json', 'webhook-id': 'evt-1' }, Buffer.from('{"order":"A-1"}'))
    expect(await take(event)).toEqual({ kind: 'not_proven' })
    expect(await take({ ...event, accessKey: async () => null })).toEqual({ kind: 'not_proven' })
    const withKey = { ...event, accessKey: async () => ({ id: 'key-1' }) }
    expect([(await taken(withKey)).outcome, (await taken(withKey)).outcome]).toEqual(['started', 'again'])
    expect((await told()).filter((one) => one.startsWith('event.'))).toEqual([`event.refused needs_access_key ${SHOP} 1`])
    const [line] = (await desk().arrivals(area.id, SHOP, {}))!
    expect(await desk().again(area.id, SHOP, line!.id, OLGA)).toMatchObject({ outcome: 'again' })
    expect(await desk().one(area.id, SHOP)).toMatchObject({ state: 'on', secret: { madeBy: 'none' } })
    expect((await desk().putSecret(area.id, SHOP, OLGA)).kind).toBe('no_secret_here')
    // and one that asks for a signature says so to whoever comes with a key
    await area.activate(files())
    expect(await take(withKey)).toEqual({ kind: 'not_proven' })
    expect((await told()).filter((one) => one.startsWith('event.'))).toContain(`event.refused needs_signature ${SHOP} 1`)
  })
})

describe('"Take again"', () => {
  const lineOf = async (at = 0) => (await desk().arrivals(area.id, SHOP, {}))![at]!

  test('reads the message once more with the settings of now', async () => {
    await setUp({ ...ORDER, input: { order: { from: 'body.number' } } })
    expect(await taken(sent({ type: 'order.returned', id: 'A-1' }, { id: 'evt-1' }))).toMatchObject({ outcome: 'refused', place: 'body.number' })
    const line = await lineOf()
    expect(await desk().again(area.id, SHOP, line.id, OLGA)).toMatchObject({ outcome: 'refused', place: 'body.number' })
    await area.saysOfAddress(NAME, ORDER)
    const result = await desk().again(area.id, SHOP, line.id, OLGA)
    expect(result).toMatchObject({ outcome: 'started' })
    expect(await inputOf((result as EventResultOfOne).runId)).toMatchObject({ order: 'A-1' })
    // the event that the shop sends again is the same one
    expect(await taken(sent({ type: 'order.returned', id: 'A-1' }, { id: 'evt-1' }))).toMatchObject({ outcome: 'again', runId: (result as EventResultOfOne).runId })
    expect(await desk().again(area.id, SHOP, line.id, OLGA)).toMatchObject({ outcome: 'again' })
    expect((await lines())[2]).toBe('order.returned evt-1 202 started with a run by olga')
    expect((await events()).filter(({ type }) => type === 'event_address.taken_again')).toHaveLength(3)
    expect(await area.runs()).toBe(1)
  })

  test('of a message with a wrong signature asks for the proof still: after the right secret was entered, it holds', async () => {
    await area.saysOfAddress(NAME, ORDER)
    await secretOf(SHOP, 'the wrong secret, but long enough')
    expect(await take(sent({ type: 'order.returned', id: 'A-1' }))).toEqual({ kind: 'not_proven' })
    const line = await lineOf()
    expect(await desk().arrival(area.id, SHOP, line.id, { seesValues: true })).toMatchObject({ canAgain: true, message: { body: null, text: '{"type":"order.returned","id":"A-1"}' } })
    expect(await desk().again(area.id, SHOP, line.id, OLGA)).toBe('not_proven')
    await secretOf(SHOP)
    await area.clock.advance(DAY)
    expect(await desk().again(area.id, SHOP, line.id, OLGA)).toMatchObject({ outcome: 'started' })
  })

  test('ten people who press at once begin one run', async () => {
    await setUp({ ...ORDER, take: ['nothing'] })
    await taken(sent({ type: 'order.returned', id: 'A-1' }))
    const line = await lineOf()
    await area.saysOfAddress(NAME, ORDER)
    const results = await Promise.all(Array.from({ length: 10 }, () => desk().again(area.id, SHOP, line.id, OLGA)))
    expect(results.map((one) => (one as EventResultOfOne).outcome).sort()).toEqual([...Array(9).fill('again'), 'started'])
  })

  test('is not possible for a message that is gone, and the line stays', async () => {
    await setUp({ ...ORDER, keepDays: 2 })
    await taken(sent({ type: 'order.returned', id: 'A-1' }))
    const line = await lineOf()
    await area.clock.advance(2 * DAY)
    expect(await area.inArea((tx) => deleteOldEventMessages(tx, { now: new Date(area.clock.now().getTime() - 1), most: 14 }))).toBe(0)
    await area.clock.advance(1)
    expect(await area.inArea((tx) => deleteOldEventMessages(tx, { now: area.clock.now(), most: 14 }))).toBe(1)
    expect(await desk().again(area.id, SHOP, line.id, OLGA)).toBe('over')
    expect(await desk().arrival(area.id, SHOP, line.id, { seesValues: true })).toMatchObject({ message: null, whyNoMessage: 'over', canAgain: false, keepDays: 2, arrival: { outcome: 'started' } })
    await area.clock.advance(30 * DAY)
    expect(await area.inArea((tx) => deleteOldEventArrivals(tx, new Date(area.clock.now().getTime() - 30 * DAY)))).toBe(1)
    await setUp({ ...ORDER, keepDays: 0 })
    await taken(sent({ type: 'order.returned', id: 'A-2' }))
    expect(await desk().again(area.id, SHOP, (await lineOf()).id, OLGA)).toBe('not_kept')
    expect(await desk().again(area.id, SHOP, crypto.randomUUID(), OLGA)).toBe('not_there')
  })

  test('one with something in it that the area keeps nowhere is not written down, also when nobody can prove it, and its run gets the sign (GRD-1)', async () => {
    await setUp()
    const kept = async () => Number((await world.sql`select count(*)::int as n from event_messages where area_id = ${area.id}`)[0].n)
    const CARD = '4111 1111 1111 1111'
    // hidden, and kept encrypted: as it always was
    await taken(sent({ type: 'order.returned', id: 'A-1', note: `Paid with ${CARD}` }))
    expect(await kept()).toBe(1)
    area.policy = { ...DEFAULT_CONTENT_POLICY, notKept: ['card'] }
    const { runId } = await taken(sent({ type: 'order.returned', id: 'A-2', note: `Paid with ${CARD}` }))
    expect((await inputOf(runId)) as { note: string }).toMatchObject({ order: 'A-2', note: expect.stringMatching(/^Paid with \[card 1 \w+\]$/) })
    const line = await lineOf()
    expect(await desk().again(area.id, SHOP, line.id, OLGA)).toBe('not_kept')
    expect(await desk().arrival(area.id, SHOP, line.id, { seesValues: true })).toMatchObject({ message: null, whyNoMessage: 'not_kept', arrival: { outcome: 'started' } })
    // in a text that is no JSON, in a header, and from somebody who is not the shop
    await taken(sent(`{ "note": "${CARD}", `))
    await taken(sent({ type: 'order.returned', id: 'A-3' }, { headers: { 'x-shop-note': CARD } }))
    expect(await take(sent({ type: 'order.returned', id: 'A-4', note: CARD }, { secret: 'another-secret-of-somebody-4711' }))).toEqual({ kind: 'not_proven' })
    expect(await kept()).toBe(1)
    // the others are, and so is one with another kind
    await taken(sent({ type: 'order.returned', id: 'A-5', note: 'DE89 3704 0044 0532 0130 00' }))
    expect(await kept()).toBe(2)
    // where the area lets cards through in every place, nothing of them is hidden, and the message is as good as any
    const through = Object.fromEntries(CONTENT_PLACES.map((place) => [place, { ...DEFAULT_CONTENT_POLICY.places[place], card: place === 'from_outside' ? 'note' : 'let_through' }])) as ContentPolicy['places']
    area.policy = { ...DEFAULT_CONTENT_POLICY, notKept: ['card'], places: through }
    await taken(sent({ type: 'order.returned', id: 'A-6', note: CARD }))
    expect(await kept()).toBe(3)
  })

  test('goes when the record of its run goes', async () => {
    await setUp()
    const { runId } = await taken(sent({ type: 'order.returned', id: 'A-1' }, { id: 'evt-1' }))
    await world.sql`select forget_rest_of_runs(${area.id}, array[${runId!}])`
    expect(await desk().arrival(area.id, SHOP, (await lineOf()).id, { seesValues: true })).toMatchObject({ message: null, arrival: { eventId: null, event: 'order.returned' } })
  })
})

describe('what people see', () => {
  test('whoever may not see values sees the names, and of each value what kind it is', async () => {
    await setUp()
    await taken(sent({ type: 'order.returned', id: 7, customer: { name: 'Ada Example', isNew: true, 'ada@acme.test': 1 }, tags: ['geheim'] }))
    const [line] = (await desk().arrivals(area.id, SHOP, {}))!
    const seen = (await desk().arrival(area.id, SHOP, line!.id, { seesValues: false }))!
    expect(seen.message).toMatchObject({ isShape: true, body: { type: 'text', id: 'number', customer: { name: 'text', isNew: 'true or false', '… 3': 'number' }, tags: ['text'] } })
    expect(JSON.stringify(seen.message)).not.toMatch(/Ada|ada|geheim|order\.returned/)
  })

  test('the headers without what shows who sent it', async () => {
    await setUp()
    await taken(sent({ type: 'order.returned', id: 'A-1' }, { headers: { authorization: 'Bearer geheim', cookie: 'a=geheim', 'x-shop-token': 'geheim', 'x-shop-region': 'eu' } }))
    const [line] = (await desk().arrivals(area.id, SHOP, {}))!
    const { message } = (await desk().arrival(area.id, SHOP, line!.id, { seesValues: true }))!
    expect(message!.headers).toMatchObject({ 'x-shop-region': 'eu' })
    expect(JSON.stringify(message)).not.toContain('geheim')
  })

  test('nothing of another area', async () => {
    await setUp()
    await taken(sent({ type: 'order.returned', id: 'A-1' }))
    const [line] = (await desk().arrivals(area.id, SHOP, {}))!
    const other = await world.area()
    expect(await other.program.addresses.list(other.id)).toEqual([])
    expect(await other.program.addresses.arrivals(other.id, SHOP, {})).toBeNull()
    expect(await other.program.addresses.arrival(other.id, SHOP, line!.id, { seesValues: true })).toBeNull()
    expect(await other.program.addresses.again(other.id, SHOP, line!.id, OLGA)).toBe('not_there')
  })

  test('the filters and pages of the list', async () => {
    await setUp({ ...ORDER, take: ['order.*'] })
    for (let at = 0; at < 5; at++) {
      await taken(sent({ type: at % 2 ? 'refund.made' : 'order.returned', id: `A-${at}` }, { id: `evt-${at}` }))
      await area.clock.advance(1_000)
    }
    const ids = async (page: Parameters<ReturnType<typeof desk>['arrivals']>[2]) => (await desk().arrivals(area.id, SHOP, page))!.map(({ eventId }) => eventId)
    expect(await ids({ outcomes: ['started'] })).toEqual(['evt-4', 'evt-2', 'evt-0'])
    expect(await ids({ find: 'Refund' })).toEqual(['evt-3', 'evt-1'])
    expect(await ids({ find: 'evt-2' })).toEqual(['evt-2'])
    expect(await ids({ find: '%' })).toEqual([])
    const [, second] = (await desk().arrivals(area.id, SHOP, {}))!
    expect(await ids({ after: { at: second!.at, id: second!.id }, limit: 2 })).toEqual(['evt-2', 'evt-1'])
  })
})

describe('before somebody saves', () => {
  test('what the run would get, of a message that has come and of one that somebody writes', async () => {
    await setUp({ ...ORDER, input: { order: { from: 'body.number' } } })
    await taken(sent({ type: 'order.returned', id: 'A-1' }, { id: 'evt-1' }))
    const [line] = (await desk().arrivals(area.id, SHOP, {}))!
    expect(await desk().look(area.id, NAME, ORDER, { arrivalId: line!.id })).toMatchObject({ problems: [], noMessage: null, events: [{ names: ['order.returned'], id: 'evt-1', isTaken: true, input: { order: 'A-1', note: 'none', pieces: 1 }, problems: [], caseKey: 'A-1' }] })
    expect(await desk().look(area.id, NAME, { ...ORDER, take: ['refund.*'] }, { arrivalId: line!.id })).toMatchObject({ events: [{ isTaken: false, input: null }] })
    expect(await desk().look(area.id, NAME, ORDER, { text: '{"type":"x"}' })).toMatchObject({ noMessage: null, events: [{ problems: [{ field: 'order', place: 'body.id' }], caseKey: null, body: { type: 'x' } }] })
    expect(await desk().look(area.id, NAME, ORDER, { text: '{"type":' })).toEqual({ problems: [], events: null, noMessage: 'not_read' })
    // XML and the fields of a form are read as if they had arrived
    expect(await desk().look(area.id, NAME, { ...ORDER, input: { order: { from: 'body.order.no' } } }, { text: ' <order><no>A-1</no></order>' })).toMatchObject({ events: [{ input: { order: 'A-1' } }] })
    expect(await desk().look(area.id, NAME, { ...ORDER, input: { order: { from: 'body.no' } } }, { text: 'no=A-1&kind=x' })).toMatchObject({ events: [{ input: { order: 'A-1' } }] })
    expect(await desk().look(area.id, NAME, ORDER, { arrivalId: crypto.randomUUID() })).toMatchObject({ events: null, noMessage: 'not_there' })
    expect(await area.runs()).toBe(0)
  })

  test('what is wrong with the setting', async () => {
    const problems = async (value: EventAddress, name = NAME) => (await desk().problems(area.id, name, value)).map(({ path, message }) => `${path.join('.')}: ${message}`)
    expect(await problems(ORDER)).toEqual([])
    expect(await problems({ ...ORDER, input: { ordr: { from: 'body.id' }, pieces: { value: 0 } } })).toEqual([expect.stringMatching(/^input\.ordr: is no value/), expect.stringMatching(/^input\.pieces\.value: /), expect.stringMatching(/^input\.order: is needed/)])
    expect(await problems(ORDER, 'orders_other__k3f9a2xy')).toEqual([': No active release of this area has this workflow.'])
    expect(await problems(ORDER, 'orders_returns_by-hand')).toEqual([': No active release of this area has a start by events of this name.'])
  })

  test('a message that somebody writes has no headers, so an event whose name comes in one is read as one that is taken', async () => {
    const isTaken = async (value: Partial<EventAddress>, text = '{"id":"A-1"}') => (await desk().look(area.id, NAME, { ...ORDER, take: ['order.returned'], ...value }, { text })).events!.map((one) => one.isTaken)
    for (const form of ['github', 'shopify'] as const) expect(await isTaken({ sign: { form }, event: undefined, id: undefined })).toEqual([true])
    expect(await isTaken({ sign: { form: 'hmac', header: 'x-signature' }, event: 'headers.x-topic' })).toEqual([true])
    // the others name it in the message, and there it is missing or another one
    expect(await isTaken({ sign: { form: 'stripe' }, event: undefined, id: undefined })).toEqual([false])
    expect(await isTaken({ sign: { form: 'hmac', header: 'x-signature' }, event: 'body.kind' }, '{"id":"A-1","kind":"order.paid"}')).toEqual([false])
    expect(await isTaken({ sign: { form: 'github' }, event: 'body.kind' })).toEqual([false])
  })

  test('the example that is made for an address fits it', async () => {
    await setUp({ ...ORDER, input: { order: { from: 'body.data[1].id' }, pieces: { from: 'body.data[0].count' }, note: { value: 'fixed' } } })
    const value = (await desk().one(area.id, SHOP))!.value!
    const { body } = (await desk().madeUp(area.id, NAME, value))!
    expect(await desk().look(area.id, NAME, value, { text: body })).toMatchObject({ events: [{ problems: [], isTaken: true }] })
    // without the package or without its workflow there is none
    for (const gone of ['orders_other__k3f9a2xy', 'nobody_returns__k3f9a2xy']) expect(await desk().madeUp(area.id, gone, value)).toBeNull()
  })
})

describe('"Send an example"', () => {
  const example = (id: string, body = '{"type":"order.returned","id":"A-1"}') => desk().example(area.id, SHOP, OLGA, { event: 'order.returned', body, contentType: 'application/json', id })

  test('goes through the same door with the secret of now, and says who sent it', async () => {
    await area.saysOfAddress(NAME, ORDER)
    area.secrets.clear()
    expect(await example('ex-1')).toBe('no_secret')
    await secretOf(SHOP)
    expect(await example('ex-1')).toMatchObject({ kind: 'taken', events: [{ outcome: 'started' }] })
    expect(await example('ex-1')).toMatchObject({ kind: 'taken', events: [{ outcome: 'again' }] })
    expect(await example('ex-2', '{"type":"order.returned"}')).toMatchObject({ kind: 'taken', events: [{ outcome: 'refused', place: 'body.id' }] })
    expect((await lines())[2]).toBe('order.returned ex-1 202 started with a run by olga an example')
    expect((await events()).filter(({ type }) => type === 'event_address.example_sent')).toHaveLength(3)
    // it says nothing about which secret the other system uses
    expect((await desk().one(area.id, SHOP))!.secret.all).toMatchObject([{ isUsed: false }])
  })

  test('works for each way of signing', async () => {
    const signs: Sign[] = [{ form: 'standard' }, { form: 'github' }, { form: 'gitlab' }, { form: 'stripe' }, { form: 'shopify' }, { form: 'slack' }, { form: 'jira' }, { form: 'header', header: 'x-key' }, { form: 'basic', user: 'shop' }, { form: 'certificate', certificates: [SHOP_CERTIFICATE] }]
    for (const [at, sign] of signs.entries()) {
      await area.saysOfAddress(NAME, { sign, input: { order: { from: 'body.id' } } })
      if (sign.form !== 'certificate') await desk().putSecret(area.id, SHOP, OLGA, { value: sign.form === 'standard' ? `whsec_${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}` : SECRET, endsOld: true })
      const answer = await example(`ex-${at}`, `{"id":"B-${at}","type":"event_callback"}`)
      expect([sign.form, answer]).toMatchObject([sign.form, { kind: 'taken', events: [{ outcome: 'started' }] }])
    }
  })
})
