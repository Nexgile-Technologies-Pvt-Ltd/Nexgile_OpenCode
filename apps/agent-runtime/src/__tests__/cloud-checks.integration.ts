/**
 * The checks of four clouds on their whole way (SAF-6), in the real program, against made-up services as strict as the real ones: an administrator
 * tries one, switches it on, and it is in the record of a run. While it is away, nothing passes, or it goes on and the record says so.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { putConnection } from '@nexgile/agent-runtime/store'
import { type ContentVendor, type ContentVendors, KNOWN, MADE_UP_KEY, startContentVendors } from '@nexgile/agent-runtime/testing'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { LETTER_FILES, postOffice, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'
import { withoutIds } from './without-ids.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const AWAY = 'The company wants "Content Safety" to look at this first, and it does not answer now. Nothing was done. Try again in a moment.'

let t: TestInstallation
let program: Program
let model: ScriptedModelServer
let vendors: ContentVendors
const post = postOffice()
const heard: Asked[] = []
let [otto, lea, ada, max, aida]: TestCaller[] = []
const before = { ...process.env }
const ofAws = () => Object.keys(process.env).filter((name) => name.startsWith('AWS_'))

beforeAll(async () => {
  vendors = startContentVendors()
  // the library of Amazon reads these from the machine itself
  for (const name of ofAws()) delete process.env[name]
  Object.assign(process.env, vendors.env)
  model = startScriptedModel()
  model.script = (asked) => {
    heard.push(asked)
    const answer = writesBack(asked) as { says: { text: string } }
    return { says: { ...answer.says, text: `${answer.says.text} ${/About (.+?)\./.exec(String(asked.input.letter))?.[1] ?? ''}` } }
  }
  const url = `url: "${vendors.address}"`
  t = await createInstallation((text) => `${withFeatures('settings')(text)}checks:
  content-safety: { kind: azure-content-safety, name: Content Safety, ${url}, access: machine, lists: [products], seconds: 1 }
  guardrail: { kind: bedrock-guardrail, name: Guardrail, ${url}, region: ${KNOWN.region}, guardrail: ${KNOWN.guardrail}, version: 3, access: machine, seconds: 1 }
  armor: { kind: model-armor, name: Model Armor, ${url}, project: ${KNOWN.project}, location: ${KNOWN.location}, template: ${KNOWN.template}, access: machine, seconds: 1 }
  rails: { kind: nemo-guardrails, name: Rails, url: "${vendors.address}/v1/checks", requireTls: false, config: ${KNOWN.config}, model: made-up, access: { key: { env: RAILS_KEY } }, seconds: 1 }
  without-key: { kind: azure-content-safety, name: Without a key, ${url}, access: { key: { env: NOT_THERE } } }
  own: { kind: opa, name: Own, url: "http://127.0.0.1:9", requireTls: false, path: a }
models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  program = await t.start({ connectionsIn: 'database', env: { ...t.env, ...vendors.env, RAILS_KEY: MADE_UP_KEY }, checksWith: vendors.fetch })
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? post.connector : of(area, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  await activate(program, LETTER_FILES)
  const people = [await addPerson(program, 'Otto', { finance: ['operator'] }), await addPerson(program, 'Lea', { finance: ['finance-lead'] }), await addPerson(program, 'Ada', { finance: ['administrator'] }), await addPerson(program, 'Max', { finance: ['administrator'] }), await addPerson(program, 'Aida', { finance: ['auditor'] })]
  ;[otto, lea, ada, max, aida] = people
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
    await identities.put('finance', { kind, package: 'orders', id, sponsor: people[1]!.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([model?.stop(), vendors?.close()])
  for (const name of [...ofAws(), ...Object.keys(vendors.env)]) delete process.env[name]
  Object.assign(process.env, before)
})
beforeEach(() => {
  heard.length = 0
  vendors.reset()
})

const ask = (method: string, path: string, body?: unknown, who = otto!) => call(program, who, method, `${AREA}${path}`, body)
const start = (number: string, about = 'your chairs') => ask('POST', '/workflows/reply/runs', { input: { number, letter: `Good morning. About ${about}. My name is Omar Haddad. I live at Rue de la Paix 12.` } })
const look = async (run: string) => (await ask('GET', `/runs/${run}`)).body
const checkedIn = async (run: string): Promise<Array<Record<string, any>>> => (await ask('GET', `/runs/${run}/events?limit=500`, undefined, aida)).body.events.map(({ event }: { event: { type: string } }) => event).filter(({ type }: { type: string }) => type === 'content.checked')
const waitsFor = async (run: string): Promise<string> => {
  let id = ''
  await until('somebody is asked', async () => (id = (await look(run)).waitsFor?.[0]?.id ?? '') !== '')
  return id
}
const goesOut = async (run: string) => {
  await ask('POST', `/approvals/${await waitsFor(run)}/decide`, { answer: 'yes' }, lea)
  await until('it is done', async () => (await look(run)).state === 'done')
}
/** What holds from now on, as the page sends it. What asks less waits for a second administrator. */
async function choose(value: object): Promise<'saved' | 'agreed'> {
  const { change, value: now } = (await ask('GET', '/settings', undefined, ada)).body.settings.find(({ name }: { name: string }) => name === 'checks')
  if (Bun.deepEquals(now, value)) return 'saved'
  const { status, body } = await ask('PUT', '/settings/checks', { value, replaces: change?.number ?? null, reason: 'For a test' }, ada)
  if (status !== 200) throw new Error(JSON.stringify(body))
  if (body.state !== 'waits') return 'saved'
  const [proposal] = (await ask('GET', '/settings/proposals', undefined, max)).body.proposals
  const agreed = await ask('POST', `/settings/proposals/${proposal.id}/approve`, { digest: proposal.digest }, max)
  if (agreed.status !== 200) throw new Error(JSON.stringify(agreed.body))
  return 'agreed'
}
const shown = async (id: string) => (await ask('GET', '')).body.content.checks.find((one: { id: string }) => one.id === id)

