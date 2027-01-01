/**
 * The program in the machine of a hosted Runtime (RDY-6), from its first second to its end, on a real PostgreSQL (TEST_DATABASE_URL). What the platform does with such machines is in
 * apps/platform-api/src/studio/hosted/real/__tests__.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import type { Log } from '../../log.ts'
import { dropDatabase } from '../../trial/database.ts'
import { REAL } from '../copies/__tests__/own-postgres.ts'
import { type Machine, readMachine, runMachine, startMachine, type State } from '../machine.ts'
import type { Spec } from '../settings.ts'
import { ADDRESS, CLIENT, DOOR, go, KEY, OWN_PART, SEED, signIn, signInService, specOf } from './world.ts'

const adminUrl = process.env.TEST_DATABASE_URL!
let service: Awaited<ReturnType<typeof signInService>>
let folder: string
let name: string
let lines: string[] = []
const say = (level: string) => (event: string, more?: object) => void lines.push(JSON.stringify({ level, event, ...more }))
const log = { info: say('info'), warn: say('warn'), error: say('error') } as Log
const running: Machine[] = []

const envOf = async (more: Record<string, string> = {}): Promise<Record<string, string>> => {
  const file = join(folder, 'given.json')
  await writeFile(file, JSON.stringify({ door: DOOR }))
  return { NEXGILE_RUNNER_CREDENTIAL_FILE: file, NEXGILE_HOSTED_FOLDER: join(folder, 'hosted'), NEXGILE_HOSTED_DATABASE_URL: adminUrl, NEXGILE_HOSTED_DATABASE_NAME: name, NEXGILE_RPC_PORT: '0', ...more }
}
const start = async (): Promise<Machine> => {
  const machine = await startMachine(await readMachine(await envOf()), log)
  running.push(machine)
  return machine
}
const put = (machine: Machine, spec: Spec, query = '') => go(machine.port, `/.nexgile/spec${query}`, { method: 'PUT', body: JSON.stringify(spec), headers: { 'content-type': 'application/json' } })
const stateOf = async (machine: Machine): Promise<State> => (await (await go(machine.port, '/.nexgile/state')).json()) as State

beforeAll(async () => {
  service = await signInService()
})
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'nexgile-hosted-test-'))
  name = `hosted_test_${randomBytes(6).toString('hex')}`
  lines = []
})
afterEach(async () => {
  for (const machine of running.splice(0)) await machine.stop()
  await dropDatabase(adminUrl, name)
  await rm(folder, { recursive: true, force: true })
})
afterAll(() => service.close())

test('it waits for its spec, then for a sign-in, and then the first administrator comes in through the sign-in service of the customer', async () => {
  const machine = await start()
  expect(await stateOf(machine)).toMatchObject({ generation: 0, database: false, answers: false, signIn: null, administratorAt: null })
  expect((await go(machine.port, '/')).status).toBe(503)

  expect((await put(machine, specOf(null))).status).toBe(200)
  await machine.settled()
  expect(await stateOf(machine)).toMatchObject({ generation: 1, database: true, answers: false, signIn: null, refused: null })
  expect((await go(machine.port, '/')).status).toBe(503)

  await put(machine, specOf(service.issuer, { generation: 2 }))
  await machine.settled()
  expect(await stateOf(machine)).toMatchObject({ generation: 2, answers: true, signIn: true, connected: false, administratorAt: null })
  const bo = await signIn(machine.port, 'bo@acme.test')
  expect(await (await go(machine.port, '/api/v1/me', { cookie: bo })).json()).toMatchObject({ name: 'Bo', areas: [{ id: 'service', name: 'Kundenservice „Süd“ <b>', roles: ['builder'] }] })
  // somebody came, and no administrator
  expect((await stateOf(machine)).administratorAt).toBeNull()
  const ada = await signIn(machine.port, 'ada@acme.test')
  expect(await (await go(machine.port, '/api/v1/me', { cookie: ada })).json()).toMatchObject({ areas: [{ id: 'service', roles: ['administrator', 'builder'] }, { id: 'nexgile-check', isCheck: true, roles: ['administrator', 'operator'] }] })
  expect(Date.parse((await stateOf(machine)).administratorAt!)).toBeGreaterThan(Date.now() - 60_000)

  // the next machine gets the volume and the same spec: everybody is still signed in, and nothing of the keys lies on the volume
  await machine.stop()
  const next = await start()
  await put(next, specOf(service.issuer, { generation: 3 }))
  await next.settled()
  expect((await go(next.port, '/api/v1/me', { cookie: ada })).status).toBe(200)
  const onVolume = await Promise.all((await readdir(join(folder, 'hosted'), { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map((one) => readFile(join(one.parentPath, one.name), 'latin1')))
  for (const secret of [DOOR, SEED, KEY, CLIENT.secret]) {
    expect(lines.join('\n')).not.toContain(secret)
    expect(onVolume.join('\n')).not.toContain(secret)
  }
}, 90_000)

test('with another sign-in service everybody is new as long as the customer did not say that they are the same, and then they are found', async () => {
  const other = await signInService()
  try {
    const machine = await start()
    await put(machine, specOf(service.issuer))
    await machine.settled()
    const whoIs = async (email: string) => {
      const cookie = await signIn(machine.port, email)
      return { cookie, id: ((await (await go(machine.port, '/api/v1/me', { cookie })).json()) as { id: string }).id }
    }
    const [ada, bo] = [await whoIs('ada@acme.test'), await whoIs('bo@acme.test')]
    const begin = async (generation: number, formerly: NonNullable<Spec['signIn']>['formerly']) => {
      const spec = specOf(other.issuer, { generation })
      await put(machine, { ...spec, signIn: { ...spec.signIn!, formerly } })
      await machine.settled()
      expect(await stateOf(machine)).toMatchObject({ generation, answers: true, refused: null })
    }
    await begin(2, null)
    expect(lines.join('\n')).toContain('"event":"people_of_another_sign_in_service"')
    const stranger = await whoIs('bo@acme.test')
    expect(stranger.id).not.toBe(bo.id)

    lines = []
    await begin(3, [{ issuer: service.issuer, until: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) }])
    expect(lines.join('\n')).not.toContain('people_of_another_sign_in_service')
    expect((await whoIs('ada@acme.test')).id).toBe(ada.id)
    // whoever came in the meantime is somebody already
    expect((await whoIs('bo@acme.test')).id).toBe(stranger.id)
    // the session of before is over
    expect((await go(machine.port, '/api/v1/me', { cookie: ada.cookie })).status).toBe(401)
  } finally {
    await other.close()
  }
}, 90_000)

/** A bucket that takes everything, at a port that can be shut. */
function bucket() {
  const files = new Map<string, Uint8Array<ArrayBuffer>>()
  let server: ReturnType<typeof Bun.serve> | null = null
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const port = probe.port!
  void probe.stop(true)
  return {
    of: { endpoint: `http://127.0.0.1:${port}`, region: 'eu', name: 'files', accessKeyId: 'a', secretAccessKey: 'b' },
    open: () =>
      (server = Bun.serve({
        port, hostname: '127.0.0.1',
        async fetch(request) {
          const { pathname } = new URL(request.url)
          if (request.method === 'PUT') files.set(pathname, new Uint8Array(await request.arrayBuffer()))
          if (request.method === 'DELETE') files.delete(pathname)
          const file = files.get(pathname)
          if (request.method === 'GET' || request.method === 'HEAD') return file ? new Response(file) : new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 })
          return new Response(null, { status: request.method === 'DELETE' ? 204 : 200, headers: { etag: '"1"' } })
        },
      })),
    shut: () => server?.stop(true),
  }
}
/** Until this holds. */
const until = async (holds: () => boolean | Promise<boolean>) => {
  while (!(await holds())) await Bun.sleep(50)
}

