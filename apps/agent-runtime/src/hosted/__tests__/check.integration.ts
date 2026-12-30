/** Whether a hosted Runtime works, seen by its small run (RDY-8), in the real program on a real PostgreSQL. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digestPackage } from '@nexgile/agent-spec/release'
import type { Log } from '../../log.ts'
import { SettingsError } from '../../settings.ts'
import { dropDatabase } from '../../trial/database.ts'
import { CHECK_DIGEST } from '../check-release.ts'
import { type Machine, readMachine, startMachine, type State } from '../machine.ts'
import { CHECK_AREA, hostedSettings, type Spec } from '../settings.ts'
import { DOOR, go, OWN_PART, signIn, signInService, specOf } from './world.ts'

const adminUrl = process.env.TEST_DATABASE_URL!
let service: Awaited<ReturnType<typeof signInService>>
let folder: string
let name: string
const log = { info() {}, warn() {}, error() {} } as unknown as Log
const running: Machine[] = []

const start = async (issuer: string | null = service.issuer, more: Partial<Spec> = {}): Promise<Machine> => {
  const file = join(folder, 'given.json')
  await writeFile(file, JSON.stringify({ door: DOOR }))
  const machine = await startMachine(await readMachine({ NEXGILE_RUNNER_CREDENTIAL_FILE: file, NEXGILE_HOSTED_FOLDER: join(folder, 'hosted'), NEXGILE_HOSTED_DATABASE_URL: adminUrl, NEXGILE_HOSTED_DATABASE_NAME: name, NEXGILE_RPC_PORT: '0' }), log)
  running.push(machine)
  await put(machine, specOf(issuer, more))
  return machine
}
const put = async (machine: Machine, spec: Spec) => {
  const res = await go(machine.port, '/.nexgile/spec', { method: 'PUT', body: JSON.stringify(spec), headers: { 'content-type': 'application/json' } })
  expect(await res.json()).toMatchObject({ problems: [] })
  await machine.settled()
}
const check = async (machine: Machine) => (await (await go(machine.port, '/.nexgile/check')).json()) as { check: string; ms: number | null }
const passed = { check: 'passed', ms: expect.any(Number) }
const none = { check: 'none', ms: null }

beforeAll(async () => {
  service = await signInService()
})
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'nexgile-hosted-test-'))
  name = `hosted_test_${randomBytes(6).toString('hex')}`
})
afterEach(async () => {
  for (const machine of running.splice(0)) await machine.stop()
  await dropDatabase(adminUrl, name)
  await rm(folder, { recursive: true, force: true })
})
afterAll(() => service.close())

/** A person in the Console: with the cookie of the sign-in, and the header that a page of the Runtime sends. */
const asPerson = (machine: Machine, cookie: string) => async (method: string, path: string, body?: object) => {
  const res = await go(machine.port, `/api/v1/areas/${CHECK_AREA}${path}`, { method, cookie, headers: { origin: 'http://acme.hosted.localhost:4100', 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> }
}

test('one small run says that it works, both places share it, and the administrators of the customer see it as everything else in the record', async () => {
  const machine = await start()
  const both = await Promise.all([check(machine), check(machine)])
  expect(both).toEqual([passed, passed])
  expect(await check(machine)).toEqual(passed)

  const ada = await signIn(machine.port, 'ada@acme.test')
  const me = (await (await go(machine.port, '/api/v1/me', { cookie: ada })).json()) as { areas: Array<{ id: string }> }
  expect(me.areas.map(({ id }) => id)).toEqual(['service', CHECK_AREA])
  const call = asPerson(machine, ada)
  const { body } = await call('GET', '/runs')
  expect(body.runs).toHaveLength(1)
  expect(body.runs[0]).toMatchObject({ package: 'nexgile-check', workflow: 'check', state: 'done' })
  // somebody who administers nothing sees none of it
  const bo = await signIn(machine.port, 'bo@acme.test')
  expect((await go(machine.port, `/api/v1/areas/${CHECK_AREA}/runs`, { cookie: bo })).status).toBe(404)
  // the runs with which it is looked take no place of the customer
  const state = (await (await go(machine.port, '/.nexgile/state')).json()) as State
  const { used } = state
  expect(used).toEqual({
    runs: { now: 0, most: 0, waiting: 0, limit: 25 }, bytes: { now: expect.any(Number), limit: 20_000_000_000 }, people: { now: 2, limit: 50 }, calls: { most: 0, refused: 0, limit: 600 },
  })
  // what leaves the machine without an invitation is what the guide says, and nothing else
  const guide = readFileSync(join(import.meta.dir, '../../../../../docs/agents/hosted-runtime.md'), 'utf8').split('\n')
  const named = (row: string) => [...guide.find((line) => line.startsWith(`| ${row} |`))!.matchAll(/`([A-Za-z]+)`/g)].map(([, field]) => field!).sort()
  expect(Object.keys(state).sort()).toEqual(named('What the machine says each minute'))
  expect(Object.keys(passed).sort()).toEqual(named('The small run that shows whether it works'))
}, 60_000)

test('nobody asks for it without the key of the door, and before the Runtime runs there is no answer', async () => {
  const machine = await start(null)
  expect((await fetch(`http://127.0.0.1:${machine.port}/.nexgile/check`)).status).toBe(403)
  expect((await go(machine.port, '/.nexgile/check', { signal: AbortSignal.timeout(90_000) })).status).toBe(503)
}, 90_000)

test('what the customer takes out stays out, also after a new start, and is no fault of the Runtime', async () => {
  const machine = await start()
  expect(await check(machine)).toEqual(passed)
  const call = asPerson(machine, await signIn(machine.port, 'ada@acme.test'))
  const { body } = await call('GET', '/releases')
  const { id } = body.releases[0] as { id: string }
  expect((await call('POST', `/releases/${id}/retire`, { reason: 'We do not want it.' })).status).toBe(200)
  await machine.stop()
  running.length = 0
  const next = await start(service.issuer, { generation: 2 })
  expect(await check(next)).toEqual(none)
}, 60_000)

test('a stop that a person has set is no fault of the Runtime either', async () => {
  const machine = await start()
  const call = asPerson(machine, await signIn(machine.port, 'ada@acme.test'))
  const stop = await call('POST', '/stops', { covers: 'area', form: 'pause', reason: 'We look at something.' })
  expect(stop.status).toBe(201)
  expect(await check(machine)).toEqual(none)
}, 60_000)

test('the area is ours, and the customer hears so', () => {
  const here = { folder: '/nowhere', port: 4100, databaseUrl: 'postgres://a:b@127.0.0.1/c', ownerUrl: 'postgres://a:b@127.0.0.1/c', objectsFolder: '/nowhere/objects' }
  const read = (settings: string) => {
    try {
      return hostedSettings(specOf(null, { settings }), here).settings
    } catch (err) {
      if (err instanceof SettingsError) return err.problems
      throw err
    }
  }
  expect(read(`${OWN_PART}  ${CHECK_AREA}: { name: Mine, timeZone: UTC }\n`)).toEqual([{ field: `areas.${CHECK_AREA}`, message: 'is the area in which Nexgile looks whether the Runtime works. Give yours another name' }])
  // what is wrong in the customer's own part is said of that part alone
  expect(read(OWN_PART.replace('runtime-admins', '""'))).toEqual([expect.objectContaining({ field: expect.stringContaining('areas.service.roles.administrator') })])
})

test('the signed file is the package of the folder: after a change of it, give it a new version and run scripts/check-package.ts', async () => {
  const at = join(import.meta.dir, '../../../check-package')
  const files = new Map(readdirSync(at, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(at, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(at, path)))]))
  expect(await digestPackage(files)).toMatchObject({ ok: true, digest: CHECK_DIGEST })
})
