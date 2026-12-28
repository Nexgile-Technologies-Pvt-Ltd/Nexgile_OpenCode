/**
 * What the pages for employees ask the Runtime (CHT-4), over HTTP: how the area looks there, the agents with their questions, and their own
 * conversations by a word. The search itself is tested in packages/agent-runtime/src/conversations, the cases in open-starts.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let mia: Talker
let tom: Talker
let ada: Talker
/** She works in the other area only, where the switch is off. */
let greta: Talker

beforeAll(async () => {
  world.script = () => 'The rule stands in the marzipan manual.'
  t = await createInstallation((text) => world.settings(text).replace('features: [chat]', 'features: [chat, settings]').replace('features: [chat]', 'features: []').replace('  finance:\n', '  finance:\n    conversations: { textsFor: [auditor] }\n    work: { name: Acme agents, colour: "#123ABC", about: The IT team runs this. }\n'))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program, { change: { 'agents/refunds.yaml': ['amount: "0.20"', 'amount: "1.00"'] } })
  const talker = async (name: string, roles: Record<string, string[]>, area = 'finance') => new Talker(() => program, await addPerson(program, name, roles), area)
  mia = await talker('Mia', { finance: ['employee'] })
  tom = await talker('Tom', { finance: ['employee'] })
  ada = await talker('Ada', { finance: ['administrator'] })
  greta = await talker('Greta', { sales: ['employee'] }, 'sales')
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

describe('how the area looks', () => {
  const NOTHING = { name: null, colour: null, sign: null, about: null, contact: null, textsFor: [] }
  const FILE = { ...NOTHING, name: 'Acme agents', colour: '#123abc', about: { any: 'The IT team runs this.' }, textsFor: ['auditor'] }

  test('is what the settings file says, or what a page of the Console said last', async () => {
    expect((await mia.ask('GET', '/work')).body).toEqual(FILE)
    const value = { name: 'Acme Helfer', sign: 'AH', about: { de: 'Die IT betreibt das.', any: 'IT runs this.' }, contact: 'it-help@acme.test' }
    const saved = await ada.ask('PUT', '/settings/work', { value, replaces: null, reason: 'A new name' })
    expect([saved.status, saved.body]).toEqual([200, expect.objectContaining({ state: 'changed' })])
    expect((await mia.ask('GET', '/work')).body).toEqual({ ...FILE, ...value, colour: null })
    // whoever has another role changes nothing, and what is wrong is said with its field
    expect((await mia.ask('PUT', '/settings/work', { value: {}, replaces: null, reason: 'Mine' })).status).toBe(403)
    const wrong = await ada.ask('PUT', '/settings/work', { value: { sign: 'https://elsewhere.test/pixel.png' }, replaces: saved.body.number, reason: 'A picture' })
    expect([wrong.status, JSON.stringify(wrong.body)]).toEqual([400, expect.stringContaining('has more than two letters')])
    expect(JSON.stringify(wrong.body)).not.toContain('elsewhere.test')
    // nothing of it: the pages have the name of the area and their own words
    expect((await ada.ask('PUT', '/settings/work', { value: {}, replaces: saved.body.number, reason: 'As at first' })).status).toBe(200)
    expect((await mia.ask('GET', '/work')).body).toEqual({ ...NOTHING, textsFor: ['auditor'] })
  })

  test('is for people with a role there: nobody else hears that the area exists, and a key has no use for it', async () => {
    const other = await call(program, greta.who, 'GET', '/api/v1/areas/finance/work')
    const none = await call(program, greta.who, 'GET', '/api/v1/areas/nowhere/work')
    expect([other.status, other.body.error.message]).toEqual([404, none.body.error.message])
    expect((await call(program, NOBODY, 'GET', '/api/v1/areas/finance/work')).status).toBe(401)
    expect((await call(program, await addKey(program, 'finance', 'operator'), 'GET', '/api/v1/areas/finance/work')).status).toBe(403)
  })
})

test('an agent says with which questions people can begin, and for how long its conversations stay', async () => {
  const { body } = await mia.ask('GET', '/chat-agents')
  expect(body.agents).toEqual([{ package: 'helpdesk', agent: 'refunds', title: expect.any(String), description: expect.any(String), examples: expect.any(Array), keepMs: expect.any(Number) }])
  expect(body.agents[0].examples).toHaveLength(3)
  // the role of an administrator opens none of them
  expect((await ada.ask('GET', '/chat-agents')).body).toEqual({ agents: [], files: null })
})

describe('a word in the conversations', () => {
  test('finds those of the caller alone, with the words around it', async () => {
    const chairs = await mia.begin('The four chairs never came')
    await mia.answer(chairs)
    await tom.answer(await tom.begin('My chairs came'))
    const found = async (who: Talker, query: string) => (await who.ask('GET', `/conversations?${query}`)).body
    expect(await found(mia, 'search=CHAIRS')).toEqual({ conversations: [expect.objectContaining({ id: chairs.conversation, title: 'The four chairs never came', excerpt: null })], next: null })
    expect((await found(mia, 'search=marzipan+chairs')).conversations).toEqual([expect.objectContaining({ id: chairs.conversation, excerpt: 'The rule stands in the marzipan manual.' })])
    expect(await found(mia, 'search=pineapple')).toEqual({ conversations: [], next: null })
    expect((await found(tom, 'search=never')).conversations).toEqual([])
    // without a word nobody asked for one
    expect((await found(mia, 'limit=1')).conversations[0]).not.toHaveProperty('excerpt')
    for (const wrong of ['search=', 'search=%20%20', `search=${'x'.repeat(501)}`, 'search=a%00b', 'search=a&limit=0']) expect([wrong, (await mia.ask('GET', `/conversations?${wrong}`)).status]).toEqual([wrong, 400])
    // it stands in no address of the log
    expect(JSON.stringify(t.lines)).not.toContain('marzipan')
  })

  test('says nothing about an area to whoever has nothing there', async () => {
    const [there, nowhere] = await Promise.all(['finance', 'nowhere'].map((area) => call(program, greta.who, 'GET', `/api/v1/areas/${area}/conversations?search=chairs`)))
    expect([there!.status, there!.body.error.message]).toEqual([404, nowhere!.body.error.message])
  })
})

test('where the switch is off, none of it is there', async () => {
  for (const path of ['/work', '/chat-agents', '/conversations?search=a']) {
    const { status, body } = await greta.ask('GET', path)
    expect([path, status, body.error.code]).toEqual([path, 404, 'not_found'])
  }
})
