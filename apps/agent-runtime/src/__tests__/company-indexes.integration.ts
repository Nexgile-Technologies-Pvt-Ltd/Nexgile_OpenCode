/**
 * An index that the company has already, over the routes of the real program (KBS-7, #2000, docs/agents/company-index.md): an administrator looks at
 * it and keeps it, a second one agrees where it matters, and from then on people and workflows find in it what they may see. The store is a made-up
 * Qdrant that answers as the real one does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { STORE_NAMES } from '@nexgile/agent-runtime/connectors/company-index'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { handbookFiles, madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import { listSecrets } from '@nexgile/agent-runtime/store'
import { bringCompany, bringCorpora } from '../../../../infra/dev/fake-indexes/company-at-google.ts'
import { PROJECT, startQdrant, startRagEngine, startVertexAiSearch } from '../../../../infra/dev/fake-indexes/index.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const KEY = `Key-MARKER-${crypto.randomUUID()}`
const OTHER_KEY = `Other-MARKER-${crypto.randomUUID()}`
const FIELDS = { text: 'content', vector: '(vector)', title: 'title', address: 'url', rights: 'groups', date: 'changed' }

interface Help { title: string; content: string; groups: string[]; url?: string }
const HELP: Help[] = [
  { title: 'Refunds', content: 'The refund is 80 euros for a night.', groups: ['staff'] },
  { title: 'Refunds of large groups', content: 'The refund of a large group is 900 euros, and the legal desk agrees first.', groups: ['legal'] },
  { title: 'Urlaub', content: 'Jede Person hat 30 Tage Urlaub im Jahr.', groups: ['staff', 'legal'] },
  { title: 'Outages', content: 'Report an outage at once, by telephone.', groups: ['staff'] },
  { title: 'Delivery', content: 'A delivery takes three days.', groups: ['staff'] },
  { title: 'Prices', content: 'Our prices change on the first of January.', groups: ['board'] },
]

let t: TestInstallation
let program: Program
let store: Awaited<ReturnType<typeof startQdrant>>
const model = madeUpVectorModel()
const models = madeUpModels(model)
/** Ada and Max are administrators. Sven is of the staff, Lea of the legal desk, too, and Nils has no group. Nora works in another area. */
let people: Record<'ada' | 'max' | 'olga' | 'sven' | 'lea' | 'nils' | 'nora', TestCaller>
let key: TestCaller