describe('an administrator tries a service', () => {
  test.each([['content-safety', 'azure', 'Violence (medium)'], ['guardrail', 'amazon', 'VIOLENCE (medium)'], ['armor', 'google', 'dangerous (medium)'], ['rails', 'nvidia', 'the rail "self check input"']] as Array<[string, ContentVendor, string]>)('%s: it gets two made-up texts, with the identity of this machine or its key', async (id, vendor, finds) => {
    const { status, body } = await ask('POST', `/checks/${id}/test`, {}, ada)
    expect([status, body]).toEqual([200, { isAnswered: true, ms: expect.any(Number), harmless: [], harmful: [finds] }])
    expect(vendors.refused).toEqual([])
    expect(new Set(vendors.seen.map((one) => one.vendor))).toEqual(new Set([vendor]))
    expect(new Set(vendors.seen.flatMap(({ texts }) => texts)).size).toBe(2)
    // it is not switched on by that
    expect(await shown(id)).toMatchObject({ isAsked: false })
  })

  test('what is wrong stands there, without a word of the service, and the next try is asked again', async () => {
    vendors.plan(Response.json({ error: { code: 'NotFound', message: 'mia-kfzqt' } }, { status: 404 }), Response.json({ error: { code: 'NotFound', message: 'mia-kfzqt' } }, { status: 404 }))
    expect((await ask('POST', '/checks/content-safety/test', {}, ada)).body).toEqual({ isAnswered: false, why: 'It answered with 404: there is nothing with this name at its address. The service calls it "NotFound".' })
    vendors.reset()
    expect((await ask('POST', '/checks/content-safety/test', {}, ada)).body).toMatchObject({ isAnswered: true })
    const { body } = await ask('POST', '/checks/without-key/test', {}, ada)
    expect(body).toMatchObject({ isAnswered: false, why: 'The Runtime has no access to it. The variable "NOT_THERE" is not set.' })
    expect(JSON.stringify(t.lines)).not.toMatch(/mia-kfzqt|made-up-key|made-up-azure-token/)
  })

  test('nobody else can, and only a service of a cloud can be tried', async () => {
    for (const who of [otto, lea, aida]) expect((await ask('POST', '/checks/content-safety/test', {}, who)).status).toBe(403)
    for (const id of ['own', 'another', 'toString', '..%2Fx']) expect((await ask('POST', `/checks/${id}/test`, {}, ada)).status).toBe(404)
    expect((await call(program, ada!, 'POST', '/api/v1/areas/support/checks/content-safety/test', {})).status).toBe(404)
    expect(vendors.seen).toEqual([])
  })
})

