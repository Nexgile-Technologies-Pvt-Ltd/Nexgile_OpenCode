/**
 * The hosted Runtimes for real work in tests (RDY-6): two organisations, the platform's fake of a place for machines (`MockRunnerHost`), and in each of its machines a program that answers as
 * apps/agent-runtime/src/hosted does and pairs its Runtime with Studio (`MadeUpRuntime`). The buckets are made up too (`made-up-s3.ts`). real-hosted.integration.ts has the real program.
 *
 * Time stands still, and `run` moves it from one look at a Runtime to the next. So the thirty days after an export take a second.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { StudioHostedCopies, StudioHostedLook, type StudioHostedOrder } from '@nexgile/platform-client'
import { type Answer, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext } from '../../../../../test/helpers/two-orgs.ts'
import type { RunnerStatus } from '../../../../modules/runners/provider.ts'
import { podSecurityFromProfile, type RunnerProfileShape } from '../../../../modules/runners/providers/hosted-security.ts'
import { CREDENTIAL_FILE_NAME, HostedRunnerProvider } from '../../../../modules/runners/providers/hosted.ts'
import { type MockProgram, MockRunnerHost, type MockRunnerHostOptions } from '../../../../modules/runners/providers/mock-host.ts'
import type { HostSandboxRequest } from '../../../../modules/runners/providers/runner-host.ts'
import { MadeUpRuntime, REAL_AREA } from '../../../runtimes/__tests__/made-up-runtime.ts'
import type { DoorMeta } from '../../door.ts'
import { machinesOf } from '../../machines.ts'
import type { DomainsEnv } from '../domains.ts'
import { domainsEnv, hostedEnv, type HostedFront, hostedFront, reachOf } from '../index.ts'
import type { HostedConfig, HostedRegion } from '../settings.ts'
import type { AskSignIn } from '../sign-in.ts'
import type { DoorToTell } from '../call.ts'
import type { HostedUsed } from '../../watch/used.ts'
import type { HostedSpec } from '../spec.ts'
import { type HostedEnv, type HostedPlace, workOnHosted } from '../steps.ts'
import { type MadeUpS3, madeUpS3 } from './made-up-s3.ts'

const REPOSITORY = 'registry.stub.invalid/nexgile-test/hosted'
export const IMAGE = `${REPOSITORY}@sha256:${'ef'.repeat(32)}`
export const ISSUER = 'https://login.acme.test'
const profile = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../../../infra/runner/security/profile.json'), 'utf-8')) as RunnerProfileShape

export const hostedRegion = (code: string, name: string, more: Partial<HostedRegion> = {}): HostedRegion => ({
  code, name, address: { protocol: 'http:', host: `${code}.hosted.localhost` }, provider: 'made-up', runners: null, buckets: null, goesOutFrom: ['203.0.113.14'], most: 5, database: null, postgres: null, copies: null, reaches: [],
  stores: { machine: code, volume: code, database: code, files: code, exports: code, copies: code, logs: code }, ...more,
})
export const hostedConfig = (more: Partial<HostedConfig> = {}): HostedConfig => ({ for: 'all', image: IMAGE, version: '', isSecurity: false, regions: [hostedRegion('eu', 'EU, Frankfurt'), hostedRegion('us', 'USA, East')], doors: ['eu', 'us'], certificates: null, ownKeys: null, watch: { places: [], promise: null, operators: [], support: [] }, ...more })

/** The provider's own code on the fake, and a machine is reached where it really listens. */
class Reached extends HostedRunnerProvider {
  override async status(ref: string): Promise<RunnerStatus> {
    const status = await super.status(ref)
    return status.endpoint ? { ...status, endpoint: { ...status.endpoint, rpcUrl: status.endpoint.healthUrl.replace(/^http(.*)\/health$/, 'ws$1') } } : status
  }
}

/** What is wrong with the next machines: it ends at once, it never says how far it is, its Runtime does not reach Studio. */
export type Wrong = 'ends' | 'silent' | 'not_connected'

