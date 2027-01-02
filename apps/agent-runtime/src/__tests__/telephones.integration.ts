/**
 * Which telephones agents and workflows reach (#2215, docs/agents/telephone-numbers.md) through a whole program: an administrator says where a number without a
 * country is at home and which countries are reached, and a number that costs more waits for a person or does not go out.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { asksIn } from '../inbox/cards/index.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { COURIER_FILES, courierLine, COURIERS } from './courier-office.ts'
import { installedRelease } from './installed-release.ts'
import { openStock, STOCK_SECRET, type StockService } from './stock-service.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const [MOBILE, PREMIUM, VIENNA, COMOROS] = ['+49 170 1234567', '+49 900 1234567', '+43 664 1234567', '+269 321 2345']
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

const rule = async (who = olivia) => (await world.ask(who, 'GET', `${AREA}/telephones`)).body
async function say(value: object, who = olivia) {
  const { change } = (await world.ask(olivia, 'GET', `${AREA}/settings`)).body.settings.find(({ name }: any) => name === 'telephones')
  return world.ask(who, 'PUT', `${AREA}/settings/telephones`, { value, replaces: change?.number ?? null, reason: 'Our customers are here' })
}
let count = 0
async function start(workflow: (typeof COURIERS)[number], to: string): Promise<{ id: string; text: string }> {
  const text = `Your lamps are here (${++count}).`
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { name: `case ${count}`, to, text } })
  expect([status, body.error]).toEqual([201, undefined])
  return { id: body.runId, text }
}
const runOf = async (id: string) => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
async function isOver(id: string): Promise<any> {
  let is: any
  await until('the run is over', async () => ['done', 'failed', 'needs_person'].includes((is = await runOf(id)).state), 20_000)
  return is
}
const sent = (text: string) => sms.asked.filter(({ body }) => body.includes(text)).length
/** What whoever is asked about this run reads. */
async function asked(id: string): Promise<any> {
  let found: any
  await until('somebody is asked', async () => (found = (await world.ask(olivia, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.run === id)) !== undefined, 20_000)
  return (await world.ask(olivia, 'GET', `${AREA}/approvals/${found.id}`)).body
}
const answer = (approval: string, answer: 'yes' | 'no') => world.ask(olivia, 'POST', `${AREA}/approvals/${approval}/decide`, { answer, ...(answer === 'no' && { reason: 'Not this one' }) })

test('nobody has said anything: the page says what is taken by the clock of the area, and an ordinary number goes out without anybody being asked', async () => {
  expect(await rule(otto)).toMatchObject({ home: null, usualHome: 'DE', countries: null, beyond: 'ask', costly: 'ask', numbers: 0, choices: expect.arrayContaining(['AT', 'DE', 'KM', 'US']) })
  for (const to of [MOBILE, '0170 1234567', COMOROS]) {
    const { id, text } = await start('text-at-once', to)
    expect([to, (await isOver(id)).state, sent(text)]).toEqual([to, 'done', 1])
  }
})

test('a number that costs more than an ordinary call waits for a person, who reads why, in which country it is and where it is from', async () => {
  const { id, text } = await start('text-at-once', PREMIUM)
  const approval = await asked(id)
  expect(approval).toMatchObject({
    askedBy: 'phone-check', unread: [], checks: [{ name: 'telephone numbers', reason: 'It reaches a telephone that costs more than an ordinary call: Germany (DE). A person decides.' }],
    phones: [{ path: ['to'], country: 'DE', kind: 'costly', isHome: false, from: { by: 'others', title: null } }],
  })
  // and on the card in a chat program, in their language
  const { id: personId } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const onCard = async (language: 'en' | 'de') => {
    const there = { approvals: 'all', alsoForGood: true, questions: true, tellsWhatWaits: true } as const
    const card = await asksIn(() => world.program.runtime, () => there).look({ areaId: 'finance', channel: 'chat', personId, about: 'approval', id: approval.id, language, onlyName: false }, { looksAgain: false })
    return card.kind === 'open' ? JSON.stringify(card.card) : card.kind
  }
  expect(await onCard('en')).toContain('It reaches a telephone that costs more than an ordinary call: Germany (DE). A person decides.')
  expect(await onCard('de')).toContain('Das erreicht ein Telefon, das mehr kostet als ein gewöhnlicher Anruf: Deutschland (DE). Ein Mensch entscheidet.')
  expect(sent(text)).toBe(0)
  expect((await answer(approval.id, 'yes')).body).toMatchObject({ outcome: 'taken' })
  expect([(await isOver(id)).state, sent(text)]).toEqual(['done', 1])
})

test('whoever is no administrator reads what holds and cannot change it, and what cannot be meant is refused', async () => {
  expect((await say({ home: 'DE' }, otto)).status).toBe(403)
  for (const value of [{ home: 'Germany' }, { home: 'XX' }, { countries: [] }, { countries: ['DE', 'DE'] }, { beyond: 'refuse' }, { costly: 'allow' }, { numbers: ['0180 1234567'] }, { lands: ['DE'] }]) expect([value, (await say(value)).status]).toEqual([value, 400])
  expect(await rule()).toMatchObject({ home: null, countries: null })
})

test('only the countries that are named are reached: a person decides about another one, or nothing goes out; a number that is let out of it goes out', async () => {
  expect((await say({ home: 'DE', countries: ['DE', 'AT'] })).status).toBe(200)
  expect(await rule(otto)).toMatchObject({ home: 'DE', usualHome: 'DE', countries: ['AT', 'DE'], beyond: 'ask' })
  for (const to of [MOBILE, VIENNA, '0664 1234567']) {
    const { id, text } = await start('text-at-once', to)
    expect([to, (await isOver(id)).state, sent(text)]).toEqual([to, 'done', 1])
  }
  const far = await start('text-at-once', COMOROS)
  const approval = await asked(far.id)
  expect(approval).toMatchObject({ askedBy: 'phone-check', checks: [{ reason: 'It reaches a telephone in a country that this area has not named: Comoros (KM). A person decides.' }], phones: [{ country: 'KM' }] })
  expect((await answer(approval.id, 'no')).body).toMatchObject({ outcome: 'taken' })
  expect([(await isOver(far.id)).state === 'done', sent(far.text)]).toEqual([false, 0])

  // another country is no question any more: two hundred of them bother nobody, and cost nothing
  expect((await say({ home: 'DE', countries: ['DE', 'AT'], beyond: 'refuse', costly: 'refuse' })).status).toBe(200)
  for (const [to, words] of [[COMOROS, 'in a country that this area has not named: Comoros (KM). It does not go out.'], [PREMIUM, 'that costs more than an ordinary call: Germany (DE). It does not go out.']] as const) {
    const { id, text } = await start('text-at-once', to)
    const is = await isOver(id)
    expect([is.state === 'done', is.error?.code, sent(text)]).toEqual([false, 'phone_not_allowed', 0])
    const { events } = (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?limit=100`)).body
    expect(JSON.stringify(events)).toContain(words)
  }
  // a customer whose number is only saved reaches nobody
  const saved = await start('save-customer', COMOROS)
  expect((await isOver(saved.id)).state).toBe('done')

  expect((await say({ home: 'DE', countries: ['DE', 'AT'], beyond: 'refuse', costly: 'refuse', numbers: ['00269 321 23 45'] })).status).toBe(200)
  const { id, text } = await start('text-at-once', COMOROS)
  expect([(await isOver(id)).state, sent(text), (await rule()).numbers]).toEqual(['done', 1, 1])
})

test('a rule that is changed holds for what somebody has said yes to already', async () => {
  await say({ home: 'DE' })
  const { id, text } = await start('text-asked', VIENNA)
  const approval = await asked(id)
  expect(approval).toMatchObject({ askedBy: 'action:text-asked', checks: [], phones: [{ country: 'AT', kind: 'mobile', isHome: false }] })
  await say({ home: 'DE', countries: ['DE'], beyond: 'refuse' })
  await answer(approval.id, 'yes')
  const is = await isOver(id)
  expect([is.state === 'done', is.error?.code, sent(text)]).toEqual([false, 'phone_not_allowed', 0])
  await say({})
})
