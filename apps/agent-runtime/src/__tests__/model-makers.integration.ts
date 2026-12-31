/**
 * What an administrator sees of a maker of models before anything is saved (BLD-1), through HTTP and with the real program: the list of the maker and a try of
 * a model, for each of the makers against its strict copy. The key is used for that alone, and stands nowhere afterwards.
 */
import { goodAtItsTest, type MadeUpMakers, madeUpModelsOf, startMakers } from '@nexgile/agent-runtime/testing'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { MAKER_IDS, type MakerId, makerOf } from '@nexgile/agent-spec/model-makers'
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { PartsBase, Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)
const MODELS = '/api/v1/areas/finance/models'
type Loose = Record<string, unknown>

let makers: MadeUpMakers
let t: TestInstallation
let program: Program
let ada: TestCaller
beforeAll(async () => {
  makers = await startMakers()
  t = await createInstallation(withFeatures('models', 'settings', 'organization_rules'))
  program = await t.start({ parts: ({ areaSettingsPart, organizationRulesPart }: PartsBase) => [areaSettingsPart, organizationRulesPart], env: t.env } as never, t.settings((text) => `${text.replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n')}models:
  connections:
    house: { kind: openai-compatible, address: 'http://127.0.0.1:9/v1', key: none }
  areas:
    finance:
      main: { connection: house, model: large }
`))
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
})
afterAll(async () => {
  await t?.drop()
  await makers?.close()
})
beforeEach(() => {
  makers.otherwise = goodAtItsTest
  makers.onList = undefined
  for (const list of [makers.seen, makers.refused, makers.askedForList]) list.length = 0
})

const valueOf = (maker: MakerId, more: Loose = {}): Loose => ({ ...(makerOf(maker).kind === 'google-gemini' ? { kind: 'google-gemini' } : { kind: 'openai-compatible', maker }), address: makers.addressOf(maker), key: 'stored', ...more })
interface Ask { by?: TestCaller; value?: Loose; key?: string; name?: string; chosen?: Loose }
const bodyOf = (maker: MakerId, { value = valueOf(maker), key = makers.keyOf(maker), name = 'new' }: Ask) => ({ name, value, keys: { key } })
const look = (maker: MakerId, how: Ask = {}) => call(program, how.by ?? ada, 'POST', `${MODELS}/look`, bodyOf(maker, how))
const tryIt = (maker: MakerId, model: string, how: Ask = {}) => call(program, how.by ?? ada, 'POST', `${MODELS}/try-unsaved`, { ...bodyOf(maker, how), chosen: { model, ...how.chosen } })

test.each([...MAKER_IDS])('%s: its models, and a try of the first one, with nothing but a key', async (maker) => {
  const { status, body } = await look(maker)
  expect([status, body.state, body.maker, body.problem]).toEqual([200, 'list', maker, null])
  expect(body.models.length).toBeGreaterThan(0)
  for (const one of body.models) if (one.price) expect(one.price.source).toEqual({ day: expect.stringMatching(/^2026-/), page: expect.stringMatching(/^https:/) })
  const model = madeUpModelsOf(maker)[0]!
  const tried = await tryIt(maker, model)
  expect([tried.status, tried.body.state, tried.body.problem]).toEqual([200, 'over', null])
  expect(tried.body.lines.map(({ question, state }: Loose) => `${question}: ${state}`).slice(0, 4)).toEqual(['answers: yes', 'tool: yes', 'shape: yes', 'stream: yes'])
  expect(tried.body.lines).toHaveLength(5)
  expect(makers.refused).toEqual([])
})

