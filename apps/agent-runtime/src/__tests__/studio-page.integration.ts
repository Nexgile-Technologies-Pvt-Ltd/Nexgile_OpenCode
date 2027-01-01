/** The page "Studio" in the whole program (FIN-6, #2101): connected, trusted, installed and taken back without a command and without a restart, in two copies. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { testKey, testRelease } from '@nexgile/agent-runtime/releases/testing'
import { listAreaEvents, sha256 } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { readPublicKey, verifyRelease } from '@nexgile/agent-spec/release'
import type { Program, ProgramOptions } from '../program.ts'
import { releasesPart } from '../releases-part.ts'
import type { Settings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { forBookings } from './agent-things.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const PAGE = '/api/v1/areas/finance/studio'
const BOTH = { finance: ['administrator'], sales: ['administrator'] }
const WHY = { reason: 'It is ours' }

let t: TestInstallation
let settings: Settings
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
/** The key of the organisation in Studio, which no settings file names. */
const signer = await testKey('2027')
const id = (await readPublicKey(signer.trust.public_key))!.id
let [olga, adam, one, eddie, operator]: TestCaller[] = []
beforeAll(async () => {
  server = studio.serve()
  t = await createInstallation((text) => forBookings('http://127.0.0.1:1')(text.replace('https://studio.example.com', `${server.url}\n  onPages: true`)))
  settings = t.settings()
  const program = await t.start({}, settings)
  olga = await addPerson(program, 'Olga', BOTH)
  adam = await addPerson(program, 'Adam', BOTH)
  one = await addPerson(program, 'One area', { finance: ['administrator'] })
  eddie = await addPerson(program, 'Eddie', { finance: ['auditor'] })
  operator = await addPerson(program, 'Oscar', { finance: ['operator'], sales: ['operator'] })
  await program.stop()
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
})
let programs: Program[] = []
const start = async (own = settings, options: ProgramOptions = {}) => {
  const program = await t.start(options, own)
  programs.push(program)
  return program
}
/** Another copy of the program in the same process: without the engine, of which there is one in a process. */
const startCopy = () => start(settings, { parts: (base) => [base.studioTrustPart, base.organizationRulesPart, releasesPart(base)] })
afterEach(async () => {
  studio.does = 'work'
  studio.publish([])
  studio.files.clear()
  await Promise.all(programs.map((program) => program.stop()))
  programs = []
  await t.owner`delete from studio_link`
  await t.owner`truncate studio_trust`
  await t.owner`update areas set studio_trust = 0`
  await t.owner`delete from area_events where type like 'studio.%'`
  t.lines.length = 0
})

let codes = 0
const newCode = (organization = 'Acme GmbH') => {
  const code = `${1000 + ++codes}-BBBB-CCCC-DDDD`
  studio.codes.set(code, organization)
  return code
}
const post = (program: Program, who: TestCaller | undefined, path: string, body: unknown) => call(program, who!, 'POST', `${PAGE}${path}`, body)
const page = async (program: Program, who = olga) => (await call(program, who!, 'GET', PAGE)).body
/** A release of the package `refund` that stands in the list of Studio. */
async function published(version: string, by = signer) {
  const archive = await testRelease(by, { version })
  const read = await verifyRelease(archive, { keys: [by.trust] })
  if (!read.ok) throw new Error(read.message)
  const { digest } = read.statement
  studio.files.set(digest, archive)
  return { package: read.statement.name, version, digest, file: { digest: sha256(archive), bytes: archive.length }, state: 'published' as const }
}
const KEYS = [{ name: '2027', publicKey: signer.trust.public_key, replacedAt: null }]