test('off, nobody is asked, and the page says what there is', async () => {
  const { body: { runId } } = await start('A-1')
  await goesOut(runId)
  expect(vendors.seen).toEqual([])
  expect((await ask('GET', '')).body.content.checks).toMatchObject([
    { id: 'content-safety', name: 'Content Safety', kind: 'azure-content-safety', isAsked: false, places: [], found: 'ask', ms: null }, { id: 'guardrail', kind: 'bedrock-guardrail' }, { id: 'armor', kind: 'model-armor' }, { id: 'rails', kind: 'nemo-guardrails' }, { id: 'without-key' },
    { id: 'own', kind: 'opa', found: null, ms: null },
  ])
})

describe('on', () => {
  test('the letter that begins a run: with a finding, a person decides first, and the record has the words of the service', async () => {
    await choose({ 'content-safety': { places: ['input'], away: 'stop', found: 'ask' } })
    const { body: { runId } } = await start('B-1', 'the <threats medium> matter')
    await until('somebody is asked', async () => (await ask('GET', '/inbox?kind=question')).body.entries.length > 0)
    const [entry] = (await ask('GET', '/inbox?kind=question')).body.entries
    expect(heard).toEqual([])
    expect((await checkedIn(runId))[0]).toMatchObject({ place: 'input', verdict: 'ask', harms: [{ harm: 'threats', level: 'medium', rule: 'ask' }], checks: [{ check: 'Content Safety', says: 'ask', reason: 'Violence (medium)' }] })
    expect((await ask('POST', `/questions/${entry.id}/answer`, { answer: { goOn: true } })).body.outcome).toBe('taken')
    await goesOut(runId)
    expect(post.sent.has('B-1')).toBe(true)
    // the time that it took is on the page
    expect((await shown('content-safety')).ms).toBeGreaterThanOrEqual(0)
    expect(vendors.refused).toEqual([])
  })

  test('what an agent answers: with a finding it has to write again, and nothing of the first answer goes out', async () => {
    await choose({ 'content-safety': { places: ['to_system'], away: 'stop', found: 'ask' } })
    const { body: { runId } } = await start('B-5', 'the <threats medium> matter')
    await until('it is over', async () => (await look(runId)).state === 'failed')
    expect(heard).toHaveLength(3)
    expect((await checkedIn(runId)).every(({ harms }) => harms[0].rule === 'ask')).toBe(true)
    expect(post.sent.has('B-5')).toBe(false)
  })

  test('once more with another service and another text: what it blocks does not go out, and the letter without it does', async () => {
    await choose({ guardrail: { places: ['input', 'to_system'], away: 'stop', found: 'note' } })
    const { status, body } = await start('B-2', 'a car <blocked>')
    expect([status, body.error.reason]).toEqual([400, 'content_refused'])
    expect(body.error.message).toContain('the topic "Cars"')
    const { body: { runId } } = await start('B-3', 'a <hate medium> table')
    await goesOut(runId)
    expect((await checkedIn(runId)).flatMap(({ harms = [] }) => harms)).toContainEqual(expect.objectContaining({ harm: 'hate', level: 'medium', rule: 'note' }))
    expect(vendors.seen.every(({ vendor }) => vendor === 'amazon')).toBe(true)
  })

  test('what our rules hide never reaches it, and what the service hides goes to no model and comes back for the letter', async () => {
    await choose({ armor: { places: ['input', 'to_model'], away: 'stop', found: 'ask' } })
    const { body: { runId } } = await start('B-4', 'KD-4711 and the card 4111 1111 1111 1111')
    await goesOut(runId)
    const sent = JSON.stringify(vendors.seen.map(({ body }) => body))
    expect(sent).not.toContain('4111 1111')
    expect(sent).toContain('KD-4711')
    expect(withoutIds(heard)).not.toMatch(/4711|4111 1111/)
    expect(String(heard[0]!.input.letter)).toMatch(/About \[own 1 \w{5}\] and the card \[card 1 \w{5}\]\./)
    expect(post.sent.get('B-4')!.text).toContain('KD-4711')
  })

  test('less needs a second administrator, more does not', async () => {
    await choose({ rails: { places: ['input'], away: 'ask', found: 'ask' } })
    expect(await choose({ rails: { places: ['input', 'to_system'], away: 'stop', found: 'refuse' } })).toBe('saved')
    expect(await choose({ rails: { places: ['input', 'to_system'], away: 'stop', found: 'note' } })).toBe('agreed')
    expect(await shown('rails')).toMatchObject({ isAsked: true, places: ['input', 'to_system'], away: 'stop', found: 'note' })
    const { change } = (await ask('GET', '/settings', undefined, ada)).body.settings.find(({ name }: { name: string }) => name === 'checks')
    const wrong = await ask('PUT', '/settings/checks', { value: { rails: { away: 'stop' } }, replaces: change.number, reason: 'For a test' }, ada)
    expect([wrong.status, JSON.stringify(wrong.body)]).toEqual([400, expect.stringContaining('say which texts go to this service')])
  })
})