test('the key is in no answer, no row and no line of the log, and a wrong one is not repeated', async () => {
  const wrong = 'gsk_somebody-typed-this-wrong-key'
  const answers = [await look('groq'), await tryIt('groq', 'openai/gpt-oss-120b'), await look('groq', { key: wrong }), await tryIt('groq', 'openai/gpt-oss-120b', { key: wrong })]
  expect(answers[2]!.body).toMatchObject({ state: 'failed', maker: 'groq', problem: { code: 'not_allowed', message: expect.stringContaining('Groq does not take the key of the connection "new".') }, models: [] })
  expect(answers[3]!.body).toMatchObject({ state: 'over', problem: { code: 'not_allowed' } })
  const keys = [makers.keyOf('groq'), wrong].map((key) => key.slice(4))
  const said = JSON.stringify([answers.map(({ body }) => body), t.lines])
  for (const key of keys) expect(said).not.toContain(key)
  expect(JSON.stringify(t.lines)).toContain('maker_looked_at')
  const tables = (await t.owner`select table_name as name from information_schema.tables where table_schema in ('agents', 'public')`) as Array<{ name: string }>
  for (const { name } of tables) {
    const all = (await t.owner.unsafe(`select t::text as text from "${name}" t`)) as Array<{ text: string }>
    for (const key of keys) for (const text of [key, Buffer.from(key).toString('hex')]) expect([name, all.some((row) => row.text.includes(text))]).toEqual([name, false])
  }
  // nothing was saved, and nobody else hears of it
  expect((await call(program, ada, 'GET', `${MODELS}/connections/new`)).status).toBe(404)
  expect((await t.owner`select code from troubles`).length).toBe(0)
  expect((await t.owner`select model from model_tests`).length).toBe(0)
})

test('only an administrator of the area looks, and a program never does', async () => {
  for (const role of ['operator', 'approver', 'builder', 'auditor']) {
    const person = await addPerson(program, role, { finance: [role] })
    for (const answer of [await look('groq', { by: person }), await tryIt('groq', 'openai/gpt-oss-120b', { by: person }), await call(program, person, 'POST', `${MODELS}/connections/house/look`)]) expect([role, answer.status]).toEqual([role, 403])
  }
  const other = await addPerson(program, 'Sue', { sales: ['administrator'] })
  const missing = await call(program, other, 'POST', '/api/v1/areas/no-such-area/models/look', bodyOf('groq', {}))
  const foreign = await look('groq', { by: other })
  expect([foreign.status, missing.status]).toEqual([404, 404])
  expect(foreign.body.error.message).toBe(missing.body.error.message)
  expect(makers.askedForList).toEqual([])
  expect(makers.seen).toEqual([])
})

test('what cannot be saved is not looked at: an address that is not for this area, a place on the machine, a key that is cut, a secret of the area', async () => {
  const wrong: Array<[Ask, string]> = [
    [{ value: valueOf('groq', { address: 'http://10.1.2.3/v1' }) }, 'value.address'],
    [{ value: valueOf('groq', { key: { env: 'PATH' } }) }, 'value.key'],
    [{ value: valueOf('groq', { maker: 'somebody' }) }, 'value.maker'],
    [{ key: 'gsk with a space' }, 'keys.key'],
    [{ value: valueOf('groq', { key: { named: 'of-the-area' } }) }, 'keys.key'],
  ]
  for (const [how, field] of wrong) {
    const { status, body } = await look('groq', how)
    expect([status, body.error?.fields?.[0]?.field]).toEqual([400, field])
    expect((await tryIt('groq', 'openai/gpt-oss-120b', how)).status).toBe(400)
  }
  expect((await call(program, ada, 'POST', `${MODELS}/look`, { ...bodyOf('groq', {}), name: 'Not A Name' })).status).toBe(400)
  expect(makers.askedForList).toEqual([])
})

test('a maker without a list leads to the models that this program knows, and a new one says that its price is not known', async () => {
  makers.onList = () => ({ status: 404, body: { error: 'no such page' } })
  const none = (await look('groq')).body
  expect(none).toMatchObject({ state: 'no_list', problem: { code: 'no_list', message: expect.stringContaining('Groq gives no list') } })
  expect(none.models.map(({ model }: Loose) => model)).toContain('openai/gpt-oss-20b')
  makers.onList = () => ({ status: 200, body: { data: [{ id: 'new/since-yesterday', context_window: 8192 }, { id: 'whisper-large-v3' }] } })
  expect((await look('groq')).body).toMatchObject({ state: 'list', others: 1, models: [{ model: 'new/since-yesterday', reads: 8192, price: null, now: null, isKnown: false }] })
})

