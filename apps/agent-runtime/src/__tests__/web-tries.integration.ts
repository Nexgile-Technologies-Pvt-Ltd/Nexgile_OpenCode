/**
 * "Search in the web" on the page that says where everything runs (APP-4, #2149), over its routes, with the real program and its real engine against the
 * made-up web: what each service finds and answers, that the sites of the connection hold, what never goes out, what stands in the record, and who may not.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type FakeWeb, startFakeWeb } from '../../../../infra/dev/fake-web.ts'
import { KEYS, SEARCH_AT } from '../../../../infra/dev/fake-web/searches.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let web: FakeWeb
let t: TestInstallation
let program: Program
const who = {} as Record<'ada' | 'otto' | 'bea' | 'audrey' | 'sam', TestCaller>

/** `finance` runs no code of its own: its places for code would stand beside those for browsers. */
const WITHOUT_CODE = { finance: ['sealed_box'] } as const

beforeAll(async () => {
  web = await startFakeWeb()
  const line = (settings: object, more: object = { test: true }) => JSON.stringify({ kind: 'web', settings: { sites: ['customs.example.test', 'post.example.test'], ...settings }, ...more })
  const search = (service: 'brave' | 'perplexity') => ({ search: service, url: `${web.url}${SEARCH_AT[service]}`, tls: 'off' })
  const [BRAVE, PERPLEXITY] = [{ secret: { env: 'BRAVE_KEY' } }, { secret: { env: 'PERPLEXITY_KEY' } }]
  t = await createInstallation((text) => `${text
    .replace(/^( {2}finance:\n)/m, `$1    forTests: true
    features: [web, computers, settings]
    connections:
      press: ${line({ ...search('brave'), country: 'DE', never: ['post.example.test'] }, { test: true, ...BRAVE })}
      answers: ${line(search('perplexity'), { test: true, ...PERPLEXITY })}
      live: ${line(search('brave'), BRAVE)}
      pages: ${line({ browser: true, sites: ['customs.example.test', 'portal.example.test'] })}
`)
    .replace(/^( {2}sales:\n)/m, `$1    features: [web, sealed_box]\n    connections: { press: ${line(search('brave'), { test: true, ...BRAVE })} }\n`)}network:
  otherProxies: [{ hosts: [.example.test], proxy: "${web.url}" }]
  certificates: [./web.pem]
`, undefined, { off: WITHOUT_CODE })
  await writeFile(join(t.folder, 'web.pem'), web.authority.certificate)
  program = await t.start({ fetch: undefined, env: { ...t.env, BRAVE_KEY: KEYS.brave, PERPLEXITY_KEY: KEYS.perplexity } })
  Object.assign(who, {
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), otto: await addPerson(program, 'Otto', { finance: ['operator'], sales: ['operator'] }), bea: await addPerson(program, 'Bea', { finance: ['builder'] }),
    audrey: await addPerson(program, 'Audrey', { finance: ['auditor'] }), sam: await addPerson(program, 'Sam', { sales: ['administrator'] }),
  })
})
afterAll(async () => {
  await t?.drop()
  await web?.close()
})
beforeEach(() => web.web.searches.settle())

const path = (connection: string, area = 'finance') => `/api/v1/areas/${area}/connections/${connection}/tries`
const start = (action: string, input: object, { connection = 'press', by = who.otto, area = 'finance', id = crypto.randomUUID() as string } = {}) => call(program, by, 'POST', path(connection, area), { id, action, input })
const look = async (id: string, connection = 'press') => (await call(program, who.otto, 'GET', `${path(connection)}/${id}`)).body
async function tried(action: string, input: object, connection = 'press'): Promise<any> {
  const { status, body } = await start(action, input, { connection })
  if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
  let seen: any
  await until(`${action} is tried`, async () => (seen = await look(body.id, connection)).state !== 'works')
  return { id: body.id, ...seen }
}
const refusal = ({ status, body }: { status: number; body: any }) => [status, body.error?.reason ?? null]
const where = async (by = who.otto, area = 'finance') => (await call(program, by, 'GET', `/api/v1/areas/${area}/outside-places`)).body
const lastAsked = () => web.web.searches.asked.at(-1)!

