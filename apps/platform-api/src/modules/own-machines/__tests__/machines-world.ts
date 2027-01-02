/**
 * What the database tests of MCH-9 share: two organisations, one or two copies of platform-api with real listeners behind one address that can be cut
 * (./network.ts), and programs on machines: the connection of `nexgile-machine` itself (`apps/own-machine/src/line.ts`), with made-up work behind it.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'
import { newKey, type Identity } from '../../../../../own-machine/src/identity.ts'
import { Line, type Asked, type LineTiming } from '../../../../../own-machine/src/line.ts'
import { Doors, SOCKET, through } from '../../../../../own-machine/src/doors.ts'
import { pairWith, Refused } from '../../../../../own-machine/src/way.ts'
import { Work } from '../../../../../own-machine/src/work.ts'
import { ORG_ROLES } from '@nexgile/platform-client'
import type { CreatedMachineKey, Machine, MachineDetails, MachineList, MachineSelf } from '@nexgile/platform-client'
import { twoOrgs, orgsWorld, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { dbAuthorizer } from '../../../authz/authorize.ts'
import type { PlatformConfig } from '../../../config.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { createHttpMetrics } from '../../../observability/metrics.ts'
import { createGateway } from '../../gateway/index.ts'
import { createRunnerServices, type RunnerServices } from '../../runners/index.ts'
import { runnerLabels, volumeSpec, type RunnerProvider } from '../../runners/provider.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { OBJECT_CLASSES } from '../../storage/classes.ts'
import { deploymentDefaults } from '../../usage/index.ts'
import { createUsageMetrics } from '../../usage/metrics.ts'
import { createQuotaService } from '../../usage/quotas.ts'
import { planRunnerQuota } from '../../usage/runner-quota.ts'
import { newestFirst, SnapshotError, type SnapshotRef, type VolumeSnapshots } from '../../runners/volume-snapshots.ts'
import { runnerTunnelRoute } from '../../../relay/systems/sockets.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import type { DoorsDeps } from '../doors.ts'
import type { Patience } from '../runners.ts'
import { OWN_MACHINES_FLAG, OwnMachineServices } from '../index.ts'
import { CallAnswer, HealthAnswer, MachineCall, MachineReport, readAs, type MachineSpec, type Welcome } from '../wire/messages.ts'
import type { MuxStream } from '../wire/mux.ts'
import { TestNetwork } from './network.ts'

export const SELF: MachineSelf = {
  system: 'linux',
  systemVersion: 'Debian GNU/Linux 13',
  facts: { architecture: 'x64', processors: 16, memoryMiB: 65_536, diskGiB: 900, graphicsCards: [] },
  labels: ['build', 'hall-2'],
  isolation: 'container',
  version: '1.0.0',
  protocol: 1,
}
export const IMAGE = 'registry.test/nexgile/cloud-runner:1.0.0'

/** Rounds in tenths of a second instead of seconds. */
export const FAST: NonNullable<DoorsDeps['timing']> = { pingMs: 100, silentMs: 600, holdMs: 150, copyMs: 400, handshakeMs: 1_500, reportGapMs: 50 }
export const FAST_LINE: Partial<LineTiming> = { connectMs: 1_000, handshakeMs: 1_500, pingMs: 100, silentMs: 600, reportMs: 200, againMs: 100, refusedMs: 500, leaveMs: 500 }

export interface Copy {
  app: WorldApp
  machines: OwnMachineServices
  runners: RunnerServices
  servers: RunningServers
  log: ReturnType<typeof createCapturingLogger>
  stop(): void
}

export interface MachinesWorld {
  w: OrgsWorld
  ctx: TwoOrgContext
  network: TestNetwork
  copies: Copy[]
  /** The switch of the machines, or another one. */
  flip(enabled: boolean, flag?: string): Promise<void>
  /** Another copy of platform-api on the same database and clock, not yet behind the address. */
  copy(options?: { config?: Partial<PlatformConfig>; deps?: Partial<AppDeps>; timing?: DoorsDeps['timing']; cloud?: null }): Promise<Copy>
  key(who?: Person, body?: unknown, orgId?: string): Promise<CreatedMachineKey>
  program(options?: ProgramOptions): Promise<TestProgram>
  list(who?: Person, orgId?: string): Promise<MachineList>
  /** Days pass. Everybody signs in again: a session does not last that long. */
  later(days: number): Promise<void>
  shown(machineId: string): Promise<Machine>
  details(machineId: string): Promise<MachineDetails>
  close(): Promise<void>
}

