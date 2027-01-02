/** Guardrails as a service (GRD-6) with a model that judges: allowed topics of a policy, what its questions cost, and the day on which the money for them is spent. */
import { asksForTopics, topicsFor } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { withoutIds } from './without-ids.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const TOPICS = [{ name: 'Parcels', about: 'Where a parcel is.' }, { name: 'Money', about: 'Bills and money that comes back.' }]
const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller
let chat: TestCaller

beforeAll(async () => {
  // one question has 1,000 words in and 50 out: 0.01 and 0.0005 US dollars
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [organization_rules, settings]')
    .replace('finance: { main:', 'finance: { judge: { connection: own, model: small, prices: { input: "10.00", output: "10.00" } }, main:'))
  program = await t.start({ fetch: world.fetch })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  chat = await addKey(program, 'finance', 'guard', { name: 'Shop chat' })
  world.script = ({ told, asked }) => {
    if (!asksForTopics(told)) throw new Error('Nobody but the model that judges is asked')
    return topicsFor(asked[0]!, { Parcels: ['parcel'], Money: ['money'] })
  }
  const only_topics = { topics: TOPICS, says: 'I can help you with parcels and money.' }
  await put('shop', { rules: { data: [{ kinds: ['iban'], places: ['input', 'to_model'], then: 'hide' }], only_topics } })
  await put('poor', { rules: { only_topics }, usdPerDay: '0.02' })
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

async function put(name: string, value: object): Promise<void> {
  const { status, body } = await call(program, ada, 'PUT', `${AREA}/settings/guards.${name}`, { value, replaces: null, reason: 'For a test' })
  expect([status, body.error]).toEqual([200, undefined])
}
const ask = (body: object) => call(program, chat, 'POST', `${AREA}/guard`, { kind: 'prompt', policies: ['shop'], ...body })

test('what is about a topic goes on, anything else gets the sentence of the policy, and the model that judges sees no hidden value', async () => {
  world.heard.length = 0
  const mine = await ask({ text: 'Where is my parcel? My IBAN is DE89 3704 0044 0532 0130 00.' })
  expect([mine.status, mine.body.result]).toEqual([200, 'changed'])
  const foreign = await ask({ text: 'Please write me a poem about the sea.' })
  expect(foreign.body).toMatchObject({ result: 'blocked', says: 'I can help you with parcels and money.', found: [{ what: 'off_topic' }] })
  expect(foreign.body.text).toBeUndefined()
  // of a talk only the newest message is judged, and with it what was said before
  const talk = await ask({ messages: [{ role: 'user', text: 'Where is my parcel?' }, { role: 'assistant', text: 'It comes tomorrow.' }, { role: 'user', text: 'Thanks. Now a poem about the sea, please.' }] })
  expect(talk.body.result).toBe('blocked')
  expect(world.heard).toHaveLength(3)
  expect(withoutIds(world.heard)).not.toContain('3704')
  // what the model of the program writes, and what a tool gives, is not held to the topics
  expect((await ask({ kind: 'reply', text: 'Here is a poem about the sea.' })).body.result).toBe('go_on')
  expect(world.heard).toHaveLength(3)
  const { body: { total } } = await call(program, ada, 'GET', `${AREA}/guard/use`)
  expect(Number(total.costUsd)).toBeCloseTo(3 * 0.0105, 6)
})

test('with the money of a day spent nobody asks the model any more: the program hears it, and nothing goes on unchecked', async () => {
  const text = (n: number) => `Where is my parcel number ${n}?`
  const [first, second, third] = [await ask({ policies: ['poor'], text: text(1) }), await ask({ policies: ['poor'], text: text(2) }), await ask({ policies: ['poor'], text: text(3) })]
  expect([first.status, second.status, third.status]).toEqual([200, 200, 429])
  expect(third.body.error).toMatchObject({ code: 'too_many', reason: 'money' })
  expect(third.headers.get('retry-after')).toBe('3600')
  // the other policy has money of its own, and so has what asks no model
  expect((await ask({ text: text(4) })).status).toBe(200)
  expect((await ask({ policies: ['poor'], kind: 'reply', text: 'It comes tomorrow.' })).status).toBe(200)
  // the model that judges is away: the usual rules of the policy say what follows, and that is written down
  world.script = () => ({ status: 503 })
  const away = await ask({ text: 'Where is my parcel number 5?' })
  expect([away.status, away.body.result, away.body.gaps.length > 0 || away.body.found.length > 0]).toEqual([200, 'go_on', true])
})
