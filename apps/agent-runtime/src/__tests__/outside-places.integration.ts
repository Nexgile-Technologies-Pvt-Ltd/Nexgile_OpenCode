/**
 * The places outside of the network in which code of an area runs (APP-4, #2149), as an administrator connects them over HTTP: with a reason that stands in
 * the record, refused by the settings file and by the rules of the organisation, tried before they are used, and with a key that nobody sees. The account is
 * a made-up one at a made-up E2B. That runs come out the same in both places: calculate.integration.ts. What can go wrong over there:
 * packages/agent-runtime/src/outside-places/__tests__.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { type FakePlaces, PLACE_KEYS, startFakePlaces, TEMPLATES } from '../../../../infra/dev/fake-places.ts'
import type { Program } from '../program.ts'
import type { Off } from './all-parts.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const why = { reason: 'Our own server has no gVisor.' }
let t: TestInstallation
let program: Program
let places: FakePlaces
const who = {} as Record<'adam' | 'max' | 'otto' | 'ada' | 'berta' | 'gus', TestCaller>

/** Two areas that may use a place outside, and `house`, which works in its own boxes alone. */
const areas = (text: string): string => withFeatures('sealed_box', 'settings', 'connections')(text).replaceAll(/^( {4})timeZone: /gm, '$1connectionHosts: [127.0.0.1]\n$1timeZone: ')
/** This is about the place for code. The one for browsers is told of only where an agent has one: with "computers". */
const WITHOUT_BROWSERS: Off = { finance: ['computers'] }
const start = async (change = (text: string) => text, off: Off = WITHOUT_BROWSERS): Promise<Program> => t.start({}, t.settings(change, off))
/** Whoever runs the Runtime changes the settings file, and changes it back. */
async function withFile(change: (text: string) => string, work: () => Promise<void>, off?: Off): Promise<void> {
  await program.stop()
  program = await start(change, off)
  try {
    await work()
  } finally {
    await program.stop()
    program = await start()
  }
}
beforeAll(async () => {
  places = startFakePlaces()
  t = await createInstallation(areas)
  program = await start()
  Object.assign(who, {
    adam: await addPerson(program, 'Adam', { finance: ['administrator'] }), max: await addPerson(program, 'Max', { finance: ['administrator'] }), otto: await addPerson(program, 'Otto', { finance: ['operator'] }),
    ada: await addPerson(program, 'Ada', { finance: ['auditor'] }), berta: await addPerson(program, 'Berta', { finance: ['builder'] }), gus: await addPerson(program, 'Gus', { sales: ['administrator'] }),
  })
  expect((await call(program, who.adam, 'POST', '/api/v1/areas/finance/secrets', { name: 'e2b-key', value: PLACE_KEYS.e2b[0], ...why })).status).toBe(201)
  expect((await call(program, who.gus, 'POST', '/api/v1/areas/sales/secrets', { name: 'e2b-key', value: PLACE_KEYS.e2b[1], ...why })).status).toBe(201)
})
afterAll(async () => {
  await t?.drop()
  await places?.close()
})
beforeEach(async () => {
  places.e2b.works()
  for (const one of places.e2b.accounts) one.isBlocked = false
  Object.assign(places.machines, { noWalls: null })
  for (const by of ['adam', 'gus'] as const) if ((await place(by)).now) expect(await takeAway(by)).toMatchObject({ status: 200 })
})

const areaOf = (by: keyof typeof who) => `/api/v1/areas/${by === 'gus' ? 'sales' : 'finance'}`
const look = async (by: keyof typeof who = 'adam') => call(program, who[by], 'GET', `${areaOf(by)}/outside-places`)
const place = async (by: keyof typeof who = 'adam') => (await look(by)).body.places[0]
const setting = (more: object = {}) => ({ address: places.e2bUrl, key: { named: 'e2b-key' }, template: TEMPLATES.box, leavesTheNetwork: true, ...more })
const put = async (value: unknown, { by = 'adam', reason = why.reason }: { by?: 'adam' | 'max' | 'gus'; reason?: string } = {}) => {
  const { change } = await place(by)
  return call(program, who[by], 'PUT', `${areaOf(by)}/settings/outsidePlaces.e2b`, { value, replaces: change, reason })
}
const takeAway = async (by: 'adam' | 'gus') => call(program, who[by], 'POST', `${areaOf(by)}/settings/outsidePlaces.e2b/back`, { to: 0, replaces: (await place(by)).change, ...why })
const tryIt = (settings?: unknown, by: keyof typeof who = 'adam') => call(program, who[by], 'POST', `${areaOf(by)}/outside-places/e2b/try`, settings === undefined ? {} : { settings })
const messageOf = ({ status, body }: { status: number; body: any }) => [status, body.error?.fields?.[0]?.message ?? body.error?.message]
/** Where a program of this area could run now. */
const codeIn = (area: string) => program.runtime.code.placesOf(area).map(({ isOutside }) => isOutside)
const runsIn = async (area: string) => {
  const [first] = program.runtime.code.placesOf(area)
  return first!.boxes.run({ language: 'python', program: 'print(6 * 7)', files: [], sites: [], limits: (await first!.service())!.limits, writtenBy: 'agent' }, AbortSignal.timeout(20_000))
}

