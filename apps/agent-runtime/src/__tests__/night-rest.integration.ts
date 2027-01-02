/** Not at night (#2215, docs/agents/night-rest.md) through a whole program: an administrator says from when until when, and a text message waits, is asked about, and goes out when the rule lets it. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { asksIn } from '../inbox/cards/index.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { COURIER_FILES, courierLine, COURIERS, laterThere } from './courier-office.ts'
import { installedRelease } from './installed-release.ts'
import { openStock, STOCK_SECRET, type StockService } from './stock-service.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const [TOKYO, BERLIN] = ['+81 3 1234 5678', '+49 170 1234567']
let world: AccountsWorld
let sms: StockService
/** An administrator, and an operator who starts the runs. */
let [olivia, otto] = [] as unknown as [TestBrowser, TestBrowser]

beforeAll(async () => {
  sms = openStock()
  world = await AccountsWorld.open(() => courierLine(sms.url), { STOCK_KEY: STOCK_SECRET }, undefined, 'features: [flows, settings, connections]')
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(COURIER_FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).body.error).toBeUndefined()
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const workflow of COURIERS) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${workflow}`, { sponsor, until: day, connections: { sms: 'sms' } })).status).toBe(200)
}, 90_000)
afterAll(async () => {
  await world?.drop()
  await sms?.stop()
})

const rule = async (who = olivia) => (await world.ask(who, 'GET', `${AREA}/night-rest`)).body
async function say(value: object, who = olivia) {
  const { change } = (await world.ask(olivia, 'GET', `${AREA}/settings`)).body.settings.find(({ name }: any) => name === 'nightRest')
  return world.ask(who, 'PUT', `${AREA}/settings/nightRest`, { value, replaces: change?.number ?? null, reason: 'Customers sleep' })
}
let count = 0
async function start(workflow: string, to: string): Promise<{ id: string; text: string }> {
  const text = `Your lamps are here (${++count}).`
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { name: `case ${count}`, to, text } })
  expect([status, body.error]).toEqual([201, undefined])
  return { id: body.runId, text }
}
const now = async (id: string) => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
const events = async (id: string): Promise<any[]> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?limit=100`)).body.events.map(({ event }: any) => event)
async function isDone(id: string): Promise<void> {
  let state = ''
  await until('the run is over', async () => ['done', 'failed', 'needs_person'].includes((state = (await now(id)).state)), 15_000)
  if (state !== 'done') throw new Error(`${state}: ${JSON.stringify((await events(id)).slice(-3))}`)
}
const waitsFor = async (id: string) => (await world.ask(otto, 'GET', `${AREA}/runs?state=waiting`)).body.runs.find((one: any) => one.id === id)?.waitsFor
const sent = (text: string) => sms.asked.filter(({ body }) => body.includes(text)).length
/** The run waits for an hour at which it may go out. */
async function waitsForMorning(id: string): Promise<string> {
  let found: any
  await until('it waits for the morning', async () => (found = (await waitsFor(id))?.[0])?.key === 'not_at_this_hour', 20_000)
  expect(found).toMatchObject({ about: 'time', key: 'not_at_this_hour' })
  return found.until
}
const inHours = (time: string): number => (Date.parse(time) - Date.now()) / 3_600_000

test('without a rule everything goes out as soon as it is ready, and the page says which actions it would be about', async () => {
  const { id, text } = await start('text-at-once', TOKYO)
  await isDone(id)
  expect(sent(text)).toBe(1)
  expect(await rule()).toMatchObject({ hours: null, freeDays: ['sun', 'holidays'], emails: false, always: [], counts: [], numbers: 0, timeZone: 'Europe/Berlin', holidays: null, waiting: { count: 0, next: null } })
  expect((await rule()).actions.map(({ package: of, action, reaches, isAtAnyHour }: any) => [of, action, reaches, isAtAnyHour])).toEqual([['orders', 'save-customer', null, false], ['orders', 'text-asked', 'phone', false], ['orders', 'text-at-once', 'phone', false]])
})

