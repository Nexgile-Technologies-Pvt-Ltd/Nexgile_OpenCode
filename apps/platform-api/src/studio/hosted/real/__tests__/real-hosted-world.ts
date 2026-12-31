/**
 * A hosted Runtime for real work with nothing made up but its place (RDY-6): the platform's listener, the program of the machine with the Runtime and the real gateway in front of its way out, a database
 * of its own on the PostgreSQL of the tests, a service with buckets, a sign-in service of the customer, and a browser that keeps cookies as one does.
 */
import { expect } from 'bun:test'
import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { testKey, testRelease } from '@nexgile/agent-runtime/releases/testing'
import { StudioHostedCopies, StudioHostedLook, type StudioHostedRestore } from '@nexgile/platform-client'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import { REFUND_BY_HAND, refundByHand } from '../../../../../../../packages/agent-runtime/src/releases/testing/refund-by-hand.ts'
import { ownPostgres } from '../../../../../../agent-runtime/src/hosted/copies/__tests__/own-postgres.ts'
import { startFakeSignIn } from '../../../../../../../infra/dev/fake-sign-in.ts'
import { orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, type WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import { startServers, WebSocketRouteRegistry } from '../../../../server.ts'
import { Browser } from '../../__tests__/real-world.ts'
import { MADE_UP_HOSTED, type MadeUpKind, MadeUpMachines } from '../../made-up.ts'
import { hostedEnv, reachOf } from '../index.ts'
import { stepHosted } from '../jobs.ts'
import type { HostedConfig } from '../settings.ts'
import type { HostedEnv, HostedPlace } from '../steps.ts'
import { hostedConfig, hostedRegion, ORDER } from './hosted-world.ts'
import { madeUpS3 } from './made-up-s3.ts'

const AGENTS = resolve(import.meta.dir, '../../../../../../agent-runtime/src')
/** The program of the machine as it is, which copies its log each second and not each minute. */
const QUICK: MadeUpKind = {
  ...MADE_UP_HOSTED, program: join(AGENTS, 'hosted/copies/__tests__/one-machine.ts'), listens: 'listens',
  env: (of) => ({ ...MADE_UP_HOSTED.env(of), TEST_COPY_TIMES: JSON.stringify({ logMs: 1_000 }) }),
}
const CONSOLE = resolve(import.meta.dir, '../../../../../../agent-console/dist/index.html')
export const ADA = 'ada@acme.test'
export const BO = 'bo@acme.test'
export type Hosted = NonNullable<StudioHostedLook['hosted']>
export type RealHostedWorld = Awaited<ReturnType<typeof realHostedWorld>>

export const freePort = (): number => {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}

/** What people and the jobs of the service do with the Runtime of the first organisation, wherever its place is. */
export function steps({ app, c, env, issuer, w }: { app: WorldApp; c: TwoOrgContext; env: HostedEnv; issuer: string; w: OrgsWorld }) {
  const call = (method: string, rest: string, body?: unknown, who: Person = c.members.A.owner) => app.call(who, method, `/api/v1/orgs/${c.orgA.id}/studio/hosted${rest}`, body)
  const ok = async (method: string, rest: string, body?: unknown, who?: Person): Promise<Hosted> => {
    const { status, body: said, text } = await call(method, rest, body, who)
    if (status >= 300) throw new Error(`${method} ${rest} answered ${status} ${text}`)
    return StudioHostedLook.parse(said).hosted!
  }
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
    expect(new URL(picker.address).origin).toBe(new URL(issuer).origin)
    return browser.go(`${picker.address}&login_hint=${encodeURIComponent(email)}`)
  }
  return { call, comesIn, ok, settled, until }
}

