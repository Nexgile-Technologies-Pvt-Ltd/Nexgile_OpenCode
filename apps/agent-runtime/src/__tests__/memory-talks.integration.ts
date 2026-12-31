/**
 * The conversations of an area at Vertex AI Sessions too, over HTTP and with the whole program at work (REM-1, #2165): an administrator switches it on
 * with a reason after a trial, people go on with what another agent has said there, and the switch off, a deletion and the way back delete it there. How
 * each step goes: packages/agent-runtime/src/conversations/__tests__/sessions.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { MADE_UP_CLOUD_MEMORIES } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const PATH = '/api/v1/areas/finance/memory-service'
const WHY = 'The agents of the shop go on with them.'
const world = new HelpdeskWorld()
const google = MADE_UP_CLOUD_MEMORIES.vertex()
let t: TestInstallation
let program: Program
let adam: TestCaller
let ann: TestCaller
let mia: Talker

const settings = (text: string): string => world.settings(text).replaceAll('features: [chat]', 'features: [chat, memory, settings]').replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n    memory: { waitSeconds: 1 }\n')
beforeAll(async () => {
  await google.service.open()
  t = await createInstallation(settings)
  program = await t.start({ fetch: (url, init) => (String(url).startsWith(google.service.url) ? fetch(url, init) : world.fetch(url, init)), env: { ...t.env, ...google.env } })
  await helpdeskIn(program, { change: { 'agents/refunds.yaml': ['amount: "0.20"', 'amount: "1.00"'] } })
  adam = await addPerson(program, 'Adam', { finance: ['administrator', 'operator'] })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  mia = new Talker(() => program, await addPerson(program, 'Mia', { finance: ['employee'] }))
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
  await google.service.close()
})

const at = async (): Promise<any> => (await call(program, ann, 'GET', PATH)).body
const offer = async (): Promise<any> => (await at()).offers.find(({ id }: { id: string }) => id === 'vertex')
const connect = async (more: object = {}) => call(program, adam, 'PUT', `${PATH}/vertex`, { ...google.setting({ isMachine: true, isDirect: true }), replaces: (await offer()).change, reason: 'The group keeps it there.', ...more })
const keepTalks = async (isOn: boolean, more: object = {}, who = adam) => call(program, who, 'PUT', `${PATH}/vertex/talks`, { isOn, replaces: (await offer()).change, reason: WHY, ...more })
const become = async (what: string, is: (now: any) => boolean): Promise<any> => {
  let now: any
  await until(what, async () => is((now = await at())), 20_000).catch((error: Error) => {
    throw new Error(`${error.message}: ${JSON.stringify([now.service, t.lines.slice(-5)])}`)
  })
  return now
}
const sessions = () => google.talks.shown().map(({ id }) => google.talks.read(id)).toSorted()
async function said(text: string, more?: { conversation: string }) {
  const took = more ? await mia.send(more, text) : await mia.begin(text)
  await mia.answer(took)
  return took
}
const pageOf = async ({ conversation }: { conversation: string }) => (await mia.ask('GET', `/conversations/${conversation}/messages`)).body

beforeEach(async () => {
  Object.assign(google.talks.does, { forbidden: false, deletesLateMs: 0, changes: null })
  world.script = () => 'Good morning.'
  world.heard.length = 0
  if ((await at()).service !== null) {
    await call(program, adam, 'POST', '/api/v1/areas/finance/settings/memoryServices.vertex/back', { to: 0, replaces: (await offer()).change, reason: 'The next test begins.', knows: ['has_moved'] })
    await become('it is over', ({ service }) => service === null)
  }
  await t.owner`delete from conversations where area_id = 'finance'`
})

test('it is offered where people talk with agents, and an administrator switches it on with a reason after a trial', async () => {
  expect((await offer()).talks).toEqual({ title: 'Vertex AI Sessions' })
  expect((await at()).offers.filter(({ talks }: { talks: unknown }) => talks !== null)).toHaveLength(1)
  // in this area nobody talks with an agent
  expect((await keepTalks(true)).status).toBe(404)
  const first = await said('Is INV-1 paid?')
  expect(await connect()).toMatchObject({ status: 200, body: { state: 'connected' } })
  expect((await become('the memory is there', ({ service }) => service?.state === 'used')).service.talks).toBeNull()
  expect((await keepTalks(true, {}, ann)).status).toBe(403)
  expect(await keepTalks(true, { reason: ' ' })).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'reason' }] } } })

  // the account has only the role for the memory
  google.talks.does.forbidden = true
  const refused = await keepTalks(true)
  expect(refused).toMatchObject({ status: 400, body: { error: { reason: 'key', fields: [{ field: 'talks', message: expect.stringContaining('second role') }] } } })
  expect((await at()).service.talks).toBeNull()
  google.talks.does.forbidden = false
  expect(await keepTalks(true)).toMatchObject({ status: 200, body: { state: 'changed' } })
  expect((await keepTalks(true)).body).toEqual({ state: 'changed' })
  const now = await become('the conversation is there', ({ service }) => service.talks?.counts.there === 1)
  expect(now.service).toMatchObject({ state: 'used', talks: { state: 'on', since: expect.any(String), counts: { there: 1, waiting: 0, deleting: 0 }, away: null }, change: { by: { name: 'Adam' }, reason: WHY } })
  expect(sessions()).toEqual([['user: Is INV-1 paid?', 'refunds: Good morning.']])
  // its place and key stand as before, and the reason stands in the list of the changes
  const changes = (await t.owner`select value, reason from area_settings where area_id = 'finance' and name = 'memoryServices.vertex' order by number desc limit 2`) as Array<{ reason: string; value: { talks?: true; place: object } }>
  expect(changes.map(({ reason, value: { talks, place } }) => [reason, talks ?? false, place])).toEqual([[WHY, true, changes[1]!.value.place], ['The group keeps it there.', false, changes[0]!.value.place]])

  // everybody of the area reads beside "What it knows about me" that it stands there
  expect((await mia.ask('GET', '/work')).body.alsoAt).toBe('Vertex AI Sessions')
  // the person sees where it stands too, with the name that they have there
  const own = (await mia.ask('GET', `/conversations/${first.conversation}`)).body
  expect(own.outside).toEqual({ service: 'Vertex AI Sessions', address: expect.stringMatching(new RegExp(`/sessions/talk-${first.conversation}-1$`)), person: google.talks.shown()[0]!.userId })
  // what an agent over there adds comes back, and the next message takes it along
  google.talks.say(`talk-${first.conversation}-1`, { author: 'shop_agent', text: 'The receipt is R-7.' })
  const page = await pageOf(first)
  expect(page.heard).toEqual([{ by: 'shop_agent', at: expect.any(String), text: 'The receipt is R-7.' }])
  const file = (await mia.ask('GET', `/conversations/${first.conversation}/export`)).body
  expect(file.heard).toHaveLength(1)
  world.script = ({ asked }) => (asked.at(-1)!.includes('R-7') ? 'It is R-7.' : 'I do not know.')
  const next = await said('What is my receipt?', first)
  expect(wordsOf(await mia.answer(next))).toBe('It is R-7.')
  const after = await pageOf(first)
  expect([after.heard, after.messages[2].parts[0]]).toEqual([[], { kind: 'before', from: 'elsewhere', messages: [{ by: 'shop_agent', at: expect.any(String), text: 'The receipt is R-7.' }] }])

  // the switch off: it goes there, and stays here
  expect(await keepTalks(false)).toMatchObject({ status: 200, body: { state: 'changed' } })
  await become('it is gone there', ({ service }) => service.talks === null)
  expect([sessions(), (await pageOf(first)).messages.length]).toEqual([[], 4])
  expect((await at()).service).toMatchObject({ state: 'used', talks: null })
  expect((await mia.ask('GET', '/work')).body.alsoAt).toBeNull()
  // and on again with the whole setting: agents read from this service already, and the page has seen no other one whose place it takes
  expect(await connect({ talks: true, instead: null })).toMatchObject({ status: 200, body: { state: 'connected' } })
})

test('it is switched on while the service is connected, stays on when somebody connects it once more, and a deleted conversation and the way back leave nothing there', async () => {
  const [first, second] = [await said('One.'), await said('Two.')]
  expect(await connect({ talks: true })).toMatchObject({ status: 200, body: { state: 'connected' } })
  await become('both are there', ({ service }) => service?.talks?.counts.there === 2)
  // the same service once more, and nobody says a word about the conversations: they stay there too, so nothing is new
  expect(await connect({ reason: 'Once more.' })).toMatchObject({ status: 409, body: { error: { reason: 'unchanged' } } })
  expect((await at()).service.talks.state).toBe('on')
  expect((await mia.ask('DELETE', `/conversations/${first.conversation}`)).status).toBe(204)
  await until('it is deleted there', async () => google.talks.shown().length === 1)
  expect(google.talks.shown()[0]!.id).toBe(`talk-${second.conversation}-1`)

  google.talks.does.deletesLateMs = Infinity
  await call(program, adam, 'POST', '/api/v1/areas/finance/settings/memoryServices.vertex/back', { to: 0, replaces: (await offer()).change, reason: 'It stays here.', knows: ['has_moved'] })
  await become('it still shows one', ({ service }) => service?.state === 'leaving' && service.talks?.counts.deleting === 1)
  const given = await call(program, adam, 'POST', `${PATH}-give-up`, { reason: 'It does not delete.' })
  expect(given).toMatchObject({ status: 200, body: { left: 0, conversations: 1 } })
  expect((await at()).service).toBeNull()
  google.talks.all.clear()
})

test('where nobody talks with an agent it is not offered, and a service that keeps none says so', async () => {
  const eve = await addPerson(program, 'Eve', { sales: ['administrator', 'operator'] })
  await program.stop()
  program = await t.start({ fetch: (url, init) => (String(url).startsWith(google.service.url) ? fetch(url, init) : world.fetch(url, init)), env: { ...t.env, ...google.env } }, t.settings((text) => text.replaceAll('features: [chat, memory, settings]', 'features: [memory, settings]')))
  const there = await call(program, eve, 'GET', '/api/v1/areas/sales/memory-service')
  expect(there.body.offers.every(({ talks }: { talks: unknown }) => talks === null)).toBe(true)
  const answer = await call(program, eve, 'PUT', '/api/v1/areas/sales/memory-service/vertex', { ...google.setting({ isMachine: true, isDirect: true }), talks: true, replaces: null, reason: WHY })
  expect(answer).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'talks' }] } } })
})
