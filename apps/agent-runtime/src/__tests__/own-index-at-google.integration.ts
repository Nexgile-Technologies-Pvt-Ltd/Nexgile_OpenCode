/**
 * A knowledge base that keeps an index of its own at Google, over the routes of the real program (KNW-1, #2155, docs/agents/company-index.md): in Vertex
 * AI Search first with vectors alone, then with the texts, when two administrators say so and as the rules of the area let them leave. And in the RAG
 * Engine, which takes nothing but texts. And from pgvector to both and back, while people go on searching. Google is made up.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { PROJECT, startRagEngine, startVertexAiSearch } from '../../../../infra/dev/fake-indexes/index.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const RULES = '    content: { places: { to_system: { iban: hide, card: refuse } } }\n'
/** Numbers for tests, as banks publish them. */
const [IBAN, CARD] = ['DE89 3704 0044 0532 0130 00', '4111 1111 1111 1111']
const TEXTS: Record<string, string> = {
  refund: '# Refund\n\nThe refund is 80 euros for a night.', board: '# Board\n\nThe board gets a refund of 900 euros.', leave: '# Leave\n\nEveryone has 25 days of leave.',
  account: `# Account\n\nThe refund is paid from the account ${IBAN} each Friday.`, card: `# Card of the desk\n\nThe desk pays the refund at once with the card ${CARD}.`,
}

let t: TestInstallation
let program: Program
let google: Awaited<ReturnType<typeof startVertexAiSearch>>
let people: Record<'ada' | 'max' | 'olga' | 'sven', TestCaller>
let count = 0

beforeAll(async () => {
  google = await startVertexAiSearch()
  t = await createInstallation()
  program = await t.start({ fetch: undefined, search: { models: madeUpModels(madeUpVectorModel()) } }, t.settings((text) => withFeatures('knowledge', 'settings', 'connections', 'outside_index')(text).replace(/^( {2}finance:\n)/m, `$1    connectionHosts: [127.0.0.1, localhost]\n${RULES}`)))
  people = {
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), max: await addPerson(program, 'Max', { finance: ['administrator'] }),
    olga: await addPerson(program, 'Olga', { finance: ['operator', 'finance-head'] }), sven: await addPerson(program, 'Sven', { finance: ['clerk'] }),
  }
})
afterAll(async () => {
  await t?.drop()
  await google?.close()
})

const api = async (who: keyof typeof people, method: string, path: string, body?: unknown): Promise<any> => {
  const { status, body: said } = await call(program, people[who], method, `${AREA}${path}`, body)
  return { status, ...said }
}
const search = async (who: keyof typeof people, base: string, question: string) => ((await api(who, 'POST', `/knowledge-bases/${base}/search`, { question, by: 'meaning' })).parts as Array<{ text: string }>).map(({ text }) => text)
async function newBase(): Promise<string> {
  const id = `at-google-${++count}`
  expect((await api('ada', 'POST', '/knowledge-bases', { id, title: 'Help desk', owner: 'finance-head', editors: [], searchers: ['clerk'], agents: ['*'] })).status).toBe(201)
  await bring(id, TEXTS)
  expect((await api('olga', 'PUT', `/knowledge-bases/${id}/document/readers?name=board`, { readers: ['role:finance-head'] })).status).toBeLessThan(300)
  return id
}
async function bring(base: string, texts: Record<string, string>): Promise<void> {
  expect((await api('olga', 'POST', `/knowledge-bases/${base}/changes`, { put: Object.entries(texts).map(([name, text]) => ({ name, text })) })).status).toBe(201)
  const has = (all: string[]) => Object.values(texts).every((text) => all.includes(text.split('\n\n')[1]!))
  await until('its documents are read, with their vectors', async () => (await api('olga', 'GET', `/knowledge-bases/${base}`)).state === 'ready' && has(await search('olga', base, 'What about the refund, the leave and the card?')))
}
const settings = (more: JsonObject = {}): JsonObject => ({ use: 'write', store: 'vertex-ai-search', project: PROJECT, region: 'eu', url: google.url, tls: 'off', sign_in: 'key', ...more })
const page = (base: string) => api('ada', 'GET', `/knowledge-bases/${base}/index`)
const given = async (base: string, more: JsonObject) => ({ settings: settings(more), secret: { key: google.keyFile() }, replaces: (await page(base)).now?.change ?? null })
const tryIt = async (base: string, more: JsonObject = {}) => api('ada', 'POST', `/knowledge-bases/${base}/index/test`, await given(base, more))
const save = async (base: string, more: JsonObject = {}) => api('ada', 'PUT', `/knowledge-bases/${base}/index`, { ...(await given(base, more)), reason: 'Our vectors stand in one place' })
async function agree(base: string): Promise<void> {
  const { connection, now } = await page(base)
  const { proposals } = await api('max', 'GET', '/settings/proposals')
  const asked = (proposals as Array<{ id: string; name: string; digest: string }>).find(({ name }) => name === `connections.${connection}`)
  if (asked) expect(await api('max', 'POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest })).toMatchObject({ state: 'changed' })
  else expect(now).not.toBeNull()
  if ((await page(base)).now.secret === 'missing') expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: { key: google.keyFile() } })).status).toBe(200)
}
const ready = (base: string, name?: string) => until('its index is ready', async () => {
  const { own } = await page(base)
  return own?.state === 'ready' && own.waiting === 0 && own.name !== name
})
const over = (name: string) => google.documentsOf(name).map(({ data }) => data)
const QUESTION = 'How much is the refund, and from which account is it paid?'