test('whoever is no administrator reads the rule and cannot change it, and what is no hour is refused with its place', async () => {
  expect((await rule(otto)).hours).toBeNull()
  expect((await say({ hours: '08:00-20:00' }, otto)).status).toBe(403)
  for (const value of [{ hours: '20:00-08:00' }, { hours: '8-20' }, { hours: '08:00-08:00' }, { hours: '08:00-20:00', freeDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }, { hours: '08:00-20:00', numbers: ['0170 1234567'] }])
    expect([value, (await say(value)).status]).toEqual([value, 400])
  expect((await rule()).hours).toBeNull()
})

test('at an hour at which nothing goes out it waits and says until when by the clock of the telephone; when the rule changes it goes out at once, and only once', async () => {
  expect((await say({ hours: laterThere('Asia/Tokyo'), freeDays: [] })).status).toBe(200)
  const [text, other] = [await start('text-at-once', TOKYO), await start('save-customer', TOKYO)]
  const time = await waitsForMorning(text.id)
  expect(inHours(time)).toBeWithin(0.9, 2.1)
  // a customer whose number is only saved hears nothing of it
  await isDone(other.id)
  expect([sent(text.text), sent(other.text)]).toEqual([0, 1])
  expect((await events(text.id)).filter(({ type }) => type === 'action.put_off')).toMatchObject([{ until: time, clock: 'Asia/Tokyo', clocks: ['Asia/Tokyo'] }])
  expect((await rule()).waiting).toEqual({ count: 1, next: time })
  // it is let out of the rule, and nobody has to touch the run
  expect((await say({ hours: laterThere('Asia/Tokyo'), freeDays: [], always: ['orders/text-at-once'] })).status).toBe(200)
  await isDone(text.id)
  expect([sent(text.text), (await rule()).waiting]).toEqual([1, { count: 0, next: null }])
  expect((await rule()).actions.find(({ action }: any) => action === 'text-at-once')).toMatchObject({ isAtAnyHour: true })
})

