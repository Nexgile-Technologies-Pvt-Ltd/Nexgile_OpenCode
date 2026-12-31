/**
 * A knowledge base that keeps its vectors in a store of the company, over the routes of the real program (KBS-7, #2000, docs/agents/company-index.md):
 * an administrator connects the store, the documents stay where they are, and people and workflows find the same as before. The store is a made-up
 * Qdrant that answers as the real one does. What happens to the store in every bad moment is tested in `packages/agent-runtime/src/knowledge-bases`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { listOwnIndexes, listTroubles, sayHowOwnIndexIs } from '@nexgile/agent-runtime/store'
import { handbookFiles, madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import { startQdrant } from '../../../../infra/dev/fake-indexes/index.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const KEY = `Key-MARKER-${crypto.randomUUID()}`

let t: TestInstallation
let program: Program
let store: Awaited<ReturnType<typeof startQdrant>>
/** Ada and Max are administrators, Olga owns the bases, and Sven is a clerk. */
let people: Record<'ada' | 'max' | 'olga' | 'sven' | 'nora', TestCaller>

/** With the switch `outside_index`, or without it. */
const startWith = (isOn = true): Promise<Program> =>
  t.start({ fetch: undefined, search: { models: madeUpModels(madeUpVectorModel()) } }, t.settings((text) => withFeatures('knowledge', 'settings', 'connections', 'organization_rules', ...(isOn ? (['outside_index'] as const) : []))(text).replace(/^( {2}finance:\n)/m, `$1    connectionHosts: [127.0.0.1, localhost]\n    content: ${JSON.stringify({ classes: [{ scheme: 'pspf', rules: [{ from: 'protected', systems: [] }] }] })}\n`), isOn ? undefined : ['outside_index']))

beforeAll(async () => {
  store = await startQdrant({ key: KEY })
  t = await createInstallation()
  program = await startWith()
  people = {
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), max: await addPerson(program, 'Max', { finance: ['administrator'] }), olga: await addPerson(program, 'Olga', { finance: ['operator', 'finance-head'] }),
    sven: await addPerson(program, 'Sven', { finance: ['clerk'] }), nora: await addPerson(program, 'Nora', { sales: ['administrator'] }),
  }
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
async function newBase(texts: Record<string, string> = { refund: '# Refund\n\nThe refund is 80 euros for a night.', board: '# Board\n\nThe board gets a refund of 900 euros.', leave: '# Leave\n\nEveryone has 25 days of leave.' }): Promise<string> {
  const id = `own-${++count}`
  expect((await api('ada', 'POST', '/knowledge-bases', { id, title: 'Help desk', owner: 'finance-head', editors: [], searchers: ['clerk'], agents: ['*'] })).status).toBe(201)
  if (Object.keys(texts).length > 0) await bring(id, texts)
  return id
}
async function bring(base: string, texts: Record<string, string>): Promise<void> {
  const { version: before } = await api('olga', 'POST', `/knowledge-bases/${base}/search`, { question: 'Is it there?' })
  expect((await api('olga', 'POST', `/knowledge-bases/${base}/changes`, { put: Object.entries(texts).map(([name, text]) => ({ name, text })) })).status).toBe(201)
  await until('its vectors are made', async () => {
    const { version, waiting, withoutMeaning } = await api('olga', 'POST', `/knowledge-bases/${base}/search`, { question: 'Is it there?' })
    return version > before && waiting === 0 && withoutMeaning === null
  })
}
const settings = (more: JsonObject = {}): JsonObject => ({ use: 'write', store: 'qdrant', url: store.url, tls: 'off', sign_in: 'key', ...more })
const page = (base: string, who: Who = 'ada') => api(who, 'GET', `/knowledge-bases/${base}/index`)
const tryIt = async (base: string, more: JsonObject = {}, secret: object | null = { key: KEY }, who: Who = 'ada') => api(who, 'POST', `/knowledge-bases/${base}/index/test`, { settings: settings(more), secret, replaces: (await page(base)).now?.change ?? null })
const save = async (base: string, more: JsonObject = {}, secret: object | null = { key: KEY }, who: Who = 'ada') => api(who, 'PUT', `/knowledge-bases/${base}/index`, { settings: settings(more), secret, replaces: (await page(base)).now?.change ?? null, reason: 'Our vectors stand in one place' })
const takeAway = async (base: string, more: object = {}, who: Who = 'ada') => api(who, 'POST', `/knowledge-bases/${base}/index/take-away`, { replaces: (await page(base)).now?.change ?? null, reason: 'We do not need it any more', ...more })
const search = (who: Who, base: string, question: string, more: object = {}) => api(who, 'POST', `/knowledge-bases/${base}/search`, { question, by: 'meaning', ...more })
const texts = ({ parts, ...said }: { parts: Array<{ text: string }> }) => parts?.map(({ text }) => text) ?? [JSON.stringify(said)]
const agree = async (name: string, who: Who = 'max') => {
  const { proposals } = await api(who, 'GET', '/settings/proposals')
  const asked = (proposals as Array<{ id: string; name: string; digest: string }>).find((one) => one.name === `connections.${name}`)!
  return api(who, 'POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest })
}
const over = async (): Promise<string[]> => ((await (await fetch(`${store.url}/collections`, { headers: { 'api-key': KEY } })).json()) as { result: { collections: Array<{ name: string }> } }).result.collections.map(({ name }) => name)
const ready = (base: string) => until('its index is ready', async () => {
  const { own } = await page(base)
  return own?.state === 'ready' && own.waiting === 0
})
/** Its settings hold, whoever has to agree. */
async function connected(base: string): Promise<string> {
  expect(await save(base)).toMatchObject({ status: 200 })
  const { connection, now } = await page(base)
  if (now === null) expect(await agree(connection)).toMatchObject({ state: 'changed' })
  if ((await page(base)).now.secret === 'missing') expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: { key: KEY } })).status).toBe(200)
  await ready(base)
  return connection
}

