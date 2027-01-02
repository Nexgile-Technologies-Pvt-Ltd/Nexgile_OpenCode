/** Settings of an area that administrators change in the Console (BAS-2, #1981), with the real program: its routes, two copies of it, and the way back into a file. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MOST_ALERTS } from '@nexgile/agent-runtime/alerts'
import { sealSetting } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { MOST_ADDRESSES } from '@nexgile/agent-runtime/event-addresses'
import { MOST_LINK_PLACES } from '@nexgile/agent-runtime/files'
import { MOST_FACTS } from '@nexgile/agent-runtime/models'
import { MOST_SCHEDULES } from '@nexgile/agent-runtime/schedules'
import { MOST_SECRETS } from '@nexgile/agent-runtime/secrets'
import { addSetting, holdSettings } from '@nexgile/agent-runtime/store'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { MOST_PLANNED } from '@nexgile/agent-runtime/usage'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { MOST_MODEL_CONNECTIONS } from '../area-settings/model-connections.ts'
import { SETTINGS_OF_PAGES, type SettingOfPages } from '../area-settings/names.ts'
import { AREA_FEATURES } from '../features.ts'
import { main } from '../main.ts'
import type { Part } from '../parts.ts'
import type { PartsBase, Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { readSettings } from '../settings.ts'
import { withPartsHere } from './all-parts.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { nightly } from './schedule-things.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

const SECRET = 'sk-made-up-secret-of-the-settings-test-000000000000'
const MODELS = `models:
  connections:
    house: { kind: openai-compatible, address: https://models.example.com/v1, key: { env: MODEL_KEY } }
    other: { kind: openai-compatible, address: https://other.example.com/v1, key: none }
  areas:
    finance:
      # the small one was too weak
      main: { connection: house, model: large }
      judge: { connection: other, model: small }
`
/** The lines of the area `finance` that a test begins with. */
const lines = (...more: string[]) => (text: string) => text.replace(/^( {4})timeZone: /m, `${['features: [settings]', 'observationDays: 90 # as the works council asked', ...more].map((line) => `$1${line}\n`).join('')}$1timeZone: `) + MODELS
const RELEASES = 'releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n'
const FINANCE = '/api/v1/areas/finance/settings'
/** An area for tests, beside it. */
const TRIALS = '/api/v1/areas/trials/settings'

const ALL_PARTS = undefined
const ONLY_SETTINGS = ({ areaSettingsPart }: PartsBase): Part[] => [areaSettingsPart]

const installed: TestInstallation[] = []
interface World {
  t: TestInstallation
  program: Program
  ada: TestCaller
  max: TestCaller
}
const world = (...more: string[]): Promise<World> => worldOf(lines(...more))
async function worldOf(change: (text: string) => string, parts: typeof ONLY_SETTINGS | undefined = ONLY_SETTINGS): Promise<World> {
  const t = await createInstallation(change, undefined, { off: ['outside_index'] }) // the one that is turned on a page here
  installed.push(t)
  t.env.MODEL_KEY = SECRET
  const program = await t.start({ parts })
  return { t, program, ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), max: await addPerson(program, 'Max', { finance: ['administrator'] }) }
}
afterAll(async () => {
  for (const t of installed) await t.drop()
})

const list = async (program: Program, who: TestCaller, of = FINANCE): Promise<Record<string, any>> => Object.fromEntries((await call(program, who, 'GET', of)).body.settings.map((one: { name: string }) => [one.name, one]))
const numberOf = async (program: Program, who: TestCaller, name: string, of = FINANCE): Promise<number | null> => (await list(program, who, of))[name]?.change?.number ?? null
/** Changes it, as somebody who has seen the newest change. */
async function set(program: Program, who: TestCaller, name: string, value: unknown, reason = 'For a test', of = FINANCE) {
  return call(program, who, 'PUT', `${of}/${name}`, { value, replaces: await numberOf(program, who, name, of), reason })
}
const refusal = ({ status, body: { error } }: { status: number; body: any }) => ({ status, code: error?.code, reason: error?.reason, fields: error?.fields?.map(({ field }: { field: string }) => field) })