test('from nothing to a release that works, by pages alone, and taken back in every copy of the program', async () => {
  const [here, there] = [await start(), await startCopy()]
  expect(await page(here)).toEqual({ address: server.url, connection: null, keys: [expect.objectContaining({ name: 'Test', from: 'file', state: 'active' })], offered: [], requests: [], mayDecide: true })
  studio.publish([await published('1.0.0')], KEYS)

  // as somebody copies it from a page
  const connected = await post(here, olga, '/connection', { code: ` studio pair --code ${newCode().toLowerCase().replaceAll('-', ' ')} ` })
  expect([connected.status, connected.body.connection]).toEqual([200, { name: 'Plant Nürnberg', organization: 'Acme GmbH', connectedAt: expect.any(String), connectedBy: 'Olga', heardAt: null, refused: null, clockBehindMs: 0, areas: { all: settings.areas.length, told: settings.areas.length, isThisOne: true } }])
  await until('Studio has said with which key it signs', async () => (await page(there)).offered.length === 1)
  expect((await page(there)).offered).toEqual([{ id, name: '2027', publicKey: signer.trust.public_key, replacedAt: null }])
  const list = async (program: Program) => (await call(program, operator!, 'GET', `${PAGE}/releases`)).body
  expect((await list(here)).connection).toMatchObject({ isSignerTrusted: false, isOnPages: true })
  const [{ digest }] = (await list(here)).releases
  const install = (program: Program) => call(program, operator!, 'POST', `${PAGE}/releases/${digest}/install`)
  expect(await install(here)).toMatchObject({ status: 400, body: { error: { reason: 'unknown_key' } } })

  const asked = await post(here, olga, '/keys', { name: '2027', publicKey: signer.trust.public_key, reason: 'Releases of the help desk' })
  expect([asked.status, asked.body.offered.length, asked.body.requests]).toEqual([200, 1, [{ request: 2, id, name: '2027', publicKey: signer.trust.public_key.trim(), by: { id: olga!.id, name: 'Olga', at: expect.any(String), reason: 'Releases of the help desk' }, until: expect.any(String) }]])
  expect(await install(here)).toMatchObject({ status: 400 })
  expect(await post(there, olga, '/keys/requests/2/agree', WHY)).toMatchObject({ status: 403, body: { error: { reason: 'own' } } })
  const agreed = await post(there, adam, '/keys/requests/2/agree', WHY)
  expect([agreed.status, agreed.body.requests, agreed.body.offered]).toEqual([200, [], []])
  expect(agreed.body.keys[1]).toEqual({ id, name: '2027', state: 'active', from: 'page', until: null, asked: { id: olga!.id, name: 'Olga', at: expect.any(String), reason: 'Releases of the help desk' }, agreed: { id: adam!.id, name: 'Adam', at: expect.any(String), reason: 'It is ours' }, takenBack: null, active: [] })

  // the copy where Adam said yes installs it at once, and the other one has heard of the key within seconds
  const installed = await install(there)
  expect(installed.status).toBe(201)
  await until('the other copy trusts it too', async () => (await list(here)).connection.isSignerTrusted === true)
  expect((await install(here)).status).toBe(200)
  const release = `/api/v1/areas/finance/releases/${installed.body.release.id}`
  const activated = await call(here, operator!, 'POST', `${release}/activate`, { reason: 'First version' })
  expect([activated.status, activated.body.error]).toEqual([200, undefined])
  expect((await page(here)).keys[1].active).toEqual([{ area: { id: 'finance', name: 'Finance' }, package: 'refund', version: '1.0.0', openRuns: 0 }])
  // and all of them, however many packages work with releases that it has signed
  const first = installed.body.release.id
  await t.owner`insert into releases select (jsonb_populate_record(r, jsonb_build_object('id', 'many-' || n, 'package', 'many-' || n, 'digest', encode(sha256(n::text::bytea), 'hex'), 'installed_at', r.installed_at + interval '1 minute'))).* from releases r, generate_series(1, 205) n where r.id = ${first}`
  await t.owner`insert into active_releases select (jsonb_populate_record(a, jsonb_build_object('package', 'many-' || n, 'release_id', 'many-' || n))).* from active_releases a, generate_series(1, 205) n where a.release_id = ${first}`
  expect((await page(here)).keys[1].active).toHaveLength(206)
  await t.owner`delete from active_releases where package like 'many-%'`
  await t.owner`delete from releases where package like 'many-%'`

  // the key leaked: one of the two is enough
  expect((await post(here, adam, `/keys/${id}/end`, { reason: 'It leaked' })).body.keys[1]).toMatchObject({ state: 'revoked', takenBack: { name: 'Adam', reason: 'It leaked' }, active: [] })
  await until('its release is not trusted any more', async () => (await call(there, operator!, 'GET', release)).body.state === 'revoked')
  expect((await call(there, operator!, 'GET', release)).body.stateReason).toBe('The key "2027" was revoked.')
  await until('the other copy knows it', async () => (await install(there)).body.error?.reason === 'key_revoked')
  expect(await post(there, olga, `/keys/${id}/end`, WHY)).toMatchObject({ status: 409, body: { error: { reason: 'gone' } } })

  // it was a mistake: the same way as the first time, and its release works again
  const again = await post(here, adam, '/keys', { name: '2027', publicKey: signer.trust.public_key, reason: 'It was another one' })
  expect((await post(here, olga, `/keys/requests/${again.body.requests[0].request}/agree`, WHY)).status).toBe(200)
  await until('its release is trusted again', async () => (await call(there, operator!, 'GET', release)).body.state === 'installed')
  await call(here, operator!, 'POST', `${release}/deactivate`, { reason: 'The test is over' })

  const left = await post(here, olga, '/connection/end', { reason: 'We move' })
  expect([left.status, left.body.connection, left.body.offered, left.body.keys[1].state]).toEqual([200, null, [], 'active'])
  expect(await post(here, olga, '/connection/end', WHY)).toMatchObject({ status: 409, body: { error: { reason: 'not_connected' } } })
  for (const area of ['finance', 'sales']) {
    await until(`the record of ${area} says all of it`, async () => {
      const events = (await here.runtime.store.inArea(area, (tx) => listAreaEvents(tx, { limit: 200 }))).filter(({ type }) => type.startsWith('studio.')).map(({ type }) => type).toReversed()
      return events.join() === 'studio.connected,studio.key_asked,studio.key_trusted,studio.key_ended,studio.key_asked,studio.key_trusted,studio.left'
    })
  }
}, 90_000)