test('a test makes a small index, looks for what it wrote, and leaves nothing', async () => {
  const base = await newBase()
  const { stores, own } = await page(base)
  expect(own).toBeNull()
  expect(stores.filter(({ writes }: { writes: boolean }) => !writes).map(({ store: one }: { store: string }) => one)).toEqual(['neptune', 'neptune-analytics'])
  const before = store.calls.length
  expect(await tryIt(base)).toMatchObject({ status: 200, ok: true, code: null, message: null, found: null, wrote: { ms: expect.any(Number), foundAfterMs: expect.any(Number) } })
  expect(await over()).toEqual([])
  // with vectors as long as those of the base
  expect(store.calls.slice(before).find(({ method, body }) => method === 'PUT' && body.includes('distance'))!.body).toContain('384')
  expect((await page(base)).now).toBeNull()
})

test('what does not work is said, and is not kept', async () => {
  const base = await newBase()
  expect(await tryIt(base, {}, { key: 'wrong' })).toMatchObject({ status: 200, ok: false, wrote: null, message: expect.stringMatching(/Qdrant/) })
  expect(await save(base, {}, { key: 'wrong' })).toMatchObject({ status: 409, error: { reason: 'test_failed' } })
  expect(await tryIt(base, { url: 'http://127.0.0.1:1' })).toMatchObject({ status: 200, ok: false })
  expect(await tryIt(base, { url: 'https://10.0.0.1' })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.url' }] } })
  // the names of an index of the company have no meaning here
  expect(await tryIt(base, { index: 'help-v1' })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.index' }] } })
  expect(await tryIt(base, { store: 'neptune' })).toMatchObject({ status: 400 })
  for (const who of ['sven', 'olga'] as const) expect([(await tryIt(base, {}, { key: KEY }, who)).status, (await save(base, {}, { key: KEY }, who)).status, (await takeAway(base, {}, who)).status]).toEqual([403, 403, 403])
  expect((await page(base, 'nora')).status).toBe(404)
  // an index that the store does not let anybody make
  store.order({ fault: 'unavailable', times: 100, path: 'PUT /collections' })
  expect(await tryIt(base)).toMatchObject({ status: 200, ok: false, message: 'Qdrant is away (HTTP 503).' })
  store.settle()
  expect([(await page(base)).now, await over()]).toEqual([null, []])
})

test('the documents stay, their vectors come into the store, and people and a workflow find the same as before', async () => {
  const base = await newBase()
  expect((await api('olga', 'PUT', `/knowledge-bases/${base}/document/readers?name=board`, { readers: ['role:finance-head'] })).status).toBeLessThan(300)
  const before = { sven: texts(await search('sven', base, 'How much is the refund?')), olga: texts(await search('olga', base, 'How much is the refund?')) }
  expect([before.sven.length, before.olga.length]).toEqual([before.olga.length - 1, before.olga.length])
  await connected(base)
  const said = await page(base)
  expect(said).toMatchObject({ documents: 3, now: { kind: 'index', settings: { use: 'write', store: 'qdrant' } }, own: { state: 'ready', documents: 3, waiting: 0, problem: null, name: expect.stringMatching(new RegExp(`^nexgile[-_]finance[-_]own[-_]${count}[-_]`)) } })
  expect(await over()).toEqual([said.own.name])
  expect(await api('olga', 'GET', `/knowledge-bases/${base}`)).toMatchObject({ documents: 3, index: { use: 'write', store: 'qdrant', title: 'Qdrant', index: null } })

  const asked = store.called()
  expect({ sven: texts(await search('sven', base, 'How much is the refund?')), olga: texts(await search('olga', base, 'How much is the refund?')) }).toEqual(before)
  expect(store.called()).toBe(asked + 2)
  // no text, no name and no role goes there
  for (const word of ['euros', 'refund', 'finance-head', 'clerk']) expect([word, store.calls.some(({ body }) => body.includes(word))]).toEqual([word, false])

  const { release } = await api('olga', 'POST', '/releases', await newRelease({ files: handbookFiles({ base, by: 'meaning', limit: null }) }))
  expect((await api('olga', 'POST', `/releases/${release.id}/activate`, { reason: 'It is tested' })).status).toBe(200)
  const { runId } = await api('olga', 'POST', '/workflows/ask/runs', { input: { number: 'q-1', question: 'How much is the refund?' } })
  await until('the case is over', async () => (await api('olga', 'GET', `/runs/${runId}`)).endedAt !== null)
  const { events } = await api('olga', 'GET', `/runs/${runId}/events`)
  const read = events.map(({ event }: any) => event).find(({ type }: any) => type === 'action.done')
  expect(read.output[0]).toMatchObject({ text: 'The refund is 80 euros for a night.', title: 'refund' })

  // a new version is found at once, and is over there soon
  await bring(base, { refund: '# Refund\n\nThe refund is 95 euros for a night.' })
  expect(texts(await search('sven', base, 'How much is the refund?'))[0]).toBe('The refund is 95 euros for a night.')
  await ready(base)
  expect(texts(await search('sven', base, 'How much is the refund?'))[0]).toBe('The refund is 95 euros for a night.')
})

test('a document with a class that may not lie there takes the index away (GRD-3), and it comes back when the document is erased', async () => {
  const base = await newBase()
  await connected(base)
  const { own } = await page(base)
  expect(await over()).toContain(own.name)
  await bring(base, { plan: 'PROTECTED\n\n# Plan\n\nThe refund for the convoy is 700 euros.\n\nPROTECTED' })
  await until('the index is gone over there', async () => !(await over()).includes(own.name))
  expect((await page(base)).own).toMatchObject({ state: 'classed', name: null, problem: null })
  // searches ask nobody outside, and nobody makes another one, also not at the next look
  const others = await over()
  const asked = store.called()
  expect(texts(await search('sven', base, 'What is the refund for the convoy?')).join()).toContain('700 euros')
  await Bun.sleep(1_500)
  expect([store.called() - asked, await over()]).toEqual([0, others])

  // an older version is in the index too, so a new one alone changes nothing
  await bring(base, { plan: '# Plan\n\nNothing is planned.' })
  await Bun.sleep(1_500)
  expect([(await page(base)).own.state, await over()]).toEqual(['classed', others])
  expect((await api('ada', 'DELETE', `/knowledge-bases/${base}/document?name=plan`)).status).toBe(204)
  await ready(base)
  expect((await page(base)).own).toMatchObject({ state: 'ready', waiting: 0, problem: null })
  expect(await over()).toHaveLength(others.length + 1)
})

test('the test of the connection asks for the index of the base, and says when there is none yet', async () => {
  const base = await newBase({})
  expect(await save(base)).toMatchObject({ status: 200 })
  const { connection, now, own } = await page(base)
  if (now === null) await agree(connection)
  expect(own ?? (await page(base)).own).toMatchObject({ state: 'empty', name: null, documents: 0 })
  expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: { key: KEY } })).status).toBeLessThan(500)
  const canRead = async () => (await api('ada', 'POST', `/connections/${connection}/test`)).steps.find(({ question }: { question: string }) => question === 'can_read')
  expect(await canRead()).toMatchObject({ state: 'yes', message: 'The Runtime makes the index as soon as a document has its vectors.' })
  await bring(base, { refund: '# Refund\n\nThe refund is 80 euros for a night.' })
  await ready(base)
  expect(await canRead()).toMatchObject({ state: 'yes', message: 'The index can be read: it has 1 parts.' })
})