export interface Came {
  machine: string
  method: string
  path: string
  headers: Record<string, string>
  body: string
}
/** What stays on the volume of a Runtime. */
export interface Volume {
  runtime: MadeUpRuntime
  /** Each spec that it was told, the newest last. */
  told: HostedSpec[]
  administratorAt: string | null
  exports: Map<string, Uint8Array>
  /** What it says of itself beside its limits (RDY-8). */
  used: HostedUsed | null
  /** Who of ours may look inside, as the Runtime itself has it. A test says yes or no there. */
  doors: Map<string, DoorThere>
  /** What was looked at, as the record of the Runtime has it. */
  looked: Array<{ door: string; query: Record<string, string> }>
  check: { check: 'passed' | 'failed' | 'none'; ms: number | null }
  /** Its program answers nothing. */
  isDead: boolean
  /** Its copies, as it says them (RDY-7). `until`: everything of now when it is not given. Null: this machine makes none. */
  copies: { chain: string; until?: string | null; problem: 'away' | 'full' | null; base: CopyThere | null } | null
  /** Nothing can begin with what lies on it. */
  lost: 'gone' | 'broken' | null
  /** What was open when the machine of before ended, and how much of it is there. */
  takenOver: { from: string; runs: number; conversations: number; lost: number } | null
  /** What it did outside after the moment of a copy. */
  doneSince: number
  /** What it was asked to write down for the one that takes its place. */
  since: Array<{ id: string; after: string }>
}
export type CopyThere = { id: string; bytes: number } & ({ state: 'making' | 'failed' } | { state: 'made'; chain: string; from: string; to: string; point: string; at: string; rows: number })
/** What comes of a copy that is brought back, when it is something else than good. */
export interface Brings {
  /** It cannot be brought back. */
  isBroken?: boolean
  /** It is still under way. */
  isSlow?: boolean
  /** Trying it says no here. */
  fails?: 'counts' | 'tables' | 'record' | 'start' | 'run'
  tablesMs?: number
}
export interface DoorThere {
  told: DoorToTell
  state: 'asked' | 'open' | 'ended'
  openedAt: string | null
  until: string | null
  endedWhy: 'administrator' | 'refused' | 'time' | null
}
export const NOTHING_USED: HostedUsed = { runs: { now: 0, most: 0, waiting: 0, limit: 25 }, bytes: { now: 0, limit: 20_000_000_000 }, people: { now: 0, limit: 50 }, calls: { most: 0, refused: 0, limit: 600 } }

export interface HostedWorld {
  w: OrgsWorld
  c: TwoOrgContext
  config: HostedConfig
  host: MockRunnerHost
  s3: MadeUpS3
  /** The second place, where the copies lie. */
  second: MadeUpS3
  /** What becomes of the next machines that begin with a copy. */
  brings: Brings[]
  /** Which version each image is. */
  versions: Map<string, string>
  /** What becomes of the next whole copies. */
  copyFails: Array<'failed'>
  env: HostedEnv
  wrong: Wrong[]
  came: Came[]
  /** By the id of the hosted Runtime. */
  volumes: Map<string, Volume>
  /** Whether the customer's sign-in service answers. */
  signIn: { answers: boolean }
  /** What a machine cannot begin with: this text in the settings, at once (`said`) or only when it starts (`late`). */
  another(more?: Partial<HostedEnv>): HostedEnv
  call(method: string, rest: string, body?: unknown, who?: Person | null, org?: string): Promise<Answer>
  look(who?: Person, org?: string): Promise<StudioHostedLook>
  /** What the page of its copies shows. */
  copies(who?: Person): Promise<StudioHostedCopies>
  /** The same after a change that has to be a success. */
  change(method: string, rest: string, body?: unknown, who?: Person): Promise<StudioHostedCopies>
  /** A change that has to be a success. */
  ok(method: string, rest: string, body?: unknown, who?: Person, org?: string): Promise<StudioHostedLook>
  order(more?: Partial<StudioHostedOrder>, who?: Person, org?: string): Promise<StudioHostedLook>
  setSignIn(who?: Person, org?: string): Promise<StudioHostedLook>
  /** Works on it, and moves the clock to each next look, until it is in this state (or `isDone` says so). */
  run(id: string, state: string, env?: HostedEnv, isDone?: () => boolean | Promise<boolean>): Promise<void>
  /** Until it works as it is wanted. */
  settle(id: string, env?: HostedEnv): Promise<void>
  later(ms: number): Promise<void>
  /** One of this organisation that works. */
  ready(more?: Partial<StudioHostedOrder>, who?: Person, org?: string): Promise<string>
  clear(): Promise<void>
  /** Everything at the place: machines, volumes, secrets, copies and buckets. */
  left(): string[]
  front(address: string, init?: RequestInit & { ip?: string; isOwnTls?: boolean }): Promise<Response> | null
  ownNames: HostedFront['ownNames']
  /** The names of customers, and where each one leads. Null: nobody can say. */
  leads: Map<string, string[] | null>
  /** Null: there are no own names. */
  domains: DomainsEnv | null
  close(): Promise<void>
}