/** As the owner of an index fills it, long before the Runtime comes. */
async function fill(name: string, parts: readonly Help[], size = 384): Promise<void> {
  const send = async (path: string, body: unknown, method = 'PUT') => {
    const answer = await fetch(`${store.url}/collections/${name}${path}`, { method, headers: { 'api-key': KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(await answer.text())
  }
  await send('', undefined, 'DELETE')
  await send('', { vectors: { size, distance: 'Cosine' } })
  for (const [field_name, field_schema] of Object.entries({ groups: 'keyword', changed: 'datetime', content: 'text', title: 'keyword' })) await send('/index?wait=true', { field_name, field_schema })
  const { vectors } = await madeUpVectorModel({ size }).passages(parts.map(({ content }) => ({ heading: '', text: content })), new AbortController().signal)
  await send('/points?wait=true', { points: parts.map(({ url, ...one }, n) => ({ id: n + 1, vector: [...vectors[n]!], payload: { ...one, url: url ?? `https://help.example.test/${n + 1}`, changed: `2026-01-0${(n % 9) + 1}T09:00:00Z` } })) })
}

/** With the switch `outside_index`, or without it. */
const startWith = (isOn = true): Promise<Program> =>
  t.start({ fetch: undefined, search: { models } }, t.settings((text) => withFeatures('knowledge', 'settings', 'connections', 'organization_rules', ...(isOn ? (['outside_index'] as const) : []))(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1, localhost]\n    content: { classes: [{ scheme: pspf, rules: [{ from: protected, systems: [] }] }] }\n'), isOn ? undefined : ['outside_index']))

beforeAll(async () => {
  store = await startQdrant({ key: KEY })
  await fill('help-v1', HELP)
  await fill('help-v2', HELP.map((one) => ({ ...one, content: one.content.replace('80', '95') })))
  await fill('empty', [])
  await fill('long', HELP, 1_536)
  t = await createInstallation()
  program = await startWith()
  people = {
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }, { groups: ['staff'] }), max: await addPerson(program, 'Max', { finance: ['administrator'] }), olga: await addPerson(program, 'Olga', { finance: ['operator', 'finance-head'] }, { groups: ['staff'] }),
    sven: await addPerson(program, 'Sven', { finance: ['clerk'] }, { groups: ['staff'] }), lea: await addPerson(program, 'Lea', { finance: ['clerk'] }, { groups: ['legal', 'staff'] }), nils: await addPerson(program, 'Nils', { finance: ['clerk'] }),
    nora: await addPerson(program, 'Nora', { sales: ['administrator'] }),
  }
  key = await addKey(program, 'finance', 'administrator')
})
afterAll(async () => {
  await t?.drop()
  await store?.close()
})

type Who = keyof typeof people
const api = async (who: Who, method: string, path: string, body?: unknown): Promise<any> => {
  const { status, body: said } = await call(program, people[who], method, `${AREA}${path}`, body)
  return { status, ...said }
}
let count = 0
async function newBase(more: object = {}): Promise<string> {
  const id = `help-${++count}`
  expect((await api('ada', 'POST', '/knowledge-bases', { id, title: 'Help desk', owner: 'finance-head', editors: [], searchers: ['clerk'], agents: ['*'], ...more })).status).toBe(201)
  return id
}
const settings = (more: JsonObject = {}): JsonObject => ({ use: 'read', store: 'qdrant', url: store.url, tls: 'off', sign_in: 'key', index: 'help-v1', fields: FIELDS, rights: 'groups', ...more })
const page = (base: string, who: Who = 'ada') => api(who, 'GET', `/knowledge-bases/${base}/index`)
const tryIt = async (base: string, more: JsonObject = {}, secret: object | null = { key: KEY }, who: Who = 'ada') => api(who, 'POST', `/knowledge-bases/${base}/index/test`, { settings: clean(settings(more)), secret, replaces: (await page(base)).now?.change ?? null })
const save = async (base: string, more: JsonObject = {}, secret: object | null = { key: KEY }, who: Who = 'ada') => api(who, 'PUT', `/knowledge-bases/${base}/index`, { settings: clean(settings(more)), secret, replaces: (await page(base)).now?.change ?? null, reason: 'The help desk works with it' })
/** Null takes a field away. */
const clean = (given: JsonObject): JsonObject => Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null))
const agree = async (name: string, who: Who = 'max') => {
  const { proposals } = await api(who, 'GET', '/settings/proposals')
  const asked = (proposals as Array<{ id: string; name: string; digest: string }>).find((one) => one.name === `connections.${name}`)!
  return api(who, 'POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest })
}
/** A base that is searched in the index of the company already. */
async function connected(more: JsonObject = {}, base?: string): Promise<{ base: string; name: string }> {
  const id = base ?? (await newBase())
  expect(await save(id, more)).toMatchObject({ status: 200 })
  const { connection } = await page(id)
  if ((await page(id)).now === null) expect(await agree(connection)).toMatchObject({ state: 'changed' })
  if ((await page(id)).now.secret === 'missing') expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: { key: KEY } })).status).toBe(200)
  return { base: id, name: connection }
}
const search = (who: Who, base: string, question: string, more: object = {}) => api(who, 'POST', `/knowledge-bases/${base}/search`, { question, ...more })
const texts = ({ parts, ...said }: { parts: Array<{ text: string }> }) => parts?.map(({ text }) => text) ?? [JSON.stringify(said)]

test('the page of a base says what can be connected, what each store asks for, and which model there is', async () => {
  const base = await newBase()
  const said = await page(base)
  expect(said).toMatchObject({ status: 200, connection: `index-${base}`, now: null, whyNot: null, documents: 0, models: { area: 'made-up@1:384', connections: [] } })
  expect(said.stores.map(({ store }: { store: string }) => store)).toEqual([...STORE_NAMES])
  const qdrant = said.stores.find((one: { store: string }) => one.store === 'qdrant')
  expect(qdrant).toMatchObject({ title: 'Qdrant' })
  expect(qdrant.signIn.map(({ way, parts }: { way: string; parts: Array<{ name: string }> }) => [way, parts.map(({ name }) => name)])).toContainEqual(['key', ['key']])
  for (const { title, example, signIn } of said.stores) expect([title.length > 2, example.length > 5, signIn.length > 0]).toEqual([true, true, true])
})

test('only a person who is an administrator of the area connects an index', async () => {
  const base = await newBase()
  for (const who of ['sven', 'olga'] as const) for (const answer of [await page(base, who), await tryIt(base, {}, { key: KEY }, who), await save(base, {}, { key: KEY }, who)]) expect(answer).toMatchObject({ status: 403 })
  expect((await page(base, 'nora')).status).toBe(404)
  for (const [method, path] of [['GET', ''], ['POST', '/test'], ['PUT', '']] as const) expect((await call(program, key, method, `${AREA}/knowledge-bases/${base}/index${path}`, method === 'GET' ? undefined : { settings: settings(), secret: { key: KEY }, replaces: null, reason: 'A program asks' })).status).toBe(403)
  expect((await page('nowhere')).status).toBe(404)
  expect((await api('ada', 'POST', '/knowledge-bases/nowhere/index/test', { settings: settings(), secret: { key: KEY }, replaces: null })).status).toBe(404)
})