describe('one administrator', () => {
  let w: World
  beforeAll(async () => {
    w = await world('locked: [pageOwners]')
  })

  test('changes a value, sees it work, looks at what is different, and goes back', async () => {
    const { t, program, ada } = w
    expect((await list(program, ada)).observationDays).toEqual({ name: 'observationDays', value: 90, from: 'file', file: 90, may: 'stricter', second: 'looser', forRuns: 'at_once', change: null, problem: null })
    const reason = 'Wir löschen früher 🧾 <b>קצר</b>'
    expect(await call(program, ada, 'PUT', `${FINANCE}/observationDays`, { value: 30, replaces: null, reason })).toMatchObject({ status: 200, body: { state: 'changed', number: 1, proposal: null } })
    const by = { id: ada.id, name: 'Ada' }
    expect((await list(program, ada)).observationDays).toMatchObject({ value: 30, from: 'both', file: 90, change: { number: 1, by, approvedBy: null, reason, replaces: null, backTo: null } })
    expect(program.runtime.areaSettings.of('finance', 'observationDays')).toBe(30)

    expect((await set(program, ada, 'observationDays', 20)).body.number).toBe(2)
    expect((await call(program, ada, 'GET', `${FINANCE}/changes/2`)).body).toMatchObject({ number: 2, replaces: 1, value: 20, isNow: true, differences: [{ path: [], before: 30, after: 20 }] })
    expect((await call(program, ada, 'GET', `${FINANCE}/changes/1?beside=now`)).body).toMatchObject({ value: 30, isNow: false, differences: [{ before: 20, after: 30 }] })

    // a longer time than now needs a second person, also on the way back
    expect((await call(program, ada, 'POST', `${FINANCE}/observationDays/back`, { to: 1, replaces: 2, reason: 'Too short' })).body).toMatchObject({ state: 'waits', number: null })
    const { proposals: [asked] } = (await call(program, w.max, 'GET', `${FINANCE}/proposals`)).body
    expect(asked).toMatchObject({ name: 'observationDays', value: 30, by, backTo: 1, reason: 'Too short', differences: [{ before: 20, after: 30 }] })
    expect((await call(program, w.max, 'POST', `${FINANCE}/proposals/${asked.id}/approve`, { digest: asked.digest })).body).toMatchObject({ state: 'changed', number: 3 })
    expect((await list(program, ada)).observationDays).toMatchObject({ value: 30, change: { number: 3, backTo: 1, by, approvedBy: { id: w.max.id, name: 'Max' } } })
    // nothing is gone, and the record has each of them
    expect((await call(program, ada, 'GET', `${FINANCE}/changes`)).body.changes.map(({ number }: any) => number)).toEqual([3, 2, 1])
    const events = (await t.owner`select type from area_events where area_id = 'finance' and type like 'setting.%' order by number`) as Array<{ type: string }>
    expect(events.map(({ type }) => type)).toEqual(['setting.changed', 'setting.changed', 'setting.proposed', 'setting.changed'])
  })

  test('what a page shows of a setting can be saved again as it is: a page changes one thing in it and sends the whole', async () => {
    const { program, ada } = w
    for (const { name, value, may, change } of Object.values(await list(program, ada))) {
      if (value === null || may === 'locked') continue
      const { status, body } = await call(program, ada, 'PUT', `${FINANCE}/${name}`, { value, replaces: change?.number ?? null, reason: 'x' })
      // who may make calls is for two administrators, whatever the change is
      if (status !== 409) expect([name, body]).toEqual([name, expect.objectContaining({ state: name === 'callMakers' ? 'waits' : 'changed' })])
    }
    const { content } = await list(program, ada)
    const stricter = { ...content.value, places: { ...content.value.places, to_model: { ...content.value.places.to_model, secret: 'refuse' } } }
    expect((await set(program, ada, 'content', stricter)).body).toMatchObject({ state: 'changed' })
    expect((await list(program, ada)).content.value.places.to_model.secret).toBe('refuse')
  })

  test('is refused with the reason and the field, and nothing changes', async () => {
    const { program, ada } = w
    const before = await numberOf(program, ada, 'content')
    const ask = async (name: string, body: unknown, headers?: Record<string, string>) => refusal(await call(program, ada, 'PUT', `${FINANCE}/${name}`, body, headers))
    const good = { value: {}, replaces: before, reason: 'x' }
    expect(await ask('pageOwners', { ...good, value: ['it'] })).toMatchObject({ status: 403, reason: 'locked' })
    expect(await ask('roles', { ...good, value: {} })).toMatchObject({ status: 403, reason: 'only_in_file' })
    for (const name of ['colour', 'models', 'content.places', 'constructor']) expect([name, await ask(name, good)]).toEqual([name, expect.objectContaining({ status: 404, reason: 'unknown' })])
    for (const name of ['__proto__', 'models.a%2Fb', '%3Cb%3E', '%00', `x${'y'.repeat(200)}`]) expect([name, (await ask(name, good)).status]).toEqual([name, 400])
    expect(await ask('content', { ...good, value: { places: { to_model: { email: 'let' } } } })).toMatchObject({ status: 400, reason: 'not_usable', fields: ['value.places.to_model.email'] })
    expect(await ask('observationDays', { ...good, value: 91 })).toMatchObject({ status: 400, reason: 'looser' })
    expect(await ask('observationDays', { ...good, value: '30' })).toMatchObject({ status: 400, reason: 'not_usable', fields: ['value'] })
    expect(await ask('models.main', { ...good, value: { connection: 'house', model: 'x', key: SECRET } })).toMatchObject({ status: 400, reason: 'not_usable' })
    expect(await ask('models.nobody', { ...good, value: { connection: 'mine', model: 'x' } })).toMatchObject({ status: 400, fields: ['value.connection'] })
    // the shape of the request
    for (const [body, field] of [[new Blob([''], { type: 'application/json' }), null], [{}, 'value'], [{ value: 5, reason: 'x' }, 'replaces'], [{ value: 5, replaces: null }, 'reason'], [{ ...good, reason: '  ' }, 'reason'], [{ ...good, reason: 5 }, 'reason'], [{ ...good, value: null }, 'value'], [{ ...good, replaces: '1' }, 'replaces'], [{ ...good, more: 1 }, 'more']] as const) {
      const answer = await call(program, ada, 'PUT', `${FINANCE}/observationDays`, body)
      expect([body, answer.status]).toEqual([body, 400])
      if (field !== null) expect(JSON.stringify(answer.body.error)).toContain(`"${field}`)
    }
    expect((await call(program, ada, 'PUT', `${FINANCE}/observationDays`, new Blob(['{"value": 5'], { type: 'application/json' }))).status).toBe(400)
    expect((await call(program, ada, 'PUT', `${FINANCE}/observationDays`, new Blob([Uint8Array.from([0x7b, 0xff, 0xfe])], { type: 'application/json' }))).status).toBe(400)
    const words = Array.from({ length: 200 }, (_, n) => ({ name: `n${n}`, words: Array.from({ length: 20 }, (_, i) => `${n}-${i}`.padEnd(60, 'x')), then: 'refuse' }))
    expect(await ask('content', { ...good, value: { own: words } })).toMatchObject({ status: 413, reason: 'too_large' })
    // a change that is not there, one of another name, and a proposal that is not there
    expect((await call(program, ada, 'GET', `${FINANCE}/changes/99`)).status).toBe(404)
    expect(refusal(await call(program, ada, 'POST', `${FINANCE}/content/back`, { to: 1, replaces: before, reason: 'x' }))).toMatchObject({ status: 404, reason: 'not_there' })
    expect(refusal(await call(program, ada, 'POST', `${FINANCE}/proposals/none/approve`, { digest: '0'.repeat(64) }))).toMatchObject({ status: 404, reason: 'not_there' })
    expect(await numberOf(program, ada, 'content')).toBe(before)
  })

  test('another area hears nothing of it, by no address and no number', async () => {
    const { program, ada } = w
    // it is there for whoever belongs here: otherwise 404 below would say nothing
    for (const path of ['', '/changes', '/changes/1', '/proposals']) expect([path, (await call(program, ada, 'GET', `${FINANCE}${path}`)).status]).toEqual([path, 200])
    const sue = await addPerson(program, 'Sue', { sales: ['administrator'] })
    const paths = [['GET', ''], ['GET', '/changes'], ['GET', '/changes/1'], ['GET', '/proposals'], ['PUT', '/observationDays'], ['POST', '/observationDays/back'], ['POST', '/proposals/x/approve'], ['POST', '/proposals/x/refuse']] as const
    for (const [method, path] of paths) {
      const answer = await call(program, sue, method, `${FINANCE}${path}`, method === 'GET' ? undefined : { value: 5, replaces: null, reason: 'x' })
      const never = await call(program, sue, method, `/api/v1/areas/nowhere/settings${path}`, method === 'GET' ? undefined : { value: 5, replaces: null, reason: 'x' })
      expect([path, answer.status, answer.body.error.message]).toEqual([path, 404, never.body.error.message])
    }
    // her own area has the switch off
    expect((await call(program, sue, 'GET', '/api/v1/areas/sales/settings')).status).toBe(404)
  })

  test('who may only read is refused by the routes, too, and a key never writes', async () => {
    const { program } = w
    const [auditor, key] = [await addPerson(program, 'Aldo', { finance: ['auditor'] }), await addKey(program, 'finance', 'administrator')]
    expect((await call(program, auditor, 'GET', FINANCE)).status).toBe(200)
    for (const who of [auditor, key]) expect((await call(program, who, 'PUT', `${FINANCE}/observationDays`, { value: 5, replaces: null, reason: 'x' })).status).toBe(403)
    expect((await call(program, NOBODY, 'GET', FINANCE)).status).toBe(401)
    expect(ROUTES.filter(({ feature }) => feature === 'settings').map(({ id }) => id)).toHaveLength(8)
  })
})