test('another key signs in Studio from now on: its releases wait until two people trust it, and the ones before go on', async () => {
  const program = await start()
  const next = await testKey('2028')
  const before = await published('1.0.0')
  studio.publish([before], KEYS)
  await post(program, olga, '/connection', { code: newCode() })
  const trust = async (name: string, { public_key: publicKey }: { public_key: string }) => {
    const { body } = await post(program, olga, '/keys', { name, publicKey, ...WHY })
    return (await post(program, adam, `/keys/requests/${body.requests[0].request}/agree`, WHY)).body
  }
  await trust('2027', signer.trust)
  const list = async () => (await call(program, operator!, 'GET', `${PAGE}/releases`)).body
  const install = (digest: string) => call(program, operator!, 'POST', `${PAGE}/releases/${digest}/install`)
  await until('the first release is there', async () => (await list()).releases.length === 1)
  const old = `/api/v1/areas/finance/releases/${(await install(before.digest)).body.release.id}`
  expect(await call(program, operator!, 'POST', `${old}/activate`, { reason: 'First version' })).toMatchObject({ status: 200 })

  const after = await published('2.0.0', next)
  const replacedAt = new Date().toISOString()
  studio.publish([before, after], [{ name: '2028', publicKey: next.trust.public_key, replacedAt: null }, { ...KEYS[0]!, replacedAt }])
  await until('Studio has said it', async () => (await list()).connection.isSignerTrusted === false)
  expect((await page(program)).offered).toEqual([{ id: expect.any(String), name: '2028', publicKey: next.trust.public_key, replacedAt: null }])
  expect(await install(after.digest)).toMatchObject({ status: 400, body: { error: { reason: 'unknown_key' } } })
  expect((await call(program, operator!, 'GET', old)).body).toMatchObject({ state: 'installed', isActive: true })
  const both = await trust('2028', next.trust)
  expect([both.offered, both.keys.slice(1).map(({ name, state }: { name: string; state: string }) => [name, state])]).toEqual([[], [['2027', 'active'], ['2028', 'active']]])
  expect((await install(after.digest)).status).toBe(201)
  expect((await call(program, operator!, 'GET', old)).body).toMatchObject({ state: 'installed', isActive: true })

  // the old one is taken back. Somebody deletes that line, and starts the program again: it still does not count
  await post(program, olga, `/keys/${id}/end`, WHY)
  await until('its release is not trusted any more', async () => (await call(program, operator!, 'GET', old)).body.state === 'revoked')
  await t.owner`delete from studio_trust where kind = 'key_ended'`
  await program.stop()
  programs = []
  const later = await start()
  expect((await page(later)).keys.slice(1)).toMatchObject([{ name: '2027', state: 'revoked', takenBack: null }, { name: '2028', state: 'revoked', takenBack: null }])
  expect((await call(later, operator!, 'GET', old)).body.state).toBe('revoked')
}, 60_000)

