/**
 * An agent is tried in an area for tests, and what it sends would reach a real customer (#2215, docs/agents/only-a-test.md), through a whole program: a person
 * is asked, an administrator names who knows that it is a test, and an area for real work stays as it is.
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
const [ANNA, BEN, MOBILE] = ['anna@lampworld.com', 'ben@agency.com', '+49 170 1234567']
const WHY = (at: string) => `This is an area for tests, and somebody outside of the company would get this for real: “${at}”. A person decides.`
let world: AccountsWorld
let sms: StockService
/** An administrator, and an operator who starts the runs. */
let [olivia, otto] = [] as unknown as [TestBrowser, TestBrowser]

beforeAll(async () => {
  sms = openStock()
  world = await AccountsWorld.open(() => courierLine(sms.url), { STOCK_KEY: STOCK_SECRET }, undefined, 'forTests: true\n    features: [flows, settings, connections]')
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

const setting = async () => (await world.ask(olivia, 'GET', `${AREA}/settings`)).body.settings.find(({ name }: any) => name === 'testsReach')
const say = async (value: object, who = olivia) => world.ask(who, 'PUT', `${AREA}/settings/testsReach`, { value, replaces: (await setting()).change?.number ?? null, reason: 'They know that it is a test' })
let count = 0
async function start(to: string, workflow: (typeof COURIERS)[number] = 'text-at-once'): Promise<{ id: string; text: string }> {
  const text = `Your lamps are here (${++count}).`
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { name: `case ${count}`, to, text } })
  expect([status, body.error]).toEqual([201, undefined])
  return { id: body.runId, text }
}
async function isOver(id: string): Promise<any> {
  let is: any
  await until('the run is over', async () => ['done', 'failed', 'needs_person'].includes((is = (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body).state), 20_000)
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

test('whoever is outside of the company would get it for real: a person reads that, on the page and on a card in their language, and decides', async () => {
  const { id, text } = await start(ANNA)
  const approval = await asked(id)
  expect(approval).toMatchObject({ askedBy: 'test-check', checks: [{ name: 'a test for real people', reason: WHY('to') }] })
  const { id: personId } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const onCard = async (language: 'en' | 'de') => {
    const there = { approvals: 'all', alsoForGood: true, questions: true, tellsWhatWaits: true } as const
    const card = await asksIn(() => world.program.runtime, () => there).look({ areaId: 'finance', channel: 'chat', personId, about: 'approval', id: approval.id, language, onlyName: false }, { looksAgain: false })
    return card.kind === 'open' ? JSON.stringify(card.card) : card.kind
  }
  expect(await onCard('en')).toContain(`This comes from an area for tests, but after a yes it goes out for real, to: ${ANNA}.`)
  expect(await onCard('de')).toContain(`Das kommt aus einem Testbereich, aber nach einem Ja geht es wirklich hinaus, an: ${ANNA}.`)
  expect(sent(text)).toBe(0)
  expect((await answer(approval.id, 'yes')).body).toMatchObject({ outcome: 'taken' })
  expect([(await isOver(id)).state, sent(text)]).toEqual(['done', 1])

  const other = await start(MOBILE)
  expect((await answer((await asked(other.id)).id, 'no')).body).toMatchObject({ outcome: 'taken' })
  expect([(await isOver(other.id)).state === 'done', sent(other.text)]).toEqual([false, 0])
})

test('a colleague gets it at once, a made-up address too, and what is only written down asks nobody', async () => {
  for (const [to, workflow] of [['mia@acme.test', 'text-at-once'], ['anna@example.com', 'text-at-once'], [ANNA, 'save-customer']] as const) {
    const { id } = await start(to, workflow)
    expect([to, (await isOver(id)).state]).toEqual([to, 'done'])
  }
})

test('an administrator names who knows that it is a test, and the change says why', async () => {
  expect(await setting()).toMatchObject({ value: { people: [], connections: [] } })
  expect((await say({ people: ['agency.com'], connections: [] }, otto)).status).toBe(403)
  for (const value of [{ people: ['0170 1234567'], connections: [] }, { people: ['agency.com', 'Agency.com'], connections: [] }, { people: [], connections: ['Not a name'] }, { everybody: true }]) expect([value, (await say(value)).status]).toEqual([value, 400])
  expect((await say({ people: ['agency.com', MOBILE], connections: [] })).status).toBe(200)
  for (const to of [BEN, '0170 1234567']) {
    const { id, text } = await start(to)
    expect([to, (await isOver(id)).state, sent(text)]).toEqual([to, 'done', 1])
  }
  const anna = await start(ANNA)
  expect((await answer((await asked(anna.id)).id, 'no')).status).toBe(200)
  expect((await setting()).change).toMatchObject({ reason: 'They know that it is a test' })
})

test('a system through which nobody gets anything for real asks nobody', async () => {
  expect((await say({ people: [], connections: ['sms'] })).status).toBe(200)
  const { id, text } = await start(ANNA)
  expect([(await isOver(id)).state, sent(text)]).toEqual(['done', 1])
  expect((await say({ people: [], connections: [] })).status).toBe(200)
  expect(await asked((await start(ANNA)).id)).toMatchObject({ askedBy: 'test-check' })
})