describe('two administrators', () => {
  let w: World
  beforeAll(async () => {
    w = await world('twoPeople: [confirmWithinDays]')
  })

  test('who save at the same moment: one change, and the other one is told', async () => {
    const { program, ada, max } = w
    for (let round = 0; round < 10; round++) {
      const replaces = await numberOf(program, ada, 'models.main')
      const answers = await Promise.all([ada, max].map((who, i) => call(program, who, 'PUT', `${FINANCE}/models.main`, { value: { connection: 'house', model: `m-${round}-${i}` }, replaces, reason: `${round}` })))
      expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409])
      const late = answers.find(({ status }) => status === 409)!
      expect(refusal(late)).toMatchObject({ code: 'conflict', reason: 'behind' })
      // the change that is there now is the one that won
      const now = (await list(program, ada))['models.main']
      expect(now.value.model).toBe(`m-${round}-${answers.findIndex(({ status }) => status === 200)}`)
    }
    // the same request twice, one after the other and together
    const body = { value: { connection: 'house', model: 'same' }, replaces: await numberOf(program, ada, 'models.main'), reason: 'Once' }
    const twice = [...(await Promise.all([1, 2, 3].map(() => call(program, ada, 'PUT', `${FINANCE}/models.main`, body)))), await call(program, ada, 'PUT', `${FINANCE}/models.main`, body)]
    expect(new Set(twice.map(({ status, body: { number } }) => `${status} ${number}`)).size).toBe(1)
  })

  test('one proposes and the other one agrees; nobody agrees to their own, or to what they have not seen', async () => {
    const { program, ada, max } = w
    expect((await set(program, ada, 'confirmWithinDays', 3)).body.state).toBe('waits')
    const waiting = async () => (await call(program, max, 'GET', `${FINANCE}/proposals`)).body.proposals
    const [asked] = await waiting()
    expect(program.runtime.areaSettings.of('finance', 'confirmWithinDays')).not.toBe(3)
    const agree = async (who: TestCaller, digest: string) => call(program, who, 'POST', `${FINANCE}/proposals/${asked.id}/approve`, { digest })
    expect(refusal(await agree(ada, asked.digest))).toMatchObject({ status: 403, reason: 'own' })
    expect(refusal(await agree(max, '0'.repeat(64)))).toMatchObject({ status: 409, reason: 'other_value' })
    expect(refusal(await set(program, max, 'confirmWithinDays', 4))).toMatchObject({ status: 409, reason: 'waits_already' })
    const both = await Promise.all([agree(max, asked.digest), agree(max, asked.digest)])
    expect(new Set(both.map(({ status, body: { number } }) => `${status} ${number}`)).size).toBe(1)
    expect([program.runtime.areaSettings.of('finance', 'confirmWithinDays'), await waiting()]).toEqual([3, []])
    // refused, and taken back
    for (const [who, state] of [[max, 'refused'], [ada, 'withdrawn']] as const) {
      const { body: { proposal } } = await set(program, ada, 'confirmWithinDays', 9)
      expect((await call(program, who, 'POST', `${FINANCE}/proposals/${proposal}/refuse`, { reason: 'No' })).body).toEqual({ state })
      expect(refusal(await call(program, max, 'POST', `${FINANCE}/proposals/${proposal}/approve`, { digest: asked.digest }))).toMatchObject({ status: 404, reason: 'not_there' })
    }
    expect(program.runtime.areaSettings.of('finance', 'confirmWithinDays')).toBe(3)
  })

  test('an area that is stopped: a change is taken and works, the stop stays, and lifting it changes no setting', async () => {
    const t = await createInstallation(lines())
    installed.push(t)
    t.env.MODEL_KEY = SECRET
    const program = await t.start({ parts: ({ areaSettingsPart, stopKeeper }) => [areaSettingsPart, stopKeeper] })
    const [ada, otto] = [await addPerson(program, 'Ada', { finance: ['administrator'] }), await addPerson(program, 'Otto', { finance: ['operator'] })]
    const stops = '/api/v1/areas/finance/stops'
    const { body: { stop } } = await call(program, otto, 'POST', stops, { covers: 'area', id: null, form: 'pause', reason: 'We look at it' })
    const held = (await call(program, ada, 'GET', stops)).body.stops
    expect(held).toMatchObject([{ stopId: stop.stopId, covers: 'area' }])
    expect((await set(program, ada, 'observationDays', 30)).body).toMatchObject({ state: 'changed', number: 1 })
    expect(program.runtime.areaSettings.of('finance', 'observationDays')).toBe(30)
    expect((await call(program, ada, 'GET', stops)).body.stops).toEqual(held)
    expect((await call(program, otto, 'DELETE', `${stops}/${stop.stopId}`, { reason: 'Looked at' })).status).toBe(204)
    expect([(await call(program, ada, 'GET', stops)).body.stops, program.runtime.areaSettings.of('finance', 'observationDays')]).toEqual([[], 30])
  })
})