test('a Runtime with more areas than Studio takes says on the page, in each area, whether Studio hears of it, and the log says from which on', async () => {
  const last = settings.areas.at(-1)!
  const more = Array.from({ length: 201 - settings.areas.length }, (_, at) => ({ ...last, id: `plant-${at}`, name: `Plant ${at}` }))
  const program = await start({ ...settings, areas: [...settings.areas, ...more] })
  const [inside, outside] = more.slice(-2).map(({ id }) => id) as [string, string]
  const all = await addPerson(program, 'Everywhere', Object.fromEntries([...settings.areas, ...more].map(({ id }) => [id, ['administrator']])))
  const at = async (area: string) => (await call(program, all, 'GET', `/api/v1/areas/${area}/studio`)).body.connection
  expect((await call(program, all, 'POST', `/api/v1/areas/${outside}/studio/connection`, { code: newCode() })).body.connection.areas).toEqual({ all: 201, told: 200, isThisOne: false })
  expect([(await at('finance')).areas, (await at(inside)).areas]).toEqual(Array(2).fill({ all: 201, told: 200, isThisOne: true }))
  studio.asked.length = 0
  await until('Studio has heard of the areas', async () => studio.asked.length > 0)
  const told = studio.asked.at(-1)!.areas.map((one) => one.id)
  expect([told.length, told.includes(inside), told.includes(outside)]).toEqual([200, true, false])
  expect(t.lines.filter(({ event }) => event === 'studio_hears_of_some_areas')).toEqual([expect.objectContaining({ areas: 201, most: 200, says: expect.stringContaining(`"${outside}"`) })])
}, 60_000)