test('a bucket of ours that does not answer refuses no change: the machine waits for it, and begins by itself', async () => {
  const files = bucket()
  const machine = await start()
  await put(machine, specOf(service.issuer, { bucket: files.of }))
  await until(() => lines.some((line) => line.includes('hosted_waits')))
  expect(await stateOf(machine)).toMatchObject({ generation: 0, answers: false, refused: null })
  files.open()
  await machine.settled()
  expect(await stateOf(machine)).toMatchObject({ generation: 1, answers: true, refused: null })

  // a change while it is away again: it holds as soon as the bucket is back, and one that is really wrong is refused with its own reason
  await files.shut()
  lines = []
  const settings = OWN_PART.replace('chat, files', 'files')
  await put(machine, specOf(service.issuer, { generation: 2, bucket: files.of, settings }))
  await until(() => lines.some((line) => line.includes('hosted_waits')))
  // somebody changes it once more: nobody waits for the one of before
  await put(machine, specOf(service.issuer, { generation: 3, bucket: files.of, settings: OWN_PART }))
  await until(() => lines.some((line) => line.includes('"generation":3')))
  expect(await stateOf(machine)).toMatchObject({ answers: false })
  files.open()
  await machine.settled()
  expect(await stateOf(machine)).toMatchObject({ generation: 3, answers: true })
  expect((await go(machine.port, '/health/ready')).status).toBe(200)
  await machine.stop()
  await files.shut()
}, 90_000)

