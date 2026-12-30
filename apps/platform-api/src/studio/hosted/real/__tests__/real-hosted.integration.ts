/**
 * A whole life of a hosted Runtime for real work with nothing made up but its place (RDY-6): the platform's listener, the program of the machine with the Runtime and the real gateway in front of its way out, a database
 * of its own on the PostgreSQL of the tests, a service with buckets, a sign-in service of the customer, and a browser that keeps cookies as one does.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { STUDIO_HOSTED_PARTS, StudioHostedLook } from '@nexgile/platform-client'
import { type FakeSignIn, startFakeSignIn } from '../../../../../../../infra/dev/fake-sign-in.ts'
import { orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, type WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import { startServers, WebSocketRouteRegistry } from '../../../../server.ts'
import { Browser } from '../../__tests__/real-world.ts'
import { MADE_UP_HOSTED, MadeUpMachines } from '../../made-up.ts'
import { hostedEnv, reachOf } from '../index.ts'
import { stepHosted } from '../jobs.ts'
import type { HostedConfig } from '../settings.ts'
import type { HostedEnv, HostedPlace } from '../steps.ts'
import { hostedConfig, hostedRegion, ORDER } from './hosted-world.ts'
import { type MadeUpS3, madeUpS3 } from './made-up-s3.ts'

const CONSOLE = resolve(import.meta.dir, '../../../../../../agent-console/dist/index.html')
const ADA = 'ada@acme.test'
const BO = 'bo@acme.test'
let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let env: HostedEnv
let s3: MadeUpS3
let people: FakeSignIn
let folder: string
let machines: MadeUpMachines
let servers: ReturnType<typeof startServers>

const freePort = (): number => {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}

beforeAll(async () => {
  // without it each page of the Runtime is a 404, and nothing says why
  if (!existsSync(CONSOLE)) throw new Error('The Console is not built. Run this once: bun run --cwd apps/agent-console build')
  folder = await mkdtemp(join(tmpdir(), 'nexgile-real-hosted-'))
  s3 = madeUpS3()
  // the gateway knows systems by their names, never by a number
  const signInPort = freePort()
  people = await startFakeSignIn({ clientId: 'agents', users: [{ email: ADA, name: 'Ada' }, { email: BO, name: 'Bo' }], port: signInPort, issuer: `http://localhost:${signInPort}` })
  people.setGroups(ADA, ['agents-admins'])
  people.setGroups(BO, ['everybody'])
  w = await orgsWorld()
  c = await twoOrgs(w, 'real')
  Object.defineProperty(w.clock, 'now', { get: Date.now })
  const port = freePort()
  const at = `localhost:${port}`
  const bucketsAddress = s3.url.replace('127.0.0.1', 'localhost')
  const region = hostedRegion('eu', 'EU, Frankfurt', {
    address: { protocol: 'http:', host: `eu.hosted.localhost:${port}` }, database: process.env.TEST_DATABASE_URL!, reaches: [at, new URL(bucketsAddress).host, new URL(people.issuer).host],
    buckets: { address: bucketsAddress, region: 'eu', access: s3.admin, usersAddress: bucketsAddress },
  })
  const config: HostedConfig = hostedConfig({ image: '', regions: [region], doors: ['eu'] })
  app = w.app({ config: { hosted: config, port, internalPort: 0, publicOrigin: `http://${at}` } })
  servers = startServers({ ...app, webSockets: new WebSocketRouteRegistry() })
  machines = new MadeUpMachines({ database: region.database!, logger: app.deps.logger, folder, kind: MADE_UP_HOSTED, reaches: region.reaches })
  env = hostedEnv(app.deps, config, new Map([...reachOf(config, Date.now)].map(([code, reach]): [string, HostedPlace] => [code, { ...reach, machines }])))
}, 60_000)
afterAll(async () => {
  await machines?.close()
  for (const id of await readdir(folder)) await machines.removeSpace(id)
  servers?.forceClose()
  s3?.stop()
  await people?.close()
  await w?.close()
  await rm(folder, { recursive: true, force: true })
})

const call = (method: string, rest: string, body?: unknown, who: Person = c.members.A.owner) => app.call(who, method, `/api/v1/orgs/${c.orgA.id}/studio/hosted${rest}`, body)
const ok = async (method: string, rest: string, body?: unknown, who?: Person): Promise<NonNullable<StudioHostedLook['hosted']>> => {
  const { status, body: said, text } = await call(method, rest, body, who)
  if (status >= 300) throw new Error(`${method} ${rest} answered ${status} ${text}`)
  return StudioHostedLook.parse(said).hosted!
}
type Hosted = NonNullable<StudioHostedLook['hosted']>
/** As the jobs of the service do it, with a look at whatever is due every tenth of a second. The milliseconds that it took. */
async function until(id: string, isThere: (hosted: Hosted) => boolean, most = 60_000): Promise<number> {
  const began = performance.now()
  while (performance.now() - began < most) {
    await stepHosted(env, id)
    const now = await ok('GET', '')
    if (isThere(now)) return Math.round(performance.now() - began)
    await w.t.admin`update studio_hosted set next_at = least(next_at, now() + interval '100 milliseconds') where id = ${id} and state <> 'ended'`
    await Bun.sleep(100)
  }
  console.log(s3.asked.slice(-30).join('\n'))
  throw new Error(`it is ${JSON.stringify(await ok('GET', ''))}`)
}
/** Until it works as it is wanted. */
async function settled(id: string): Promise<number> {
  const began = performance.now()
  for (;;) {
    await until(id, ({ state }) => state === 'ready')
    const [row] = await w.t.admin`select told = generation and state = 'ready' and machine_size = size as done from studio_hosted where id = ${id}`
    if (row!.done) return Math.round(performance.now() - began)
  }
}
/** To the sign-in service of the customer and back, as a browser goes. */
async function comesIn(browser: Browser, address: string, email: string) {
  const picker = await browser.go(`${address}/sign-in?to=%2Fareas%2Fservice`)
  expect(new URL(picker.address).origin).toBe(new URL(people.issuer).origin)
  return browser.go(`${picker.address}&login_hint=${encodeURIComponent(email)}`)
}