test('the rules of the organisation come first: what they forbid hears nothing, and in a list each model says why', async () => {
  const everywhere = await addPerson(program, 'Olga', { finance: ['administrator'], sales: ['administrator'] })
  const upload = async (number: number, rules: Loose) => call(program, everywhere, 'POST', '/api/v1/areas/finance/organization-rules/versions', new Blob([await rulesFile(RELEASE_KEY.signer, number, rules as never) as never], { type: 'application/json' }))
  expect((await upload(8, { models: { notFrom: ['groq'], notIn: ['china'] } })).status).toBeLessThan(300)
  expect((await look('groq')).body).toMatchObject({ state: 'not_allowed', maker: 'groq', notAllowed: { labels: [], makers: ['groq'], places: [] }, models: [] })
  expect((await tryIt('groq', 'openai/gpt-oss-120b')).body).toMatchObject({ state: 'not_allowed', notAllowed: { makers: ['groq'] }, lines: [] })
  // the address of the copy says no place, so the one of the maker counts
  expect((await look('deepseek', { value: { kind: 'openai-compatible', maker: 'deepseek', key: 'stored' } })).body).toMatchObject({ state: 'not_allowed', notAllowed: { places: ['china'] } })
  expect([makers.askedForList, makers.seen]).toEqual([[], []])
  // whoever sends a text on can send it to a maker that may not have it
  makers.onList = () => ({ status: 200, body: { data: ['openai/gpt-oss-120b', 'openai/gpt-6'].map((id) => ({ id, name: id, context_length: 1000, architecture: { output_modalities: ['text'] }, pricing: { prompt: '0.000001', completion: '0.000002' }, supported_parameters: ['tools'] })) } })
  const { state, models } = (await look('openrouter')).body
  expect(state).toBe('list')
  expect(Object.fromEntries(models.map(({ model, notAllowed }: Loose) => [model, notAllowed]))).toEqual({ 'openai/gpt-oss-120b': { labels: [], makers: ['groq'], places: [] }, 'openai/gpt-6': null })
  expect((await tryIt('openrouter', 'openai/gpt-oss-120b')).body.state).toBe('not_allowed')
  expect(makers.seen).toEqual([])
  // only the settings file gives a label
  expect((await upload(9, { models: { labels: ['eu'] } })).status).toBeLessThan(300)
  expect((await look('groq')).body).toMatchObject({ state: 'not_allowed', notAllowed: { labels: ['eu'], makers: [], places: [] } })
  expect((await call(program, ada, 'GET', MODELS)).body.rules).toEqual({ labels: ['eu'], notFrom: [], notIn: [] })
  expect((await upload(10, {})).status).toBeLessThan(300)
  expect((await call(program, ada, 'GET', MODELS)).body.rules).toBeNull()
  expect((await look('groq')).body.state).toBe('list')
})

test('a stop of the area holds for a try too', async () => {
  const otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  const stopped = await call(program, otto, 'POST', '/api/v1/areas/finance/stops', { covers: 'area', id: null, form: 'pause', reason: 'Something is wrong' })
  expect(stopped.status).toBeLessThan(300)
  const stop = stopped.body.stop.stopId
  const { body } = await tryIt('groq', 'openai/gpt-oss-120b')
  expect(body).toMatchObject({ state: 'over', problem: { code: 'stopped' } })
  expect(makers.seen).toEqual([])
  expect((await call(program, otto, 'DELETE', `/api/v1/areas/finance/stops/${stop}`, { reason: 'It is right again' })).status).toBeLessThan(300)
})

