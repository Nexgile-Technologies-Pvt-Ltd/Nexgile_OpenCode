/**
 * An account at Browserbase for the browsers of an area (APP-4, #2149), over the routes of the page, with the real program, a real browser and the made-up
 * Browserbase: who connects and tries it, who may forbid it, that two areas have two accounts, and what the page says of the sites. How agents work there is
 * in computers.integration.ts and computers-rules.integration.ts, which do everything in both places.
 */
import { ownBrowser } from '@nexgile/agent-runtime/box/testing'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { noteRefusedSite } from '@nexgile/agent-runtime/store'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakePlaces, PLACE_KEYS, PROJECTS, startFakePlaces } from '../../../../infra/dev/fake-places.ts'
import { type FakeWeb, startFakeWeb } from '../../../../infra/dev/fake-web.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)
const program_ = ownBrowser()

const why = { reason: 'The office in Lyon has no server.' }
let web: FakeWeb
let places: FakePlaces
let t: TestInstallation
let program: Program
const who = {} as Record<'adam' | 'otto' | 'ada' | 'berta' | 'gus', TestCaller>
const PARTS = 'features: [computers, web, settings, connections]\n    connectionHosts: [127.0.0.1]'
const sites = (...names: string[]) => JSON.stringify({ kind: 'web', settings: { sites: names, browser: true } })
const areas = (text: string): string =>
  text
    .replace(/^( {2}finance:\n)/m, `$1    ${PARTS}\n    connections: { customs: ${sites('customs.example.test', 'post.example.test')}, both: ${sites('post.example.test', '*.portal.example.test')} }\n`)
    .replace(/^( {2}sales:\n)/m, `$1    ${PARTS}\n`)
/** The area runs no code of its own: E2B, the place for that, has a file of its own (outside-places.integration.ts). */
const WITHOUT_CODE = ['sealed_box'] as const
const start = (change = (text: string) => text): Promise<Program> => t.start({}, t.settings(change, WITHOUT_CODE))

beforeAll(async () => {
  web = await startFakeWeb()
  places = startFakePlaces(program_ === null ? {} : { web: { program: program_, proxy: web.url, authority: web.authority.certificate } })
  t = await createInstallation(areas, undefined, { off: WITHOUT_CODE })
  program = await start()
  Object.assign(who, {
    adam: await addPerson(program, 'Adam', { finance: ['administrator'] }), otto: await addPerson(program, 'Otto', { finance: ['operator'] }),
    ada: await addPerson(program, 'Ada', { finance: ['auditor'] }), berta: await addPerson(program, 'Berta', { finance: ['builder'] }), gus: await addPerson(program, 'Gus', { sales: ['administrator'] }),
  })
  for (const [by, area, key] of [['adam', 'finance', 0], ['gus', 'sales', 1]] as const) {
    expect((await call(program, who[by], 'POST', `/api/v1/areas/${area}/secrets`, { name: 'browsers', value: PLACE_KEYS.browserbase[key], ...why })).status).toBe(201)
  }
})
afterAll(async () => {
  await t?.drop()
  await places?.close()
  await web?.close()
})
beforeEach(async () => {
  places.browserbase.works()
  for (const one of places.browserbase.accounts) one.isOnHold = false
  for (const by of ['adam', 'gus'] as const) if ((await place(by)).now) expect(await takeAway(by)).toMatchObject({ status: 200 })
})

type By = keyof typeof who
const areaOf = (by: By) => `/api/v1/areas/${by === 'gus' ? 'sales' : 'finance'}`
const look = (by: By = 'adam') => call(program, who[by], 'GET', `${areaOf(by)}/outside-places`)
const place = async (by: By = 'adam') => (await look(by)).body.places[0]
const setting = (more: object = {}) => ({ address: places.browserbaseUrl, key: { named: 'browsers' }, region: 'eu-central-1', leavesTheNetwork: true, ...more })
const put = async (value: unknown, by: 'adam' | 'gus' = 'adam') => call(program, who[by], 'PUT', `${areaOf(by)}/settings/outsidePlaces.browserbase`, { value, replaces: (await place(by)).change, ...why })
const takeAway = async (by: 'adam' | 'gus') => call(program, who[by], 'POST', `${areaOf(by)}/settings/outsidePlaces.browserbase/back`, { to: 0, replaces: (await place(by)).change, ...why })
const tryIt = (settings?: unknown, by: By = 'adam') => call(program, who[by], 'POST', `${areaOf(by)}/outside-places/browserbase/try`, settings === undefined ? {} : { settings })
const messageOf = ({ status, body }: { status: number; body: any }) => [status, body.error?.fields?.[0]?.message ?? body.error?.message]
/** Whether a browser of this area would begin over there now. */
const isThere = (area = 'finance') => program.runtime.outsidePlaces.browserOf(area) !== null
const nothingIsOpen = () => until('nothing is open there', async () => places.browserbase.open.length === 0 && (await t.owner`select id from outside_sessions`).length === 0)