/** The copies of a Runtime that really works, its restores and its versions, as the page and the jobs of the service do it (RDY-7). */
export function copiesSteps(world: () => { call: ReturnType<typeof steps>['call']; env: HostedEnv; w: OrgsWorld }, idOf: () => string) {
  const copies = async (): Promise<StudioHostedCopies> => StudioHostedCopies.parse((await world().call('GET', '/copies')).body)
  /** What the jobs of the service do, until this is so. */
  async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, most = 90_000): Promise<T> {
    const { env, w } = world()
    const began = performance.now()
    while (performance.now() - began < most) {
      await stepHosted(env, idOf())
      const found = await look()
      if (found) return found
      await w.t.admin`update studio_hosted set next_at = least(next_at, now() + interval '100 milliseconds') where id = ${idOf()} and state <> 'ended'`
      await Bun.sleep(100)
    }
    throw new Error(`${what}: ${JSON.stringify(await copies())}`)
  }
  /** A test can take longer than a sign-in counts as a new one. */
  const signedInNow = async (): Promise<void> => void (await world().w.t.admin`update user_sessions set authenticated_at = now()`)
  const change = async (method: string, rest: string, body: unknown, who?: Person): Promise<StudioHostedCopies> => {
    const { status, body: said, text } = await world().call(method, rest, body, who)
    if (status >= 300) throw new Error(`${method} ${rest} answered ${status} ${text}`)
    return StudioHostedCopies.parse(said)
  }
  const restoreIs = (states: ReadonlyArray<StudioHostedRestore['state']>, most?: number) => until(`a restore that is ${states.join(' or ')}`, async () => {
    const { restore } = await copies()
    if (restore?.state === 'failed' && !states.includes('failed')) throw new Error(JSON.stringify(restore))
    return restore && states.includes(restore.state) && restore
  }, most)
  /** The version that was announced comes now. How it ended. */
  const updateNow = async (to: string, who?: Person, most = 180_000) => {
    const { update } = await until('it is announced', async () => {
      const now = await copies()
      return now.update?.to === to && now
    })
    await change('POST', `/updates/${update!.id}/now`, {}, who)
    return until('the update is over', async () => {
      const now = await copies()
      return now.update === null && now.lastUpdate?.to === to && now
    }, most)
  }
  return { change, copies, restoreIs, signedInNow, until, updateNow }
}

/** Somebody of the customer, signed in to their Runtime. */
export class AtRuntime {
  constructor(readonly browser: Browser, private readonly address: string) {}
  async call<T = any>(method: string, rest: string, body?: unknown): Promise<T> {
    const isFile = body instanceof Uint8Array
    const { status, text } = await this.browser.go(`${this.address}/api/v1${rest}`, {
      method, headers: { accept: 'application/json', origin: this.address, ...(body !== undefined && { 'content-type': isFile ? 'application/gzip' : 'application/json' }) },
      ...(body !== undefined && { body: isFile ? body : JSON.stringify(body) }),
    })
    if (status >= 300) throw new Error(`${method} ${rest} answered ${status} ${text}`)
    return text === '' ? (null as T) : JSON.parse(text)
  }
  here = <T = any>(method: string, rest: string, body?: unknown): Promise<T> => this.call(method, `/areas/service${rest}`, body)
}

/** The settings with a finance system at this address, and Bo who approves. */
export const withLedgerly = (text: string, url: string, isPlain = false): string => `${text}      finance-lead: { people: [${BO}] }
      finance-head: { people: [${BO}] }
    connections:
      ledgerly: { kind: http, settings: { url: "${url}",${isPlain ? ' tls: off,' : ''} sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }
`

/** A key of the organisation with which it signs its releases. */
export async function signingKey(w: OrgsWorld, orgId: string) {
  const key = await testKey('Key of 2027')
  await w.t.admin`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_at) values (${Bun.randomUUIDv7()}, ${orgId}, ${key.trust.name}, ${key.trust.public_key as string}, ${'a'.repeat(64)}, now())`
  return key
}