test('a connection that is saved is asked with its own key, and nobody types it again', async () => {
  const saved = await call(program, ada, 'PUT', `${MODELS}/connections/fast`, { value: valueOf('groq'), keys: { key: makers.keyOf('groq') }, replaces: null, reason: 'We have a contract' })
  expect(saved.body).toMatchObject({ state: 'changed', key: 'kept' })
  makers.askedForList.length = 0
  const { status, body } = await call(program, ada, 'POST', `${MODELS}/connections/fast/look`)
  expect([status, body.state, body.maker]).toEqual([200, 'list', 'groq'])
  expect(makers.askedForList).toEqual([{ maker: 'groq', key: makers.keyOf('groq') }])
  // the key that is kept for this address never goes to one that somebody has just typed
  makers.askedForList.length = 0
  const elsewhere = await call(program, ada, 'POST', `${MODELS}/look`, { name: 'fast', value: valueOf('mistral'), keys: {} })
  expect([elsewhere.status, elsewhere.body.error?.fields]).toEqual([400, [{ field: 'keys.key', message: 'is missing' }]])
  expect(makers.askedForList).toEqual([])
  expect((await call(program, ada, 'POST', `${MODELS}/connections/no-such/look`)).status).toBe(404)
})

test('nobody adds a provider that the organisation has forbidden, or leads one there, and one from before the rules stays and gets nothing', async () => {
  const everywhere = await addPerson(program, 'Otto', { finance: ['administrator'], sales: ['administrator'] })
  const upload = async (number: number, rules: Loose) => call(program, everywhere, 'POST', '/api/v1/areas/finance/organization-rules/versions', new Blob([await rulesFile(RELEASE_KEY.signer, number, rules as never) as never], { type: 'application/json' }))
  const saveIt = (name: string, value: Loose, key: string, replaces: number | null = null) => call(program, ada, 'PUT', `${MODELS}/connections/${name}`, { value, keys: { key }, replaces, reason: 'For the test' })
  const [groq, xai] = [makers.keyOf('groq'), makers.keyOf('xai')]
  const before = await saveIt('from-before', valueOf('groq'), groq)
  const other = await saveIt('other', valueOf('xai'), xai)
  expect([before.body.state, other.body.state]).toEqual(['changed', 'changed'])
  expect((await upload(21, { models: { notFrom: ['groq'], notIn: ['china'] } })).status).toBeLessThan(300)
  // the address of the copy says no place, so the one of the maker counts
  const inChina = { kind: 'openai-compatible', maker: 'deepseek', address: 'https://api.deepseek.com', key: 'stored' }
  for (const [name, value, maker, where] of [['a-new-one', valueOf('groq'), 'groq', 'Groq'], ['another', inChina, 'deepseek', 'China']] as const) {
    const refused = await saveIt(name, value, makers.keyOf(maker))
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(refused.body.error.fields).toEqual([{ field: 'value.address', message: `leads to ${where}, and the rules of the organisation do not allow that` }])
  }
  // another address of one that is there
  const turned = await saveIt('other', valueOf('groq'), groq, other.body.number)
  expect([turned.status >= 400, turned.body.error?.fields?.[0]?.message]).toEqual([true, 'leads to Groq, and the rules of the organisation do not allow that'])
  // what was there before can be tidied up, and no text goes there
  makers.seen.length = 0
  const tidied = await saveIt('from-before', valueOf('groq', { labels: ['until-may'] }), groq, before.body.number)
  expect(['changed', 'waits']).toContain(tidied.body.state)
  expect((await call(program, ada, 'POST', `${MODELS}/connections/from-before/look`)).body).toMatchObject({ state: 'not_allowed', notAllowed: { makers: ['groq'] } })
  expect(makers.seen).toEqual([])
  expect((await upload(22, {})).status).toBeLessThan(300)
  expect((await saveIt('a-new-one', valueOf('groq'), groq)).body.state).toBe('changed')
})