test('nobody comes in without the key of the door, also not to a page of the Runtime', async () => {
  const machine = await start()
  await put(machine, specOf(service.issuer))
  await machine.settled()
  for (const path of ['/', '/.nexgile/state', '/health/ready', '/.nexgile/spec']) for (const key of ['', 'x'.repeat(43), `${DOOR}x`]) expect((await fetch(`http://127.0.0.1:${machine.port}${path}`, { headers: { 'x-nexgile-door': key } })).status).toBe(403)
  expect([(await go(machine.port, '/health/ready')).status, (await go(machine.port, '/.nexgile/other')).status, (await go(machine.port, '/.nexgile/state', { method: 'POST' })).status]).toEqual([200, 404, 404])
}, 60_000)

test('what is wrong in the part of the customer is said at once, and changes nothing', async () => {
  const machine = await start()
  await put(machine, specOf(service.issuer))
  await machine.settled()
  const said = async (settings: string, secrets: Record<string, string> = {}) => {
    const answer = await put(machine, specOf(service.issuer, { generation: 2, settings, secrets }))
    return [answer.status, ((await answer.json()) as { problems: Array<{ field: string }> }).problems.map(({ field }) => field)]
  }
  expect(await said('areas: [')).toEqual([422, ['the file']])
  expect(await said(`${OWN_PART}address: https://other.example\ndatabase: { url: { env: A } }\n`)).toEqual([422, ['address', 'database']])
  expect(await said(`${OWN_PART}mail: { smtp: { url: { env: MAIL }, from: agents@acme.test } }\n`)).toEqual([422, ['mail.smtp.url']])
  expect(await said(`${OWN_PART}mail: { smtp: { url: { file: /proc/self/environ }, from: agents@acme.test } }\n`)).toEqual([422, ['mail.smtp.url']])
  expect(await said(`${OWN_PART}mail: { folder: /data/hosted }\n`)).toEqual([422, ['mail.folder']])
  expect(await said(OWN_PART.replace('Europe/Berlin', 'Mars/Olympus'))).toEqual([422, ['areas.service.timeZone']])
  expect((await go(machine.port, '/.nexgile/spec', { method: 'PUT', body: '{' })).status).toBe(422)
  expect(await stateOf(machine)).toMatchObject({ generation: 1, answers: true })
  // only looked at
  expect((await put(machine, specOf(service.issuer, { generation: 5, settings: `${OWN_PART}mail: { smtp: { url: { env: MAIL }, from: agents@acme.test } }\n`, secrets: { MAIL: 'smtps://mail.acme.test' } }), '?check=1')).status).toBe(200)
  await machine.settled()
  expect((await stateOf(machine)).generation).toBe(1)
}, 60_000)

test('while other settings begin to hold, nobody who comes is refused', async () => {
  const machine = await start()
  await put(machine, specOf(service.issuer))
  await machine.settled()
  const cookie = await signIn(machine.port, 'ada@acme.test')
  let over = false
  const answers: number[] = []
  const asking = Array.from({ length: 8 }, async () => {
    while (!over) answers.push((await go(machine.port, '/api/v1/me', { cookie })).status)
  })
  for (const generation of [2, 3, 4]) {
    await put(machine, specOf(service.issuer, { generation, settings: OWN_PART.replace('„Süd“', `Nr. ${generation}`) }))
    await machine.settled()
    expect(((await (await go(machine.port, '/api/v1/me', { cookie })).json()) as { areas: Array<{ name: string }> }).areas[0]!.name).toBe(`Kundenservice Nr. ${generation} <b>`)
  }
  over = true
  await Promise.all(asking)
  expect(answers.length).toBeGreaterThan(10)
  expect(answers.filter((status) => status !== 200)).toEqual([])
}, 90_000)

test('with settings that do not work it goes on with those of before, and says which ones they were', async () => {
  const machine = await start()
  await put(machine, specOf(service.issuer))
  await machine.settled()
  const cookie = await signIn(machine.port, 'ada@acme.test')
  // the settings can be read, and what they lead to is not there
  const lost = { endpoint: 'http://127.0.0.1:1', region: 'eu-central-1', name: 'gone', accessKeyId: 'a', secretAccessKey: 'b' }
  expect((await put(machine, specOf(service.issuer, { generation: 2, bucket: lost }))).status).toBe(200)
  await machine.settled()
  expect(await stateOf(machine)).toMatchObject({ generation: 1, answers: true, refused: { generation: 2, problems: [{}] } })
  expect((await go(machine.port, '/api/v1/me', { cookie })).status).toBe(200)
  // the platform sends the same as before once more, with a new number
  await put(machine, specOf(service.issuer, { generation: 3 }))
  await machine.settled()
  expect(await stateOf(machine)).toMatchObject({ generation: 3, refused: null })
}, 90_000)

