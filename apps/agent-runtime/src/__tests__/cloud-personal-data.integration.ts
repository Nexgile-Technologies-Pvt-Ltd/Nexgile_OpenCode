/**
 * Azure AI Language on its whole way (GRD-7), in the real program, against a made-up service as strict as its documents: an administrator looks at what it
 * finds beside our own check, switches it on, and what it finds alone is hidden in a run, from the model and in the record. The organisation can forbid it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { putConnection } from '@nexgile/agent-runtime/store'
import { type ContentVendors, startContentVendors } from '@nexgile/agent-runtime/testing'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { LETTER_FILES, postOffice, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
/** Our own check does not take it for one, because its last digit is wrong. The service does. */
const NUMBER = '111 222 333'

let t: TestInstallation
let program: Program
let model: ScriptedModelServer
let vendors: ContentVendors
const post = postOffice()
const heard: Asked[] = []
let [otto, lea, ada, max, aida]: TestCaller[] = []

beforeAll(async () => {
  vendors = startContentVendors()
  model = startScriptedModel()
  model.script = (asked) => {
    heard.push(asked)
    const answer = writesBack(asked) as { says: { text: string } }
    return { says: { ...answer.says, text: `${answer.says.text} ${/About (.+?)\. My/.exec(String(asked.input.letter))?.[1] ?? ''}` } }
  }
  const url = `url: "${vendors.address}"`
  t = await createInstallation((text) => `${withFeatures('settings', 'organization_rules')(text)}checks:
  personal: { kind: azure-ai-language, name: Azure AI Language, ${url}, region: West Europe, access: machine, seconds: 2 }
  second: { kind: azure-ai-language, name: The other one, ${url}, access: machine, categories: [Person], seconds: 2 }
  safety: { kind: azure-content-safety, name: Content Safety, ${url}, access: machine }
  own: { kind: opa, name: Own, url: "http://127.0.0.1:9", requireTls: false, path: a }
models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  program = await t.start({ connectionsIn: 'database', env: { ...t.env, ...vendors.env }, checksWith: vendors.fetch })
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? post.connector : of(area, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  await activate(program, LETTER_FILES)
  const people = [
    await addPerson(program, 'Otto', { finance: ['operator'] }), await addPerson(program, 'Lea', { finance: ['finance-lead'] }),
    await addPerson(program, 'Ada', Object.fromEntries(program.runtime.settings.areas.map(({ id }) => [id, ['administrator']]))), await addPerson(program, 'Max', { finance: ['administrator'] }), await addPerson(program, 'Aida', { finance: ['auditor'] }),
  ]
  ;[otto, lea, ada, max, aida] = people
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
    await identities.put('finance', { kind, package: 'orders', id, sponsor: people[1]!.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([model?.stop(), vendors?.close()])
})
beforeEach(() => {
  heard.length = 0
  vendors.reset()
})

const ask = (method: string, path: string, body?: unknown, who = otto!) => call(program, who, method, `${AREA}${path}`, body)
const start = (number: string, about: string) => ask('POST', '/workflows/reply/runs', { input: { number, letter: `Good morning. About ${about}. My name is Omar Haddad. I live at Rue de la Paix 12.` } })
const look = async (run: string) => (await ask('GET', `/runs/${run}`)).body
const checkedIn = async (run: string): Promise<Array<Record<string, any>>> =>
  (await ask('GET', `/runs/${run}/events?limit=500`, undefined, aida)).body.events.map(({ event }: { event: { type: string } }) => event).filter(({ type }: { type: string }) => type === 'content.checked')
const goesOut = async (run: string) => {
  let id = ''
  await until('somebody is asked', async () => (id = (await look(run)).waitsFor?.[0]?.id ?? '') !== '')
  await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)
  await until('it is done', async () => (await look(run)).state === 'done')
}
const settingNow = async (name: string) => (await ask('GET', '/settings', undefined, ada)).body.settings.find((one: { name: string }) => one.name === name)
/** As the page sends it: with a reason, and with a second administrator where less is asked than before. */
async function choose(name: string, value: object) {
  const { change, value: now } = await settingNow(name)
  if (Bun.deepEquals(now, value)) return { status: 200, body: null }
  const saved = await ask('PUT', `/settings/${name}`, { value, replaces: change?.number ?? null, reason: 'Our lawyers have agreed.' }, ada)
  if (saved.body.state === 'waits') {
    const [proposal] = (await ask('GET', '/settings/proposals', undefined, max)).body.proposals
    expect((await ask('POST', `/settings/proposals/${proposal.id}/approve`, { digest: proposal.digest }, max)).status).toBe(200)
  }
  return saved
}
const shown = async (id: string) => (await ask('GET', '')).body.content.checks.find((one: { id: string }) => one.id === id)
const hides = (places: string[], more: object = {}) => ({ personal: { places, away: 'stop', found: 'ask', ...more } })
let version = 0
const organization = async (rules: OrganizationRules) => {
  const file = await rulesFile(RELEASE_KEY.signer, ++version, rules)
  const answer = await call(program, ada!, 'POST', `${AREA}/organization-rules/versions`, new Blob([file as never], { type: 'application/json' }))
  if (answer.status !== 200 && answer.status !== 201) throw new Error(JSON.stringify(answer.body))
  return answer.body
}

describe('before the area relies on it', () => {
  test('what it finds beside our own check, in both languages, with the rule of the area; nothing is switched on by that', async () => {
    for (const language of ['en', 'de']) {
      const { status, body } = await ask('POST', '/checks/personal/compare', { language }, ada)
      expect([status, body.isAnswered]).toEqual([200, true])
      expect(body.compared).toMatchObject({ name: 'Azure AI Language', service: 'azure-ai-language', region: 'West Europe', hasNoKey: true })
      expect(body.compared.rows.find(({ kind }: { kind: string }) => kind === 'iban')).toMatchObject({ ours: 1, theirs: { sure: 1, counts: true }, then: 'hide' })
      expect(body.compared.rows.find(({ kind }: { kind: string }) => kind === 'name')).toMatchObject({ theirs: { sure: 0.97, counts: true } })
    }
    expect(vendors.refused).toEqual([])
    expect(await shown('personal')).toMatchObject({ kind: 'azure-ai-language', isAsked: false, isForbidden: false, found: 'ask' })
  })

  test('it says when it cannot, only an administrator can, and only of a service that finds personal data', async () => {
    vendors.always = () => new Response('mia-kfzqt', { status: 429 })
    const { body } = await ask('POST', '/checks/personal/compare', { language: 'en' }, ada)
    expect(body).toEqual({ isAnswered: false, name: 'Azure AI Language', service: 'azure-ai-language', why: 'It answered with 429: it gets more requests than it was ordered for.' })
    for (const who of [otto, lea, aida]) expect((await ask('POST', '/checks/personal/compare', { language: 'en' }, who)).status).toBe(403)
    for (const id of ['safety', 'own', 'another', 'toString']) expect((await ask('POST', `/checks/${id}/compare`, { language: 'en' }, ada)).status).toBe(404)
    for (const wrong of [{}, { language: 'fr' }, { language: 'en', text: 'Mia' }]) expect((await ask('POST', '/checks/personal/compare', wrong, ada)).status).toBe(400)
    expect(JSON.stringify(t.lines)).not.toMatch(/mia-kfzqt|made-up-azure-token/)
  })
})

describe('on', () => {
  test('what it alone finds goes to no model and stands in no record, and comes back in the letter', async () => {
    await choose('content', { places: { input: { tax_id: 'hide', name: 'hide' }, to_model: { tax_id: 'hide', name: 'hide' } } })
    // without it, our own check lets the number through
    const { body: { runId: before } } = await start('P-1', `my TFN ${NUMBER}`)
    await goesOut(before)
    expect(JSON.stringify(heard)).toContain(NUMBER)
    heard.length = 0
    expect((await choose('checks', hides(['input', 'to_model']))).status).toBe(200)
    const { body: { runId } } = await start('P-2', `my TFN ${NUMBER} and Vienna`)
    await goesOut(runId)
    expect(JSON.stringify(heard)).not.toContain(NUMBER)
    expect(String(heard[0]!.input.letter)).toMatch(/my TFN \[taxid 1 \w{5}\] and Vienna\./)
    expect(post.sent.get('P-2')!.text).toContain(`my TFN ${NUMBER} and Vienna`)
    // the town is let through in this area, so the find of the service is none
    const events = await checkedIn(runId)
    expect(events.flatMap(({ found }) => found).map(({ kind }: { kind: string }) => kind)).toContain('tax_id')
    expect(events.flatMap(({ found }) => found).map(({ kind }: { kind: string }) => kind)).not.toContain('town')
    expect(JSON.stringify([events, t.lines])).not.toContain(NUMBER)
    // what our own check has hidden before does not leave the network
    expect(vendors.seen.length).toBeGreaterThan(0)
    expect(JSON.stringify(vendors.seen.map(({ body }) => body))).not.toContain('Omar Haddad')
    expect(vendors.refused).toEqual([])
  })

  test('what it alone finds does not stand in the name of a case either, which every list shows', async () => {
    await choose('content', { places: { input: { tax_id: 'hide', name: 'hide' } } })
    expect((await choose('checks', hides(['input']))).status).toBe(200)
    const refusedStart = await start(`TFN ${NUMBER}`, 'the lamp')
    expect(refusedStart.status).toBe(400)
    expect(refusedStart.body.error.reason).toBe('case_key_hidden')
    expect(JSON.stringify([refusedStart.body, (await ask('GET', '/runs')).body, t.lines])).not.toContain(NUMBER)
    // the same number in the letter alone hides nothing of a name that says something else
    const { status, body } = await start('P-4711', `my TFN ${NUMBER}`)
    expect(status).toBe(201)
    expect((await look(body.runId)).caseKey).toBe('P-4711')
  })

  test('it fails with a part of the texts: once more is enough. Twice, and what the area chose happens, while our own check goes on', async () => {
    await choose('checks', hides(['input']))
    const { body: { runId } } = await start('P-3', 'my order <fails once>')
    await goesOut(runId)
    const refused = await start('P-4', 'my order <fails>')
    expect([refused.status, refused.body.error.reason]).toEqual([503, 'check_away'])
    await choose('checks', hides(['input'], { away: 'go_on' }))
    const { body: { runId: goes } } = await start('P-5', 'my order <fails> with the IBAN DE89 3704 0044 0532 0130 00')
    await goesOut(goes)
    const events = await checkedIn(goes)
    expect(events.flatMap(({ gaps }) => gaps)).toContainEqual(expect.objectContaining({ kind: 'outside_check_failed', by: 'Azure AI Language' }))
    expect(JSON.stringify(heard)).not.toContain('Omar Haddad')
  })
})

describe('the rules of the organisation', () => {
  test('no text goes to a cloud from now on, not even a made-up one; the area reads why, and its own check goes on', async () => {
    await choose('checks', hides(['input']))
    const rules = await organization({ clouds: { services: [] } })
    expect(rules.version.clouds).toEqual({ services: [] })
    expect(await shown('personal')).toMatchObject({ isAsked: false, isForbidden: true })
    expect(await shown('own')).toMatchObject({ isForbidden: false })
    vendors.reset()
    const { body: { runId } } = await start('R-1', 'my order')
    await goesOut(runId)
    const why = 'Nothing was sent to it. The rules of the organization let no text go to the service of a cloud to be checked.'
    expect((await ask('POST', '/checks/personal/compare', { language: 'en' }, ada)).body).toEqual({ isAnswered: false, name: 'Azure AI Language', service: 'azure-ai-language', why })
    expect((await ask('POST', '/checks/safety/test', {}, ada)).body).toEqual({ isAnswered: false, why })
    expect(vendors.seen).toEqual([])
    expect(JSON.stringify(heard)).not.toContain('Omar Haddad')
    // one that is on already may stay in the setting. Another one cannot be switched on
    expect((await choose('checks', hides(['input', 'to_model']))).status).toBe(200)
    const refused = await choose('checks', { ...hides(['input', 'to_model']), second: { places: ['input'], away: 'stop', found: 'ask' } })
    expect([refused.status, JSON.stringify(refused.body)]).toEqual([400, expect.stringContaining('let no text go to the service of a cloud')])
  })

  test('one of two is named: this one is asked, the other one is not. Without the rule, what the area had chosen holds again', async () => {
    const rules = await organization({ clouds: { services: ['second', 'azure-content-safety'] } })
    expect(rules.version.clouds.services).toEqual([{ id: 'second', title: 'The other one' }, { id: 'azure-content-safety', title: 'Azure AI Content Safety' }])
    expect([(await shown('personal')).isForbidden, (await shown('second')).isForbidden, (await shown('safety')).isForbidden]).toEqual([true, false, false])
    expect((await ask('POST', '/checks/second/compare', { language: 'en' }, ada)).body.isAnswered).toBe(true)
    expect((await ask('POST', '/checks/personal/compare', { language: 'en' }, ada)).body.why).toContain('this one is not among them')
    await organization({})
    expect(await shown('personal')).toMatchObject({ isAsked: true, isForbidden: false, places: ['input', 'to_model'] })
  })
})
