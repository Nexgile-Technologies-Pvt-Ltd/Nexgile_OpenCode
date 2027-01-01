/** Links to files that stay in the system in which they lie (STP-7), in the running program: from where an area takes them, in all ways, and that a link gets around nothing. */
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type FakeLargeFiles, manyRows, ofBytes, startFakeLargeFiles } from '../../../../infra/dev/fake-large-files.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const GB = 1024 ** 3
const AREA = '/api/v1/areas/finance'
const FIELDS = `    invoice: { type: string, format: file, title: Invoice, max_bytes: 104857600 }
    letter: { type: string, format: file, title: Letter, max_bytes: 1048576 }
    papers: { type: array, maxItems: 30, items: { type: string, format: file } }
`
const START = '- { id: by-hand, kind: manual, open_to: [role:clerk] }\n  - { id: from-shop, kind: api }\n  - { id: archived, kind: event, proof: access_key }'
const reason = 'Whole halls are measured.'

let t: TestInstallation
let program: Program
let away: FakeLargeFiles
let [ada, max, olga, anna, shop, other] = [NOBODY, NOBODY, NOBODY, NOBODY, NOBODY, NOBODY] as TestCaller[]

beforeAll(async () => {
  away = startFakeLargeFiles()
  const inArea = `    features: [files, settings]
    linkPlaces: { plans: { title: "Store · Plans", connection: store, below: plans } }
    connections:
      store: { kind: http, settings: { url: "${away.url}", sign_in: bearer }, secret: { env: STORE_KEY } }
      second-store: { kind: http, settings: { url: "${away.url}", sign_in: bearer }, secret: { env: STORE_KEY } }
`
  t = await createInstallation((text) => text.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin\n${inArea}`).replace('    timeZone: America/New_York\n', '    timeZone: America/New_York\n    features: [files]\n'), undefined, { off: ['event_addresses'] })
  program = await t.start({ env: { ...t.env, STORE_KEY: away.key.replace('Bearer ', '') } })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'], sales: ['operator'] })
  anna = await addPerson(program, 'Anna', { finance: ['auditor'] })
  shop = await addKey(program, 'finance', 'builder')
  other = await addKey(program, 'finance', 'builder')
  await activate(program, workflow({ more: FIELDS, triggers: START }))
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await away?.stop()
})
beforeEach(() => {
  away.files.clear()
  away.fail([])
  away.files.set('plans/Hall 2/measurements.csv', manyRows(3 * GB))
  away.files.set('plans/letter.txt', ofBytes(new TextEncoder().encode('Dear all'), 'text/plain'))
  away.files.set('secret/wages.csv', ofBytes(new TextEncoder().encode('name;wage\n'), 'text/csv'))
})

const link = (path: string, more: { who?: TestCaller; place?: string; area?: string } = {}) => call(program, more.who ?? shop, 'POST', `${more.area ?? AREA}/files/links`, { place: more.place ?? 'plans', path })
const linked = async (path: string): Promise<string> => {
  const { status, body } = await link(path)
  expect([status, body.error]).toEqual([201, undefined])
  return body.id
}
const start = (input: object) => call(program, shop, 'POST', `${AREA}/workflows/returns/runs`, { input: { order: crypto.randomUUID(), ...input } })
const event = (input: object) => call(program, shop, 'POST', '/api/v1/events/finance.orders.returns.archived', { order: crypto.randomUUID(), ...input })
const saidOf = ({ status, body }: { status: number; body: any }) => [status, ...(body?.error ? [body.error.reason ?? body.error.code, ...(body.error.fields ?? []).map(({ field, code }: any) => `${field}: ${code}`)] : [])]
const of = (id: string, what = '', who = olga) => call(program, who, 'GET', `${AREA}/files/${id}${what}`)
/** As an operator reads it. */
const givenIn = async (run: string) => {
  await until('the file stands in the record', async () => (await seen(run)) !== undefined)
  return seen(run)
}
const seen = async (run: string) => (await call(program, olga, 'GET', `${AREA}/runs/${run}/events`)).body.events.map(({ event }: any) => event).find(({ type }: any) => type === 'file.given')
const settings = async (name: string) => (await call(program, ada, 'GET', `${AREA}/settings`)).body.settings.find((one: any) => one.name === name)
const change = async (name: string, value: unknown, who = ada) => call(program, who, 'PUT', `${AREA}/settings/${name}`, { value, replaces: (await settings(name))?.change?.number ?? null, reason })
const back = async (name: string, to: number) => call(program, ada, 'POST', `${AREA}/settings/${name}/back`, { to, replaces: (await settings(name)).change.number, reason })

test('the form of a start and the settings say from where links are taken', async () => {
  expect((await call(program, olga, 'GET', `${AREA}/starts/orders.returns.by-hand/form`)).body.files.links).toEqual([{ place: 'plans', title: 'Store · Plans' }])
  expect((await settings('linkPlaces.plans')).value).toEqual({ title: 'Store · Plans', connection: 'store', below: 'plans' })
})

describe('a file of 3 GB', () => {
  test('begins a run by its number, stays where it is, and the record says where that is', async () => {
    const before = away.bytesSent()
    const { status, body } = await link('Hall 2/measurements.csv')
    expect(status).toBe(201)
    expect(body).toMatchObject({ name: 'measurements.csv', type: 'text/csv', size: 3 * GB, state: 'ready', digest: null, received: 0, linked: { place: 'Store · Plans', path: 'Hall 2/measurements.csv', stays: true } })
    // the field takes the largest files there are, so it takes a link to a larger one
    const run = await start({ invoice: body.id })
    expect(saidOf(run)).toEqual([201])
    expect(await givenIn(run.body.runId)).toMatchObject({
      v: 2, field: 'invoice', name: 'measurements.csv', size: 3 * GB, digest: null, lookedBy: null, link: { place: 'plans', title: 'Store · Plans', connection: 'store', path: 'Hall 2/measurements.csv', stays: true, looksItself: false },
    })
    // a look into it, and all of that
    expect(away.bytesSent() - before).toBeLessThan(4 * 1024 * 1024)
  })

  test('shows its first rows, and does not leave by the way of the files that are here', async () => {
    const id = await linked('Hall 2/measurements.csv')
    await start({ invoice: id })
    const table = await of(id, '/table')
    expect(table).toMatchObject({ status: 200, body: { columns: 3, isWhole: false } })
    expect(table.body.rows).toHaveLength(20)
    expect(table.body.rows[0].cells.map((cell: string) => cell.trim())).toEqual(['row', 'place', 'value'])
    const lines = await of(id, '/lines')
    expect(lines).toMatchObject({ status: 200, body: { isWhole: false } })
    expect(lines.body.lines[0]).toStartWith('row | place | value')
    expect(await of(id, '/content')).toMatchObject({ status: 409, body: { error: { reason: 'file_elsewhere', message: expect.stringContaining('Store · Plans') } } })
  })

  test('comes with an event as well, and a field that wants small files takes none', async () => {
    const came = await event({ papers: [{ link: { place: 'plans', path: 'Hall 2/measurements.csv' } }] })
    expect(saidOf(came)).toEqual([202])
    expect(saidOf(await event({ letter: { link: { place: 'plans', path: 'Hall 2/measurements.csv' } } }))).toEqual([400, 'input_wrong', 'letter: file_too_large'])
    expect(saidOf(await start({ letter: await linked('Hall 2/measurements.csv') }))).toEqual([400, 'input_wrong', 'letter: file_too_large'])
    expect(saidOf(await event({ letter: { link: { place: 'plans', path: 'nothing.csv' } } }))).toEqual([400, 'input_wrong', 'letter: link_refused'])
    expect(saidOf(await event({ letter: { link: { place: 'elsewhere', path: 'nothing.csv' } } }))).toEqual([400, 'input_wrong', 'letter: place_unknown'])
    expect(saidOf(await event({ letter: { link: 'plans' } }))).toEqual([400, 'input_wrong', 'letter: file_wrong'])
  })

  test('says that it is another one by now, and not that it is lost', async () => {
    const id = await linked('Hall 2/measurements.csv')
    const run = await start({ invoice: id })
    expect(run.status).toBe(201)
    away.files.set('plans/Hall 2/measurements.csv', manyRows(2 * GB))
    expect(await of(id, '/table')).toMatchObject({ status: 409, body: { error: { reason: 'file_changed_there' } } })
  })
})

test('a small file comes in as a copy, and is as every other one', async () => {
  const id = await linked('letter.txt')
  expect((await of(id, '', shop)).body).toMatchObject({ state: 'ready', size: 8, digest: expect.stringMatching(/^[0-9a-f]{64}$/), linked: { place: 'Store · Plans', path: 'letter.txt', stays: false } })
  const run = await start({ letter: id })
  expect(run.status).toBe(201)
  away.files.clear()
  expect(await of(id, '/content')).toMatchObject({ status: 200 })
  expect(await givenIn(run.body.runId)).toMatchObject({ v: 2, digest: expect.stringMatching(/^[0-9a-f]{64}$/), link: { stays: false } })
})

describe('a link gets around nothing', () => {
  test('nobody reads beside the place, and each no says why', async () => {
    const reasons = async (path: string, more = {}) => saidOf(await link(path, more))
    expect(await reasons('../secret/wages.csv')).toEqual([422, 'link_not_below'])
    expect(await reasons(`${away.url}/secret/wages.csv`)).toEqual([422, 'link_not_below'])
    expect(await reasons('https://files.test/wages.csv')).toEqual([422, 'link_not_below'])
    expect(await reasons('nothing.csv')).toEqual([422, 'link_not_there'])
    expect(await reasons('letter.txt', { place: 'elsewhere' })).toEqual([400, 'place_unknown'])
    expect(await reasons('letter.txt', { place: 'constructor' })).toEqual([400, 'place_unknown'])
    expect(await reasons('letter.txt', { area: '/api/v1/areas/sales', who: olga })).toEqual([400, 'place_unknown'])
  })

  test('only who may begin something hands one in, and it is of nobody else until a run has it', async () => {
    expect((await link('letter.txt', { who: NOBODY })).status).toBe(401)
    expect((await link('letter.txt', { who: anna })).status).toBe(403)
    const id = await linked('letter.txt')
    for (const who of [other, olga, ada]) expect((await of(id, '', who)).status).toBe(404)
    expect(saidOf(await call(program, other, 'POST', `${AREA}/workflows/returns/runs`, { input: { order: crypto.randomUUID(), letter: id } }))).toEqual([400, 'input_wrong', 'letter: file_unknown'])
  })

  test('a connection that a person holds back gives nothing until it goes on', async () => {
    const id = await linked('Hall 2/measurements.csv')
    await start({ invoice: id })
    const stop = await call(program, olga, 'POST', `${AREA}/stops`, { covers: 'connection', id: 'store', form: 'pause', reason: 'We look into it' })
    expect(stop.status).toBe(201)
    const asked = away.asked.length
    expect(saidOf(await link('letter.txt'))).toEqual([503, 'link_away'])
    expect(saidOf(await event({ letter: { link: { place: 'plans', path: 'letter.txt' } } }))[0]).toBe(503)
    expect(saidOf(await of(id, '/table'))).toEqual([503, 'link_away'])
    expect(away.asked).toHaveLength(asked)
    expect((await call(program, olga, 'DELETE', `${AREA}/stops/${stop.body.stop.stopId}`, { reason: 'All is well' })).status).toBe(204)
    expect((await of(id, '/table')).status).toBe(200)
  })

  test('two administrators say where links lead, and one takes a place away: at once, also for a run that has its file', async () => {
    const wages = { title: 'Store · Wages', connection: 'store', below: 'secret' }
    const agree = async () => {
      const { proposals: [asked] } = (await call(program, max, 'GET', `${AREA}/settings/proposals`)).body
      expect((await call(program, max, 'POST', `${AREA}/settings/proposals/${asked.id}/approve`, { digest: asked.digest })).body.state).toBe('changed')
    }
    expect(saidOf(await change('linkPlaces.wages', wages, olga))).toEqual([403, 'forbidden'])
    // nobody here would look for viruses in what comes from there
    expect((await change('linkPlaces.wages', { ...wages, looksItself: true })).body).toMatchObject({ state: 'waits' })
    expect(saidOf(await link('wages.csv', { place: 'wages' }))).toEqual([400, 'place_unknown'])
    await agree()
    expect((await link('wages.csv', { place: 'wages' })).status).toBe(201)
    expect((await change('linkPlaces.X', wages)).status).toBe(404)
    for (const [value, field] of [[{ ...wages, connection: 'nobody' }, 'value.connection'], [{ ...wages, title: ' ' }, 'value.title'], [{ ...wages, more: 1 }, 'value.more']] as const) expect((await change('linkPlaces.x', value)).body.error).toMatchObject({ code: 'bad_request', fields: [{ field }] })

    const id = await linked('Hall 2/measurements.csv')
    await start({ invoice: id })
    expect((await of(id, '/table')).status).toBe(200)
    // elsewhere with the same account, and later the same over "take away" and "make anew"
    const elsewhere = { title: 'Store · Plans', connection: 'store', below: 'secret' }
    expect((await change('linkPlaces.plans', elsewhere)).body.state).toBe('waits')
    expect((await back('linkPlaces.wages', 0)).body.state).toBe('changed')
    expect(saidOf(await link('wages.csv', { place: 'wages' }))).toEqual([400, 'place_unknown'])
    expect((await change('linkPlaces.wages', { ...wages, below: 'plans' })).body.state).toBe('waits')
  })

  test('without any place that leads over a connection, a run that has its file from there gets nothing more', async () => {
    expect((await change('linkPlaces.halls', { title: 'Store · Halls', connection: 'second-store', below: 'plans' })).body.state).toBe('changed')
    const { body: { id } } = await link('Hall 2/measurements.csv', { place: 'halls' })
    await start({ invoice: id })
    expect((await of(id, '/table')).status).toBe(200)
    expect((await back('linkPlaces.halls', 0)).body.state).toBe('changed')
    expect(await of(id, '/table')).toMatchObject({ status: 409, body: { error: { reason: 'file_not_given' } } })
  })
})