export interface ProgramOptions {
  key?: string
  name?: string
  self?: Partial<MachineSelf>
  /** Of another program: a clone of its disk. */
  identity?: Identity
  report?: () => Partial<Omit<MachineReport, 'now' | 'self'>>
  onCall?: (call: MachineCall) => unknown
  onAsked?: (stream: MuxStream, header: Asked) => boolean
  timing?: Partial<LineTiming>
  clockMs?: number
  start?: boolean
  /** Its runners are these: the program's own work (`own-machine/src/work.ts`) on made-up runners. */
  runners?: FakeRunnerProvider
}

/** What a machine with made-up runners keeps of their disks. */
class FakeSnapshots implements VolumeSnapshots {
  readonly kept = new Map<string, { ref: SnapshotRef; files: Map<string, string> }>()
  constructor(private readonly runners: FakeRunnerProvider) {}

  async snapshotVolume(volumeRef: string, reason: SnapshotRef['reason']): Promise<SnapshotRef> {
    const files = this.runners.volumes.get(volumeRef)
    if (!files) throw new SnapshotError('not_found', 'no such volume')
    const ref = { id: `snap-${Bun.randomUUIDv7()}`, volumeRef, takenAt: new Date().toISOString(), region: 'own-machine', reason }
    this.kept.set(ref.id, { ref, files: new Map(files) })
    return ref
  }

  async restoreVolume(snapshot: SnapshotRef, target: { workspaceId: string }): Promise<{ volumeRef: string }> {
    const kept = this.kept.get(snapshot.id)
    if (!kept) throw new SnapshotError('not_found', 'no such snapshot')
    const volumeRef = this.runners.volumeRefOf(target.workspaceId)
    if (this.runners.volumes.has(volumeRef)) throw new SnapshotError('exists', 'the volume exists')
    this.runners.volumes.set(volumeRef, new Map(kept.files))
    return { volumeRef }
  }

  listSnapshots = async (volumeRef: string): Promise<SnapshotRef[]> => [...this.kept.values()].map((k) => k.ref).filter((s) => s.volumeRef === volumeRef).sort(newestFirst)
  deleteSnapshot = async (id: string): Promise<void> => void this.kept.delete(id)
  copySnapshotToRegion = (): never => {
    throw new SnapshotError('invalid', 'not here')
  }
}

/** Thrown by a made-up piece of work: what the machine answers. */
export class Failure extends Error {
  constructor(readonly code: Extract<CallAnswer, { ok: false }>['code'], message: string) {
    super(message)
  }
}

export interface TestProgram {
  line: Line
  identity: Identity
  calls: MachineCall[]
  refusals: string[]
  /** What the platform said each time that it let it in. */
  welcomes: Welcome[]
  logs: Array<Record<string, unknown>>
  self: MachineSelf
  snapshots: Map<string, { ref: SnapshotRef }>
  /** A request that a runner of `workspaceId` makes on this machine. */
  ask(workspaceId: string, method: string, path: string, options?: { headers?: Record<string, string>; body?: unknown }): Promise<{ status: number; body: any }>
  /** The address of the platform for what runs in that workspace: the network gateway of the workspace on this machine, and its door behind it. */
  gatewayOf(workspaceId: string): Promise<string>
  stop(): Promise<void>
}

export interface WorldOptions {
  /** Runners of our cloud beside the machines (default: none, as in a test everywhere else). */
  cloud?: RunnerProvider
  runners?: Partial<PlatformConfig['runners']>
  /** The limits are those of the organisation's plan (`org_plans`), as in the product, and not the settings of the installation. */
  hasPlans?: boolean
  /** How long a machine that says nothing is waited for. */
  patience?: Partial<Patience>
  /** The page of a person reaches its workspace (`pageOf` in ./page-of-a-person.ts). */
  hasPages?: boolean
}