test('a store that is away changes no answer, and the way back waits for it or leaves the index there', async () => {
  const base = await newBase()
  const connection = await connected(base)
  const { own: { name } } = await page(base)
  store.order({ fault: 'unavailable', times: 10_000 })
  try {
    expect(texts(await search('sven', base, 'How much is the refund?'))).toContain('The refund is 80 euros for a night.')
    expect(await takeAway(base)).toMatchObject({ status: 503, error: { reason: 'index_away', message: expect.stringMatching(/Qdrant is away \(HTTP 503\)\. The index of this knowledge base is still there/) } })
    expect((await page(base)).now).not.toBeNull()
    let gone = await takeAway(base, { leave: true })
    expect(gone).toMatchObject({ status: 200, dropped: 0 })
    if (gone.state === 'waits') gone = await agree(connection)
    expect((await page(base))).toMatchObject({ now: null, own: null })
  } finally {
    store.settle()
  }
  expect(await over()).toContain(name)
  await until('somebody is told what is left', async () => (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).some(({ code, about }) => code === 'index.own_left' && about.index === name))
  expect(texts(await search('sven', base, 'How much is the refund?'))).toContain('The refund is 80 euros for a night.')
})

test('an index that waited for its secret goes on as soon as somebody gives it, not only after its pause', async () => {
  const base = await newBase()
  const connection = await connected(base)
  // it has been in vain so often that it waits for an hour
  await program.runtime.store.inArea('finance', async (tx) => {
    for (const { id } of await listOwnIndexes(tx, base)) await sayHowOwnIndexIs(tx, id, { problem: `The connection "${connection}" has no secret yet.`, nextAt: new Date(Date.now() + 3_600_000), isUsual: false })
  })
  await bring(base, { taxi: '# Taxi\n\nA taxi is paid after ten at night.' })
  expect((await page(base)).own).toMatchObject({ problem: expect.stringContaining('no secret yet'), waiting: expect.any(Number) })
  expect((await page(base)).own.waiting).toBeGreaterThan(0)
  expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: { key: KEY } })).status).toBe(200)
  await ready(base)
  expect((await page(base)).own).toMatchObject({ problem: null, waiting: 0 })
})

