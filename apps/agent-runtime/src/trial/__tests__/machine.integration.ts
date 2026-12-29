/**
 * The program in the machine of a trial, from its first second to its end, on a real PostgreSQL (TEST_DATABASE_URL). What the platform does with such machines, and how one is
 * connected with Studio, is in apps/platform-api/src/studio/hosted/__tests__.
 */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Log } from '../../log.ts'
import { dropDatabase, startServer } from '../database.ts'
import { DOOR_KEY_HEADER, PERSON_HEADER } from '../gate.ts'
import { type Machine, readMachine, runMachine, startMachine, type SystemsBeside } from '../machine.ts'

const ADDRESS = 'http://abc.trials.localhost:4100'
const [door, models] = [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')]
const adminUrl = process.env.TEST_DATABASE_URL!
const BESIDE: SystemsBeside = { connect: async (wanted) => wanted.map(({ name }) => ({ name, ownData: false, connection: { kind: 'http', settings: { url: 'http://127.0.0.1:1', sign_in: { header: 'X-Api-Key' } } }, secret: 'made-up-key' })) }
let folder: string
let name: string
let lines: string[]
const say = (level: string) => (event: string, more?: object) => void lines.push(JSON.stringify({ level, event, ...more }))
const log = { info: say('info'), warn: say('warn'), error: say('error') } as Log
const running: Machine[] = []

const envOf = async (more: Record<string, string> = {}, code: string | null = null): Promise<Record<string, string>> => {
  const secret = join(folder, 'given.json')
  await writeFile(secret, JSON.stringify({ door, models, code }))
  return {
    NEXGILE_RUNNER_CREDENTIAL_FILE: secret, NEXGILE_TRIAL_ADDRESS: ADDRESS, NEXGILE_TRIAL_STUDIO: 'http://127.0.0.1:1', NEXGILE_TRIAL_MODELS: 'main=claude-sonnet-5-6:2:10', NEXGILE_TRIAL_FOLDER: join(folder, 'trial'),
    NEXGILE_TRIAL_DATABASE_URL: adminUrl, NEXGILE_TRIAL_DATABASE_NAME: name, NEXGILE_RPC_PORT: '0', ...more,
  }
}
const start = async (more: Record<string, string> = {}): Promise<Machine> => {
  const machine = await startMachine(await readMachine(await envOf(more), BESIDE), log)
  running.push(machine)
  return machine
}
const person = (more = {}) => Buffer.from(JSON.stringify({ id: 'person-1', name: 'Zoë Zürich', leads: false, ...more })).toString('base64url')
const go = (machine: Machine, path: string, cookie = '', who = person()) =>
  fetch(`http://127.0.0.1:${machine.port}${path}`, { redirect: 'manual', headers: { [DOOR_KEY_HEADER]: door, [PERSON_HEADER]: who, ...(cookie && { cookie }) } })
const cookiesOf = (res: Response) => res.headers.getSetCookie().map((one) => one.split(';')[0]!).filter((one) => !one.endsWith('=')).join('; ')
const pathOf = (res: Response) => res.headers.get('location')!.replace(ADDRESS, '')

/** As a browser does it, without a page to type anything on. */
async function signIn(machine: Machine, who = person()): Promise<string> {
  const begun = await go(machine, '/sign-in?to=%2Fareas%2Ftrial', '', who)
  const cookie = cookiesOf(begun)
  const authorized = await go(machine, pathOf(begun), cookie, who)
  const back = await go(machine, pathOf(authorized), cookie, who)
  expect([back.status, pathOf(back)]).toEqual([302, '/areas/trial'])
  return cookiesOf(back)
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'nexgile-trial-test-'))
  name = `trial_test_${randomBytes(6).toString('hex')}`
  lines = []
})
afterEach(async () => {
  for (const machine of running.splice(0)) await machine.stop()
})
afterAll(async () => {
  await dropDatabase(adminUrl, name)
  await rm(folder, { recursive: true, force: true })
})