export async function machinesWorld(tag: string, world_: WorldOptions = {}): Promise<MachinesWorld> {
  const w = await orgsWorld()
  const ctx = await twoOrgs(w, tag)
  const network = new TestNetwork()
  const switches = staticFlagSource()
  switches.rows.set(OWN_MACHINES_FLAG, { enabled: true, percent: 100 })
  const flags = new FlagService({ env: 'test', source: switches, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, now: () => w.clock.now })
  await flags.start()
  const copies: Copy[] = []
  const programs: TestProgram[] = []
  const ending: Promise<void>[] = []

  const copy: MachinesWorld['copy'] = async (options = {}) => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const config = { publicUrl: network.url, allowedOrigins: [...w.config.allowedOrigins, network.url], port: 0, internalPort: 0, runners: { ...w.config.runners, ...world_.runners }, ...options.config }
    const metrics = createHttpMetrics()
    const rateLimitStore = new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 })
    const machines = new OwnMachineServices({
      config: { ...w.config, ...config },
      db: w.t.db,
      auditSink: w.deps.auditSink,
      notifier: w.deps.notifier,
      logger: log.logger,
      keys: w.deps.keys,
      rateLimitStore,
      registry: metrics.registry,
      now: () => w.clock.now,
      enabled: (orgId) => flags.isEnabled(OWN_MACHINES_FLAG, { orgId }),
      timing: options.timing ?? FAST,
      ...(world_.patience && { patience: world_.patience }),
    })
    const quotas = () => createQuotaService({ defaults: deploymentDefaults({ ...w.config, ...config }), classes: OBJECT_CLASSES, auditSink: w.deps.auditSink, rateLimitStore, log: log.logger, metrics: createUsageMetrics(metrics.registry), now: () => new Date(w.clock.now) })
    const runners = createRunnerServices({
      config: { ...w.config, ...config },
      db: w.t.db,
      logger: log.logger,
      metrics,
      auditSink: w.deps.auditSink,
      keys: w.deps.keys,
      now: () => w.clock.now,
      provider: options.cloud === null ? null : (world_.cloud ?? null),
      machines: machines.runners,
      flags,
      ...(world_.hasPlans && { quota: planRunnerQuota(quotas()) }),
      inProcess: false,
    })
    const app = w.app({ config, deps: { flags, logger: log.logger, metrics, rateLimitStore, ownMachines: machines, runners, ...(world_.hasPages && { authorizer: dbAuthorizer(w.t.db) }), ...options.deps } })
    const webSockets = new WebSocketRouteRegistry()
    webSockets.register(machines.doors.route)
    const gateway = world_.hasPages ? createGateway(app.deps) : null
    if (gateway) webSockets.register(gateway.route)
    await gateway?.start()
    const internalWebSockets = new WebSocketRouteRegistry()
    internalWebSockets.register(runnerTunnelRoute(app.deps))
    const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets, internalWebSockets })
    const made: Copy = {
      app,
      machines,
      runners,
      servers,
      log,
      stop() {
        network.targets = network.targets.filter((port) => port !== servers.public.port)
        if (gateway) ending.push(gateway.shutdown())
        machines.close()
        servers.forceClose()
        copies.splice(copies.indexOf(made), 1)
      },
    }
    copies.push(made)
    return made
  }

  const admin = () => ctx.members.A.admin
  const ok = <T>(res: { status: number; text: string; body: unknown }, status = 200): T => {
    if (res.status !== status) throw new Error(`answered ${res.status} ${res.text}`)
    return res.body as T
  }

  const world: MachinesWorld = {
    w,
    ctx,
    network,
    copies,
    async flip(enabled, flag = OWN_MACHINES_FLAG) {
      switches.rows.set(flag, { enabled, percent: 100 })
      await flags.refresh()
    },
    copy,
    async key(who = admin(), body = {}, orgId = ctx.orgA.id) {
      const make = () => copies[0]!.app.call(who, 'POST', `/api/v1/orgs/${orgId}/machines/keys`, body)
      let res = await make()
      // thirty an hour: a file of tests makes more
      if (res.status === 429) {
        w.clock.now += (Number(res.body.error.details.retryAfterSeconds) + 1) * 1000
        res = await make()
      }
      return ok(res, 201)
    },
    list: async (who = admin(), orgId = ctx.orgA.id) => ok(await copies[0]!.app.call(who, 'GET', `/api/v1/orgs/${orgId}/machines`)),
    details: async (machineId) => ok(await copies[0]!.app.call(admin(), 'GET', `/api/v1/orgs/${ctx.orgA.id}/machines/${machineId}`)),
    shown: async (machineId) => (await world.details(machineId)).machine,
    async later(days) {
      w.clock.now += days * 86_400_000
      for (const people of [ctx.members.A, ctx.members.B]) for (const role of ORG_ROLES) people[role] = await w.signIn(people[role].email)
    },
    async program(options = {}) {
      const way = { server: network.url, proxy: null, ca: null }
      const self = { ...SELF, ...options.self }
      let { identity } = options
      if (!identity) {
        const key = options.key ?? (await world.key()).key
        const own = newKey()
        const ask = () => pairWith(way, { key, publicKey: own.publicKey, name: options.name ?? 'build-01', machine: self })
        // ten a minute from one address, and the minute before counts in part
        const paired = await ask().catch((err: unknown) => {
          if (!(err instanceof Refused) || err.status !== 429) throw err
          w.clock.now += 121_000
          return ask()
        })
        identity = { machineId: paired.machineId, server: way.server, name: paired.name, organisation: paired.organisation, certificate: { ...paired.certificate, privateKey: own.privateKey }, before: null, next: null }
      }
      const stops: Array<() => void> = []
      const program: TestProgram = { line: null!, identity, calls: [], refusals: [], welcomes: [], logs: [], self, snapshots: new Map(), ask: null!, gatewayOf: null!, stop: () => (stops.splice(0).forEach((stop) => stop()), program.line.stop()) }
      const say = (level: string) => (event: string, fields: Record<string, unknown> = {}) => void program.logs.push({ level, event, ...fields })
      const log = { info: say('info'), warn: say('warn') }
      let work: Work | null = null
      if (options.runners) {
        const snapshots = new FakeSnapshots(options.runners)
        program.snapshots = snapshots.kept
        const specOf = ({ sizeGiB, ...spec }: MachineSpec) => ({ ...spec, volume: { ...volumeSpec(spec.resourceClass), sizeGiB }, security: { profile: 'none' as const }, labels: runnerLabels(spec) })
        work = new Work({ runners: options.runners, snapshots, specOf, mayUse: (image) => image === IMAGE, ca: null }, log)
      }
      program.ask = async (workspaceId, method, path, { headers = {}, body } = {}) => {
        const request = new Request(`http://platform.machine.internal:4101${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
        const res = await through({ begin: (header) => program.line.begin(header), log }, workspaceId, request)
        const text = await res.text()
        return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text }
      }
      program.gatewayOf = async (workspaceId) => {
        const folder = mkdtempSync('/tmp/nxm-doors-')
        const doors = new Doors(folder, { begin: (header) => program.line.begin(header), log })
        const path = join(doors.open(workspaceId), SOCKET)
        const gateway = createServer((socket) => {
          const to = connect(path)
          for (const one of [socket, to]) one.on('error', () => {})
          socket.pipe(to).pipe(socket)
        })
        await new Promise<void>((done) => gateway.listen(0, '127.0.0.1', done))
        stops.push(() => (gateway.close(), doors.stop(), rmSync(folder, { recursive: true, force: true })))
        return `http://127.0.0.1:${(gateway.address() as { port: number }).port}`
      }
      program.line = new Line({
        way,
        identity,
        keep: (next) => void (program.identity = structuredClone(next)),
        self: () => program.self,
        report: async () => ({
          load: { processors: 12, memory: 30, disk: 41, diskFreeGiB: 500 },
          image: IMAGE,
          update: { state: 'off', version: null, at: null, problem: null },
          ...options.report?.(),
        }),
        onAsked(stream, header) {
          if (options.onAsked?.(stream, header)) return
          if (work) return work.asked(stream, header)
          if (header.k !== 'call') return stream.close(4404, 'not in this test')
          stream.handle({
            async onMessage(message) {
              const call = readAs(MachineCall, message)
              if (!call) return stream.close(1002, 'no work')
              program.calls.push(call)
              let answer: CallAnswer
              try {
                answer = { ok: true, result: (await options.onCall?.(call)) ?? null }
              } catch (err) {
                answer = { ok: false, code: err instanceof Failure ? err.code : 'failed', message: String((err as Error).message) }
              }
              stream.send(JSON.stringify(answer))
              stream.end()
            },
          })
        },
        onConnected: (welcome) => void program.welcomes.push(welcome),
        onRefused: (code) => void program.refusals.push(code),
        log,
        now: () => w.clock.now + (options.clockMs ?? 0),
        timing: { ...FAST_LINE, ...options.timing },
      })
      programs.push(program)
      if (options.start !== false) {
        program.line.start()
        if (!(await program.line.connected(5_000))) throw new Error(`the program is not connected: ${program.refusals.join(', ')} ${JSON.stringify(program.logs)}`)
      }
      return program
    },
    async close() {
      for (const program of programs) await program.stop()
      for (const one of [...copies]) one.stop()
      await Promise.all(ending)
      network.close()
      flags.stop()
      await w.close()
    },
  }
  const first = await copy()
  network.targets = [first.servers.public.port!]
  return world
}

/** Until `look` answers something, or a time is over. `everyMs`: longer for what is asked of the API, which counts the requests of a person. */
export async function until<T>(look: () => T | Promise<T>, withinMs = 5_000, what = 'it', everyMs = 20): Promise<NonNullable<T>> {
  const end = performance.now() + withinMs
  for (;;) {
    const found = await look()
    if (found) return found as NonNullable<T>
    if (performance.now() > end) throw new Error(`${what} did not happen within ${withinMs} ms`)
    await Bun.sleep(everyMs)
  }
}

export const healthAnswer = (status: number | null, body = '{}'): string => JSON.stringify({ status, body } satisfies HealthAnswer)