describe('an administrator', () => {
  test('sees that nothing runs outside, connects an account with a reason, and the record says who, when and why', async () => {
    const before = await look()
    expect(before).toMatchObject({ status: 200, body: { code: { is: 'none' }, browsers: null, canChange: true } })
    expect(before.body.places).toMatchObject([{ id: 'e2b', title: 'E2B', runs: 'code', leaves: 'code_and_files', forbiddenBy: null, now: null, waits: null }])
    expect(codeIn('finance')).toEqual([])
    // no yes to what leaves, no reason, a key in the clear and a place that nobody knows: none of it is taken
    expect(messageOf(await put(setting({ leavesTheNetwork: false })))).toEqual([400, 'has to be true: code and files go to another company, and an administrator says yes to that'])
    expect((await put(setting(), { reason: ' ' })).status).toBe(400)
    expect((await put(setting({ key: PLACE_KEYS.e2b[0] }))).status).toBe(400)
    expect(messageOf(await put(setting({ key: { named: 'nobody' } })))).toEqual([409, 'The area has no secret "nobody".'])
    expect((await put({ ...setting(), template: undefined })).status).toBe(400)
    expect(codeIn('finance')).toEqual([])
    expect(await put(setting())).toMatchObject({ status: 200, body: { state: 'changed' } })
    const { now } = await place()
    expect(now).toMatchObject({ address: places.e2bUrl, key: { in: 'named', at: 'e2b-key' }, uses: 'first', atOnce: 8, template: TEMPLATES.box, by: { id: who.adam.id, name: 'Adam' }, reason: why.reason, open: 0, state: null })
    const [row] = (await t.owner`select actor_id as by, details from area_events where area_id = 'finance' and type like '%setting%' order by number desc limit 1`) as [{ by: string; details: { name: string; reason: string } }]
    expect(row).toMatchObject({ by: who.adam.id, details: { name: 'outsidePlaces.e2b', reason: why.reason } })
    expect(codeIn('finance')).toEqual([true])
    expect(await runsIn('finance')).toMatchObject({ kind: 'ended', code: 0, output: '42\n' })
    expect((await place()).now.state).toEqual({ works: true, why: null, triedAt: expect.any(String) })
  })

  test('only one of this area may change or try it, and every role with a look at the settings sees it, never with the key', async () => {
    await put(setting())
    for (const by of ['otto', 'ada', 'berta'] as const) {
      const seen = await look(by)
      expect([by, seen.status, JSON.stringify(seen.body).includes(PLACE_KEYS.e2b[0])]).toEqual([by, 200, false])
      expect([by, (await tryIt(undefined, by)).status]).toEqual([by, 403])
    }
    expect((await call(program, who.gus, 'GET', '/api/v1/areas/finance/outside-places')).status).toBe(404)
    expect((await call(program, who.gus, 'POST', '/api/v1/areas/finance/outside-places/e2b/try', {})).status).toBe(404)
    expect(codeIn('sales')).toEqual([])
  })

  test('another address is a matter of two, because code and files would go there; how often it is used is not', async () => {
    await put(setting())
    expect((await put(setting({ uses: 'steps_in', atOnce: 2 }))).body.state).toBe('changed')
    const elsewhere = await put(setting({ address: `${places.url}/elsewhere` }))
    expect(elsewhere.body.state).toBe('waits')
    expect(await place()).toMatchObject({ now: { address: places.e2bUrl, uses: 'steps_in' }, waits: { by: { name: 'Adam' } } })
    expect((await call(program, who.adam, 'POST', `${areaOf('adam')}/settings/proposals/${elsewhere.body.proposal}/refuse`, why)).status).toBe(200)
    expect((await place()).waits).toBeNull()
  })

  test('tries it before it is used, also with settings that nobody has saved, and nothing is left open', async () => {
    expect((await tryIt()).body.error).toMatchObject({ code: 'conflict', reason: 'not_connected' })
    const tried = await tryIt(setting())
    expect(tried).toMatchObject({ status: 200, body: { works: true, why: null, ms: expect.any(Number) } })
    expect(tried.body.trials.length).toBeGreaterThan(5)
    expect(tried.body.trials.every(({ refused }: { refused: boolean }) => refused)).toBe(true)
    expect((await place()).now).toBeNull()
    // a template without a box, a machine that gives its programs too much, and settings that would not be taken
    expect((await tryIt(setting({ template: TEMPLATES.base }))).body).toMatchObject({ works: false, why: expect.stringContaining('nexgile-agent-runtime boxes template') })
    places.machines.noWalls = 'the kernel gives no name spaces'
    expect((await tryIt(setting())).body).toMatchObject({ works: false, why: expect.stringContaining('the kernel gives no name spaces') })
    expect((await tryIt(setting({ atOnce: 0 }))).status).toBe(400)
    await until('every machine is ended', async () => places.e2b.machines.size === 0)
    expect((await t.owner`select id from outside_sessions`)).toHaveLength(0)
  })

  test('hears what the account says: a wrong key, no money, and that it is away', async () => {
    await call(program, who.adam, 'POST', '/api/v1/areas/finance/secrets', { name: 'other-key', value: 'e2b_nobody_has_this_one', ...why })
    expect((await tryIt(setting({ key: { named: 'other-key' } }))).body).toMatchObject({ works: false, why: expect.stringMatching(/key/) })
    for (const one of places.e2b.accounts) one.isBlocked = true
    expect((await tryIt(setting())).body).toMatchObject({ works: false, why: expect.stringMatching(/blocked|money|pay/i) })
    places.e2b.works()
    places.e2b.fail('away', 20)
    expect((await tryIt(setting())).body).toMatchObject({ works: false, why: 'E2B answers that something is wrong there (503).' })
  })
})