test('everything that the customer takes along is in one file: the database, the files and the settings, and no key', async () => {
  const machine = await start()
  await put(machine, specOf(service.issuer, { secrets: { ERP_KEY: 'value-of-the-erp-key' } }))
  await machine.settled()
  const long = `service/run/${'r'.repeat(60)}/${'f'.repeat(64)}`
  await Bun.write(join(folder, 'hosted/objects', long), 'a file of a run')
  await put(machine, specOf(service.issuer, { generation: 2, isPaused: true, secrets: { ERP_KEY: 'value-of-the-erp-key' } }))
  await machine.settled()
  expect(await stateOf(machine)).toMatchObject({ generation: 2, answers: false })

  expect((await go(machine.port, '/.nexgile/exports/one')).status).toBe(404)
  expect([(await go(machine.port, '/.nexgile/exports/one', { method: 'POST' })).status, (await go(machine.port, '/.nexgile/exports/one', { method: 'POST' })).status]).toEqual([202, 202])
  // it is written beside everything else
  while ((await stateOf(machine)).exported?.state === 'making') await Bun.sleep(50)
  const { exported } = await stateOf(machine)
  expect(exported).toMatchObject({ id: 'one', state: 'made' })
  const answer = await go(machine.port, '/.nexgile/exports/one')
  const bytes = new Uint8Array(await answer.arrayBuffer())
  expect([bytes.byteLength, new Bun.CryptoHasher('sha256').update(bytes).digest('hex')]).toEqual([exported!.bytes, exported!.sha256!])
  for (const secret of [KEY, SEED, DOOR, CLIENT.secret, 'value-of-the-erp-key']) expect(Buffer.from(bytes).includes(secret)).toBe(false)

  const out = join(folder, 'out')
  await Bun.write(join(out, 'export.tar'), bytes)
  const run = (...cmd: string[]) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync(cmd, { cwd: out })
    if (exitCode !== 0) throw new Error(`${cmd[0]}: ${stderr}`)
    return stdout.toString()
  }
  run('tar', '-xf', 'export.tar')
  const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as { files: Array<{ path: string; bytes: number; sha256: string }> }
  expect(manifest.files.map(({ path }) => path)).toEqual(expect.arrayContaining(['database/agents.dump.00000', `objects/${long}`, 'settings.yaml', 'README.txt']))
  for (const { path, sha256 } of manifest.files) expect(new Bun.CryptoHasher('sha256').update(await readFile(join(out, path))).digest('hex')).toBe(sha256)
  // the part of the customer as they wrote it, and what stays the same in a Runtime of their own. The secret of the sign-in has a name and no value
  const taken = await readFile(join(out, 'settings.yaml'), 'utf8')
  expect(taken.startsWith(OWN_PART)).toBe(true)
  expect(parse(taken.slice(OWN_PART.length))).toEqual({
    studio: { address: 'http://127.0.0.1:1' }, releases: { keys: [] },
    signIn: { issuer: service.issuer, clientId: CLIENT.id, groupsClaim: 'groups', scopes: ['openid', 'profile', 'email', 'groups', 'offline_access'], clientSecret: { env: 'SIGN_IN_SECRET' } },
  })
  expect(await readFile(join(out, 'README.txt'), 'utf8')).toContain('SIGN_IN_SECRET')
  // one of another version stops at the first line of the file, or cannot read it
  expect(await readFile(join(out, 'README.txt'), 'utf8')).toContain('pg_restore in the\nversion of your PostgreSQL server')
  await writeFile(join(out, 'join.sh'), 'cat database/agents.dump.* > agents.dump')
  run('sh', 'join.sh')
  expect(run(join(REAL!, 'pg_restore'), '--list', 'agents.dump')).toContain('TABLE DATA public sign_ins')
}, 90_000)

test('it ends when its database cannot begin, and when it is told to', async () => {
  const told = new AbortController()
  expect(await runMachine(await envOf(), log, told.signal, () => told.abort())).toBe(0)
  let port = 0
  const over = runMachine(await envOf({ NEXGILE_HOSTED_DATABASE_URL: 'postgres://nobody:hidden-word@127.0.0.1:1/postgres' }), log, new AbortController().signal, (own) => void (port = own))
  while (port === 0) await Bun.sleep(5)
  await go(port, '/.nexgile/spec', { method: 'PUT', body: JSON.stringify(specOf(null)) })
  expect(await over).toBe(1)
  expect(lines.join('\n')).toContain('"event":"hosted_broken"')
  expect(lines.join('\n')).not.toContain('hidden-word')
  expect(ADDRESS).toStartWith('http://')
}, 60_000)
