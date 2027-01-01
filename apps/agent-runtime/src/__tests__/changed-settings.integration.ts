/** One line of the settings changes while cases are open, by mistake or on purpose: no case ends for it (#1669). */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import { BEAT_EVERY_MS } from '@nexgile/agent-runtime/recovery'
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { main } from '../main.ts'
import type { Program } from '../program.ts'
import { forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type OpenCases, openCases } from './open-cases.ts'
import { SOUND } from './sound-settings.ts'
import { settingsError, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let outside: OutsideOfBookings
beforeAll(() => {
  outside = startOutsideOfBookings()
})
afterAll(() => outside.stop())

let cases: OpenCases
let t: TestInstallation
let program: Program
let otto: TestCaller
let runs: OpenCases['runs']
beforeEach(async () => {
  cases = await openCases(outside)
  ;({ t, program, otto, runs } = cases)
})
afterEach(() => cases.drop())

const start: OpenCases['start'] = (change) => cases.start(change)
const begin = async (workflow: string, input: object): Promise<string> => (await call(program, otto, 'POST', `/api/v1/areas/sales/workflows/${workflow}/runs`, { input })).body.runId
const state: OpenCases['state'] = (which) => cases.state(which)
const states = () => cases.states()
const goOn = () => cases.goOn()
const rows = () => cases.rows()
const folder = (name = 'objects') => join(t.folder, name)
const events = () => t.lines.map(({ event }) => event)

test('with another object store the Runtime does not start and changes nothing, and with the one of before every case goes on', async () => {
  const before = await rows()
  // another folder, and in the same file two more things are different: beside the program that works, and after it
  const other = (text: string) => text.replace('folder: ./objects', 'folder: ./objects-new').replaceAll('      ledgerly: {', '      ledger: {').replace('name: Sales', 'name: Shops')
  expect(await settingsError(start(other))).toContain('objects.folder: is not the object store of this database')
  expect(await rows()).toEqual(before)
  await program.stop()
  const said = await settingsError(start(other))
  expect(said).toContain('objects.folder: is not the object store of this database')
  expect(said).toContain('recovery restored')
  expect(await rows()).toEqual(before)
  // the value with which a start tries the store, and the folder in which each file is written
  expect(readdirSync(folder('objects-new')).sort()).toEqual(['.making', 'health'])

  // the disk is not mounted: the folder is there, and it is empty
  renameSync(folder(), folder('objects-away'))
  mkdirSync(folder())
  expect(await settingsError(start())).toContain('objects.folder: is not the object store of this database')
  rmSync(folder(), { recursive: true })
  renameSync(folder('objects-away'), folder())
  expect(await rows()).toEqual(before)

  program = await start()
  await goOn()
  expect(events()).not.toContain('database_came_back')
})

test('the disk goes while the program works: what needs it waits, nothing is written beside it, and with the disk all of it goes on', async () => {
  const { store } = program.runtime
  renameSync(folder(), folder('objects-away'))
  mkdirSync(folder())
  await Bun.sleep(1_100)
  outside.refuses.clear()
  outside.modelRefuses.clear()
  const ready = await (await fetch(`${program.url}/health/ready`)).json()
  expect(ready).toMatchObject({ ready: false, parts: { database: 'ok', objects: 'down' } })
  await expect(store.objects.put('sales/runs/r-1/x', new Uint8Array(1))).rejects.toMatchObject({ code: 'unreachable' })
  // long enough for the next beat, and for every step to try once more
  await until('the log says it', () => events().includes('object_store_is_another'), 15_000)
  // and for one more beat, of which the log says nothing
  await Bun.sleep(BEAT_EVERY_MS + 500)
  expect(existsSync(join(folder(), 'installation'))).toBe(false)
  expect(existsSync(join(folder(), 'sales'))).toBe(false)
  for (const one of Object.values(await states())) expect(['waiting', 'running', 'done']).toContain(one)

  rmSync(folder(), { recursive: true })
  renameSync(folder('objects-away'), folder())
  await goOn()
  await until('the marks are compared again', () => events().includes('installation_compared_again'), 15_000)
  expect(events().filter((event) => event === 'object_store_is_another')).toHaveLength(1)
  expect(events()).not.toContain('database_came_back')
})

test('the bytes are lost for good: somebody says so on the server, the Runtime starts, and the file of the release brings the package back', async () => {
  const [file] = [...new Glob('sales/releases/*/*').scanSync(folder())]
  const archive = new Uint8Array(readFileSync(join(folder(), file!)))
  await program.stop()
  writeFileSync(join(t.folder, 'runtime.yaml'), forBookings(outside.origin)(SOUND))
  rmSync(folder(), { recursive: true })
  expect(await settingsError(start())).toContain('recovery restored')
  const command = ['recovery', 'restored', '--back-to', new Date().toISOString(), '--settings', join(t.folder, 'runtime.yaml')]
  expect(await main(command, { out: () => {}, err: () => {} }, t.env)).toBe(0)
  program = await start()
  expect(events()).toContain('actions_wait_after_restore')
  otto = await addPerson(program, 'Otto', { sales: ['operator', 'administrator'] })
  // the package was among them, so these cases stand still, each with what it waits for, and the log says it once for each (docs/agents/restore.md)
  const still = () => t.lines.filter(({ event }) => event === 'run_has_no_release').map(({ run }) => run)
  await until('the log says that they stand still', () => still().length === 3)
  expect(still().sort()).toEqual(Object.values(runs).sort())
  expect(await states()).toEqual({ person: 'waiting', system: 'running', model: 'running' })
  const ask = () => call(program, otto, 'POST', '/api/v1/areas/sales/workflows/pay/runs', { input: { invoiceId: 'INV-new', amount: '900.00' } })
  expect((await ask()).body.error).toMatchObject({ reason: 'release_unusable' })
  expect(await program.runtime.releases.install({ areaId: 'sales', archive, actor: { kind: 'person', id: otto.id }, from: 'upload' })).toMatchObject({ kind: 'installed', isNew: false })
  expect(readFileSync(join(folder(), file!)).equals(archive)).toBe(true)
  // with the file they go on by themselves, and the one that waited for its person still does
  outside.refuses.clear()
  outside.modelRefuses.clear()
  const standing = async () => (await t.owner`select run_id from agent_engine.waits where wait_key = '@stands'`).length
  await until('they go on', async () => (await state('system')) === 'done' && (await standing()) === 0, 40_000)
  // the third one would act, and after a restore no action leaves the area before an operator has opened it
  expect(await states()).toEqual({ person: 'waiting', system: 'done', model: 'running' })
  expect(still()).toHaveLength(3)
  runs.person = (await ask()).body.runId
  await until('a new case waits for its person', async () => (await state('person')) === 'waiting')
  // and from now on this is the store that is missed
  await program.stop()
  rmSync(folder(), { recursive: true })
  expect(await settingsError(start())).toContain('is not the object store of this database')
}, 120_000)

test('an area with open runs that the settings do not name: the Runtime does not start, says how many there are, and the other program works on', async () => {
  const before = await rows()
  const renamed = (text: string) => text.replace('  sales:\n    name', '  retail:\n    name').replace('\n    sales: ', '\n    retail: ')
  const said = await settingsError(start(renamed))
  expect(said).toContain('areas.sales: is missing, and 3 of its runs are not over.')
  expect(await rows()).toEqual(before)
  await goOn()
  await program.stop()
  expect(await settingsError(start(renamed))).toContain('areas.sales: is missing, and one of its runs is not over.')

  // a version before this one has closed it all the same. That does not hold the program up now, and the run goes on with its area
  await t.owner`update areas set closed_at = now() where id = 'sales'`
  program = await start(renamed)
  expect(await state('person')).toBe('waiting')
  await program.stop()

  // on purpose: first the runs end, and then the area goes
  program = await start()
  expect((await call(program, otto, 'POST', '/api/v1/areas/sales/stops', { covers: 'area', id: null, form: 'end', reason: 'This area is closed.' })).status).toBe(201)
  await until('the last one has ended', async () => (await state('person')) === 'canceled')
  await program.stop()
  program = await start(renamed)
  expect(t.lines.filter(({ event }) => event === 'areas_closed').map(({ areas }) => areas)).toEqual(['retail', 'sales'])
  expect((await t.owner`select id from areas where closed_at is null order by id`).map(({ id }: { id: string }) => id)).toEqual(['finance', 'retail'])
})

const noConnection = (text: string) => text.replaceAll('      ledgerly: {', '      ledger: {')
const otherKind = (text: string) => text.replaceAll('kind: http, settings', 'kind: mcp, settings')
const noModel = (text: string) => text.replace(/\n    sales: \{.*\}\n/, '\n')
const noRate = (text: string) => text.replace('  exchangeRates: { EUR: "1.10" }\n', '')
const noPrice = (text: string) => text.replaceAll(', prices: { input: "3.00", output: "15.00" }', '')

test.each([
  ['the connection has another name', noConnection, ['release.lacks'], { connections: 'ledgerly', models: '' }],
  ['the connection is of another kind', otherKind, ['release.lacks'], { connections: 'ledgerly', models: '' }],
  ['the area has no model any more', noModel, ['model.not_set_up', 'release.lacks'], { connections: '', models: 'main' }],
  ['nobody says what a euro is worth', noRate, ['release.lacks'], { connections: '', models: '', rates: 'EUR' }],
  ['the model has no price any more', noPrice, ['model.no_price'], null],
] as Array<[string, (text: string) => string, string[], object | null]>)('%s: every case waits, the operators hear of it, and with the line of before all of them go on', async (_what, change, told, lacks) => {
  const lea = await addPerson(program, 'Lea', { sales: ['approver', 'finance-lead'] })
  const { entries } = (await call(program, lea, 'GET', '/api/v1/areas/sales/inbox')).body
  await program.stop()
  t.lines.length = 0
  program = await start(change)
  const line = t.lines.find(({ event }) => event === 'release_lacks')
  if (lacks) expect(line).toMatchObject({ level: 'warn', area: 'sales', package: 'bookings', ...lacks })
  else expect(line).toBeUndefined()

  // the systems are well now, so only the settings hold them up; and two more come in the meantime, one of them with the yes of a person
  outside.refuses.clear()
  outside.modelRefuses.clear()
  const yes = await call(program, lea, 'POST', `/api/v1/areas/sales/approvals/${entries[0].id}/decide`, { answer: 'yes' })
  expect([yes.status, yes.body.outcome]).toEqual([200, 'taken'])
  const later = { paid: await begin('pay', { invoiceId: 'INV-later', amount: '10.00' }), mailed: await begin('mail', { invoiceId: 'INV-mail', amount: '10.00' }) }
  await Bun.sleep(6_000)
  const ended = async () => (await t.owner`select state, count(*)::int as count from runs where ended_at is not null group by state`).map(({ state: how, count }: { state: string; count: number }) => [how, count])
  expect((await ended()).filter(([how]: [string, number]) => how !== 'done')).toEqual([])
  const needs = change === noConnection || change === otherKind ? 'the system' : 'a model'
  for (const id of needs === 'the system' ? [runs.person, runs.system, later.paid, later.mailed] : [later.mailed]) expect([id, (await t.owner`select ended_at from runs where id = ${id}`)[0].ended_at]).toEqual([id, null])
  if (needs === 'the system') expect(outside.booked.size).toBe(0)
  const troubles = (await call(program, otto, 'GET', '/api/v1/areas/sales/troubles')).body.troubles as Array<{ code: string; message: string }>
  expect(troubles.map(({ code }) => code).filter((code) => !code.startsWith('identity.')).sort()).toEqual(told)

  await program.stop()
  program = await start()
  await until('all five are done', async () => Bun.deepEquals(await ended(), [['done', 5]]), 45_000)
  // each once, although the calls were tried many times
  expect([...outside.booked]).toHaveLength(4)
  expect(outside.arrived).toBe(4)
  expect(outside.booked.get('INV-large')).toBe('900.00')
})

test('the mistake was made and repaired on a page: the case that waits takes what is saved then, and one of before the mistake never sees it', async () => {
  await program.stop()
  program = await start(withFeatures('settings', 'models'))
  const save = async (value: object, replaces: number | null): Promise<void> => {
    const { status, body } = await call(program, otto, 'PUT', '/api/v1/areas/sales/settings/models.main', { value, replaces, reason: 'Another model' })
    expect([status, body.state]).toEqual([200, 'changed'])
  }
  const { value } = (await call(program, otto, 'GET', '/api/v1/areas/sales/models')).body.roles.find(({ role }: { role: string }) => role === 'main').setting
  const { prices, ...withoutPrice } = value
  await save(withoutPrice, null)
  const id = await begin('mail', { invoiceId: 'INV-page', amount: '10.00' })
  const codes = async (): Promise<string[]> => (await call(program, otto, 'GET', '/api/v1/areas/sales/troubles')).body.troubles.map(({ code }: { code: string }) => code)
  await until('the operators hear of it', async () => (await codes()).includes('model.no_price'))
  const stateOf = async () => (await t.owner`select state from runs where id = ${id}`)[0].state
  expect(await stateOf()).toBe('running')
  await save({ ...withoutPrice, prices }, 1)
  // it asks again after ten seconds, and else after a minute more
  await until('it is done', async () => (await stateOf()) === 'done', 80_000)
  expect(outside.booked.get('INV-page')).toBe('10.00')
  await goOn()
}, 120_000)