test('from the order to the first administrator, through a change of its size and its settings, to the export and the end', async () => {
  const { owner, admin } = c.members.A
  const times: Record<string, number> = {}
  const { id, address, redirectAddress } = await ok('POST', '', ORDER)
  // it is made while the customer writes down the sign-in service
  times.made = await until(id, ({ steps }) => steps.find(({ step }) => step === 'database')!.doneAt !== null)
  const waits = await fetch(`${address.replace(/\/\/[^:]+/, '//127.0.0.1')}/areas/service`, { headers: { host: new URL(address).host, accept: 'text/html' } })
  expect(waits.status).toBe(503)
  await ok('PUT', '/sign-in', { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null }, admin)
  times.ready = await until(id, ({ state, steps }) => state === 'ready' && steps.find(({ step }) => step === 'sign_in')!.doneAt !== null)
  let hosted = await ok('GET', '')
  expect(hosted).toMatchObject({ problem: null, version: expect.any(String), redirectAddress })
  expect(hosted.ownAddresses.map(({ why }) => why)).toEqual(['studio', 'files', 'sign_in'])

  const ada = new Browser(app, '', owner)
  const page = await comesIn(ada, address, ADA)
  expect([page.status, page.address]).toEqual([200, `${address}/areas/service`])
  expect(page.text).toContain('<div id="root"')
  const meOf = async (browser: Browser) => JSON.parse((await browser.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })).text)
  expect(await meOf(ada)).toMatchObject({ email: ADA, areas: [{ id: 'service', name: 'Service', roles: ['administrator', 'operator'] }] })
  const bo = new Browser(app, '', owner)
  await comesIn(bo, address, BO)
  expect((await meOf(bo)).areas).toEqual([])
  times.administrator = await until(id, ({ steps }) => steps.find(({ step }) => step === 'administrator')!.doneAt !== null)

  // settings: what the real program does not take is said with its place, and what it takes holds
  const { edits, text } = (await call('GET', '/settings', undefined, admin)).body
  const refused = await call('PUT', '/settings', { was: edits, text: text.replace('Europe/Berlin', 'Mars/Olympus'), secrets: {} }, admin)
  expect([refused.status, refused.body.error.details.map((one: { path: string }) => one.path)]).toEqual([400, ['areas.service.timeZone']])
  const set = await call('PUT', '/settings', { was: edits, text: `${text.replace('administrator: {', 'builder: { groups: [everybody] }\n      administrator: {')}mail:\n  smtp: { url: { env: MAIL }, from: agents@acme.test }\n`, secrets: { MAIL: 'smtps://agents:a-made-up-password@mail.acme.test' } }, admin)
  expect(set.status).toBe(200)
  await settled(id)
  // the groups of a person are heard when they sign in
  await comesIn(bo, address, BO)
  expect((await meOf(bo)).areas).toMatchObject([{ roles: ['builder'] }])

  // what a person made in it is there after another machine took its place
  const before = (await w.t.admin`select machine_id from studio_hosted where id = ${id}`)[0].machine_id
  hosted = await ok('GET', '')
  let isOver = false
  const answers: Array<{ status: number; ms: number }> = []
  const asking = Array.from({ length: 4 }, async () => {
    while (!isOver) {
      const began = performance.now()
      const { status } = await ada.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })
      answers.push({ status, ms: performance.now() - began })
    }
  })
  await ok('POST', '/size', { was: hosted.edits, size: 'medium' })
  times.resized = await settled(id)
  await Bun.sleep(1_500)
  isOver = true
  await Promise.all(asking)
  expect((await w.t.admin`select machine_id from studio_hosted where id = ${id}`)[0].machine_id).not.toBe(before)
  // nobody was refused, and nobody waited for a minute
  expect([...new Set(answers.map(({ status }) => status))]).toEqual([200])
  times.pause = Math.round(Math.max(...answers.map(({ ms }) => ms)))
  expect(times.pause).toBeLessThan(60_000)
  expect(await meOf(ada)).toMatchObject({ email: ADA, areas: [{ roles: ['administrator', 'operator'] }] })

  // no key and no secret lies on its volume in the open
  const files = (await readdir(join(folder, id), { recursive: true, withFileTypes: true })).filter((one) => one.isFile())
  const onVolume = (await Promise.all(files.map((one) => readFile(join(one.parentPath, one.name), 'latin1')))).join('\n')
  const { keys: opened } = await env.db.withOrg(c.orgA.id, async (tx) => {
    const [row] = await tx.named('test.hosted_keys')<{ sealed: Uint8Array }>`select secrets_encrypted as sealed from studio_hosted where id = ${id}`
    const { openSecrets } = await import('../keys.ts')
    return { keys: await openSecrets(env, tx, id, { kind: 'ours' }, row!.sealed) }
  }, { name: 'test' })
  for (const secret of [opened.seed, ...opened.keys.map(({ key }) => key), opened.bucket!.secretAccessKey, 'a-made-up-password']) expect(onVolume).not.toContain(secret)

  // everything along
  await ok('POST', '/leave', { was: (await ok('GET', '')).edits })
  times.exported = await until(id, ({ leaving }) => leaving?.export != null)
  expect((await ada.go(`${address}/areas/service`)).status).toBe(410)
  const out = await call('GET', '/export')
  expect(out.status).toBe(200)
  const file = new Uint8Array(await (await fetch(out.body.address)).arrayBuffer())
  hosted = await ok('GET', '')
  expect(hosted.leaving!.export).toMatchObject({ bytes: file.length, sha256: new Bun.CryptoHasher('sha256').update(file).digest('hex') })
  const list = Bun.spawnSync(['tar', '-t'], { stdin: file }).stdout.toString().trim().split('\n')
  // the list of what is in it stands at its end, and does not count itself
  expect([list.at(-1), list.length - 1]).toEqual(['manifest.json', hosted.leaving!.export!.files])
  expect(list).toEqual(expect.arrayContaining([expect.stringMatching(/settings\.yaml$/), expect.stringMatching(/database/)]))
  expect((await call('GET', '/export/keys')).body.keys).toEqual(opened.keys.map(({ id, key }) => ({ id, key })))

  await ok('POST', '/end', { hostedId: id })
  times.ended = await until(id, ({ state }) => state === 'ended')
  hosted = await ok('GET', '')
  expect(hosted.deleted!.parts.map(({ part }) => part)).toEqual([...STUDIO_HOSTED_PARTS])
  const name = `hosted_${id.replaceAll('-', '')}`
  expect([...(await w.t.admin`select datname as name from pg_database where datname = ${name} union all select rolname from pg_roles where rolname like ${`${name}%`}`)]).toEqual([])
  expect([await machines.list(), existsSync(join(folder, id)), s3.buckets.size, s3.users.size]).toEqual([[], false, 0, 0])
  expect((await fetch(out.body.address)).status).not.toBe(200)
  await Bun.sleep(1_100)
  expect((await ada.go(`${address}/areas/service`)).status).toBe(404)
  console.log(Object.entries(times).map(([what, ms]) => `${what} ${ms} ms`).join(', '))
}, 300_000)