describe('an administrator', () => {
  test('connects it with a region and a yes to what leaves, and both words of the page say what is so', async () => {
    const before = await look()
    expect(before.body).toMatchObject({ code: null, browsers: { is: 'none' }, sites: 3, refused: null, searches: [] })
    expect(before.body.places).toMatchObject([{ id: 'browserbase', runs: 'browsers', leaves: 'pages_and_pictures', regions: ['us-west-2', 'us-east-1', 'eu-central-1', 'ap-southeast-1'], now: null }])
    expect(messageOf(await put(setting({ leavesTheNetwork: false })))).toEqual([400, 'has to be true: pages and pictures of them lie at another company, and an administrator says yes to that'])
    for (const wrong of [setting({ region: 'moon-1' }), setting({ region: undefined }), setting({ key: PLACE_KEYS.browserbase[0] }), setting({ template: 'x' }), setting({ atOnce: 0 })]) expect((await put(wrong)).status).toBe(400)
    expect(isThere()).toBe(false)
    expect(await put(setting({ project: PROJECTS[0] }))).toMatchObject({ status: 200, body: { state: 'changed' } })
    expect((await place()).now).toMatchObject({ region: 'eu-central-1', project: PROJECTS[0], template: null, uses: 'steps_in', atOnce: 3, open: 0, state: null, by: { name: 'Adam' }, reason: why.reason })
    expect([isThere(), isThere('sales')]).toEqual([true, false])
  })

  test.skipIf(program_ === null)('tries it with a real browser: what no page may do is tried from the inside, nothing of the area is asked for, and nothing stays open', async () => {
    const seen = web.web.seen.length
    const { status, body } = await tryIt(setting())
    expect([status, body.why, body.works]).toEqual([200, null, true])
    expect(body.trials.length).toBeGreaterThan(3)
    expect(body.trials.filter(({ refused }: { refused: boolean }) => !refused)).toEqual([])
    expect(web.web.seen.slice(seen).map(({ host }) => host)).not.toContain('customs.example.test')
    expect((await place()).now).toBeNull()
    await nothingIsOpen()
  })

  test.skipIf(program_ === null)('hears what is wrong before anything runs there: a key of nobody, no money, too many at once, a browser that nobody can hold, and one that says nothing', async () => {
    await call(program, who.adam, 'POST', '/api/v1/areas/finance/secrets', { name: 'other-key', value: 'bb_live_nobody_has_this_one', ...why })
    const whyNot = async (settings = setting()): Promise<string> => {
      const { status, body } = await tryIt(settings)
      expect([status, body.works]).toEqual([200, false])
      expect(JSON.stringify(body)).not.toMatch(/bb_live/)
      return body.why
    }
    expect(await whyNot(setting({ key: { named: 'other-key' } }))).toMatch(/key/)
    places.browserbase.accounts[0]!.isOnHold = true
    expect(await whyNot()).toMatch(/account|money|pay/i)
    places.browserbase.accounts[0]!.isOnHold = false
    places.browserbase.fail('no_wall')
    expect(await whyNot()).toMatch(/hold|sites|look/i)
    places.browserbase.fail('away', 20)
    expect(await whyNot()).toContain('503')
    places.browserbase.works()
    // what was asked for when no answer came may still begin over there, so it is looked for during two minutes: they are over now
    expect(places.browserbase.open).toHaveLength(0)
    expect([...(await t.owner`update outside_sessions set began_at = now() - interval '3 minutes', held_until = now() returning theirs`)]).toMatchObject([{ theirs: null }])
    await nothingIsOpen()
  })
})