test('the way back takes the index away over there, and a base with an index is not deleted', async () => {
  const base = await newBase()
  const connection = await connected(base)
  const { own: { name } } = await page(base)
  expect(await api('ada', 'DELETE', `/knowledge-bases/${base}`)).toMatchObject({ status: 409, error: { reason: 'has_index' } })
  const answer = await takeAway(base)
  expect(answer).toMatchObject({ status: 200 })
  if (answer.state === 'waits') {
    // nothing is taken away before the second administrator has agreed
    expect(await over()).toContain(name)
    expect((await agree(connection)).state).toBe('changed')
  } else expect(answer.dropped).toBe(1)
  expect((await page(base))).toMatchObject({ now: null, own: null })
  if (answer.state === 'changed') expect(await over()).not.toContain(name)
  expect(await takeAway(base)).toMatchObject({ status: 409, error: { reason: 'unchanged' } })
  expect(texts(await search('sven', base, 'How much is the refund?'))).toContain('The refund is 80 euros for a night.')
  expect((await api('ada', 'DELETE', `/knowledge-bases/${base}`)).status).toBeLessThan(300)
})

test('without its switch the base is searched here, and with it again the index goes on where it was', async () => {
  const base = await newBase()
  await connected(base)
  const { name } = (await page(base)).own
  await program.stop()
  program = await startWith(false)
  expect(texts(await search('sven', base, 'What is the refund?')).join(' ')).toContain('80 euros')
  expect((await page(base)).status).toBe(404)
  // the operators hear that it is still over there, and nobody deletes it
  await until('somebody is told what is left', async () => (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).some(({ code, about }) => code === 'index.own_left' && about.index === name))
  expect(await over()).toContain(name)
  await program.stop()
  program = await startWith()
  await ready(base)
  expect((await page(base)).own.name).toBe(name)
  expect(texts(await search('sven', base, 'What is the refund?')).join(' ')).toContain('80 euros')
})