describe('who stands above the area', () => {
  test('the settings file: an area with only its own boxes refuses a place, and what was connected before is used no more', async () => {
    expect((await put(setting())).status).toBe(200)
    await withFile((text) => text.replace(/^( {4})timeZone: /m, '$1outside: { places: [] }\n$1timeZone: '), async () => {
      expect(await place()).toMatchObject({ forbiddenBy: 'settings_file', whyNot: expect.stringContaining('in its own boxes alone ("outside.places" of the area)'), now: null })
      expect(codeIn('finance')).toEqual([])
      expect(messageOf(await put(setting({ atOnce: 3 })))).toEqual([400, expect.stringContaining('in its own boxes alone')])
      expect((await tryIt(setting())).body.error).toMatchObject({ code: 'conflict', reason: 'forbidden_by_settings_file' })
      // the other area has a line of its own
      expect(await place('gus')).toMatchObject({ forbiddenBy: null })
    })
    // and without that line it goes on as it was
    expect([await place(), codeIn('finance')]).toMatchObject([{ forbiddenBy: null, now: { template: TEMPLATES.box } }, [true]])
  })

  test('the rules of the organisation: nobody connects one that they do not name, a new version stops at once what is connected, and the next one lets it go on', async () => {
    let number = 0
    const version = async (outside: OrganizationRules['outside']) => expect(await program.runtime.organizationRules.take(await rulesFile(RELEASE_KEY.signer, ++number, { ...(outside && { outside }) }), { kind: 'server', name: 'test' })).toMatchObject({ kind: 'taken' })
    await version({ places: ['browserbase'] })
    const asked = places.e2b.seen.length
    expect(messageOf(await put(setting()))).toEqual([400, expect.stringContaining('The rules of the organization name the places outside')])
    expect((await tryIt(setting())).body.error).toMatchObject({ code: 'conflict', reason: 'forbidden_by_organization' })
    expect(places.e2b.seen.length).toBe(asked)
    await version({ places: ['e2b'] })
    expect((await put(setting())).status).toBe(200)
    expect(await runsIn('finance')).toMatchObject({ kind: 'ended', output: '42\n' })
    await version({ places: [] })
    expect(codeIn('finance')).toEqual([])
    expect(await program.runtime.code.whyOff('finance')).toMatchObject({ code: 'not_here' })
    expect(await place()).toMatchObject({ forbiddenBy: 'organization', whyNot: expect.stringContaining('run in this network alone'), now: { template: TEMPLATES.box } })
    await version(undefined)
    expect(codeIn('finance')).toEqual([true])
    expect(await runsIn('finance')).toMatchObject({ kind: 'ended', output: '42\n' })
  })
})