describe('who may do it', () => {
  test('everybody with a role reads, and only a person who administers every area decides', async () => {
    const program = await start()
    const key = await addKey(program, 'finance', 'operator')
    expect(await page(program, eddie)).toMatchObject({ mayDecide: false, connection: null })
    expect(await page(program, one)).toMatchObject({ mayDecide: false })
    const steps: Array<[string, unknown]> = [['/connection', { code: newCode() }], ['/connection/end', WHY], ['/keys', { name: 'x', publicKey: signer.trust.public_key, ...WHY }], ['/keys/requests/1/agree', WHY], ['/keys/requests/1/refuse', WHY], [`/keys/${id}/end`, WHY]]
    for (const [path, body] of steps) {
      expect([path, (await post(program, one, path, body)).body.error]).toMatchObject([path, { code: 'forbidden', reason: 'not_every_area' }])
      for (const who of [eddie, operator, key]) expect([path, (await post(program, who, path, body)).status]).toEqual([path, 403])
    }
    // nobody has used the code up
    expect(studio.codes.has(`${1000 + codes}-BBBB-CCCC-DDDD`)).toBe(true)
    const me = async (who?: TestCaller) => (await call(program, who!, 'GET', '/api/v1/me')).body.areas.map(({ id: area, sees }: { id: string; sees: { studio?: boolean } }) => [area, sees.studio])
    expect([await me(olga), await me(one), await me(eddie)]).toEqual([[['finance', true], ['sales', true]], [['finance', true]], [['finance', undefined]]])
  })

  test('whoever lost the role in one area while the request waited cannot agree any more', async () => {
    const program = await start()
    await post(program, olga, '/keys', { name: '2027', publicKey: signer.trust.public_key, ...WHY })
    const leaves = await addPerson(program, 'Leaves', BOTH)
    await t.owner`delete from area_roles where person_id = ${leaves.id} and area_id = 'sales'`
    expect(await post(program, leaves, '/keys/requests/1/agree', WHY)).toMatchObject({ status: 403, body: { error: { reason: 'not_every_area' } } })
  })
})