test('the page hears with which services the area searches, what each finds, and on how many sites', async () => {
  const seen = await where()
  expect(seen).toMatchObject({ isForTests: true, code: null, browsers: { is: 'none' }, sites: 2, refused: null })
  expect(seen.searches.toSorted((a: any, b: any) => a.connection.localeCompare(b.connection))).toEqual([
    { connection: 'answers', service: 'perplexity', name: 'Perplexity', finds: ['pages'], answers: true, sites: 2, country: null, forTests: true },
    { connection: 'live', service: 'brave', name: 'Brave Search', finds: ['pages', 'news', 'pictures', 'videos'], answers: false, sites: 2, country: null, forTests: false },
    { connection: 'press', service: 'brave', name: 'Brave Search', finds: ['pages', 'news', 'pictures', 'videos'], answers: false, sites: 2, country: 'DE', forTests: true },
  ])
  expect(await where(who.sam, 'sales')).toMatchObject({ isForTests: false, browsers: null, sites: null, searches: [{ connection: 'press' }] })
  // no key and no address of a service
  for (const secret of [...Object.values(KEYS), web.url]) expect(JSON.stringify(seen)).not.toContain(secret)
})

test('a search finds pages, news, pictures and videos on the allowed sites, for the country and the time that somebody chose', async () => {
  const pages = await tried('pages', { words: 'customs office Hamburg', country: 'AT' })
  expect(pages).toMatchObject({ state: 'done', problem: null, asks: null })
  expect(pages.output.value[0]).toMatchObject({ title: 'Customs office Hamburg', address: 'https://customs.example.test/offices/hamburg' })
  expect(lastAsked()).toMatchObject({ service: 'brave', country: 'AT' })
  await tried('pages', { words: 'customs office Hamburg' })
  expect(lastAsked()).toMatchObject({ country: 'DE' })
  for (const [what, has] of [['news', 'by'], ['pictures', 'width'], ['videos', 'length']] as const) {
    const { output, state } = await tried(what, { words: 'customs Hamburg' })
    expect([what, state, output.value.length > 0, output.value.every((one: any) => new URL(one.address).hostname === 'customs.example.test' && one[has] !== undefined)]).toEqual([what, 'done', true, true])
  }
  // the clock of the made-up world is not that of this test, so only what was asked counts
  await tried('news', { words: 'customs Hamburg', since: 'week' })
  expect(lastAsked()).toMatchObject({ finds: 'news', since: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })
})