test('the first machine makes everything, and a second one goes on with it', async () => {
  const first = await start()
  expect(await (await go(first, '/.nexgile/state')).json()).toMatchObject({ database: false, answers: false })
  expect((await go(first, '/')).status).toBe(503)
  await first.ready
  expect(await (await go(first, '/.nexgile/state')).json()).toMatchObject({ database: true, answers: true })
  const cookie = await signIn(first)
  const me = await (await go(first, '/api/v1/me', cookie)).json()
  expect(me).toMatchObject({ name: 'Zoë Zürich', email: null, areas: [{ id: 'trial', roles: ['approver', 'auditor', 'builder'] }] })
  expect(await (await go(first, '/api/v1/me', await signIn(first, person({ id: 'person-2', leads: true })))).json()).toMatchObject({ areas: [{ roles: ['approver', 'auditor', 'builder', 'operator'] }] })
  await first.stop()

  const second = await start()
  await second.ready
  expect(await (await go(second, '/api/v1/me', cookie)).json()).toEqual(me)
  // what only the first one made stays readable for this program alone
  const kept = join(folder, 'trial', 'keys.json')
  expect((await stat(kept)).mode & 0o777).toBe(0o600)
  const secrets = Object.values(JSON.parse(await readFile(kept, 'utf8')).passwords as object).concat(door, models)
  for (const secret of secrets) expect(lines.join('\n')).not.toContain(secret as string)
}, 60_000)

test('it ends when something in it cannot start, and says which part, without a secret', async () => {
  lines = []
  const run = async (more: Record<string, string>, code: string | null = null) => runMachine(await envOf(more, code), BESIDE, log, new AbortController().signal)
  expect(await run({ NEXGILE_TRIAL_DATABASE_URL: 'postgres://nobody:hidden-word@127.0.0.1:1/postgres' })).toBe(1)
  expect(lines.join('\n')).toContain('"event":"trial_broken","part":"start"')
  // Studio does not answer, so it is not connected
  expect(await run({}, 'ABCD-EFGH-JKMN')).toBe(1)
  expect(lines.join('\n')).toContain('"event":"trial_broken","part":"studio"')
  expect(lines.join('\n')).not.toContain('hidden-word')
  expect(lines.join('\n')).not.toContain('ABCD-EFGH')
}, 60_000)

test('it ends when it is told to, also in the middle of its start', async () => {
  const told = new AbortController()
  const over = runMachine(await envOf(), BESIDE, log, told.signal, () => told.abort())
  expect(await over).toBe(0)
}, 60_000)

const BIN = '/usr/lib/postgresql/16/bin'
/** PostgreSQL refuses to run as root. */
test.skipIf(!existsSync(BIN) || process.getuid?.() === 0)('its own PostgreSQL keeps what it has from one machine to the next, also after it was cut off', async () => {
  const own = join(folder, 'own')
  await mkdir(own, { recursive: true })
  const of = { folder: own, bin: BIN, password: 'p'.repeat(40), port: 15_000 + Math.floor(Math.random() * 10_000) }
  const { SQL } = await import('bun')
  const ask = async (url: string, text: string) => {
    const sql = new SQL(url, { max: 1 })
    try {
      return (await sql.unsafe(text)) as Array<{ n: number }>
    } finally {
      await sql.close()
    }
  }
  // half a cluster, as a machine that ended in the middle leaves it
  await mkdir(join(own, 'pg.new'), { recursive: true })
  await writeFile(join(own, 'pg.new', 'half'), '')
  const first = await startServer(of)
  await ask(first.adminUrl, 'create table kept (n int); insert into kept values (7)')
  await expect(ask(first.adminUrl.replace(of.password, 'q'.repeat(40)), 'select 1')).rejects.toThrow()
  await first.stop()
  await writeFile(join(own, 'pg', 'postmaster.pid'), '1\n')
  const second = await startServer(of)
  expect([...(await ask(second.adminUrl, 'select n from kept'))]).toEqual([{ n: 7 }])
  await second.stop()
  expect(await second.exited).toBe(0)
  expect((await readdir(own)).sort()).toEqual(['pg'])
}, 60_000)

test('it listens for other machines only with a certificate, and where the place says', async () => {
  const [cert, key] = [join(folder, 'rpc.crt'), join(folder, 'rpc.key')]
  await writeFile(cert, 'a certificate')
  await writeFile(key, 'its key')
  const of = async (more: Record<string, string>) => (await readMachine(await envOf(more), BESIDE)).listen
  expect(await of({})).toEqual({ host: '127.0.0.1', port: 0 })
  expect(await of({ NEXGILE_RPC_HOST: '::' })).toEqual({ host: '127.0.0.1', port: 0 })
  const tls = { NEXGILE_RPC_TLS_CERT: cert, NEXGILE_RPC_TLS_KEY: key }
  expect(await of(tls)).toEqual({ host: '0.0.0.0', port: 0, tls: { cert: 'a certificate', key: 'its key' } })
  // the private network of Fly.io has no other addresses
  expect((await of({ ...tls, NEXGILE_RPC_HOST: '::' })).host).toBe('::')
})
