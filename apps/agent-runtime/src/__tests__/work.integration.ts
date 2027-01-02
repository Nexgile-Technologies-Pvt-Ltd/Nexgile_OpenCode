/**
 * What the pages for employees ask the Runtime (CHT-4), over HTTP: how the area looks there, the agents with their questions, and their own
 * conversations by a word. The search itself is tested in packages/agent-runtime/src/conversations, the cases in open-starts.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY } from './callers.ts'
import { type Heard, helpdeskIn, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { ALL_ON } from './all-parts.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let mia: Talker
let tom: Talker
let ada: Talker
let olga: Talker
/** She works in the other area only, where the switch is off. */
let greta: Talker

beforeAll(async () => {
  world.script = () => 'The rule stands in the marzipan manual.'
  t = await createInstallation((text) => world.settings(text).replace('features: [chat]', 'features: [chat, quality, settings]').replace('features: [chat]', 'features: []').replace('  finance:\n', '  finance:\n    conversations: { textsFor: [auditor] }\n    work: { name: Acme agents, colour: "#123ABC", about: The IT team runs this. }\n'))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program, { change: { 'agents/refunds.yaml': ['amount: "0.20"', 'amount: "1.00"'] } })
  const talker = async (name: string, roles: Record<string, string[]>, area = 'finance') => new Talker(() => program, await addPerson(program, name, roles), area)
  mia = await talker('Mia', { finance: ['employee'] })
  tom = await talker('Tom', { finance: ['employee'] })
  ada = await talker('Ada', { finance: ['administrator'] })
  olga = await talker('Olga', { finance: ['operator'] })
  greta = await talker('Greta', { sales: ['employee'] }, 'sales')
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

describe('how the area looks', () => {
  const NOTHING = { name: null, colour: null, sign: null, about: null, contact: null, textsFor: [], alsoAt: null }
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
  expect(body.agents).toEqual([{ package: 'helpdesk', agent: 'refunds', title: expect.any(String), description: expect.any(String), examples: expect.any(Array), keepMs: expect.any(Number), stopped: null }])
  expect(body.agents[0].examples).toHaveLength(3)
  // the role of an administrator opens none of them
  expect((await ada.ask('GET', '/chat-agents')).body).toEqual({ agents: [], files: ALL_ON ? { most: 26_214_400, ofArea: 52_428_800, together: null, lookedBy: null, links: [] } : null })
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
    // a list that ends with its page says so, and does not lead to an empty one
    const all = (await found(mia, 'limit=100')).conversations.length
    for (const query of ['', '&search=chairs']) expect([query, (await found(mia, `limit=${query ? 1 : all}${query}`)).next]).toEqual([query, null])
    await mia.answer(await mia.begin('Two more chairs'))
    expect((await found(mia, 'limit=1&search=chairs')).next).toBeString()
    expect((await found(mia, `limit=${all}`)).next).toBeString()
    for (const wrong of ['search=', 'search=%20%20', `search=${'x'.repeat(501)}`, 'search=a%00b', 'search=a&limit=0']) expect([wrong, (await mia.ask('GET', `/conversations?${wrong}`)).status]).toEqual([wrong, 400])
    // it stands in no address of the log
    expect(JSON.stringify(t.lines)).not.toContain('marzipan')
  })

  test('says nothing about an area to whoever has nothing there', async () => {
    const [there, nowhere] = await Promise.all(['finance', 'nowhere'].map((area) => call(program, greta.who, 'GET', `/api/v1/areas/${area}/conversations?search=chairs`)))
    expect([there!.status, there!.body.error.message]).toEqual([404, nowhere!.body.error.message])
  })
})

describe('what an answer rests on', () => {
  const partsOf = (answer: any, kind: string): any[] => answer.parts.filter((part: { kind: string }) => part.kind === kind)

  test('is there for the person: the place in the document, and the words that the agent has read', async () => {
    world.script = ({ answers }: Heard): Says => (answers.length === 0 ? { tool: 'find-rules', input: { question: 'How long can a lamp be returned?' } } : 'Within 30 days [source 1].')
    const took = await mia.begin('May the lamp come back?')
    const answer = await mia.answer(took)
    const [{ number, document: read }] = partsOf(answer, 'source')
    expect([number, read.page, read.places[0]]).toEqual([1, 'documents/returns', 'Returns and refunds > How long'])
    const [tool] = partsOf(answer, 'tool')
    const { body } = await mia.ask('GET', `/conversations/${took.conversation}/tools/${tool.id}`)
    const document = body.documents.find(({ address }: { address: string }) => address === read.address)
    expect(document.isUsed).toBe(true)
    // the page opens where the agent has read, and that is one of the places of the document
    expect(document.texts.map(({ place }: { place: string }) => place)).toEqual(expect.arrayContaining(read.places))
    expect(document.texts.map(({ text }: { text: string }) => text).join(' ')).toContain('30 days')
    // nobody else finds it, whatever they look after
    for (const who of [tom, ada, olga]) expect((await who.ask('GET', `/conversations/${took.conversation}/tools/${tool.id}`)).status).toBe(404)
  })

  test('a thumb of the person stands at the answer to which it belongs, and goes when they take it back', async () => {
    world.script = () => 'Good morning.'
    const took = await mia.begin('Hello')
    await mia.answer(took)
    const next = await mia.send(took, 'And hello again')
    await mia.answer(next)
    const marks = async () => (await mia.ask('GET', `/conversations/${took.conversation}/messages`)).body.messages.filter(({ role }: { role: string }) => role === 'agent').map(({ mark }: { mark: string | null }) => mark)
    expect(await marks()).toEqual([null, null])
    await until('the run is over', async () => (await mia.ask('GET', `/runs/${next.run}/quality`)).body.mayMark)
    expect((await mia.ask('PUT', `/runs/${next.run}/mark`, { good: false, why: 'It says nothing' })).status).toBe(204)
    expect(await marks()).toEqual([null, 'bad'])
    expect((await mia.ask('PUT', `/runs/${next.run}/mark`, { good: true })).status).toBe(204)
    expect(await marks()).toEqual([null, 'good'])
    expect((await mia.ask('DELETE', `/runs/${next.run}/mark`)).status).toBe(204)
    expect(await marks()).toEqual([null, null])
  })

  test('its case leads its person to the conversation, and nobody else, because it is not there for them', async () => {
    world.invoices.set('INV-case', { invoiceId: 'INV-case', customerId: 'C-1', amount: '15.00', status: 'paid' })
    world.script = ({ answers }: Heard): Says => (answers.length === 0 ? { tool: 'book-refund', input: { invoiceId: 'INV-case', amount: '15.00' } } : 'It is booked.')
    const took = await mia.begin('Please pay 15 back')
    await mia.answer(took, ['waits'])
    expect((await mia.ask('GET', `/runs/${took.run}`)).body).toMatchObject({ conversation: took.conversation })
    const seen = await olga.ask('GET', `/runs/${took.run}`)
    expect([seen.status, seen.body.conversation]).toEqual([200, null])
    expect((await tom.ask('GET', `/runs/${took.run}`)).status).toBe(404)
    // what waits for them says that it is about a conversation, which has no name that a person has given
    const { body } = await mia.ask('GET', '/inbox')
    expect(body.entries.filter(({ run }: { run: string }) => run === took.run)).toMatchObject([{ kind: 'approval', isTalk: true }])
  })
})

test('where the switch is off, none of it is there', async () => {
  for (const path of ['/work', '/chat-agents', '/conversations?search=a']) {
    const { status, body } = await greta.ask('GET', path)
    expect([path, status, body.error.code]).toEqual([path, 404, 'not_found'])
  }
})
