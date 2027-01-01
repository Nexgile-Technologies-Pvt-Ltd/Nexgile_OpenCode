/** The whole program with a made-up Studio beside it (STU-12), and the commands that connect and disconnect the two. */
import { testKey, testRelease } from '@nexgile/agent-runtime/releases/testing'
import { listTroubles, putConnection, sha256 } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { verifyRelease } from '@nexgile/agent-spec/release'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import type { PartsBase, Program } from '../program.ts'
import type { Settings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { telemetryPart, type TelemetryPart } from '../telemetry-part.ts'
import { addPerson, call } from './callers.ts'
import { installedRelease, newRelease } from './installed-release.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const MODELS = `models:
  connections:
    claude: { kind: anthropic, address: 'https://models.example.com', key: { env: MODEL_KEY } }
  areas:
    finance:
      main: { connection: claude, model: made-up, prices: { input: "3.00", output: "15.00" } }
`
let t: TestInstallation
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let settings: Settings
beforeAll(async () => {
  server = studio.serve()
  t = await createInstallation((text) => text + MODELS)
  settings = at(server.url)
  // the tables of the database are made by the first start
  await (await t.start()).stop()
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
})
let programs: Program[] = []
const start = async (own = settings) => {
  const program = await t.start({ connectionsIn: 'database' }, own)
  programs.push(program)
  return program
}
afterEach(async () => {
  studio.does = 'work'
  await Promise.all(programs.map((program) => program.stop()))
  programs = []
  await run('leave')
  t.lines.length = 0
})

const at = (address: string) => t.settings((text) => text.replace('https://studio.example.com', address))
async function run(line: string, own = settings) {
  const out: string[] = []
  const err: string[] = []
  const code = await studioCommand(readStudioCommand(line.split(' '))!, own, { out: (text) => out.push(text), err: (text) => err.push(text) }, t.env)
  return { code, out: out.join('\n'), err: err.join('\n') }
}
let codes = 0
const newCode = (organization = 'Acme GmbH') => {
  const code = `${1000 + ++codes}-BBBB-CCCC-DDDD`
  studio.codes.set(code, organization)
  return code
}
const heardAgo = (time: string) => t.owner`update studio_link set heard_at = clock_timestamp() - ${time}::interval`
const isSaid = (event: string) => t.lines.some((line) => line.event === event)
const ready = async (program: Program) => ((await (await fetch(`${program.url}/health/ready`)).json()) as { ready: boolean }).ready

test('a Runtime that runs is connected by a command beside it, tells what it is and what it did, and names nobody', async () => {
  const program = await start()
  expect(studio.seen).toEqual([])
  expect(await run('status')).toEqual({ code: 1, out: `Not connected. Make a code in Studio at ${server.url}, then: studio pair --code <code>`, err: '' })
  // as somebody types it from a page
  expect(await run(`pair --code ${newCode().toLowerCase()} --by Otto`)).toEqual({
    code: 0, err: '',
    out: 'Connected: this Runtime is "Plant Nürnberg" of "Acme GmbH" now. Is that not your organisation? Then: studio leave\nA Runtime that runs begins to speak with Studio in the next seconds.',
  })
  await until('it is connected', () => isSaid('studio_connected'))
  await until('it asks with an open question', () => studio.open === 1)
  expect(studio.asked.at(-1)).toMatchObject({ takes: ['releases'], health: { ready: true, parts: [], troubles: [] }, areas: [{ id: 'finance', isTest: false }, { id: 'sales', isTest: false }], wait: true })

  await recordedRun(program)
  await recordedRun(program, { area: 'sales' })
  await until('its numbers are there', async () => {
    await program.runtime.studio!.tellDays()
    return studio.days.size === 2
  })
  // shortly before midnight in UTC the two areas have another day already or not yet
  expect([...studio.days.values()].sort((a, b) => (a.area < b.area ? -1 : 1))).toMatchObject([{ area: 'finance', package: 'refunds', started: 1, done: 1, failed: 0 }, { area: 'sales', started: 1, done: 1 }])
  const sent = JSON.stringify(studio.seen)
  for (const word of ['Ada Example', 'INV-', 'Otto', '300.00', 'owner@acme.test', 'Finance', 'person-1', 'hidden-word', 'finance-lead']) expect([word, sent.includes(word)]).toEqual([word, false])

  const status = await run('status')
  expect(status).toMatchObject({ code: 0, err: '' })
  expect(status.out).toMatch(new RegExp(`^This Runtime is "Plant Nürnberg" of "Acme GmbH"\\. Connected on .{24} by Otto\\.\nIt speaks with ${server.url}, which may order: releases\\.\nStudio answered last on .{24}\\.$`))
  // a second code is of no use while it is connected, and it is not used up
  const other = newCode('Globex AG')
  expect(await run(`pair --code ${other}`)).toEqual({ code: 1, out: '', err: 'This Runtime is connected already: it is "Plant Nürnberg" of "Acme GmbH". A Runtime belongs to one organisation. To connect it with another one, first: studio leave' })
  expect(studio.codes.has(other)).toBe(true)
  await program.stop()
  expect(studio.open).toBe(0)
  // nothing runs any more. Studio says after five minutes that it hears nothing, and so does the command
  expect(await run('status')).toMatchObject({ code: 0 })
  const silent = 'Studio does not hear this Runtime at the moment. Does the Runtime run? When it does, its log says why ("studio_away").'
  await heardAgo('6 minutes')
  const later = await run('status')
  expect(later).toMatchObject({ code: 1, err: silent })
  expect(later.out).toContain('Studio answered last on ')
  // and an answer of tomorrow was written while the clock was wrong
  await heardAgo('-1 day')
  expect(await run('status')).toMatchObject({ code: 1, err: silent })
}, 60_000)

test('the use of agents goes to Studio for the area that says so, with people only where it says that too, and the settings can take it back', async () => {
  const says = (finance: string) => t.settings((text) => text.replace('https://studio.example.com', server.url)
    .replace('  finance:\n    name:', `  finance:\n    features: [usage]\n    tellsUse: ${finance}\n    name:`).replace('  sales:\n    name:', '  sales:\n    features: [usage]\n    name:'))
  studio.useDays.clear()
  const program = await start(says('people'))
  await run(`pair --code ${newCode()}`)
  await until('it is connected', () => isSaid('studio_connected'))
  await recordedRun(program)
  await recordedRun(program, { area: 'sales' })
  const whole = () => [...studio.useDays.values()].flatMap(({ area, lines }) => lines.filter(({ of }) => of === 'all').map((line) => ({ area, line })))
  await until('its use is there', async () => {
    await program.runtime.studio!.tellUse()
    return whole().some(({ line }) => line.worked!.steps.length > 0)
  })
  expect(whole().map(({ area }) => area)).toEqual(['finance'])
  expect(whole()[0]!.line).toMatchObject({ package: 'refunds', failed: 0, who: { kind: 'person' } })
  await program.stop()
  const quieter = await start(says('numbers'))
  await until('nobody is named any more', async () => {
    await quieter.runtime.studio!.tellUse()
    return whole().every(({ line }) => !line.who)
  })
  expect(whole()).toHaveLength(1)
}, 60_000)

test('Studio hears which agents people reach in a chat program, of an area that has the part and of a bot that is for them (BLD-3)', async () => {
  const says = (features: string, agent: string) => t.settings((text) => text.replace('https://studio.example.com', server.url)
    .replace('  finance:\n    name:', `  finance:\n    forTests: true\n    features: [${features}]\n${features.includes('channels') ? `    channels: { telegram: { agents: [${agent}], botToken: { env: MODEL_KEY } } }\n` : ''}    name:`))
  studio.agents.clear()
  await run(`pair --code ${newCode()}`)
  const doors = async (settings: Settings) => {
    const program = await start(settings)
    await until('its agents are there', async () => {
      await program.runtime.studio!.tellAgents()
      return studio.agents.has('finance')
    })
    await program.stop()
    const told = (studio.agents.get('finance') as Array<{ package: string; agent: string; doors: string[] }>).map(({ package: name, agent, doors }) => [`${name}.${agent}`, doors] as const)
    studio.agents.clear()
    return told
  }
  const written = (id: string) => `id: ${id}\ntitle: ${id}\nrole: You help the shop.\ninstructions: Say what is asked.\nmodel: main\nmode: read\ntools: []\ninput: { type: object, properties: {} }\noutput: { type: object, properties: { answer: { type: string, maxLength: 200 } }, required: [answer] }\nbudget: { money: { amount: "0.20", currency: EUR } }\nmax_model_calls: 3\n`
  const files = new Map(Object.entries({ 'agent-package.yaml': 'format: nexgile.agents/v1\nname: help-desk\nversion: "1.0.0"\ntitle: Help desk\ndescription: Answers.\nowner: role:finance-head\n', 'models.yaml': 'models:\n  main: { description: It reads. }\n', 'agents/clerk.yaml': written('clerk'), 'agents/reader.yaml': written('reader') })
    .map(([path, text]) => [path, new TextEncoder().encode(text)] as const))
  const first = await start(says('chat', ''))
  const releaseId = await installedRelease(first, { files })
  const active = await first.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  expect(active.kind === 'refused' ? active.message : '').toBe('')
  await first.stop()
  const without = await doors(says('chat', ''))
  expect(without).toEqual([['help-desk.clerk', []], ['help-desk.reader', []]])
  expect(await doors(says('chat, channels', 'help-desk.clerk'))).toEqual([['help-desk.clerk', ['channel']], ['help-desk.reader', []]])
  expect(await doors(says('chat, channels', 'other-desk.clerk'))).toEqual(without)
}, 60_000)

test('Studio is not there: the program starts, is ready, works and ends, and says it in its log and in the status', async () => {
  await run(`pair --code ${newCode()}`)
  studio.does = 503
  const program = await start()
  await until('the log says it', () => isSaid('studio_away'))
  expect(t.lines.find((line) => line.event === 'studio_away')).toMatchObject({ level: 'warn', code: 'http_503' })
  expect(await ready(program)).toBe(true)
  await recordedRun(program)
  // of this run, and of the area `sales` in the test before: a Studio that is new has none of them
  await until('the numbers wait here', async () => (await run('status')).out.endsWith('\nNot told yet: 2 lines of daily numbers.'))
  const status = await run('status')
  expect(status).toMatchObject({ code: 1, err: '' })
  expect(status.out).toContain('Studio has not answered a signed request yet. Does the Runtime run?')
  const began = Date.now()
  await program.stop()
  expect(Date.now() - began).toBeLessThan(10_000)
}, 60_000)

test('a key that Studio took back: the status and every area say what to do, and a new code is enough', async () => {
  await run(`pair --code ${newCode()}`)
  const program = await start()
  await until('it is connected', () => isSaid('studio_connected'))
  for (const id of studio.keys.keys()) studio.takeKeyBack(id)
  await until('the log says it', () => isSaid('studio_refused'))
  await until('every area says it', async () => (await program.runtime.store.inArea('sales', (tx) => listTroubles(tx))).some(({ code }) => code === 'studio.refused'))
  expect(await run('status')).toMatchObject({ code: 1, err: 'Agents work on, but Studio does not know this Runtime any more: its key was taken back, or it was removed. Make a new code in Studio, then: studio pair --code <code>' })
  expect(await ready(program)).toBe(true)
  t.lines.length = 0
  expect(await run(`pair --code ${newCode()}`)).toMatchObject({ code: 0 })
  await until('it is connected again', () => isSaid('studio_connected'))
  expect(await run('status')).toMatchObject({ code: 0, err: '' })
}, 60_000)

test('an operator installs a release from the list of Studio, and one that is taken back there starts nothing new', async () => {
  await run(`pair --code ${newCode()}`)
  const program = await start()
  const [operator, auditor] = [await addPerson(program, 'Olga', { finance: ['operator'] }), await addPerson(program, 'Ada', { finance: ['auditor'] })]
  const at = '/api/v1/areas/finance/studio/releases'
  const list = async () => (await call(program, auditor, 'GET', at)).body as { connection: unknown; releases: Array<Record<string, unknown>> }
  await until('it is connected', () => isSaid('studio_connected'))
  expect(await list()).toEqual({ connection: { name: 'Plant Nürnberg', organization: 'Acme GmbH', heardAt: expect.any(String), refused: null, clockBehindMs: 0, isSignerTrusted: null, isOnPages: false }, releases: [] })

  const file = await newRelease({ version: '4.0.0' })
  const listed = async (archive: Uint8Array, state: 'published' | 'taken_back' = 'published') => {
    const read = await verifyRelease(archive, { keys: [RELEASE_KEY.trust] })
    if (!read.ok) throw new Error(read.message)
    const { name, version, digest } = read.statement
    studio.files.set(digest, archive)
    return { package: name, version, digest, file: { digest: sha256(archive), bytes: archive.length }, state }
  }
  const [good, strange, swapped] = [await listed(file), { ...(await listed(await newRelease({ version: '4.1.0' }))), version: '4.1.1' }, await listed(await newRelease({ version: '4.2.0' }))]
  // the bytes of another release under this digest, and one with a signature that nobody here trusts
  studio.files.set(swapped.digest, file)
  Object.assign(swapped, { file: good.file })
  const stranger = await testRelease(await testKey('Stranger'), { version: '4.3.0' })
  studio.files.set('c'.repeat(64), stranger)
  const untrusted = { package: 'refund', version: '4.3.0', digest: 'c'.repeat(64), file: { digest: sha256(stranger), bytes: stranger.length }, state: 'published' as const }
  const gone = { ...good, version: '3.9.0', digest: 'd'.repeat(64), state: 'taken_back' as const }
  const onlyTests = { ...good, version: '4.4.0', digest: 'e'.repeat(64), forTests: true as const }
  studio.publish([gone, good, strange, swapped, untrusted, onlyTests])
  await until('the list is there', async () => (await list()).releases.length === 5)
  expect((await list()).releases.slice(0, 2)).toEqual([
    { package: 'refund', version: '3.9.0', digest: gone.digest, bytes: file.length, state: 'taken_back', installed: null, isSignedAgain: false },
    { package: 'refund', version: '4.0.0', digest: good.digest, bytes: file.length, state: 'published', installed: null, isSignedAgain: false },
  ])
  // this area is for the real work and takes no release that is only for tests, so nobody is offered it. An area for tests is
  const inTests = async () => (await list()).releases.some(({ digest }) => digest === onlyTests.digest)
  expect(await inTests()).toBe(false)
  const finance = program.runtime.settings.areas.find(({ id }) => id === 'finance')!
  Object.assign(finance, { forTests: true })
  expect(await inTests()).toBe(true)
  Object.assign(finance, { forTests: false })
  // one that the way of the organisation has for other areas is not offered here, and cannot be installed here (BLD-9)
  const [elsewhere, here] = [{ ...good, version: '4.5.0', digest: 'f'.repeat(64), areas: ['sales'] }, { ...good, areas: ['finance', 'sales'] }]
  studio.publish([gone, here, strange, swapped, untrusted, onlyTests, elsewhere])
  const inSales = async () => ((await call(program, await addPerson(program, 'Sam', { sales: ['operator'] }), 'GET', '/api/v1/areas/sales/studio/releases')).body as { releases: Array<{ digest: string }> }).releases.map(({ digest }) => digest)
  await until('the other area has it', async () => (await inSales()).includes(elsewhere.digest))
  expect((await list()).releases.map(({ digest }) => digest)).not.toContain(elsewhere.digest)
  expect((await list()).releases).toHaveLength(5)

  const install = (digest: string, who = operator) => call(program, who, 'POST', `${at}/${digest}/install`)
  const error = (status: number, code: string, reason?: string) => ({ status, body: { error: { code, ...(reason && { reason }) } } })
  expect(await install(good.digest, auditor)).toMatchObject(error(403, 'forbidden'))
  expect(await install('A'.repeat(64))).toMatchObject(error(400, 'bad_request'))
  expect(await install('9'.repeat(64))).toMatchObject(error(404, 'not_found'))
  expect(await install(gone.digest)).toMatchObject(error(409, 'conflict', 'taken_back'))
  expect(await install(elsewhere.digest)).toMatchObject(error(409, 'conflict', 'other_area'))
  expect(await install(swapped.digest)).toMatchObject(error(400, 'bad_request', 'digest_differs'))
  expect(await install(untrusted.digest)).toMatchObject(error(400, 'bad_request', 'unknown_key'))
  studio.does = 'away'
  expect(await install(good.digest)).toMatchObject(error(503, 'unavailable', 'studio_away'))
  studio.does = 'work'
  // twice at the same moment
  const [one, two] = await Promise.all([install(good.digest), install(good.digest)])
  expect([one.status, two.status].toSorted()).toEqual([200, 201])
  const { id } = one.body.release
  expect(one.body.release).toMatchObject({ version: '4.0.0', isActive: false, installedBy: { name: 'Olga' } })
  await program.runtime.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, by: 'olga', at: new Date() }))
  expect((await call(program, operator, 'POST', `/api/v1/areas/finance/releases/${id}/activate`, { reason: 'Tested' })).status).toBe(200)
  expect((await list()).releases[1]).toMatchObject({ installed: { id, state: 'installed', isActive: true } })

  studio.publish([gone, { ...good, state: 'taken_back' }])
  // it is retired first, so that nothing new begins with it, and then the list says why
  await until('the list says it', async () => (await list()).releases[1]?.state === 'taken_back')
  expect((await list()).releases[1]).toMatchObject({ state: 'taken_back', installed: { id, state: 'retired', isActive: false } })
  expect(t.lines.find((line) => line.event === 'release_taken_back')).toMatchObject({ level: 'warn', area: 'finance', release: id, version: '4.0.0' })
  // and what is decided here holds: Studio says the same once more, and nothing happens
  expect((await call(program, operator, 'POST', `/api/v1/areas/finance/releases/${id}/activate`, { reason: 'Until Friday' })).status).toBe(200)
  studio.publish([{ ...good, state: 'taken_back' }])
  await until('the newer list is there', async () => (await list()).releases.length === 1)
  expect((await list()).releases[0]).toMatchObject({ installed: { isActive: true } })
}, 60_000)

test('Studio signed the files of a release again with newer tests: the list says so, and installing it brings the report and stops nothing', async () => {
  await run(`pair --code ${newCode()}`)
  const program = await start()
  const [operator, auditor] = [await addPerson(program, 'Olga', { finance: ['operator'] }), await addPerson(program, 'Ada', { finance: ['auditor'] })]
  const at = '/api/v1/areas/finance/studio/releases'
  type Listed = { version: string; installed: { id: string; state: string; isActive: boolean } | null; isSignedAgain: boolean }
  const list = async () => ((await call(program, auditor, 'GET', at)).body as { releases: Listed[] }).releases
  await until('it is connected', () => isSaid('studio_connected'))
  const [first, again] = await Promise.all(['made-up-before', 'made-up'].map((main, nth) => newRelease({ version: '5.0.0', models: { main }, signedAt: new Date(Date.parse('2026-12-20T10:00:00Z') + nth * 3_600_000) })))
  const listed = async (archive: Uint8Array, signedAt?: string) => {
    const read = await verifyRelease(archive, { keys: [RELEASE_KEY.trust] })
    if (!read.ok) throw new Error(read.message)
    const { name, version, digest, time } = read.statement
    studio.files.set(digest, archive)
    return { package: name, version, digest, file: { digest: sha256(archive), bytes: archive.length }, state: 'published' as const, ...(signedAt === 'said' && { signedAt: time }) }
  }
  const lists = () => t.lines.filter(({ event }) => event === 'studio_releases').length
  const before = await listed(first!)
  studio.publish([before])
  // right after the pairing Studio can still say the list of the test before
  await until('the list is there', async () => (await list()).map(({ version }) => version).join() === '5.0.0')
  const install = () => call(program, operator, 'POST', `${at}/${before.digest}/install`)
  const one = await install()
  expect(one.status).toBe(201)
  const { id } = one.body.release
  await program.runtime.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, by: 'olga', at: new Date() }))
  // the tests ran with another model than the one of this area
  const activate = () => call(program, operator, 'POST', `/api/v1/areas/finance/releases/${id}/activate`, { reason: 'Tested' })
  expect(await activate()).toMatchObject({ status: 409, body: { error: { reason: 'tests_not_passed' } } })

  const after = await listed(again!, 'said')
  expect(after.digest).toBe(before.digest)
  studio.publish([after])
  await until('the list has the new signature', async () => (await list())[0]!.isSignedAgain)
  expect(await list()).toMatchObject([{ version: '5.0.0', installed: { id, state: 'installed', isActive: false }, isSignedAgain: true }])
  // twice at the same moment: the release stays one, with its id
  const both = await Promise.all([install(), install()])
  expect(both.map(({ status, body }) => [status, body.release.id])).toEqual([[200, id], [200, id]])
  expect((await list())[0]).toMatchObject({ installed: { id, state: 'installed' }, isSignedAgain: false })
  expect((await activate()).status).toBe(200)
  // once more while it is active: it stays active, and there is nothing new about it
  expect((await install()).status).toBe(200)
  expect((await list())[0]).toMatchObject({ installed: { id, isActive: true }, isSignedAgain: false })
  expect([...await t.owner<Array<{ from: string }>>`select details->>'from' as "from" from area_events where type = 'release.signed_again' and details->>'releaseId' = ${id}`]).toEqual([{ from: 'studio' }])

  // the signature is older than the one that is here, and an older Studio says nothing about it: neither is offered
  for (const signedAt of ['2026-12-20T09:00:00.000Z', undefined]) {
    const heard = lists()
    studio.publish([{ ...before, ...(signedAt && { signedAt }) }])
    await until('the older list is there', () => lists() > heard)
    expect((await list())[0]!.isSignedAgain).toBe(false)
  }
}, 60_000)

test('of two programs with one database, one counts and tells; when it ends, the other one does', async () => {
  const counters: TelemetryPart[] = []
  // without the engine, of which a process can have one
  const parts = (base: PartsBase) => {
    const part = telemetryPart(base)
    counters.push(part)
    return [part]
  }
  const [one, two] = [await t.start({ parts }, settings), await t.start({ parts }, settings)]
  const taken = () => counters.map(({ studioCounter }) => studioCounter.isTaken)
  await until('one counts', () => taken().includes(true))
  await Bun.sleep(3000)
  expect(taken()).toEqual([true, false])
  await one.stop()
  await until('the other one counts', () => taken()[1]!)
  await two.stop()
}, 60_000)

test('codes that do not work, and places where no Studio is: each says what to do', async () => {
  const refused = async (line: string, own = settings) => {
    const { code, out, err } = await run(line, own)
    expect({ code, out }).toEqual({ code: 1, out: '' })
    return err
  }
  expect(await refused('pair --code 1234')).toBe('This is no code of Studio. It looks like ABCD-EFGH-JKMN-PQRS.')
  expect(await refused('pair --code ZZZZ-ZZZZ-ZZZZ-ZZZZ')).toBe('Studio does not take this code. It is wrong, was used, or is older than 15 minutes. Make a new one in Studio.')
  const code = newCode()
  const lost = 'Try the same code again. If Studio does not take it then, the first request arrived and only its answer was lost: make a new code in Studio, and remove the Runtime there from which nothing was ever heard.'
  studio.does = () => Response.json({ error: { code: 'feature_disabled', message: 'x' } }, { status: 403 })
  expect(await refused(`pair --code ${code}`)).toBe('Studio is turned off there at the moment. The code can be used later, while it is fresh.')
  studio.does = () => Response.json({ error: { code: 'validation_failed', message: 'x', details: [{ path: 'version' }] } }, { status: 400 })
  expect(await refused(`pair --code ${code}`)).toBe('Studio refused it (bad_request). Is this version of the Runtime too old for it?')
  studio.does = () => new Response('<html>')
  expect(await refused(`pair --code ${code}`)).toBe(`Studio cannot be reached at ${server.url} (not_studio): something answered that is not Studio, such as a page of a proxy. ${lost}`)
  // the code stays at the one address of the settings, whoever wants to have it elsewhere
  let isAsked = false
  const elsewhere = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => ((isAsked = true), new Response()) })
  studio.does = () => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${elsewhere.port}/` } })
  expect(await refused(`pair --code ${code}`)).toBe(`Studio cannot be reached at ${server.url} (http_307). The code can be used again.`)
  expect(isAsked).toBe(false)
  await elsewhere.stop(true)
  expect(await refused(`pair --code ${code}`, at('http://127.0.0.1:1'))).toContain('Studio cannot be reached at http://127.0.0.1:1 (connection): no connection came to be.')
  // Studio takes the code, and the line breaks before it can say so
  const used = newCode()
  studio.does = () => (studio.codes.delete(used), new Response(null, { status: 502 }))
  expect(await refused(`pair --code ${used}`)).toMatch(new RegExp(`^Studio cannot be reached at ${server.url} \\(http_502, number [0-9a-f-]{36}\\)\\. ${lost.replaceAll(/[?.()]/g, '\\$&')}$`))
  studio.does = 'work'
  expect(await refused(`pair --code ${used}`)).toBe('Studio does not take this code. It is wrong, was used, or is older than 15 minutes. Make a new one in Studio.')
  expect(await refused('leave')).toBe('This Runtime is not connected with Studio.')
  const without = t.settings((text) => text.replace(/studio:\n.*\n/, ''))
  await expect(run(`pair --code ${code}`, without)).rejects.toThrow('studio.address: is missing')
  expect(await run('status', without)).toMatchObject({ code: 1, out: 'Not connected, and the settings name no Studio ("studio.address").' })
  // and the code is still good
  studio.does = 'work'
  expect(await run(`pair --code ${code}`)).toMatchObject({ code: 0 })
  expect((await run('status', without)).out).toContain('The settings name no Studio ("studio.address"), so it speaks with none.')
  expect(await run('leave')).toEqual({ code: 0, out: 'This Runtime left "Plant Nürnberg" of "Acme GmbH". Its key is deleted here. Take it back in Studio too, on the page of the Runtimes: a copy of this database would still have it.', err: '' })
}, 60_000)

test('without a Studio in the settings the program calls nobody, also when it was connected before', async () => {
  await run(`pair --code ${newCode()}`)
  studio.seen.length = 0
  const program = await start(t.settings((text) => text.replace(/studio:\n.*\n/, '')))
  expect(program.runtime.studio).toBeNull()
  await recordedRun(program)
  await Bun.sleep(3000)
  expect(studio.seen).toEqual([])
  expect(Number((await t.owner`select count(*) from receivers`)[0].count)).toBe(0)
}, 60_000)