test('a service that answers itself gives its answer with sources on the allowed sites, and nothing with a source elsewhere', async () => {
  const { output, id } = await tried('answer', { question: 'When does customs in Hamburg open?' }, 'answers')
  expect(output.value.answer).toMatch(/\[1\]/)
  expect(output.value.sources.length).toBeGreaterThan(0)
  expect(output.value.sources.every(({ address }: { address: string }) => /^https:\/\/(customs|post)\.example\.test\//.test(address))).toBe(true)
  // what a stranger wrote is marked as that in the record
  const { events } = (await call(program, who.otto, 'GET', `/api/v1/areas/finance/runs/${id}/events?limit=500`)).body
  expect(JSON.stringify(events)).toContain('It is a text of a stranger')
  web.web.searches.order('perplexity', 'outside', 1)
  const elsewhere = await tried('answer', { question: 'When does customs in Hamburg open?' }, 'answers')
  expect(JSON.stringify(elsewhere.output)).not.toMatch(/elsewhere|outside\.example/)
})

test('what never may go out does not, and the try stands in the record as every run does', async () => {
  const before = web.web.searches.asked.length
  for (const never of ['DE89 3704 0044 0532 0130 00', 'max@acme.test']) {
    expect(await tried('pages', { words: `customs Hamburg ${never}` })).toMatchObject({ state: 'failed', output: null, problem: { code: 'content', message: expect.stringContaining('may not leave this area for the web, so nothing was asked there') } })
  }
  expect(web.web.searches.asked).toHaveLength(before)
  const { id } = await tried('pages', { words: 'customs Hamburg' })
  const get = async (what: string) => (await call(program, who.otto, 'GET', `/api/v1/areas/finance/runs/${id}${what}`)).body
  const [run, { events }] = [await get(''), await get('/events?limit=500')]
  expect(run).toMatchObject({ isTest: true, startedBy: { kind: 'person', id: who.otto.id } })
  expect(events.map(({ event }: { event: { type: string } }) => event.type)).toEqual(expect.arrayContaining(['action.asked', 'action.done', 'run.finished']))
  const rows = JSON.stringify([run, events, await t.owner`select * from run_events where run_id = ${id}`])
  for (const key of Object.values(KEYS)) expect(rows).not.toContain(key)
})

test('a stop of the area holds a try too, and it goes on when the stop is taken away', async () => {
  const { status, body } = await call(program, who.otto, 'POST', '/api/v1/areas/finance/stops', { covers: 'area', id: null, form: 'pause', reason: 'We look first.' })
  expect([status, body.stop?.stopId]).toEqual([201, expect.any(String)])
  const before = web.web.searches.asked.length
  const begun = await start('pages', { words: 'customs Hamburg' })
  await until('it waits', async () => (await look(begun.body.id)).state === 'waits')
  expect(web.web.searches.asked).toHaveLength(before)
  expect((await call(program, who.otto, 'DELETE', `/api/v1/areas/finance/stops/${body.stop.stopId}`, { reason: 'All is well.' })).status).toBeLessThan(300)
  await until('it is done', async () => (await look(begun.body.id)).state === 'done')
  expect(web.web.searches.asked).toHaveLength(before + 1)
})

test('nobody tries what a connection does not do, in an area or with a connection for real work, or without the role', async () => {
  const input = { words: 'customs Hamburg' }
  const before = web.web.searches.asked.length
  expect(refusal(await start('pages', input, { connection: 'live' }))).toEqual([409, 'connection_not_for_tests'])
  expect(refusal(await start('pages', input, { area: 'sales' }))).toEqual([409, 'area_not_for_tests'])
  // one without a search, a question to one that answers none, news from one that finds none, and a word that is no kind of search
  expect(refusal(await start('pages', input, { connection: 'pages' }))).toEqual([404, null])
  expect(refusal(await start('answer', { question: 'When?' }))).toEqual([404, null])
  expect(refusal(await start('news', input, { connection: 'answers' }))).toEqual([404, null])
  expect(refusal(await start('page', { address: 'https://customs.example.test/' }))).toEqual([404, null])
  for (const wrong of [{}, { words: '' }, { ...input, since: 'decade' }, { ...input, sites: ['elsewhere.example'] }]) expect([wrong, (await start('pages', wrong)).status]).toEqual([wrong, 400])
  expect((await start('pages', input, { by: who.audrey })).status).toBe(403)
  expect((await start('pages', input, { by: who.sam })).status).toBe(404)
  // a country that is none is said by the search itself
  expect(await tried('pages', { ...input, country: '12' })).toMatchObject({ state: 'failed', problem: { message: 'A country is its two letters, such as "DE".' } })
  expect(web.web.searches.asked).toHaveLength(before)
  const { status, body } = await start('pages', input, { by: who.bea })
  expect(status).toBe(200)
  await until('the builder sees it', async () => (await look(body.id)).state === 'done')
})

test('the same try sent twice is one, and it is seen only at its own connection', async () => {
  const id = crypto.randomUUID()
  const before = web.web.searches.asked.length
  await Promise.all([start('pages', { words: 'post Hamburg' }, { id }), start('pages', { words: 'post Hamburg' }, { id })])
  await until('it is over', async () => (await look(id)).state === 'done')
  expect(web.web.searches.asked).toHaveLength(before + 1)
  expect((await look(id, 'answers')).error.code).toBe('not_found')
})

test('what the service says is told in words: nothing there, and a plan that is used up, for which the try waits', async () => {
  expect(await tried('pages', { words: 'zeppelin' })).toMatchObject({ state: 'done', output: { value: [] } })
  web.web.searches.order('brave', 'used_up', 1)
  const held = await tried('pages', { words: 'customs Hamburg' })
  expect(held).toMatchObject({ state: 'waits', output: null, asks: null, problem: { code: 'day_used_up', message: expect.stringContaining('The quota of this month is used up.') } })
})