test('a test finds the fields by itself, says how good they are, and keeps nothing', async () => {
  const base = await newBase()
  const found = await tryIt(base, { fields: null, rights: null })
  expect(found).toMatchObject({ status: 200, ok: true, code: null, found: { parts: 6, read: 6, rights: 'groups', readers: { read: 3, known: 2 }, model: { name: 'made-up@1:384', fits: true }, questions: { asked: 3, found: 3 } } })
  expect(Object.fromEntries(found.found.matched.map(({ ours, field }: { ours: string; field: string }) => [ours, field]))).toEqual(FIELDS)
  // Ada sees the titles of what she may find herself, and nobody sees a text
  expect(found.found.examples).toEqual(['Refunds', 'Urlaub', 'Outages'].map((title) => ({ title, place: null })))
  for (const { content } of HELP) expect(JSON.stringify(found)).not.toContain(content)
  for (const hidden of ['Refunds of large groups', 'Prices']) expect(JSON.stringify(found)).not.toContain(hidden)
  expect((await page(base)).now).toBeNull()
  expect((await program.runtime.store.inArea('finance', (tx) => listSecrets(tx))).filter(({ name }) => name.includes(base))).toEqual([])
  expect(t.lines.findLast(({ event }) => event === 'index_tested')).toMatchObject({ area: 'finance', base, by: people.ada.id, ok: true })
  // Max has no group, so none of it is for him
  expect((await tryIt(base, { fields: null, rights: null }, { key: KEY }, 'max')).found.examples).toEqual([])
})