test('its vectors go there and no word, and everybody finds the same as before', async () => {
  const base = await newBase()
  const before = { sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }
  expect(before.olga.length).toBe(before.sven.length + 1)
  expect(await tryIt(base)).toMatchObject({ status: 200, ok: true, found: null, wrote: { foundAfterMs: expect.any(Number) } })
  expect(await save(base)).toMatchObject({ status: 200 })
  await agree(base)
  await ready(base)
  const { own } = await page(base)
  expect(own).toMatchObject({ state: 'ready', documents: 5, waiting: 0, problem: null })
  const calls = google.called()
  expect({ sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }).toEqual(before)
  expect(google.called()).toBeGreaterThan(calls)
  expect(over(own.name)).toHaveLength(own.parts)
  for (const word of ['euros', 'refund', 'Friday', 'finance-head', IBAN, CARD]) expect([word, google.calls.some(({ body }) => body.includes(word))]).toEqual([word, false])
  expect(await api('olga', 'GET', `/knowledge-bases/${base}`)).toMatchObject({ index: { use: 'write', store: 'vertex-ai-search', texts: false } })
})

test('its texts go there only after two administrators have said why, without what the rules of the area keep here, and the way back takes them out again', async () => {
  const base = await newBase()
  const before = { sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }
  expect(await save(base)).toMatchObject({ status: 200 })
  await agree(base)
  await ready(base)
  const first = (await page(base)).own.name

  expect(await save(base, { texts: { reason: 'short' } })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.texts.reason' }] } })
  const texts = { texts: { reason: 'The words are looked for there, too' } }
  // a test needs no reason yet, and brings texts of its own
  const from = google.calls.length
  expect(await tryIt(base, { texts: {} })).toMatchObject({ status: 200, ok: true })
  expect(google.calls.slice(from).some(({ body }) => body.includes('The first part of the test of the index.'))).toBe(true)
  expect(await save(base, texts)).toMatchObject({ status: 200, state: 'waits' })
  expect((await page(base)).own.name).toBe(first)
  expect(over(first).some(({ text }) => text !== undefined)).toBe(false)
  await agree(base)
  await ready(base, first)
  const { own } = await page(base)
  expect(() => google.documentsOf(first)).toThrow()
  const there = over(own.name)
  expect(there.find(({ title }) => title === 'refund')?.text).toContain('The refund is 80 euros for a night.')
  // the number of the account is covered, and the part with the number of a card is there with its vector alone
  expect(there.find(({ title }) => title === 'account')?.text).toMatch(/is paid from the account (?!DE89)/)
  expect(there.filter(({ text }) => text === undefined)).toHaveLength(1)
  for (const hidden of [IBAN, CARD, 'finance-head']) expect([hidden, google.calls.some(({ body }) => body.includes(hidden))]).toEqual([hidden, false])
  expect({ sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }).toEqual(before)
  expect(google.calls.some(({ path, body }) => path.includes(':search') && body.includes(QUESTION))).toBe(true)
  expect(await api('olga', 'GET', `/knowledge-bases/${base}`)).toMatchObject({ index: { use: 'write', texts: true } })
  // nobody finds the board's part over there who may not see it
  expect((await search('sven', base, QUESTION)).join()).not.toContain('900 euros')

  // a document goes, and its text goes over there, too
  expect((await api('olga', 'POST', `/knowledge-bases/${base}/changes`, { remove: ['refund'] })).status).toBe(201)
  await until('nobody finds it', async () => !(await search('sven', base, QUESTION)).join().includes('80 euros'))

  const back = await api('ada', 'POST', `/knowledge-bases/${base}/index/take-away`, { replaces: (await page(base)).now.change, reason: 'We do not need it any more' })
  expect(back.status).toBe(200)
  if (back.state === 'waits') await api('max', 'GET', '/settings/proposals').then(({ proposals }) => api('max', 'POST', `/settings/proposals/${proposals[0].id}/approve`, { digest: proposals[0].digest }))
  await until('nothing of it is there any more', async () => {
    try {
      google.documentsOf(own.name)
      return false
    } catch {
      return true
    }
  })
  expect(await search('olga', base, QUESTION)).toContain('The board gets a refund of 900 euros.')
})

test('a corpus of the RAG Engine takes nothing but texts, so it gets none without a reason, and what it has is the same for everybody as before', async () => {
  const rag = await startRagEngine()
  try {
    const base = await newBase()
    const before = { sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }
    const at: JsonObject = { store: 'rag-engine', region: 'europe-west3', url: rag.url }
    const keyFile = async (more: JsonObject) => ({ settings: settings({ ...at, ...more }), secret: { key: rag.keyFile() }, replaces: (await page(base)).now?.change ?? null })
    const put = async (more: JsonObject) => api('ada', 'PUT', `/knowledge-bases/${base}/index`, { ...(await keyFile(more)), reason: 'Our texts stand in one place' })
    expect(await put({})).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.texts', message: expect.stringContaining('RAG Engine makes its vectors itself, so it needs the texts of the documents.') }] } })
    expect(await api('ada', 'POST', `/knowledge-bases/${base}/index/test`, await keyFile({ texts: {} }))).toMatchObject({ status: 200, ok: true, tooMuch: [], wrote: { foundAfterMs: expect.any(Number) } })
    // the small one of the test does not stay
    await until('it is gone', async () => rag.corpora().length === 0)
    const saved = await put({ texts: { reason: 'Our contract with Google allows it' } })
    expect(saved.status).toBe(200)
    if (saved.state === 'waits' || (await page(base)).now?.secret === 'missing') {
      const { connection } = await page(base)
      const { proposals } = await api('max', 'GET', '/settings/proposals')
      const asked = (proposals as Array<{ id: string; name: string; digest: string }>).find(({ name }) => name === `connections.${connection}`)
      if (asked) expect(await api('max', 'POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest })).toMatchObject({ state: 'changed' })
      expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: { key: rag.keyFile() } })).status).toBe(200)
    }
    await ready(base)
    const [corpus] = rag.corpora()
    const texts = rag.filesOf(corpus!.id).map(({ text }) => text)
    // of the document with the number of a card nothing may leave, so there is no file of it
    expect([rag.corpora().length, texts.length, corpus!.title]).toEqual([1, 4, (await page(base)).own.name])
    expect(texts.find((text) => text.includes('80 euros'))).toBeDefined()
    // the number of the account is covered
    expect(texts.find((text) => text.includes('is paid from the account'))).not.toContain(IBAN)
    for (const hidden of [IBAN, CARD, 'finance-head']) expect([hidden, rag.calls.some(({ body }) => body.includes(hidden))]).toEqual([hidden, false])
    expect({ sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }).toEqual(before)
    expect((await search('sven', base, QUESTION)).join()).not.toContain('900 euros')

    // the page of the connections asks for the same corpus, by its number
    const { connection } = await page(base)
    expect(await api('ada', 'POST', `/connections/${connection}/test`)).toMatchObject({ status: 200, ok: true })

    // away for a while, and nobody notices
    rag.order({ fault: 'unavailable', times: 1_000 })
    expect({ sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }).toEqual(before)
    rag.settle()
    const back = await api('ada', 'POST', `/knowledge-bases/${base}/index/take-away`, { replaces: (await page(base)).now.change, reason: 'We do not need it any more' })
    expect(back.status).toBe(200)
    if (back.state === 'waits') await api('max', 'GET', '/settings/proposals').then(({ proposals }) => api('max', 'POST', `/settings/proposals/${proposals[0].id}/approve`, { digest: proposals[0].digest }))
    await until('nothing of it is there any more', async () => rag.corpora().length === 0)
    expect(await search('olga', base, QUESTION)).toEqual(before.olga)
  } finally {
    await rag.close()
  }
})