describe('two copies of the program with one database', () => {
  test('50 changes: each one works on both within five seconds, and a program that is off keeps what the file says', async () => {
    const { t, program, ada, max } = await world()
    const second = await t.start({ parts: ONLY_SETTINGS })
    const off = await t.start({ parts: ONLY_SETTINGS }, t.settings((text) => text.replace('    features: [settings]\n', ''), ['settings']))
    const took: number[] = []
    for (let i = 0; i < 50; i++) {
      const [here, there] = i % 2 === 0 ? [program, second] : [second, program]
      // the numbers that both have seen: the other one has heard of the change before
      const model = `model-${i}`
      const body = { value: { connection: 'house', model }, replaces: i === 0 ? null : i, reason: `Change ${i}` }
      const answer = await call(here, i % 3 === 0 ? ada : max, 'PUT', `${FINANCE}/models.main`, body)
      expect(answer).toMatchObject({ status: 200, body: { number: i + 1 } })
      const at = performance.now()
      // whoever changed it sees it at once
      expect(here.runtime.areaSettings.of('finance', 'models').main!.model).toBe(model)
      await until(`${model} works on the other copy`, () => there.runtime.areaSettings.of('finance', 'models').main!.model === model)
      took.push(performance.now() - at)
      if (i === 25) expect((await call(there, ada, 'GET', FINANCE)).body.settings.find(({ name }: any) => name === 'models.main')).toMatchObject({ value: { model }, change: { number: i + 1 } })
    }
    took.sort((a, b) => a - b)
    console.log(`Until the other copy works with a change: ${Math.round(took[25]!)} ms in the middle, ${Math.round(took[47]!)} ms p95, ${Math.round(took[49]!)} ms at most`)
    expect(took[47]!).toBeLessThan(5_000)
    // the switch: nothing of it holds, and its addresses are not there
    expect(off.runtime.areaSettings.of('finance', 'models').main!.model).toBe('large')
    expect((await call(off, ada, 'GET', FINANCE)).status).toBe(404)
    expect((await call(off, ada, 'PUT', `${FINANCE}/models.main`, { value: { connection: 'house', model: 'x' }, replaces: 50, reason: 'x' })).status).toBe(404)
  })

  test('the database is away for a while: what was read last holds, the log says how old it is, and the next change arrives', async () => {
    const { t, ada, program } = await world()
    await program.stop()
    const { hostname, port } = new URL(t.env.DB_URL!)
    const line = { host: hostname, port: Number(port) }
    const proxy = startTcpProxy(line)
    const url = Object.assign(new URL(t.env.DB_URL!), { host: `127.0.0.1:${proxy.port}` }).toString()
    const programs = [await t.start({ parts: ONLY_SETTINGS }, { ...t.settings(), database: { url, ownerUrl: null, connections: 5 } }), await t.start({ parts: ONLY_SETTINGS }, { ...t.settings(), database: { url, ownerUrl: null, connections: 5 } })] as const
    const days = () => programs.map((one) => one.runtime.areaSettings.of('finance', 'observationDays'))
    await set(programs[0], ada, 'observationDays', 40)
    await until('the other copy has it', () => days()[1] === 40)
    proxy.stop()
    expect((await call(programs[0], ada, 'PUT', `${FINANCE}/observationDays`, { value: 30, replaces: 1, reason: 'x' })).status).toBe(503)
    const said = () => t.lines.filter(({ event }) => event === 'settings_not_looked_at')
    await until('the log says it for both', () => said().length >= 2, 30_000)
    expect(said()[0]).toMatchObject({ level: 'warn', last_look: expect.any(String), seconds_old: expect.any(Number) })
    expect(days()).toEqual([40, 40])
    const again = startTcpProxy(line, proxy.port)
    try {
      await until('it can be changed again', async () => (await call(programs[1], ada, 'PUT', `${FINANCE}/observationDays`, { value: 30, replaces: 1, reason: 'Again' })).status === 200, 60_000)
      await until('the first copy has it', () => days()[0] === 30, 30_000)
      expect(t.lines.filter(({ event }) => event === 'settings_looked_at_again').length).toBeGreaterThan(0)
      for (const one of programs) await one.stop()
    } finally {
      again.stop()
    }
  })

  test('1,000 changes of one name: a page of the list and its search stay fast, and nothing is missing', async () => {
    const { program, ada } = await world()
    const { settingsDesk } = program.runtime
    for (let i = 0; i < 1000; i++) expect(await settingsDesk.change('finance', { name: 'models.main', value: { connection: 'house', model: `m-${i}` }, replaces: i || null, reason: i === 500 ? 'Die Miete der Halle' : `Nummer ${i}`, by: ada.id })).toEqual({ kind: 'changed', number: i + 1 })
    const took: number[] = []
    const ask = async (path: string) => {
      const at = performance.now()
      const answer = await call(program, ada, 'GET', `${FINANCE}${path}`)
      took.push(performance.now() - at)
      expect(answer.status).toBe(200)
      return answer.body
    }
    const seen: number[] = []
    for (let before: number | null = null, first = true; first || before !== null; first = false) {
      const page = await ask(`/changes?limit=100${before === null ? '' : `&before=${before}`}`)
      seen.push(...page.changes.map(({ number }: any) => number))
      before = page.next
    }
    expect(seen).toEqual(Array.from({ length: 1000 }, (_, i) => 1000 - i))
    expect((await ask('/changes?search=miete%20der')).changes.map(({ number }: any) => number)).toEqual([501])
    expect((await ask('/changes?search=ada&limit=5')).changes).toHaveLength(5)
    expect((await ask('/changes?name=content')).changes).toEqual([])
    await ask('')
    expect(Math.max(...took)).toBeLessThan(500)
  })
})