export const ORDER: StudioHostedOrder = { region: 'eu', size: 'small', key: { kind: 'ours' }, area: { name: 'Service', timeZone: 'Europe/Berlin' }, administrators: { groups: ['agents-admins'], people: [] } }

/** As the Runtime does it: one that is not known is new, one that ended there or here stays so. */
function hear({ doors }: Volume, told: readonly DoorToTell[], now: number): object[] {
  for (const one of told) {
    const at = doors.get(one.id) ?? { told: one, state: 'asked', openedAt: null, until: null, endedWhy: null }
    if (one.ended && at.state !== 'ended') Object.assign(at, { state: 'ended' })
    if (at.state === 'open' && Date.parse(at.until!) <= now) Object.assign(at, { state: 'ended', endedWhy: 'time' })
    doors.set(one.id, at)
  }
  return told.map(({ id }) => {
    const { state, openedAt, until, endedWhy } = doors.get(id)!
    return { id, state, openedAt, until, endedWhy }
  })
}

export async function hostedWorld(options: { config?: Partial<HostedConfig>; host?: MockRunnerHostOptions; hasBuckets?: boolean; hasCopies?: boolean } = {}): Promise<HostedWorld> {
  const s3 = madeUpS3()
  let clock: () => number = Date.now
  const second = madeUpS3(() => clock())
  const base = hostedConfig(options.config)
  const buckets = { address: s3.url, region: 'eu', access: s3.admin, usersAddress: s3.url }
  const copies = { buckets: { address: second.url, region: 'eu-2', access: second.admin, usersAddress: second.url } }
  const config = { ...base, regions: base.regions.map((region) => ({ ...region, buckets: options.hasBuckets === false ? null : (region.buckets ?? buckets), copies: options.hasCopies ? copies : region.copies })) }
  const w = await orgsWorld({ config: { hosted: config } })
  clock = () => w.clock.now
  const c = await twoOrgs(w, 'hosted')
  const [wrong, came, volumes]: [Wrong[], Came[], HostedWorld['volumes']] = [[], [], new Map()]
  const signIn = { answers: true }
  const [brings, versions, copyFails]: [Brings[], Map<string, string>, HostedWorld['copyFails']] = [[], new Map(), []]

  const program = ({ labels, name, image }: HostSandboxRequest, files: Record<string, string>): MockProgram => {
    const { door } = JSON.parse(files[CREDENTIAL_FILE_NAME]!) as { door: string }
    const id = labels['nexgile.workspace']!
    const is = wrong.shift()
    if (is === 'ends') setTimeout(() => host.crash(name, 1, 'ended by itself'), 5)
    let kept = volumes.get(id)
    if (!kept) {
      const runtime = new MadeUpRuntime({ fetch: (url, init) => w.fetch(url, init) }, w.clock)
      runtime.areas = [{ ...REAL_AREA, active: [] }]
      volumes.set(id, (kept = { runtime, told: [], administratorAt: null, exports: new Map(), used: NOTHING_USED, doors: new Map(), looked: [], check: { check: 'passed', ms: 40 }, isDead: false, copies: options.hasCopies ? { chain: crypto.randomUUID(), problem: null, base: null } : null, lost: null, takenOver: null, doneSince: 0, since: [] }))
    }
    const { runtime, told, exports } = kept
    let spec: HostedSpec | null = null
    let refused: { generation: number; problems: Array<{ field: string; message: string }> } | null = null
    let exported: { id: string; state: string; bytes: number; files: number; sha256: string } | null = null
    let connecting: Promise<unknown> = Promise.resolve()
    let brought: { bring: Brings; begin: Extract<HostedSpec['begin'], { kind: 'copy' }>; use: HostedSpec['use'] } | null = null
    /** The part of its state that is about copies. */
    const ofCopies = () => {
      const at = new Date(w.clock.now).toISOString()
      const { copies } = kept
      if (!brought) return { ...(copies && { copies: { chain: copies.chain, until: copies.until === undefined ? at : copies.until, problem: copies.problem, base: copies.base } }) }
      const { bring, begin, use } = brought
      const state = bring.isBroken ? 'failed' : bring.isSlow ? 'making' : 'made'
      const failed = bring.fails ?? null
      return {
        brought: { id: begin.id, state, phase: bring.isSlow ? 'copy' : 'log', done: bring.isSlow ? 40 : 100, all: 100, at: state === 'made' ? (begin.to.kind === 'at' ? begin.to.at : at) : null, files: state === 'made' ? 2 : null },
        ...(use === 'work' && copies && { copies: { chain: copies.chain, until: at, problem: null, base: copies.base } }),
        ...(use === 'try' && state === 'made' && {
          tried: {
            state: 'done', step: failed ?? 'run', failed, rows: { tables: 40, rows: 1_200, different: failed === 'counts' ? ['runs'] : [] },
            record: { areas: 1, runs: 12, events: 340, lists: 3, openRuns: 2, problems: failed === 'record' ? 1 : 0, notInEngine: 0, keysMissing: 0 }, files: { named: 2, lost: 0 }, tablesMs: bring.tablesMs ?? 900, startMs: 300, check: failed ? null : 'passed',
          },
        }),
      }
    }
    return Bun.serve({
      hostname: '127.0.0.1', port: 0, idleTimeout: 0,
      async fetch(request) {
        const { pathname, search, searchParams } = new URL(request.url)
        if (request.headers.get('x-nexgile-door') !== door) return new Response(null, { status: 403 })
        if (kept.isDead) return new Response(null, { status: 500 })
        if (pathname === '/.nexgile/state') {
          if (is === 'silent' || is === 'ends') return new Response(null, { status: 500 })
          await connecting
          const answers = spec !== null && spec.signIn !== null && !spec.isPaused
          if (kept.lost && (spec === null || spec.begin.kind === 'there')) return Response.json({ version: '1.15.0', generation: spec?.generation ?? 0, database: false, answers: false, signIn: null, connected: false, administratorAt: null, refused: null, exported: null, lost: kept.lost })
          return Response.json({ ...ofCopies(), ...(kept.takenOver && { takenOver: kept.takenOver }), version: versions.get(image) ?? '1.15.0', generation: spec?.generation ?? 0, database: spec !== null, answers: answers && !brought?.bring.isBroken && !brought?.bring.isSlow, signIn: spec?.signIn ? signIn.answers : null, connected: runtime.id !== '', administratorAt: answers ? kept.administratorAt : null, refused, exported, used: answers ? kept.used : null })
        }
        if (pathname === '/.nexgile/spec') {
          const next = (await request.json()) as HostedSpec
          if (next.settings.includes('NOT-YAML')) return Response.json({ generation: next.generation, problems: [{ field: 'areas', message: 'cannot be read' }] }, { status: 422 })
          if (searchParams.get('check') === '1') return Response.json({ generation: next.generation, problems: [] })
          told.push(next)
          if (next.settings.includes('BREAKS-LATE')) refused = { generation: next.generation, problems: [{ field: '', message: 'The Runtime did not start with these settings. Its log says why.' }] }
          else {
            refused = null
            spec = next
            if (next.begin.kind === 'copy' && (brought === null || brought.begin.id !== next.begin.id)) brought = { bring: brings.shift() ?? {}, begin: next.begin, use: next.use }
            connecting = (async () => {
              if (!runtime.id && next.studio.code && is !== 'not_connected') await runtime.pair(next.studio.code)
              if (runtime.id && !next.isPaused) await runtime.ask()
            })()
          }
          return Response.json({ generation: next.generation, problems: [] })
        }
        if (pathname === '/.nexgile/check') return Response.json(kept.check)
        if (pathname === '/.nexgile/help') return Response.json({ doors: hear(kept, ((await request.json()) as { doors: DoorToTell[] }).doors, w.clock.now) })
        const [, doorId] = /^\/\.nexgile\/help\/([\w-]+)$/.exec(pathname) ?? []
        if (doorId) {
          const [at, query] = [kept.doors.get(doorId), Object.fromEntries(searchParams)]
          if (at?.state !== 'open' || Date.parse(at.until!) <= w.clock.now) return Response.json({ refused: 'closed' }, { status: 403 })
          kept.looked.push({ door: doorId, query })
          return Response.json({ text: `what ${query.what} shows`, next: null })
        }
        const [, copyId] = /^\/\.nexgile\/copies\/([\w-]+)$/.exec(pathname) ?? []
        if (copyId && kept.copies && spec?.copies && 'bucket' in spec.copies.place) {
          const { chain } = kept.copies
          if (copyFails.shift()) {
            kept.copies.base = { id: copyId, state: 'failed', bytes: 0 }
            return new Response(null, { status: 202 })
          }
          const { bucket } = spec.copies.place
          const file = (Math.floor(w.clock.now / 1000) + 1).toString(16).toUpperCase().padStart(24, '0')
          for (const key of [`base/${copyId}/data`, `base/${copyId}/about`, `log/${chain}/${file}`])
            await fetch(`${bucket.endpoint}/${bucket.name}/${key}`, { method: 'PUT', body: 'copied', headers: { authorization: `AWS4-HMAC-SHA256 Credential=${bucket.accessKeyId}/x` } })
          kept.copies.base = { id: copyId, state: 'made', chain, from: file, to: file, point: `nexgile-${copyId}`, at: new Date(w.clock.now).toISOString(), bytes: 5_000_000, rows: 1_200 }
          return new Response(null, { status: 202 })
        }
        const [, sinceId] = /^\/\.nexgile\/since\/([\w-]+)$/.exec(pathname) ?? []
        if (sinceId) {
          if (!spec?.isPaused) return new Response(null, { status: 409 })
          kept.since.push({ id: sinceId, after: searchParams.get('after')! })
          return Response.json({ count: kept.doneSince })
        }
        const [, exportId] = /^\/\.nexgile\/exports\/([\w-]+)$/.exec(pathname) ?? []
        if (exportId && request.method === 'POST') {
          const bytes = new TextEncoder().encode(`everything of ${id}`)
          exports.set(exportId, bytes)
          if (spec?.bucket) await fetch(`${spec.bucket.endpoint}/${spec.bucket.name}/exports/${exportId}.tar`, { method: 'PUT', body: bytes, headers: { authorization: `AWS4-HMAC-SHA256 Credential=${spec.bucket.accessKeyId}/x` } })
          exported = { id: exportId, state: 'made', bytes: bytes.length, files: 3, sha256: 'ab'.repeat(32) }
          return new Response(null, { status: 202 })
        }
        if (exportId) return exports.has(exportId) ? new Response(exports.get(exportId) as Uint8Array<ArrayBuffer>) : new Response(null, { status: 404 })
        came.push({ machine: name, method: request.method, path: pathname + search, headers: Object.fromEntries(request.headers), body: await request.text() })
        if (pathname === '/events') return new Response(new ReadableStream({ start: (out) => out.enqueue(new TextEncoder().encode('data: first\n\n')) }), { headers: { 'content-type': 'text/event-stream' } })
        if (pathname.endsWith('/sign-in/callback')) {
          kept.administratorAt ??= new Date(w.clock.now).toISOString()
          return new Response(null, { status: 303, headers: { location: '/areas' } })
        }
        // as the Runtime sends people to the sign-in service of the customer
        if (pathname === '/sign-in') {
          const back = kept.told.at(-1)?.signInBack ?? `${kept.told.at(-1)?.address}/sign-in/callback`
          return new Response(null, { status: 302, headers: { location: `https://login.customer.test/authorize?client_id=c1&redirect_uri=${encodeURIComponent(back)}&state=s-1%2Fä&nonce=n1` } })
        }
        return new Response(`a page of ${name}`, { headers: [['content-type', 'text/html'], ['set-cookie', 'session=s1; Path=/; HttpOnly; Domain=eu.hosted.localhost']] })
      },
    })
  }
  const host = new MockRunnerHost({ startDelayMs: 1, program, ...options.host })
  const provider = new Reached({
    host, env: 'test', runnerPlatformUrl: 'http://127.0.0.1:8081', imageRepository: REPOSITORY, encryptionKeyId: 'made-up-data-key', runtimeClass: 'nexgile-runner', security: podSecurityFromProfile(profile), runnerDomain: 'hosted.test.internal',
    tls: { issue: async ({ dnsName }) => ({ certPem: `certificate for ${dnsName}`, keyPem: `key ${crypto.randomUUID()}`, caPem: 'authority' }) }, callTimeoutMs: 200, deleteConfirmMs: 1_000, pollMs: 5, logger: w.deps.logger,
  })
  const now = () => w.clock.now
  // both regions have the same place here: the service asks each one for its machines
  const machines = machinesOf(provider, IMAGE)
  const nobody = { ...machines, list: async () => [] }
  const places = new Map<string, HostedPlace>([...reachOf(config, now)].map(([code, reach], i) => [code, { ...reach, machines: i === 0 ? machines : nobody }]))
  const askSignIn: AskSignIn = async (issuer) => (signIn.answers ? { hosts: [new URL(issuer).host, 'keys.acme.test'], scopes: ['openid', 'groups'] } : null)
  const env: HostedEnv = { ...hostedEnv(w.deps, config, places), askSignIn }
  const front = hostedFront(w.deps)!

  const stateOf = async (id: string) => (await w.t.admin`select state, next_at as next, held_until as held, told, generation, connected_at, size, machine_size from studio_hosted where id = ${id}`)[0] as { state: string; next: Date | null; held: Date | null; told: number; generation: number; connected_at: Date | null; size: string; machine_size: string | null }
  /** People came by in the meantime. */
  const stillSignedIn = async (ms: number) => {
    await w.t.admin`update user_sessions set last_seen_at = last_seen_at + t.passed, idle_expires_at = idle_expires_at + t.passed, absolute_expires_at = absolute_expires_at + t.passed, authenticated_at = authenticated_at + t.passed from (select make_interval(secs => ${ms / 1000}) as passed) t`
  }
  const leads: HostedWorld['leads'] = new Map()
  const world: HostedWorld = {
    w, c, config, host, s3, second, brings, versions, copyFails, env, wrong, came, volumes, signIn, leads, ownNames: front.ownNames, domains: domainsEnv(w.deps, config, async (name) => leads.get(name) ?? (leads.has(name) ? null : [])),
    another: (more = {}) => ({ ...env, ...more }),
    call: (method, rest, body, who = c.members.A.owner, org = c.orgA.id) => w.call(who, method, `/api/v1/orgs/${org}/studio/hosted${rest}`, body),
    async ok(method, rest, body, who, org) {
      const { status, body: said, text } = await world.call(method, rest, body, who, org)
      if (status >= 300) throw new Error(`${method} ${rest} answered ${status} ${text}`)
      return StudioHostedLook.parse(said)
    },
    copies: (who) => world.change('GET', '/copies', undefined, who),
    async change(method, rest, body, who) {
      const { status, body: said, text } = await world.call(method, rest, body, who)
      if (status >= 300) throw new Error(`${method} ${rest} answered ${status} ${text}`)
      return StudioHostedCopies.parse(said)
    },
    look: (who, org) => world.ok('GET', '', undefined, who, org),
    order: (more = {}, who, org) => world.ok('POST', '', { ...ORDER, ...more }, who, org),
    async setSignIn(who, org) {
      const { hosted } = await world.look(who, org)
      return world.ok('PUT', '/sign-in', { was: hosted!.edits, issuer: ISSUER, clientId: 'agents', clientSecret: 'a-made-up-secret' }, who, org)
    },
    async run(id, state, by = env, isDone = () => false) {
      const began = w.clock.now
      for (let turn = 0; turn < 3_000; turn++) {
        const now = await stateOf(id)
        if (now.state === state || (await isDone())) return stillSignedIn(w.clock.now - began)
        // the time until the next look, or until the program that was stopped is given up
        const next = Math.max(now.next?.getTime() ?? 0, now.held && now.held.getTime() > w.clock.now ? now.held.getTime() + 1 : 0)
        if (next > w.clock.now) w.clock.now = next
        await workOnHosted(by, id, 0)
        await Bun.sleep(2)
      }
      throw new Error(`the Runtime is ${JSON.stringify(await stateOf(id))}, and not ${state}`)
    },
    settle: (id, by = env) =>
      world.run(id, '', by, async () => {
        const now = await stateOf(id)
        return now.state === 'ready' && now.told === now.generation && now.connected_at !== null && now.machine_size === now.size
      }),
    async later(ms) {
      w.clock.now += ms
      await stillSignedIn(ms)
    },
    async ready(more, who, org) {
      const { hosted } = await world.order(more, who, org)
      await world.setSignIn(who, org)
      await world.run(hosted!.id, 'ready')
      await world.settle(hosted!.id)
      return hosted!.id
    },
    async clear() {
      host.close()
      await w.t.admin`delete from studio_runtimes where id in (select runtime_id from studio_hosted)`
      await w.t.admin`delete from studio_hosted`
      for (const all of [host.sandboxes, host.volumes, host.secrets, host.snapshots, volumes, s3.buckets, s3.users, second.buckets, second.users, second.written, versions]) all.clear()
      for (const all of [wrong, came, host.requests, s3.fail, s3.asked, second.fail, second.asked, brings, copyFails]) all.length = 0
      signIn.answers = true
      leads.clear()
      // whatever the clock did
      const [at, end] = [new Date(w.clock.now), new Date(w.clock.now + 86_400_000)]
      await w.t.admin`update user_sessions set last_seen_at = ${at}, authenticated_at = ${at}, idle_expires_at = ${end}, absolute_expires_at = ${end}`
    },
    left: () => [host.sandboxes, host.volumes, host.secrets, host.snapshots, s3.buckets, s3.users, second.buckets, second.users].flatMap((all) => [...all.keys()]),
    front(address, { ip = '10.8.0.1', isOwnTls = false, ...init } = {}) {
      const headers = new Headers(init.headers)
      headers.set('host', new URL(address).host)
      // as a listener gets it
      if (typeof init.body === 'string') headers.set('content-length', String(Buffer.byteLength(init.body)))
      return front.answer(new Request(address, { redirect: 'manual', ...init, headers }), { requestId: 'test', clientIp: ip, isOwnTls, allowSilence: () => {} } satisfies DoorMeta & { isOwnTls: boolean })
    },
    async close() {
      await front.ownNames?.stop(true)
      host.close()
      s3.stop()
      second.stop()
      await w.close()
    },
  }
  return world
}