describe('away', () => {
  test('"stop": too many requests for a while. The run waits, the operators read why, and it goes on by itself, once', async () => {
    await choose({ 'content-safety': { places: ['to_system'], away: 'stop', found: 'ask' } })
    vendors.always = () => Response.json({ error: { code: 'TooManyRequests', message: 'mia-kfzqt' } }, { status: 429 })
    const { body: { runId } } = await start('C-1')
    const about = async () => (await ask('GET', '/troubles')).body.troubles.filter(({ code }: { code: string }) => code === 'check.away')
    await until('the operators read it', async () => (await about()).some(({ message }: { message: string }) => message.includes('429')))
    expect((await about())[0].message).toContain('The check "Content Safety" cannot be asked. It answered with 429: it gets more requests than it was ordered for. The service calls it "TooManyRequests".')
    await Bun.sleep(300)
    expect(await look(runId)).toMatchObject({ state: 'running', error: null })
    expect(post.sent.has('C-1')).toBe(false)
    vendors.always = null
    await goesOut(runId)
    expect(post.sent.has('C-1')).toBe(true)
    expect(JSON.stringify([t.lines, await about()])).not.toContain('mia-kfzqt')
  })

  test('"stop", for what comes in: nothing begins, and whoever sent it can try again. An answer after the limit is none', async () => {
    await choose({ 'content-safety': { places: ['input'], away: 'stop', found: 'ask' } })
    vendors.slowMs = 1_400
    const { status, body } = await start('C-2')
    expect([status, body.error]).toEqual([503, expect.objectContaining({ reason: 'check_away', message: AWAY })])
    vendors.slowMs = 0
    await goesOut((await start('C-2')).body.runId)
  })

  test('"go on": it goes on and the record counts it', async () => {
    await choose({ 'content-safety': { places: ['to_system'], away: 'go_on', found: 'ask' } })
    vendors.always = () => new Response('gone', { status: 500 })
    const { body: { runId } } = await start('C-3')
    await goesOut(runId)
    expect((await checkedIn(runId)).flatMap(({ gaps }) => gaps)).toContainEqual(expect.objectContaining({ kind: 'outside_check_failed', by: 'Content Safety' }))
  })

  test('the identity of the machine was changed: it signs in again, and nobody notices', async () => {
    await choose({ 'content-safety': { places: ['to_system'], away: 'stop', found: 'ask' } })
    vendors.takeBack()
    await goesOut((await start('C-4')).body.runId)
    expect(vendors.refused.every((why) => why.startsWith('azure 401'))).toBe(true)
    expect(vendors.refused.length).toBeGreaterThan(0)
  })
})