describe('a value that this program cannot use', () => {
  test('a name from a newer version, a connection that is gone, and a row that somebody wrote by hand: the program works with the file, and the list says why', async () => {
    const { t, program, ada } = await world()
    const { store, clock, settings } = program.runtime
    await set(program, ada, 'models.main', { connection: 'other', model: 'x' })
    await store.inArea('finance', async (tx) => {
      const { next: number } = (await holdSettings(tx))!
      const row = { number, name: 'colours.main', value: { a: 1 }, replaces: null, backTo: null, by: ada.id, approvedBy: null, at: clock.now(), reason: 'From a newer version' }
      await addSetting(tx, { ...row, ...sealSetting(settings.encryptionKeys, 'finance', row) })
      // and one that the program has not written
      const forged = { ...row, number: number + 1, name: 'content', value: {}, reason: 'By hand' }
      await holdSettings(tx)
      await addSetting(tx, { ...forged, keyId: 'key-1', seal: new Uint8Array(32) })
    })
    const next = await t.start({ parts: ONLY_SETTINGS }, t.settings((text) => text.replace(/    other: .*\n/, '').replace(/      judge: .*\n/, '')))
    const all = await list(next, ada)
    expect(all['models.main']).toMatchObject({ value: { connection: 'house', model: 'large' }, from: 'file', problem: { code: 'not_usable', fields: [{ field: 'connection' }] } })
    expect(all['colours.main']).toMatchObject({ value: null, may: 'unknown', from: 'nothing', problem: { code: 'not_usable' }, change: { reason: 'From a newer version' } })
    expect(all.content).toMatchObject({ from: 'program', change: null })
    expect((await call(next, ada, 'GET', `${FINANCE}/changes/2`)).body).toMatchObject({ name: 'colours.main', value: { a: 1 } })
    expect(t.lines.filter(({ event }) => event === 'setting_not_usable' || event === 'setting_not_ours').map(({ name }) => name)).toEqual(expect.arrayContaining(['colours.main', 'models.main', 'content']))
    // it can be put right in the Console
    expect((await call(next, ada, 'PUT', `${FINANCE}/models.main`, { value: { connection: 'house', model: 'y' }, replaces: 1, reason: 'The connection is gone' })).status).toBe(200)
    expect(refusal(await call(next, ada, 'PUT', `${FINANCE}/colours.main`, { value: 1, replaces: 2, reason: 'x' }))).toMatchObject({ status: 404, reason: 'unknown' })
  })
})