test('whoever is asked reads before the yes when it goes out; after the yes it waits, the program starts again, and it goes out once', async () => {
  await say({ hours: laterThere('Asia/Tokyo'), freeDays: [] })
  const { id, text } = await start('text-asked', TOKYO)
  let asked: any
  await until('somebody is asked', async () => (asked = (await world.ask(olivia, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.run === id)) !== undefined, 20_000)
  const approval = async () => (await world.ask(olivia, 'GET', `${AREA}/approvals/${asked.id}`)).body
  const { notNow } = await approval()
  expect(notNow).toMatchObject({ because: expect.stringMatching(/^(early|late)$/), zone: 'Asia/Tokyo', zones: 1, reaches: 'phone' })
  expect(inHours(notNow.until)).toBeWithin(0.9, 2.1)
  // and on the card in a chat program, in their language
  const { id: personId } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const onCard = async (language: 'en' | 'de') => {
    const there = { approvals: 'all', alsoForGood: true, questions: true, tellsWhatWaits: true } as const
    const card = await asksIn(() => world.program.runtime, () => there).look({ areaId: 'finance', channel: 'chat', personId, about: 'approval', id: asked.id, language, onlyName: false }, { looksAgain: false })
    return card.kind === 'open' ? card.card.notes.filter((note) => note.includes('Tokyo')) : card.kind
  }
  expect([await onCard('en'), await onCard('de')]).toEqual([[expect.stringMatching(/ in Tokyo\. After a yes it goes out on .+\d\d:\d\d\.$/)], [expect.stringMatching(/^In Tokyo .+\. Nach einer Zustimmung geht es am .+\d\d:\d\d hinaus\.$/)]])
  expect((await world.ask(olivia, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken', approval: { state: 'given', notNow: { until: notNow.until } } })
  expect(await waitsForMorning(id)).toBe(notNow.until)
  expect(await approval()).toMatchObject({ state: 'given', notNow: { until: notNow.until } })
  await world.again()
  expect([await waitsForMorning(id), sent(text)]).toEqual([notNow.until, 0])
  await say({})
  await isDone(id)
  expect([sent(text), await approval()]).toMatchObject([1, { state: 'used', notNow: null }])
})

test('a telephone in another country has its own clock', async () => {
  await say({ hours: laterThere('Europe/Berlin'), freeDays: [] })
  const { id, text } = await start('text-at-once', BERLIN)
  expect(inHours(await waitsForMorning(id))).toBeWithin(0.9, 2.1)
  // the same telephone is let out of the rule, as that of whoever is on call
  await say({ hours: laterThere('Europe/Berlin'), freeDays: [], numbers: ['0049 170 / 123 45 67'] })
  await isDone(id)
  expect([sent(text), (await rule()).numbers]).toEqual([1, 1])
})

test('an operator sends one that cannot wait: it alone goes out, once, and the record says who it was and why', async () => {
  await say({ hours: laterThere('Asia/Tokyo'), freeDays: [] })
  const [now1, other] = [await start('text-asked', TOKYO), await start('text-at-once', TOKYO)]
  await waitsForMorning(other.id)
  const letOut = (run: string, step: string, who = otto, reason = 'The van stands at the door') => world.ask(who, 'POST', `${AREA}/runs/${run}/let-out`, { step, reason })
  // it waits for a yes, and nobody can send it past that
  let asked: any
  await until('somebody is asked', async () => (asked = (await world.ask(olivia, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.run === now1.id)) !== undefined, 20_000)
  expect(await letOut(now1.id, 'send')).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'not_waiting' } } })
  await world.ask(olivia, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes' })
  await waitsForMorning(now1.id)
  const { id: step } = (await waitsFor(now1.id))[0]
  // the step of another run, one that is not there, no reason, and a run of nobody
  expect([(await letOut(now1.id, `${step}/1`)).status, (await letOut(now1.id, step, otto, ' ')).status, (await letOut(crypto.randomUUID(), step)).status]).toEqual([409, 400, 404])
  expect([sent(now1.text), sent(other.text)]).toEqual([0, 0])
  // two people at the same moment
  const answers = await Promise.all([letOut(now1.id, step), letOut(now1.id, step, olivia, 'I think so too')])
  expect(answers.map(({ status }) => status).filter((status) => status === 204 || status === 409)).toHaveLength(2)
  await isDone(now1.id)
  expect([sent(now1.text), sent(other.text)]).toEqual([1, 0])
  const told = (await events(now1.id)).filter(({ type }) => type === 'action.let_out')
  expect(told).toMatchObject([{ requestKey: step, reason: expect.stringMatching(/van|think/) }])
  expect((await letOut(now1.id, step)).status).toBe(409)
  await waitsForMorning(other.id)
  await say({})
  await isDone(other.id)
})

test('a message that says "tomorrow" and waits for the next day: a person reads what it means then, and their yes counts for that morning', async () => {
  // nothing goes out today, by the clock of the area
  const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short' }).format(new Date()).toLowerCase()
  await say({ hours: '12:00-20:00', freeDays: [weekday] })
  const { status, body: started } = await world.ask(otto, 'POST', `${AREA}/workflows/text-at-once/runs`, { input: { name: 'tomorrow', to: BERLIN, text: 'We come tomorrow between 9 and 11.' } })
  expect(status).toBe(201)
  let asked: any
  await until('somebody is asked', async () => (asked = (await world.ask(olivia, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.run === started.runId)) !== undefined, 20_000)
  const { body } = await world.ask(olivia, 'GET', `${AREA}/approvals/${asked.id}`)
  expect(body).toMatchObject({ askedBy: 'days-check', notNow: { because: 'day' }, moving: { timeZone: 'Europe/Berlin', words: [{ path: ['text'], written: 'tomorrow', isMoved: true }] } })
  const [word] = body.moving.words
  expect([body.moving.on > word.writtenOn, word.reads > word.meant]).toEqual([true, true])
  expect((await world.ask(olivia, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken', approval: { state: 'given' } })
  // it waits, and nobody is asked again
  expect(await waitsForMorning(started.runId)).toBe(body.notNow.until)
  await say({})
  expect((await now(started.runId)).state).toBe('waiting')
})