test.skipIf(!(await serverHasVector()))('from pgvector to Vertex AI Search, to the RAG Engine and back: people go on searching all the time, and find the same', async () => {
  const admin = new URL(process.env.TEST_DATABASE_URL!)
  const database = `nexgile_test_moves_${crypto.randomUUID().slice(0, 8)}`
  const server = new SQL(admin.href, { max: 1 })
  const rag = await startRagEngine()
  let isOver = false
  try {
    await server.unsafe(`create role ${database} login password 'made-up-password'`)
    await server.unsafe(`create database ${database} owner ${database}`)
    const inside = new SQL(Object.assign(new URL(admin), { pathname: `/${database}` }).href, { max: 1 })
    await inside`create extension vector`
    await inside.close()
    const pgvector = { settings: { use: 'write', store: 'pgvector', sign_in: 'password', host: admin.hostname, port: Number(admin.port || 5432), user: database, database, tls: 'off' }, secret: { password: 'made-up-password' } }
    const stores = [
      pgvector,
      { settings: settings(), secret: { key: google.keyFile() } },
      { settings: settings({ store: 'rag-engine', region: 'europe-west3', url: rag.url, texts: { reason: 'Our contract with Google allows it' } }), secret: { key: rag.keyFile() } },
      pgvector,
    ]
    const base = await newBase()
    const before = { sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }
    let asked = 0
    const wrong: unknown[] = []
    const people = (async () => {
      while (!isOver) {
        const now = { sven: await search('sven', base, QUESTION), olga: await search('olga', base, QUESTION) }
        asked += 2
        if (JSON.stringify(now) !== JSON.stringify(before)) wrong.push(now)
        await Bun.sleep(20)
      }
    })()
    const approve = async (name: string) => {
      const { proposals } = await api('max', 'GET', '/settings/proposals')
      const waits = (proposals as Array<{ id: string; name: string; digest: string }>).find((one) => one.name === `connections.${name}`)
      if (waits) expect(await api('max', 'POST', `/settings/proposals/${waits.id}/approve`, { digest: waits.digest })).toMatchObject({ state: 'changed' })
    }
    for (const [at, { settings: its, secret }] of stores.entries()) {
      expect(await api('ada', 'PUT', `/knowledge-bases/${base}/index`, { settings: its, secret, replaces: (await page(base)).now?.change ?? null, reason: 'Our vectors stand in one place' })).toMatchObject({ status: 200 })
      const { connection } = await page(base)
      await approve(connection)
      if ((await page(base)).now.secret === 'missing') expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: secret })).status).toBe(200)
      await ready(base)
      expect((await page(base)).own).toMatchObject({ state: 'ready', documents: 5, problem: null })
      await Bun.sleep(200)
      if (at === stores.length - 1) break
      expect((await api('ada', 'POST', `/knowledge-bases/${base}/index/take-away`, { replaces: (await page(base)).now.change, reason: 'Another store takes its place' })).status).toBe(200)
      await approve(connection)
      await until('nothing of it is there any more', async () => (await page(base)).now === null)
    }
    isOver = true
    await people
    expect(wrong).toEqual([])
    expect(asked).toBeGreaterThan(40)
    expect(rag.corpora()).toEqual([])
  } finally {
    isOver = true
    await rag.close()
    await server.unsafe(`drop database if exists ${database} with (force)`)
    await server.unsafe(`drop role if exists ${database}`)
    await server.close()
  }
})