/** One value of each setting that a page can change, with the name under which it is saved. A new setting has a line here. */
const SAMPLES: Record<SettingOfPages, { key?: string; value: unknown; /** Where not every area has it. */ of?: string }> = {
  alerts: { key: 'failed', value: { when: { kind: 'runs_failed', percent: 5 }, tell: [{ by: 'email', roles: ['administrator'] }] } },
  budgets: { key: 'day', value: { for: 'area', per: 'day', money: '20.00', atEnd: 'wait' } },
  channels: { key: 'telegram', value: { agents: ['help-desk.clerk'] } },
  checks: { value: { prices: { away: 'ask' } } },
  confirmWithinDays: { value: 7 },
  takeBackSeconds: { value: 20 },
  connectionChoices: { key: 'letters_shop', value: { title: 'Shop', usual: 'north', choices: { north: { title: 'North', connection: 'shop-north' }, south: { connection: 'shop-south', for: { roles: ['administrator'] } } } } },
  connections: { key: 'shop', value: { kind: 'http', settings: { url: 'https://shop.example.com/v1', sign_in: 'bearer' }, secret: 'stored' } },
  content: { value: { places: { to_model: { email: 'hide' } } } },
  doorRequestsPerMinute: { value: 30 },
  eventAddresses: { key: 'nights_returns__k3f9a2xy', value: { title: 'Returned orders', sign: { form: 'shopify' }, take: ['refunds/create'], input: { order: { value: 'R-1' } } } }, // gitleaks:allow: a test value, not a secret (OPS-05)
  fileDays: { value: 60 },
  fileSizes: { value: { file: 100, start: 500 } },
  guards: { key: 'shop', value: { rules: { data: [{ kinds: ['card'], places: ['input'], then: 'refuse' }] } } },
  improvesIn: { value: 'trials' },
  linkPlaces: { key: 'plans', value: { title: 'Shop · Plans', connection: 'shop-north', below: 'plans' } },
  memoryServices: { key: 'mem0', value: { address: 'https://api.mem0.ai', key: { vault: 'agents/memory#key' }, textsLeaveTheNetwork: true } },
  modelConnections: { key: 'more', value: { kind: 'openai-compatible', address: 'https://more.example.com/v1', key: 'stored' } },
  modelFacts: { key: 'large', value: { connection: 'house', model: 'large', prices: { input: '1.00', output: '2.00' } } },
  models: { key: 'judge', value: { connection: 'house', model: 'small' } },
  nightRest: { value: { hours: '08:00-20:00', freeDays: ['sun'] } },
  telephones: { value: { home: 'DE', countries: ['DE', 'AT'] } },
  testsReach: { of: TRIALS, value: { people: ['agency.com'], connections: ['shop'] } },
  filePasswords: { value: { ask: 'finance-lead', hours: 8 } },
  observationDays: { value: 30 },
  callMakers: { value: ['finance-lead'] },
  pageOwners: { value: ['finance-lead'] },
  pageReading: { value: { level: 'text', by: 'here', moneyOfDay: '3.00', moneyOfFile: '1.00', pagesOfFile: 50, atOnce: 2, sends: 'checked' } },
  outsidePlaces: { key: 'e2b', value: { key: { vault: 'agents/e2b#key' }, uses: 'first', atOnce: 8, leavesTheNetwork: true, template: 'nexgile-box' } },
  pageServices: { key: 'azure-document-intelligence', value: { address: 'https://pages.cognitiveservices.azure.com', key: { vault: 'agents/pages#key' }, extras: ['formulas'], priceOf1000: '16.00', pagesLeaveTheNetwork: true } },
  parts: { key: 'outside_index', value: true },
  reports: { key: 'each-monday', value: { what: { time: 'last_week', beside: 'before', by: 'cost_centre', then: 'agent' }, each: 'monday', at: '07:00', to: { by: 'email', roles: ['administrator'], as: 'xlsx', language: 'en' } } },
  quality: { key: 'clerk', value: { package: 'help-desk', agent: 'clerk', judges: [{ ready: 'tone', version: 1 }], percent: 5, atMost: 20, money: '1.00' } },
  qualityRounds: { value: { money: '2.50' } },
  runQuestions: { value: { model: 'main', money: '0.50' } },
  translations: { value: { model: 'main', money: '0.50' } },
  secrets: { key: 'shop-key', value: { title: 'Shop key', about: 'Orders of the web shop', owner: 'administrator', renewBy: '2027-06-30' } },
  schedules: { key: 'nights_returns__k3f9a2xy', value: { title: 'Each night', at: ['0 2 * * *'], timeZone: 'Europe/Berlin', input: { order: { time: 'day' } } } }, // gitleaks:allow: a test value, not a secret (OPS-05)
  tellsSources: { value: true },
  tellsUse: { value: 'numbers' },
  tellsWhoChanged: { value: true },
  testsFromCases: { value: false },
  usage: { value: { months: 12, byPerson: false } },
  work: { value: { name: 'Acme agents' } },
  workingTime: { value: { week: { mon: '08:00-16:00' }, holidays: 'de-be' } },
  writing: { value: { days: 'day_first', numbers: 'comma' } },
}