describe('the key', () => {
  test('is a secret of the area: it says where it goes, stays while the place needs it, and a new one is tried there first', async () => {
    await put(setting())
    const { uses } = (await call(program, who.adam, 'GET', '/api/v1/areas/finance/secrets/e2b-key')).body
    expect(uses).toMatchObject([{ id: 'outsidePlaces.e2b', of: 'outside_place', title: 'E2B', from: 'page' }])
    expect(await call(program, who.adam, 'DELETE', '/api/v1/areas/finance/secrets/e2b-key', why)).toMatchObject({ status: 409, body: { error: { message: expect.stringContaining('the place outside "e2b"') } } })
    const give = async (value: string) => {
      const { next } = (await call(program, who.adam, 'GET', '/api/v1/areas/finance/secrets/e2b-key')).body
      expect((await call(program, who.adam, 'POST', '/api/v1/areas/finance/secrets/e2b-key/value', { value, replaces: next?.id ?? null })).status).toBe(200)
      return (await call(program, who.adam, 'POST', '/api/v1/areas/finance/secrets/e2b-key/test')).body.places
    }
    expect(await give('e2b_nobody_has_this_one')).toMatchObject([{ id: 'outsidePlaces.e2b', state: 'refused' }])
    expect(await give(PLACE_KEYS.e2b[1])).toMatchObject([{ id: 'outsidePlaces.e2b', state: 'works' }])
  })

  test('two areas have two accounts, and neither pays for the other', async () => {
    await put(setting())
    await put(setting(), { by: 'gus' })
    places.e2b.accounts[0]!.isBlocked = true
    expect(await runsIn('sales')).toMatchObject({ kind: 'ended', output: '42\n' })
    expect(await runsIn('finance')).toMatchObject({ kind: 'refused', code: 'no_box', message: expect.stringContaining('The account at E2B is blocked') })
    const seen = new Set(places.e2b.seen.map((one) => JSON.stringify(one)).filter((one) => one.includes('sales') || one.includes('finance')))
    expect(seen.size).toBe(0)
  })
})

test('with an account for browsers, the page of a connection to the web asks for the browser, its forms and its sign-ins, also where the network has no browser of its own', async () => {
  const asked = async (): Promise<string[]> => {
    const { body } = await call(program, who.adam, 'GET', `${areaOf('adam')}/connection-forms`)
    const names = body.forms.find(({ kind }: { kind: string }) => kind === 'web').fields.map(({ name }: { name: string }) => name)
    return ['browser', 'forms', 'sign_ins'].filter((name) => names.includes(name))
  }
  expect((await call(program, who.adam, 'POST', `${areaOf('adam')}/secrets`, { name: 'browserbase-key', value: PLACE_KEYS.browserbase[0], ...why })).status).toBe(201)
  await withFile((text) => text.replace(/^ {4}features: \[/m, '$&computers, web, files, '), async () => {
    expect(await asked()).toEqual([])
    const value = { key: { named: 'browserbase-key' }, region: 'eu-central-1', uses: 'first', atOnce: 2, leavesTheNetwork: true, address: places.browserbaseUrl }
    const { status, body } = await call(program, who.adam, 'PUT', `${areaOf('adam')}/settings/outsidePlaces.browserbase`, { value, replaces: null, ...why })
    expect([status, body.error]).toEqual([200, undefined])
    expect(await asked()).toEqual(['browser', 'forms', 'sign_ins'])
  }, {})
  // the part of the agents with a computer is off again, and with it all that is only for them
  expect(await asked()).toEqual([])
})
test('an area whose part is off has none of its addresses, and nobody connects one there', async () => {
  await withFile((text) => text.replace(/^ {4}features: .*$/m, '    features: [settings]'), async () => {
    expect((await look()).status).toBe(404)
    expect((await call(program, who.adam, 'PUT', `${areaOf('adam')}/settings/outsidePlaces.e2b`, { value: setting(), replaces: null, ...why })).status).toBe(404)
  }, { finance: ['sealed_box', 'computers'] })
})