/** The first release works, with the right to use the finance system. */
export async function installRefunds(ada: AtRuntime, key: Awaited<ReturnType<typeof testKey>>): Promise<void> {
  const files = new Map([...refundByHand()].map(([path, content]) => [path, new TextEncoder().encode(content)]))
  const { release } = await ada.here('POST', '/releases', await testRelease(key, { files }))
  await ada.here('POST', `/releases/${release.id}/activate`, { reason: 'The first one.', instead: null })
  const { id: sponsor } = await ada.call('GET', '/me')
  await ada.here('PUT', `/identities/workflow/${REFUND_BY_HAND.name}/${REFUND_BY_HAND.name}`, { sponsor, until: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' }, seen: null })
}

/** `reaches`: what of this computer the gateway lets through once a customer allows it. `hasCopies`: each machine has a PostgreSQL of its own, and there is a second service with buckets for its copies (RDY-7). */
export async function realHostedWorld({ reaches = [], hasCopies = false }: { reaches?: readonly string[]; hasCopies?: boolean } = {}) {
  // without it each page of the Runtime is a 404, and nothing says why
  if (!existsSync(CONSOLE)) throw new Error('The Console is not built. Run this once: bun run --cwd apps/agent-console build')
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-real-hosted-'))
  // its PostgreSQL can be another user's
  if (hasCopies) await chmod(folder, 0o711)
  const [s3, second, own] = [madeUpS3(), madeUpS3(), hasCopies ? await ownPostgres() : null]
  // the gateway knows systems by their names, never by a number
  const signInPort = freePort()
  const people = await startFakeSignIn({ clientId: 'agents', users: [{ email: ADA, name: 'Ada' }, { email: BO, name: 'Bo' }], port: signInPort, issuer: `http://localhost:${signInPort}` })
  people.setGroups(ADA, ['agents-admins'])
  people.setGroups(BO, ['everybody'])
  const w = await orgsWorld()
  const c = await twoOrgs(w, 'real')
  Object.defineProperty(w.clock, 'now', { get: Date.now })
  const port = freePort()
  const at = `localhost:${port}`
  const bucketsOf = ({ url, admin }: typeof s3, region: string) => {
    const address = url.replace('127.0.0.1', 'localhost')
    return { address, region, access: admin, usersAddress: address }
  }
  const region = hostedRegion('eu', 'EU, Frankfurt', {
    address: { protocol: 'http:', host: `eu.hosted.localhost:${port}` }, database: own ? null : process.env.TEST_DATABASE_URL!, postgres: own?.bin ?? null,
    reaches: [at, ...[s3, second].map((one) => new URL(bucketsOf(one, '').address).host), new URL(people.issuer).host, ...reaches],
    buckets: bucketsOf(s3, 'eu'), copies: own && { buckets: bucketsOf(second, 'eu-2') },
  })
  const config: HostedConfig = hostedConfig({ ...(own ? { image: 'made-up:1.8.2', version: '1.8.2' } : { image: '' }), regions: [region], doors: ['eu'] })
  const app = w.app({ config: { hosted: config, port, internalPort: 0, publicOrigin: `http://${at}` } })
  const servers = startServers({ ...app, webSockets: new WebSocketRouteRegistry() })
  const machines = new MadeUpMachines({ database: region.database, postgres: region.postgres, logger: app.deps.logger, folder, kind: own ? QUICK : MADE_UP_HOSTED, reaches: region.reaches })
  const env = hostedEnv(app.deps, config, new Map([...reachOf(config, Date.now)].map(([code, reach]): [string, HostedPlace] => [code, { ...reach, machines }])))

  const { call, comesIn, ok, settled, until } = steps({ app, c, env, issuer: people.issuer, w })
  return {
    app, c, call, comesIn, config, env, folder, machines, ok, people, s3, second, settled, until, w,
    async close(): Promise<void> {
      await machines.close()
      for (const id of await readdir(folder)) await machines.removeSpace(id)
      servers.forceClose()
      s3.stop()
      second.stop()
      await own?.remove()
      await people.close()
      await w.close()
      await rm(folder, { recursive: true, force: true })
    },
  }
}

export type Refunds = Awaited<ReturnType<typeof refundsWorld>>

/** A hosted Runtime in which refunds are entered, approved by Bo and booked at a made-up finance system outside. `invoices`: how many for each word, `<word>-<n>`. `more`: other settings, and what else of this computer it reaches. */
export async function refundsWorld({ invoices, faultOf, hasCopies, more }: {
  invoices: Readonly<Record<string, number>>
  faultOf?: NonNullable<Parameters<typeof startFakeBusiness>[0]>['faultOf']
  hasCopies?: boolean
  more?: { reaches: string; settings(text: string): string }
}) {
  const business: FakeBusiness = await startFakeBusiness({ port: 0, ...(faultOf && { faultOf }) })
  const each = Object.entries(invoices).flatMap(([why, count]) => Array.from({ length: count }, (_, n) => ({ id: `${why}-${n}`, customerId: 'cus-1', total: '600.00', description: 'Made up' })))
  const books = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices: each } })
  const systems = [`business.test:${business.port}`, ...(more ? [more.reaches] : [])]
  const world = await realHostedWorld({ reaches: systems, hasCopies })
  const { app, c, call, comesIn, ok, people, settled, until, w } = world
  const key = await signingKey(w, c.orgA.id)
  const { id, address } = await ok('POST', '', ORDER)
  await ok('PUT', '/sign-in', { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null })
  await until(id, ({ state }) => state === 'ready')
  for (const system of systems) await ok('POST', '/addresses', { address: system, note: 'Made up' })
  const { edits, text } = (await call('GET', '/settings')).body
  const all = withLedgerly(text, `http://${systems[0]}${new URL(books.urls.ledgerly).pathname}`, true)
  const set = await call('PUT', '/settings', { was: edits, secrets: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }, text: more ? more.settings(all) : all })
  if (set.status !== 200) throw new Error(set.text)
  await settled(id)
  /** Signs in there: the Runtime, or a copy of it at another address. */
  const signIn = async (email: string, where = address): Promise<AtRuntime> => {
    const at = new AtRuntime(new Browser(app, '', c.members.A.owner), where)
    const { status, text: said } = await comesIn(at.browser, where, email)
    if (status !== 200) throw new Error(`${email} could not sign in: ${status} ${said.slice(0, 200)}`)
    return at
  }
  const [ada, bo] = [await signIn(ADA), await signIn(BO)]
  await installRefunds(ada, key)

  const statesOf = (runs: readonly string[], at = ada): Promise<string[]> => Promise.all(runs.map(async (run) => (await at.here('GET', `/runs/${run}`)).state as string))
  const refunds = (why: string): string[] =>
    (books.state() as { ledgerly: { refunds: Array<{ invoiceId: string }> } }).ledgerly.refunds.map(({ invoiceId }) => invoiceId).filter((one) => one.startsWith(`${why}-`)).sort()
  return {
    world, business, books, id, address, key, ada, bo, signIn, statesOf,
    /** The invoices of this word for which something was booked, each as often as it was. */
    booked: refunds,
    everyInvoice: (why: string): string[] => Array.from({ length: invoices[why]! }, (_, n) => `${why}-${n}`).sort(),
    start: async (invoiceId: string, amount: string, at = ada): Promise<string> => (await at.here('POST', `/workflows/${REFUND_BY_HAND.name}/runs`, { input: { invoiceId, customerId: 'cus-1', amount } })).runId,
    async allDone(runs: readonly string[], most: number, at = ada): Promise<void> {
      const until = performance.now() + most
      let states = await statesOf(runs, at)
      while (states.some((state) => state !== 'done') && performance.now() < until) {
        await Bun.sleep(500)
        states = await statesOf(runs, at)
      }
      expect(Object.groupBy(states, (state) => state)).toEqual({ done: runs.map(() => 'done') })
    },
    async close(): Promise<void> {
      await world.close()
      await business.stop()
    },
  }
}