describe('each setting of a page', () => {
  let w: World
  beforeAll(async () => {
    w = await worldOf((text) =>
      // named here, so that no test asks the internet whether a name is there
      lines('connectionHosts: [shop.example.com, more.example.com]')(text)
        // one is left to the page: what the file names stays as it is
        .replace('features: [settings]', `features: [${AREA_FEATURES.filter((name) => name !== 'outside_index').join(', ')}]`)
        .replace('  sales:\n', '  trials:\n    name: Trials\n    timeZone: Europe/Berlin\n    forTests: true\n    features: [settings]\n    roles:\n      administrator: { people: [owner@acme.test] }\n  sales:\n')
        .concat('checks:\n  prices: { kind: opa, url: https://opa.example.com, path: nexgile/prices/allow }\n'), ALL_PARTS)
    w = { ...w, ada: await addPerson(w.program, 'Ada', { finance: ['administrator'], trials: ['administrator'] }) }
    await activate(w.program, { ...nightly(), ...workflow({ id: 'letters', triggers: '- { id: shop, kind: event, proof: signature }' }) }, 'finance', 'nights')
    // what can be chosen from has to be there before
    for (const name of ['shop-north', 'shop-south']) await agreed(w, await set(w.program, w.ada, `connections.${name}`, { kind: 'http', settings: { url: 'https://shop.example.com/v1', sign_in: 'bearer' }, secret: 'stored' }))
  })
  /** Whatever asks for a second administrator gets one. */
  async function agreed({ program, max }: typeof w, { status, body }: { status: number; body: any }): Promise<void> {
    expect([status, body.error]).toEqual([200, undefined])
    if (body.state !== 'waits') return
    const { proposals } = (await call(program, max, 'GET', `${FINANCE}/proposals`)).body
    expect((await call(program, max, 'POST', `${FINANCE}/proposals/${body.proposal}/approve`, { digest: proposals.find((one: { id: string }) => one.id === body.proposal).digest })).status).toBe(200)
  }

  test.each(Object.entries(SAMPLES))('%s: is changed, stands in the list and in the record with who and why, and goes back', async (id, { key, value, of = FINANCE }) => {
    const { program, ada } = w
    const name = key ? `${id}.${key}` : id
    const agree = (answer: { status: number; body: any }): Promise<void> => agreed(w, answer)
    const before = (await list(program, ada, of))[name]
    await agree(await set(program, ada, name, value, `Set ${name}`, of))
    const now = (await list(program, ada, of))[name]
    expect(now).toMatchObject({ change: { by: { name: 'Ada' }, reason: `Set ${name}`, backTo: null }, problem: null })
    expect(now.value).not.toEqual(before?.value ?? null)
    await agree(await call(program, ada, 'POST', `${of}/${name}/back`, { to: 0, replaces: now.change.number, reason: `Not ${name}` }))
    const after = (await list(program, ada, of))[name]
    expect([after.value, after.from]).toEqual([before?.value ?? null, before?.from ?? 'nothing'])
    // both are in the record, and nothing that is newer took the older one away
    const { changes } = (await call(program, ada, 'GET', `${of}/changes?name=${name}`)).body
    expect(changes.map(({ reason, backTo, by }: any) => [reason, backTo, by.name])).toEqual([[`Not ${name}`, 0, 'Ada'], [`Set ${name}`, null, 'Ada']])
    const events = await w.t.owner`select details->>'reason' as reason from area_events where type = 'setting.changed' and details->>'name' = ${name} order by number`
    expect(events.map(({ reason }: { reason: string }) => reason)).toEqual([`Set ${name}`, `Not ${name}`])
  })

  /** How many of a kind a page can save, and what is another one. The name of the setting is in the sentence that says it. */
  const LIMITS: Array<[id: SettingOfPages, most: number, other?: (value: any, k: number | string) => unknown]> = [
    ['alerts', MOST_ALERTS], ['connections', 300], ['eventAddresses', MOST_ADDRESSES], ['linkPlaces', MOST_LINK_PLACES, (value, k) => ({ ...value, below: `plans/${k}` })], ['modelConnections', MOST_MODEL_CONNECTIONS],
    ['modelFacts', MOST_FACTS, (value, k) => ({ ...value, model: `large-${k}` })], ['reports', MOST_PLANNED], ['schedules', MOST_SCHEDULES], ['secrets', MOST_SECRETS],
  ]
  test.each(LIMITS)('%s: of %d the last one goes to one of three who save at the same moment, the others read the number, and one that is there can still be changed', async (id, most, other = (value) => value) => {
    const { program, ada } = w
    const { store, clock, settings, areaSettings } = program.runtime
    const { key, value } = SAMPLES[id]
    const nameOf = (k: number | string) => `${id}.${key!.slice(0, -4)}${String(k).padStart(4, 'x')}`
    // what stands in the settings file counts for itself
    const count = () => [...areaSettings.stored('finance').values()].filter(({ row }) => row.name.startsWith(`${id}.`) && row.value !== null).length
    await store.inArea('finance', async (tx) => {
      for (let k = count() + 1; k < most; k++) {
        const row = { number: (await holdSettings(tx))!.next, name: nameOf(k), value: other(value, k) as Json, replaces: null, backTo: null, by: ada.id, approvedBy: null, at: clock.now(), reason: 'One of many' }
        await addSetting(tx, { ...row, ...sealSetting(settings.encryptionKeys, 'finance', row) })
      }
    })
    await areaSettings.look()
    expect(count()).toBe(most - 1)
    const three = await Promise.all(['a', 'b', 'c'].map((k) => call(program, ada, 'PUT', `${FINANCE}/${nameOf(k)}`, { value: other(value, k), replaces: null, reason: 'The last one' })))
    const refused = three.filter(({ status }) => status !== 200)
    expect([three.map(({ status }) => status).toSorted(), count()]).toEqual([[200, 400, 400], most])
    for (const { body } of refused) expect(body.error.fields).toEqual([{ field: 'value', message: expect.stringContaining(String(most)) }])
    const [name, now] = Object.entries<any>(await list(program, ada)).find(([one, { change }]) => one.startsWith(`${id}.`) && change?.reason === 'The last one')!
    await agreed(w, await call(program, ada, 'POST', `${FINANCE}/${name}/back`, { to: 0, replaces: now.change.number, reason: 'One fewer' }))
    expect(count()).toBe(most - 1)
    await agreed(w, await set(program, ada, nameOf('d'), other(value, 'd')))
    expect([(await set(program, ada, nameOf('e'), other(value, 'e'))).status, count()]).toEqual([400, most])
  })

  test('one that names another area says which ones it can name: those for tests, and none for real work', async () => {
    const all = await list(w.program, w.ada)
    expect(all.improvesIn.areas).toEqual([{ id: 'trials', name: 'Trials' }])
    expect(Object.values<{ name: string; areas?: unknown }>(all).filter(({ areas }) => areas !== undefined).map(({ name }) => name)).toEqual(['improvesIn'])
  })
})

describe('what a page says about a value', () => {
  test('it can only be stricter than something: where the file says nothing, any value goes, and the page does not say otherwise', async () => {
    const { program, ada } = await worldOf((text) => lines()(text).replace(/ {4}observationDays.*\n/, ''))
    const now = await list(program, ada)
    expect(['observationDays', 'doorRequestsPerMinute', 'content', 'checks'].map((name) => [name, now[name].may, now[name].file])).toEqual([
      ['observationDays', 'free', null], ['doorRequestsPerMinute', 'free', null],
      // these two never fall below what the program does by itself
      ['content', 'stricter', null], ['checks', 'stricter', null],
    ])
    // more than the program takes by itself is no mistake, and a second person says yes to it
    expect((await set(program, ada, 'observationDays', 400)).body).toMatchObject({ state: 'waits' })
  })

  test('the place of a secret is none that a page can name: each way to write one gets the same words, and nobody reads that it looks like a key', async () => {
    const { program, ada } = await worldOf((text) => lines()(text).replace('features: [settings]', 'features: [settings, connections]'))
    for (const secret of [{ env: 'MODEL_KEY' }, { file: '/etc/hostname' }, { vault: 'secret/data/finance#key' }, 'somewhere', { more: 1 }, 7]) {
      const { status, body } = await set(program, ada, 'connections.shop', { kind: 'http', settings: { url: 'https://shop.example.com/v1', sign_in: 'bearer' }, secret })
      expect([secret, status, body.error?.fields]).toEqual([secret, 400, [{ field: 'value.secret', message: 'is "stored": an administrator gives it on the page of the connection. Or it is a secret of the area, { named: NAME }. Only the settings file can name another place' }]])
    }
    // and a key itself is still one
    expect((await set(program, ada, 'connections.shop', { kind: 'http', settings: { url: 'https://shop.example.com/v1', sign_in: 'bearer' }, secret: SECRET })).body.error.fields).toEqual([{ field: 'value.secret', message: 'looks like a key or a password' }])
  })
})