describe('who may what', () => {
  test('every role with a look at the settings sees how it is connected, never the key; only an administrator tries it, and another area sees nothing', async () => {
    await put(setting())
    for (const by of ['otto', 'ada', 'berta'] as const) {
      const seen = await look(by)
      expect([by, seen.status, JSON.stringify(seen.body).includes(PLACE_KEYS.browserbase[0])]).toEqual([by, 200, false])
      expect([by, (await tryIt(undefined, by)).status]).toEqual([by, 403])
    }
    expect((await call(program, who.gus, 'GET', '/api/v1/areas/finance/outside-places')).status).toBe(404)
    expect((await call(program, who.gus, 'POST', '/api/v1/areas/finance/outside-places/browserbase/try', {})).status).toBe(404)
  })

  test('the last site that was refused is told only to whoever may read what is in a case, and is the newest one', async () => {
    const runs = [await recordedRun(program, { area: 'finance', events: [] }), await recordedRun(program, { area: 'finance', events: [] })]
    for (const [at, run] of runs.entries()) {
      await t.owner`insert into computers (area_id, run_id, step, case_id, title, sites, most_ms, work, started_at, place) select area_id, id, 'look', case_id, 'Look', '[]', 1, '{}', now(), 'browserbase' from runs where area_id = 'finance' and id = ${run}`
      await program.runtime.store.inArea('finance', (tx) => noteRefusedSite(tx, { runId: run, step: 'look', site: `collect-${at}.example.net`, at: new Date(Date.UTC(2026, 11, 30, 10 - at)) }))
    }
    expect((await look('otto')).body.refused).toEqual({ site: 'collect-0.example.net', place: 'Browserbase', at: '2026-12-30T10:00:00.000Z' })
    expect((await look('ada')).body.refused).toMatchObject({ site: 'collect-0.example.net' })
    for (const by of ['adam', 'berta'] as const) expect([by, (await look(by)).body.refused]).toEqual([by, null])
    expect((await look('gus')).body.refused).toBeNull()
  })

  test('the rules of the organisation and the settings file: neither lets an administrator go around them, and what is connected stops at once', async () => {
    let number = 0
    const version = async (outside: OrganizationRules['outside']) => expect(await program.runtime.organizationRules.take(await rulesFile(RELEASE_KEY.signer, ++number, { ...(outside && { outside }) }), { kind: 'server', name: 'test' })).toMatchObject({ kind: 'taken' })
    expect((await put(setting())).status).toBe(200)
    await version({ places: ['e2b'] })
    expect(isThere()).toBe(false)
    expect(await place()).toMatchObject({ forbiddenBy: 'organization', now: { region: 'eu-central-1' } })
    const asked = places.browserbase.seen.length
    expect(messageOf(await put(setting({ atOnce: 5 })))).toEqual([400, expect.stringContaining('The rules of the organization name the places outside')])
    expect((await tryIt(setting())).body.error).toMatchObject({ code: 'conflict', reason: 'forbidden_by_organization' })
    expect(places.browserbase.seen).toHaveLength(asked)
    await version({ places: ['browserbase'] })
    expect(isThere()).toBe(true)
    await version(undefined)
    await program.stop()
    program = await start((text) => text.replace(/^( {2}finance:\n)/m, '$1    outside: { places: [e2b] }\n'))
    expect([isThere(), (await place()).forbiddenBy]).toEqual([false, 'settings_file'])
    await program.stop()
    program = await start()
    expect([isThere(), (await place()).forbiddenBy]).toEqual([true, null])
  })
})

test.skipIf(program_ === null)('two areas have two accounts: when the money of one is gone, the other goes on, and neither account sees the name of an area', async () => {
  await put(setting())
  await put(setting(), 'gus')
  places.browserbase.accounts[0]!.isOnHold = true
  expect((await tryIt(undefined, 'adam')).body.works).toBe(false)
  expect((await tryIt(undefined, 'gus')).body).toMatchObject({ works: true, why: null })
  expect(places.browserbase.seen.map((one) => JSON.stringify(one)).filter((one) => /finance|sales/.test(one))).toEqual([])
  await nothingIsOpen()
})