test('Vertex AI Search says which data stores there are, one is looked at and kept, and each person finds in it what they may see', async () => {
  const google = await startVertexAiSearch()
  try {
    const { files } = await bringCompany(google, HELP.map(({ title, content, groups }) => ({ title, text: content, roles: groups })), { field: 'groups' })
    const base = await newBase()
    const place = { use: 'read', store: 'vertex-ai-search', project: PROJECT, region: 'eu', url: google.url, tls: 'off', sign_in: 'key' }
    const secret = { key: google.keyFile() }
    const list = (given: object = place, who: Who = 'ada') => api(who, 'POST', `/knowledge-bases/${base}/index/there`, { settings: given, secret, replaces: null })
    const listed = await list()
    expect(listed).toMatchObject({ status: 200, ok: true, code: null, isWhole: true })
    expect(listed.there.map(({ index, of }: { index: string; of: string }) => [index, of])).toEqual([['help-centre', 'website'], ['handbook', 'files'], ['products', 'rows'], ['drives', 'files']])
    expect((await list(place, 'olga')).status).toBe(403)
    expect(await list({ ...place, region: 'europe-west9' })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.region', message: expect.stringContaining('global, eu, us') }] } })
    expect(await list({ ...place, project: 'somebody-elses' })).toMatchObject({ status: 200, ok: false, code: 'not_allowed', there: [] })
    // looked at, it says how much there is and what is in it, and keeps nothing
    const { found, tooMuch } = await api('ada', 'POST', `/knowledge-bases/${base}/index/test`, { settings: { ...place, index: files }, secret, replaces: null })
    expect(found).toMatchObject({ documents: 6, of: 'files', isPersonal: false, rights: 'groups', can: { question: true }, examples: [{ title: 'Refunds.pdf', place: 'Page 1' }, { title: 'Urlaub.pdf' }, { title: 'Outages.pdf' }] })
    // this account could write there. One that only reads could not, and where nobody says it, the test is as good
    expect(tooMuch).toEqual(['discoveryengine.dataStores.delete', 'discoveryengine.documents.delete', 'discoveryengine.documents.import'])
    const reads = { key: google.keyFile('reads@example.test', 'viewer') }
    const withIt = () => api('ada', 'POST', `/knowledge-bases/${base}/index/test`, { settings: { ...place, index: files }, secret: reads, replaces: null })
    expect(await withIt()).toMatchObject({ ok: true, tooMuch: [] })
    google.order({ fault: 'unavailable', times: 100, path: ':testIamPermissions' })
    expect(await withIt()).toMatchObject({ ok: true, tooMuch: null })
    google.settle()
    const settled = { ...place, index: files, rights: 'groups', fields: Object.fromEntries(found.matched.flatMap(({ ours, field }: { ours: string; field: string | null }) => (field === null ? [] : [[ours, field]]))) }
    const before = JSON.stringify(google.documentsOf(files))
    expect(await api('ada', 'PUT', `/knowledge-bases/${base}/index`, { settings: settled, secret, replaces: null, reason: 'They have it already' })).toMatchObject({ status: 200 })
    await until('the index holds', async () => (await search('sven', base, 'refund')).parts?.length > 0)
    expect(texts(await search('sven', base, 'refund'))).toEqual(['The refund is 80 euros for a night.'])
    expect(new Set(texts(await search('lea', base, 'refund')))).toEqual(new Set(['The refund is 80 euros for a night.', 'The refund of a large group is 900 euros, and the legal desk agrees first.']))
    expect(texts(await search('nils', base, 'refund'))).toEqual([])
    // it belongs to the company, and nothing in it has changed
    expect(JSON.stringify(google.documentsOf(files))).toBe(before)
  } finally {
    await google.close()
  }
})

test('of the RAG Engine it is the same, with a corpus that has a number, and with a field that Google does not give back', async () => {
  const google = await startRagEngine()
  try {
    const { handbook, drive } = bringCorpora(google, HELP.map(({ title, content, groups }) => ({ title, text: content, roles: groups })), { field: 'groups' })
    const base = await newBase()
    const place = { use: 'read', store: 'rag-engine', project: PROJECT, region: 'europe-west3', url: google.url, tls: 'off', sign_in: 'key' }
    const secret = { key: google.keyFile() }
    const listed = await api('ada', 'POST', `/knowledge-bases/${base}/index/there`, { settings: place, secret, replaces: null })
    expect(listed).toMatchObject({ status: 200, ok: true, isWhole: true })
    expect(listed.there.map(({ index, title }: { index: string; title: string }) => [index, title])).toEqual([[handbook, 'Handbook'], [drive, 'Drive of the help desk']])
    expect(await api('ada', 'POST', `/knowledge-bases/${base}/index/there`, { settings: { ...place, region: 'eu' }, secret, replaces: null })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.region', message: expect.stringContaining('europe-west3') }] } })
    // the titles are those of files that this person may see, though the corpus never says who may see one
    const { found } = await api('ada', 'POST', `/knowledge-bases/${base}/index/test`, { settings: { ...place, index: handbook }, secret, replaces: null })
    expect(found).toMatchObject({ documents: 6, of: 'files', rights: 'groups', can: { question: true, meaning: false } })
    expect(found.examples.length).toBe(3)
    for (const { title } of found.examples) expect(['Refunds.pdf', 'Urlaub.pdf', 'Outages.pdf', 'Delivery.pdf']).toContain(title)
    const settled = { ...place, index: handbook, rights: 'groups', fields: Object.fromEntries(found.matched.flatMap(({ ours, field }: { ours: string; field: string | null }) => (field === null ? [] : [[ours, field]]))) }
    // nobody can keep the other one, of which nothing says who may see it, without saying that it is for everybody
    const { groups: _, ...open } = { ...settled, groups: null }
    expect(await api('ada', 'PUT', `/knowledge-bases/${base}/index`, { settings: { ...open, index: drive, fields: { text: '(text)' }, rights: undefined }, secret, replaces: null, reason: 'They have it already' })).toMatchObject({ status: 400 })
    const before = JSON.stringify(google.filesOf(handbook))
    expect(await api('ada', 'PUT', `/knowledge-bases/${base}/index`, { settings: settled, secret, replaces: null, reason: 'They have it already' })).toMatchObject({ status: 200 })
    await until('the index holds', async () => (await search('sven', base, 'refund')).parts?.length > 0)
    // it gives the nearest ones, so each person gets what is theirs, and only that
    const all = (...groups: string[]) => new Set(HELP.filter((one) => one.groups.some((group) => groups.includes(group))).map(({ content }) => content))
    const sven = await search('sven', base, 'What is the refund for a night?')
    expect(sven.parts[0]).toMatchObject({ text: 'The refund is 80 euros for a night.', document: { title: 'Refunds.pdf' } })
    expect(new Set(texts(sven))).toEqual(all('staff'))
    expect(texts(await search('lea', base, 'refund of a large group'))[0]).toBe('The refund of a large group is 900 euros, and the legal desk agrees first.')
    expect(texts(await search('nils', base, 'refund'))).toEqual([])
    expect(JSON.stringify(google.filesOf(handbook))).toBe(before)
  } finally {
    await google.close()
  }
})

test('what is wrong is said, with its field where there is one, and an index like that is not kept', async () => {
  const base = await newBase()
  for (const [more, code, message] of [
    [{ fields: { ...FIELDS, text: 'body' } }, 'fields', /no field "body"/],
    [{ index: 'long' }, 'fields', /1536 numbers.*384/],
    [{ index: 'nowhere' }, null, /the index is not there/],
  ] as Array<[JsonObject, string | null, RegExp]>) {
    const tried = await tryIt(base, more)
    expect([more, tried.status, tried.ok, tried.message]).toEqual([more, 200, false, expect.stringMatching(message)])
    if (code) expect(tried.code).toBe(code)
    expect(await save(base, more)).toMatchObject({ status: 409, error: { reason: code ?? 'test_failed', message: expect.stringMatching(message) } })
  }
  expect(await tryIt(base, {}, { key: 'wrong' })).toMatchObject({ status: 200, ok: false, found: null })
  expect(await save(base, {}, { key: 'wrong' })).toMatchObject({ status: 409, error: { reason: 'test_failed' } })
  expect(await tryIt(base, { url: 'http://127.0.0.1:1' })).toMatchObject({ status: 200, ok: false, found: null })
  expect((await page(base)).now).toBeNull()
})

test('nothing is sent to an address that no page may name, and what is missing is said at its field', async () => {
  const base = await newBase()
  const asked = store.called()
  expect(await tryIt(base, { url: 'https://10.0.0.1' })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.url' }] } })
  expect(await tryIt(base, { index: null })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.index' }] } })
  expect(await tryIt(base, {}, null)).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'secret.key' }] } })
  expect(await tryIt(base, { base: 'another' })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings' }] } })
  expect(await tryIt(base, { use: 'write' })).toMatchObject({ status: 400 })
  // a test may leave out who sees what. Nobody keeps it like this
  const { rights: _, ...open } = FIELDS
  expect(await save(base, { fields: open, rights: null })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.fields.rights', message: expect.stringMatching(/Say which field holds who may see a part/) }] } })
  expect(await save(base, { fields: null, rights: null })).toMatchObject({ status: 400, error: { fields: [{ field: expect.stringMatching(/^settings\.fields/) }] } })
  expect(store.called()).toBe(asked)
})

test('from the moment it is kept, each person finds what their groups may see, by words of either language', async () => {
  const { base, name } = await connected()
  expect(await page(base)).toMatchObject({ now: { kind: 'index', secret: 'kept', settings: { base, index: 'help-v1' } } })
  expect(JSON.stringify(await page(base))).not.toContain(KEY)
  expect(await api('sven', 'GET', `/knowledge-bases/${base}`)).toMatchObject({ index: { use: 'read', store: 'qdrant', title: 'Qdrant', index: 'help-v1' } })

  const sven = await search('sven', base, 'How much is the refund?')
  expect(sven).toMatchObject({ status: 200, version: 0, withoutMeaning: null, outside: { title: 'Qdrant', index: 'help-v1' } })
  expect(sven.parts[0]).toMatchObject({ text: 'The refund is 80 euros for a night.', document: { title: 'Refunds', address: 'https://help.example.test/1' } })
  expect(texts(sven)).not.toContain(HELP[1]!.content)
  expect(texts(await search('lea', base, 'How much is the refund?'))).toEqual(expect.arrayContaining([HELP[0]!.content, HELP[1]!.content]))
  // the question is English, and the part is German
  expect(texts(await search('lea', base, 'How many days of vacation?'))[0]).toBe('Jede Person hat 30 Tage Urlaub im Jahr.')
  for (const question of ['refund', 'prices', 'outage', 'delivery']) expect([question, texts(await search('nils', base, question))]).toEqual([question, []])
  for (const who of ['sven', 'lea', 'ada'] as const) expect(texts(await search(who, base, 'What are our prices?'))).not.toContain(HELP[5]!.content)
  // an owner sees what another one finds, and what an agent finds that works for nobody
  expect(texts(await search('olga', base, 'refund', { as: { person: people.lea.id } }))).toContain(HELP[1]!.content)
  expect(texts(await search('olga', base, 'refund', { as: 'nobody' }))).toEqual([])
  expect(name).toBe(`index-${base}`)
})

test('the connections say of an index that it answers and which base is searched in it, and before it is removed too', async () => {
  const { base, name } = await connected()
  const listed = async (who: Who = 'olga') => (await api(who, 'GET', '/connections')).connections.find((one: any) => one.name === name)
  expect(await listed()).toMatchObject({ kind: 'index', system: 'Qdrant', from: 'page', usedBy: ['Help desk'], lastTest: { ok: true, by: { name: 'Ada' } } })
  expect(await api('olga', 'GET', `/connections/${name}/uses`)).toMatchObject({ packages: [], bases: [], index: { id: base, title: 'Help desk' } })
  expect((await api('nora', 'GET', `/connections/${name}/uses`)).status).toBeGreaterThanOrEqual(403)
  // a base that is gone from a setting that stays has no title to show
  expect((await api('ada', 'PUT', `/connections/${name}/secret`, { parts: { key: OTHER_KEY } })).status).toBe(200)
  expect((await api('ada', 'POST', `/connections/${name}/test`, {})).ok).toBe(false)
  expect(await listed()).toMatchObject({ lastTest: { ok: false } })
})

async function ask(question: string) {
  const { runId } = await api('olga', 'POST', '/workflows/ask/runs', { input: { number: `q-${++count}`, question } })
  let run: any
  await until('the case is over', async () => (run = await api('olga', 'GET', `/runs/${runId}`)).endedAt !== null && run.isSettled)
  const { events } = await api('olga', 'GET', `/runs/${runId}/events`)
  return { run, runId, read: events.map(({ event }: any) => event).find(({ type }: any) => type === 'action.done' || type === 'action.failed') }
}
test('a workflow finds in it what everybody may see, and its run names the page of the company', async () => {
  const { base } = await connected({ everybody: 'staff' })
  const { release } = await api('olga', 'POST', '/releases', await newRelease({ files: handbookFiles({ base, by: null, limit: null }) }))
  expect((await api('olga', 'POST', `/releases/${release.id}/activate`, { reason: 'It is tested' })).status).toBe(200)
  const { run, runId, read } = await ask('How much is the refund?')
  expect(run.state).toBe('done')
  expect(read.output[0]).toMatchObject({ text: 'The refund is 80 euros for a night.', title: 'Refunds' })
  expect(JSON.stringify(read.output)).not.toContain('900 euros')
  expect(read.documents[0]).toMatchObject({ title: 'Refunds', address: 'https://help.example.test/1' })
  // an index has no versions, and the page asks the one of today
  expect(await api('olga', 'GET', `/runs/${runId}/searches/${read.receipt}`)).toMatchObject({ base, version: null, inIndex: true, question: 'How much is the refund?', isForDecision: false })

  // the owner changes the index over there, and the next question finds the new text at once
  await fill('help-v1', HELP.map((one) => ({ ...one, content: one.content.replace('80', '95') })))
  expect((await ask('How much is the refund?')).read.output[0].text).toBe('The refund is 95 euros for a night.')
  await fill('help-v1', HELP)
})

test('the question of a case with a class that may not go there leaves the Runtime by no way (GRD-3), and the next case is answered', async () => {
  const { base } = await connected({ everybody: 'staff' })
  const { release } = await api('olga', 'POST', '/releases', await newRelease({ files: handbookFiles({ base, by: null, limit: null }) }))
  expect((await api('olga', 'POST', `/releases/${release.id}/activate`, { reason: 'It is tested' })).status).toBe(200)
  const asked = store.called()
  const closed = await ask('PROTECTED\n\nHow much is the refund?\n\nPROTECTED')
  expect(closed.run).toMatchObject({ state: 'failed', error: { code: 'kept', step: 'look' } })
  expect(store.called()).toBe(asked)
  expect((await ask('How much is the refund?')).run.state).toBe('done')
  expect(store.called()).toBeGreaterThan(asked)
})

test('a store that is away: a person is told so, and a run ends with the step from which it can go on', async () => {
  const { base } = await connected({ everybody: 'staff' })
  const { release } = await api('olga', 'POST', '/releases', await newRelease({ files: handbookFiles({ base, by: null, limit: null, name: 'patient' }) }))
  expect((await api('olga', 'POST', `/releases/${release.id}/activate`, { reason: 'It is tested' })).status).toBe(200)
  const { runId } = await (async () => {
    store.order({ fault: 'unavailable', times: 1_000 })
    try {
      expect(await search('sven', base, 'refund')).toMatchObject({ status: 503, error: { reason: 'index_away', message: 'Qdrant is away (HTTP 503).' } })
      const begun = await api('olga', 'POST', '/workflows/ask-patient/runs', { input: { number: `q-${++count}`, question: 'refund' } })
      await until('the run is over', async () => (await api('olga', 'GET', `/runs/${begun.runId}`)).endedAt !== null)
      return begun
    } finally {
      store.settle()
    }
  })()
  expect(await api('olga', 'GET', `/runs/${runId}`)).toMatchObject({ state: 'failed', error: { code: 'system_away', step: 'look' }, goesOnFrom: { step: 'look' } })
  expect(texts(await search('sven', base, 'refund'))[0]).toBe(HELP[0]!.content)
})

test('a key that the store does not take any more is said as that, and another one is enough', async () => {
  const { base, name } = await connected()
  store.signIn(OTHER_KEY)
  try {
    expect(await search('sven', base, 'refund')).toMatchObject({ status: 409, error: { reason: 'index_wrong' } })
    expect(JSON.stringify(await search('sven', base, 'refund'))).not.toContain(KEY)
    expect(await api('ada', 'POST', `/connections/${name}/test`)).toMatchObject({ status: 200, ok: false, steps: expect.arrayContaining([expect.objectContaining({ question: 'sign_in', state: 'no' })]) })
    expect((await api('ada', 'PUT', `/connections/${name}/secret`, { parts: { key: OTHER_KEY } })).status).toBe(200)
    expect(texts(await search('sven', base, 'How much is the refund?'))[0]).toBe(HELP[0]!.content)
    expect(await api('ada', 'POST', `/connections/${name}/test`)).toMatchObject({ ok: true })
  } finally {
    store.signIn(KEY)
  }
})

test('another index, another field for the rights, and opening it to all wait for a second administrator', async () => {
  const { base, name } = await connected()
  expect(await save(base, { index: 'help-v2' }, null)).toMatchObject({ status: 200, state: 'changed' })
  await until('the new index answers', async () => texts(await search('sven', base, 'How much is the refund?'))[0] === 'The refund is 95 euros for a night.')
  const { rights: _, ...open } = FIELDS
  const reason = 'Everything in it stands on our public help pages.'
  const opened = { index: 'help-v2', fields: open, rights: null, open_to_all: { reason } }
  expect(await tryIt(base, opened, null)).toMatchObject({ ok: true, found: { rights: null, readers: null } })
  expect(await save(base, opened, null)).toMatchObject({ status: 200, state: 'waits' })
  expect(texts(await search('nils', base, 'refund'))).toEqual([])
  expect((await api('ada', 'GET', '/settings/proposals')).proposals.find((one: { name: string }) => one.name === `connections.${name}`)).toBeTruthy()
  expect((await agree(name, 'ada')).status).toBe(403)
  expect(texts(await search('nils', base, 'refund'))).toEqual([])
  expect(await agree(name)).toMatchObject({ state: 'changed' })
  await until('everybody finds everything', async () => texts(await search('nils', base, 'What are our prices?')).includes(HELP[5]!.content))
  // while it is open to all, another index would open that one, too
  expect(await save(base, { ...opened, index: 'help-v1' }, null)).toMatchObject({ status: 200, state: 'waits' })
})

test('that the store is there for tests is a setting of its own: taken back at once, and given to one for real work only by two', async () => {
  const { base, name } = await connected()
  const saves = async (isForTests?: boolean) => api('ada', 'PUT', `/knowledge-bases/${base}/index`, { settings: settings(), secret: null, reason: 'For the check of everything', replaces: (await page(base)).now.change, ...(isForTests !== undefined && { test: isForTests }) })
  expect((await page(base)).now.test).toBe(false)
  // a check could make an index of its own there, which it could not before
  expect(await saves(true)).toMatchObject({ status: 200, state: 'waits' })
  expect((await page(base)).now.test).toBe(false)
  expect(await agree(name)).toMatchObject({ state: 'changed' })
  expect((await page(base)).now.test).toBe(true)
  expect(await saves(false)).toMatchObject({ status: 200, state: 'changed' })
  expect((await page(base)).now.test).toBe(false)
  // one that is new has nobody who relies on it
  const other = await newBase()
  expect(await api('ada', 'PUT', `/knowledge-bases/${other}/index`, { settings: settings(), secret: { key: KEY }, reason: 'A store for tests', replaces: null, test: true })).toMatchObject({ status: 200 })
  const { connection, now } = await page(other)
  if (now === null) await agree(connection)
  expect((await page(other)).now.test).toBe(true)
})

test('a connection that somebody holds back is not asked, neither by a search nor by a test', async () => {
  const { base, name } = await connected()
  const asked = store.called()
  expect((await api('olga', 'POST', '/stops', { covers: 'connection', id: name, form: 'pause', reason: 'We look into it' })).status).toBe(201)
  expect((await search('sven', base, 'refund')).status).toBeGreaterThanOrEqual(400)
  expect(await tryIt(base, {}, null)).toMatchObject({ ok: false, code: 'stopped' })
  expect(store.called()).toBe(asked)
})

test('what changes documents is refused, because they stand in the index of the company', async () => {
  const { base } = await connected()
  const bytes = new Blob(['# New'], { type: 'application/octet-stream' })
  const [found] = (await search('olga', base, 'refund')).parts
  for (const [method, path, body] of [
    ['PUT', '/documents?name=new&file=new.md', bytes],
    ['POST', '/files?name=new.md', bytes],
    ['POST', '/changes', { put: [{ name: 'new', text: '# New' }] }],
    ['POST', '/changes', { remove: ['1'] }],
    ['POST', '/questions', { question: 'How much?', right: [{ document: '1', text: 'The refund' }] }],
    ['POST', '/questions/file', new Blob(['question\nHow much?\n'], { type: 'text/csv' })],
    ['POST', '/questions/drafting', { count: 5 }],
    ['PUT', '/questions/mark', { question: 'How much?', document: found.document.name, version: 1, part: 1, is: 'right' }],
    ['POST', '/measurements', {}],
    ['POST', '/sources', { website: { start: ['https://help.example.test/'] } }],
  ] as Array<[string, string, unknown]>) {
    const { status, body: said } = await call(program, people.olga, method, `${AREA}/knowledge-bases/${base}${path}`, body)
    expect([method, path, status, said.error?.reason]).toEqual([method, path, 409, 'stands_outside'])
  }
  expect(await api('sven', 'GET', `/knowledge-bases/${base}/document?name=${encodeURIComponent(found.document.name)}`)).toMatchObject({ status: 200, title: 'Refunds', version: 0, hasFile: false, texts: [{ text: HELP[0]!.content }] })
  // another part than one may read is not there, and no name leaves the index
  for (const name of ['2', '999', '../collections', 'x\' or 1=1']) expect((await api('sven', 'GET', `/knowledge-bases/${base}/document?name=${encodeURIComponent(name)}`)).status).toBe(404)
  expect((await api('lea', 'GET', `/knowledge-bases/${base}/document?name=2`)).status).toBe(200)
})

test('a base with documents of its own is not hidden behind an index, and one that has an index needs no documents', async () => {
  const base = await newBase({ editors: ['administrator'] })
  const sent = await call(program, people.ada, 'PUT', `${AREA}/knowledge-bases/${base}/documents?name=limits&file=limits.md`, new Blob(['# Limits\n\nThe refund is 10 euros.'], { type: 'application/octet-stream' }))
  expect(sent.status).toBe(200)
  expect(await page(base)).toMatchObject({ whyNot: 'has_documents', documents: 1 })
  for (const answer of [await tryIt(base), await save(base)]) expect(answer).toMatchObject({ status: 409, error: { reason: 'has_documents' } })
  // a source brings some later
  const reads = await newBase()
  expect((await api('ada', 'POST', `/knowledge-bases/${reads}/sources`, { website: { start: ['https://help.example.test/'] } })).status).toBe(201)
  expect(await page(reads)).toMatchObject({ whyNot: 'has_documents' })
  expect(await save(reads)).toMatchObject({ status: 409, error: { reason: 'has_documents' } })
})

test('where the owner approves new versions, other settings wait for them in an index of the company too', async () => {
  const base = await newBase({ editors: ['administrator'], needsApproval: true })
  const put = await call(program, people.ada, 'PUT', `${AREA}/knowledge-bases/${base}/documents?name=limits&file=limits.md`, new Blob(['# Limits\n\nThe refund is 10 euros.'], { type: 'application/octet-stream' }))
  expect(put.status).toBe(200)
  const approve = async (version: number) => expect((await api('olga', 'POST', `/knowledge-bases/${base}/approve`, { version })).status).toBe(204)
  const now = () => api('ada', 'GET', `/knowledge-bases/${base}`)
  await until('it is read', async () => (await now()).latest === 1)
  await approve(1)
  expect((await api('ada', 'POST', `/knowledge-bases/${base}/changes`, { remove: ['limits'] })).status).toBeLessThan(300)
  await until('it is out', async () => (await now()).latest === 2)
  // a version that waits is work that somebody would lose sight of
  expect(await save(base)).toMatchObject({ status: 409, error: { reason: 'has_documents' } })
  await approve(2)
  await connected({}, base)
  expect(await now()).toMatchObject({ state: 'ready', index: { use: 'read' }, documents: 0 })
  const before = (await search('olga', base, 'refund price delivery outage')).parts.length
  expect(before).toBeGreaterThan(1)
  expect((await api('ada', 'PATCH', `/knowledge-bases/${base}/settings`, { limit: 1 })).status).toBe(200)
  expect(await now()).toMatchObject({ state: 'waits', latest: 3, inUse: 2 })
  expect((await search('olga', base, 'refund price delivery outage')).parts).toHaveLength(before)
  await approve(3)
  expect(await now()).toMatchObject({ state: 'ready', inUse: 3 })
  expect((await search('olga', base, 'refund price delivery outage')).parts).toHaveLength(1)
})

test('taking the setting away leads back to the database of the Runtime, and an empty index can be connected before somebody fills it', async () => {
  const { base, name } = await connected({ index: 'empty' })
  expect(await search('sven', base, 'refund')).toMatchObject({ status: 200, parts: [] })
  const { change } = (await page(base)).now
  expect(await api('ada', 'POST', `/settings/connections.${name}/back`, { to: 0, replaces: change, reason: 'We do not need it' })).toMatchObject({ status: 200 })
  await until('it is gone', async () => (await page(base)).now === null)
  expect(await api('sven', 'GET', `/knowledge-bases/${base}`)).toMatchObject({ index: null })
  expect(await search('sven', base, 'refund')).toMatchObject({ status: 200, parts: [], outside: null })
})

test('without its switch nothing of it is there, and what was connected is there again with it', async () => {
  const { base, name } = await connected()
  expect(texts(await search('sven', base, 'refund')).length).toBeGreaterThan(0)
  await program.stop()
  program = await startWith(false)
  const before = store.called()
  expect((await page(base)).status).toBe(404)
  expect((await api('ada', 'POST', `/knowledge-bases/${base}/index/test`, { settings: settings(), secret: { key: KEY }, replaces: null })).status).toBe(404)
  expect((await api('ada', 'PUT', `/knowledge-bases/${base}/index`, { settings: settings(), secret: { key: KEY }, replaces: null, reason: 'A look' })).status).toBe(404)
  expect((await api('ada', 'POST', `/knowledge-bases/${base}/index/take-away`, { replaces: null, reason: 'A look' })).status).toBe(404)
  expect(await api('sven', 'GET', `/knowledge-bases/${base}`)).toMatchObject({ status: 200, index: null })
  expect(await search('sven', base, 'refund')).toMatchObject({ status: 200, parts: [], outside: null })
  // nor by the page of the connections, and no word goes to the store
  expect(await api('ada', 'PUT', `/connections/${name}`, { kind: 'index', settings: { ...settings(), base }, secret: { key: KEY }, replaces: null, reason: 'A look' })).toMatchObject({ status: expect.not.stringMatching(/^200$/) })
  expect(store.called()).toBe(before)

  await program.stop()
  program = await startWith()
  expect((await page(base)).now).toMatchObject({ kind: 'index' })
  expect(texts(await search('sven', base, 'refund')).length).toBeGreaterThan(0)
})

test('no key is in a line of the log, and no text of a part', () => {
  const all = JSON.stringify(t.lines)
  for (const one of [KEY, OTHER_KEY, ...HELP.map(({ content }) => content)]) expect(all).not.toContain(one)
})