describe('the way back into a file', () => {
  test('a second Runtime with the written file works with the same values, with nothing from the Console', async () => {
    const { t, program, ada, max } = await world('pageOwners: [it]')
    const path = join(t.folder, 'runtime.yaml')
    writeFileSync(path, lines('pageOwners: [it]')(SOUND) + RELEASES)
    const run = async (...args: string[]) => {
      const [out, err] = [[] as string[], [] as string[]]
      const code = await main(['settings', ...args, '--settings', path], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env)
      return { code, out: out.join('\n'), err: err.join('\n') }
    }
    expect(await run('list')).toEqual({ code: 0, out: 'Nothing was changed in the Console. What the settings file says holds.', err: '' })
    expect(`${(await run('write')).out}\n`).toBe(readFileSync(path, 'utf8'))

    const changes: Array<[string, unknown]> = [
      ['content', { places: { to_model: { email: 'refuse' }, to_system: { iban: 'hide' } }, own: [{ name: 'Projekt: Größe', words: ['Blue: bird', '# no', '- yes'], then: 'refuse' }], topics: [{ name: 'Law', about: 'Asks for advice about the law: yes or no?' }] }],
      ['observationDays', 14], ['doorRequestsPerMinute', 12], ['confirmWithinDays', 2],
      ['models.main', { connection: 'other', model: 'tiny', prices: { input: '1.00', output: '2.50' } }], ['models.reserve', { connection: 'house', model: 'tiny' }],
      ['pageOwners', ['it', 'finance-lead']],
    ]
    for (const [name, value] of changes) {
      const { status, body } = await set(program, ada, name, value, `Weil "${name}"`)
      expect([name, status, body.error]).toEqual([name, 200, undefined])
      if (body.state === 'waits') {
        const asked = (await call(program, max, 'GET', `${FINANCE}/proposals`)).body.proposals.find(({ id }: any) => id === body.proposal)
        expect((await call(program, max, 'POST', `${FINANCE}/proposals/${asked.id}/approve`, { digest: asked.digest })).status).toBe(200)
      }
    }
    const listed = await run('list')
    expect(listed.out.split('\n')).toHaveLength(changes.length)
    expect(listed.out).toContain('finance  observationDays  2: 14. Since 20')
    expect(listed.out).toContain('by Ada: "Weil \\"observationDays\\""')

    const [to, printed] = [join(t.folder, 'written.yaml'), await run('write')]
    expect(await run('write', '--area', 'finance', '--to', to)).toMatchObject({ code: 0, out: '' })
    const written = readFileSync(to, 'utf8')
    expect(`${printed.out}\n`).toBe(written)
    expect(await run('write', '--to', to)).toMatchObject({ code: 1, err: `${to} is there already. Name a new file.` })
    expect(readFileSync(to, 'utf8')).toBe(written)
    expect(written).toContain('observationDays: 14 # as the works council asked')
    expect(written).toContain('# the small one was too weak')
    expect(written).not.toContain(SECRET)

    // with the file alone: the switch is off, so no change from the Console holds there
    writeFileSync(to, written.replace('    features: [settings]\n', ''))
    const alone = await t.start({ parts: ONLY_SETTINGS }, withPartsHere(readSettings(to, t.env), ['outside_index']))
    for (const name of Object.keys(SETTINGS_OF_PAGES) as SettingOfPages[]) expect([name, alone.runtime.areaSettings.of('finance', name)]).toEqual([name, program.runtime.areaSettings.of('finance', name)] as never)
    // and with the switch on, too: the file and the Console say the same
    writeFileSync(to, written)
    const both = await t.start({ parts: ONLY_SETTINGS }, withPartsHere(readSettings(to, t.env), ['outside_index']))
    for (const name of Object.keys(SETTINGS_OF_PAGES) as SettingOfPages[]) expect([name, both.runtime.areaSettings.of('finance', name)]).toEqual([name, program.runtime.areaSettings.of('finance', name)] as never)

    // what does not hold is said, and left out
    writeFileSync(path, lines('pageOwners: [it]', 'locked: [observationDays]')(SOUND) + RELEASES)
    const less = await run('write')
    expect(less.err).toContain('finance: observationDays is left out. The change 2 does not hold: the settings file locks it.')
    expect(less.out).toContain('observationDays: 90 #')
    expect(await run('write', '--area', 'nowhere')).toMatchObject({ code: 1, err: 'There is no area "nowhere". There are: finance, sales' })
  })
})

test('no secret stands in the tables, in the log, in an answer or in an error', async () => {
  const { t, program, ada } = await world()
  const answers: string[] = []
  const wrong: Array<[string, unknown]> = [
    ['models.main', { connection: 'house', model: SECRET }], ['models.main', { connection: 'house', model: 'x', key: SECRET }], ['content', { own: [{ name: 'Key', words: [SECRET], then: 'refuse' }] }],
    ['content', { password: 'made-up-hidden-word' }], ['content', { places: { to_model: { secret: SECRET } } }], ['pageOwners', [SECRET]],
  ]
  for (const [name, value] of wrong) {
    const answer = await set(program, ada, name, value)
    expect([name, answer.status]).toEqual([name, 400])
    answers.push(JSON.stringify(answer.body))
  }
  await set(program, ada, 'models.main', { connection: 'house', model: 'fine' })
  for (const path of ['', '/changes', '/changes/1', '/proposals']) answers.push(JSON.stringify((await call(program, ada, 'GET', `${FINANCE}${path}`)).body))
  const tables = JSON.stringify([await t.owner`select * from area_settings`, await t.owner`select * from area_setting_proposals`, await t.owner`select * from area_events`])
  for (const text of [...answers, tables, JSON.stringify(t.lines)]) for (const secret of [SECRET, 'made-up-hidden-word', 'hidden-word']) expect(text).not.toContain(secret)
})