describe('what does not work says why', () => {
  const code = async (program: Program, given: string) => {
    const { status, body } = await post(program, olga, '/connection', { code: given })
    return [status, body.error?.reason ?? body.error?.code]
  }

  test('a wrong, a used and a mistyped code, and Studio that is off, away, or whose answer got lost', async () => {
    const program = await start()
    expect(await code(program, 'ABCD')).toEqual([400, 'bad_request'])
    expect(await code(program, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ')).toEqual([400, 'code_invalid'])
    const good = newCode()
    studio.does = () => Response.json({ error: { code: 'feature_disabled', message: 'x' } }, { status: 403 })
    expect(await code(program, good)).toEqual([409, 'studio_off'])
    studio.does = () => new Response(null, { status: 307, headers: { location: 'http://127.0.0.1:1/' } })
    expect(await code(program, good)).toEqual([503, 'studio_away'])
    // Studio took it, and the line broke before it could say so
    const lost = newCode()
    studio.does = () => (studio.codes.delete(lost), new Response(null, { status: 502 }))
    expect(await code(program, lost)).toEqual([503, 'answer_lost'])
    studio.does = 'work'
    expect(await code(program, lost)).toEqual([400, 'code_invalid'])
    expect(await code(program, good)).toEqual([200, undefined])
    expect(await code(program, newCode('Globex AG'))).toEqual([409, 'there_is_one'])
    expect((await page(program)).connection.organization).toBe('Acme GmbH')
  })

  test('two administrators enter two codes at once: one connects, and the other one reads with whom', async () => {
    const [here, there] = [await start(), await startCopy()]
    const both = await Promise.all([post(here, olga, '/connection', { code: newCode('Acme GmbH') }), post(there, adam, '/connection', { code: newCode('Globex AG') })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    const { organization } = (await page(here)).connection
    expect(both.find(({ status }) => status === 409)!.body.error.message).toContain(organization)
    expect((await t.owner`select kind from studio_trust`).map(({ kind }: { kind: string }) => kind)).toEqual(['connected'])
  })

  test('a key that is none, a private one, one of the settings file, one that waits already, and a name that is taken', async () => {
    const program = await start()
    const ask = async (name: string, publicKey: string) => {
      const { status, body } = await post(program, olga, '/keys', { name, publicKey, ...WHY })
      return [status, body.error?.reason]
    }
    expect(await ask('x', 'hello')).toEqual([400, 'not_a_key'])
    expect(await ask('x', '-----BEGIN PRIVATE KEY-----\nMC4=\n-----END PRIVATE KEY-----')).toEqual([400, 'private_key'])
    expect(await ask('x', RELEASE_KEY.trust.public_key)).toEqual([409, 'in_file'])
    expect(await ask('test', signer.trust.public_key)).toEqual([409, 'name_taken'])
    expect(await ask('2027', signer.trust.public_key)).toEqual([200, undefined])
    expect(await ask('2027', signer.trust.public_key)).toEqual([409, 'asked_before'])
    expect(await post(program, adam, '/keys/requests/7/agree', WHY)).toMatchObject({ status: 409, body: { error: { reason: 'gone' } } })
    const refused = await post(program, adam, '/keys/requests/1/refuse', { reason: 'I do not know it' })
    expect([refused.status, refused.body.requests, refused.body.keys.length]).toEqual([200, [], 1])
    expect(await post(program, adam, '/keys', { name: '', publicKey: signer.trust.public_key, reason: '' })).toMatchObject({ status: 400 })
    const inFile = (await readPublicKey(RELEASE_KEY.trust.public_key))!.id
    expect(await post(program, adam, `/keys/${inFile}/end`, WHY)).toMatchObject({ status: 409, body: { error: { reason: 'in_file' } } })
  })
})

describe('without "studio.onPages"', () => {
  test('there is no page and no step, and what was trusted on one does not count', async () => {
    const program = await start()
    await post(program, olga, '/keys', { name: '2027', publicKey: signer.trust.public_key, ...WHY })
    await post(program, adam, '/keys/requests/1/agree', WHY)
    const installed = await call(program, operator!, 'POST', '/api/v1/areas/finance/releases', await testRelease(signer, { version: '3.0.0' }))
    expect(installed.status).toBe(201)
    await program.stop()

    const off = await start(t.settings((text) => text.replace('onPages: true', 'onPages: false')))
    expect((await call(off, olga!, 'GET', PAGE)).status).toBe(404)
    for (const path of ['/connection', '/connection/end', '/keys', '/keys/requests/1/agree', '/keys/requests/1/refuse', `/keys/${id}/end`]) {
      const body = path === '/connection' ? { code: newCode() } : path === '/keys' ? { name: 'x', publicKey: signer.trust.public_key, ...WHY } : WHY
      expect([path, (await post(off, olga, path, body)).status]).toEqual([path, 404])
    }
    expect((await call(off, olga!, 'GET', '/api/v1/me')).body.areas[0].sees.studio).toBeUndefined()
    expect((await call(off, operator!, 'GET', `/api/v1/areas/finance/releases/${installed.body.release.id}`)).body).toMatchObject({ state: 'revoked', stateReason: 'The key "2027" was trusted on a page, and the settings do not allow that any more ("studio.onPages").', canBeOpened: true })
    expect(await call(off, operator!, 'POST', '/api/v1/areas/finance/releases', await testRelease(signer, { version: '3.1.0' }))).toMatchObject({ status: 400, body: { error: { reason: 'unknown_key' } } })
    await off.stop()
    const on = await start()
    expect((await call(on, operator!, 'GET', `/api/v1/areas/finance/releases/${installed.body.release.id}`)).body.state).toBe('installed')
  }, 60_000)

  test('the command connects and leaves as before, and the record of every area says who did it at the server', async () => {
    const off = t.settings((text) => text.replace('onPages: true', 'onPages: false'))
    const program = await start(off)
    const run = (line: string) => studioCommand(readStudioCommand(line.split(' '))!, off, { out: () => {}, err: () => {} }, t.env)
    expect(await run(`pair --code ${newCode()} --by Otto`)).toBe(0)
    expect(await run('leave --by Otto')).toBe(0)
    const events = () => program.runtime.store.inArea('sales', (tx) => listAreaEvents(tx, { limit: 20 })).then((all) => all.filter(({ type }) => type.startsWith('studio.')).map(({ type, details, actor }) => [type, (details as { by: string }).by, actor.kind]).toReversed())
    await until('the record has both', async () => (await events()).length === 2)
    expect(await events()).toEqual([['studio.connected', 'server:Otto', 'system'], ['studio.left', 'server:Otto', 'system']])
  })
})
