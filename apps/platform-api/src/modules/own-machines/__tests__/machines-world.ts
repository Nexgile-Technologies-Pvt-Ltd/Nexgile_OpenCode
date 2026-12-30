/**
 * What the database tests of MCH-9 share: two organisations, one or two copies of platform-api with real listeners behind one address that can be cut
 * (./network.ts), and programs on machines: the connection of `nexgile-machine` itself (`apps/own-machine/src/line.ts`), with made-up work behind it.
 */
import { newKey, type Identity } from '../../../../../own-machine/src/identity.ts'
import { Line, type LineTiming } from '../../../../../own-machine/src/line.ts'
import { pairWith, Refused } from '../../../../../own-machine/src/way.ts'
import { ORG_ROLES } from '@nexgile/platform-client'
import type { CreatedMachineKey, Machine, MachineDetails, MachineList, MachineSelf } from '@nexgile/platform-client'
import { twoOrgs, orgsWorld, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { PlatformConfig } from '../../../config.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { createHttpMetrics } from '../../../observability/metrics.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import type { DoorsDeps } from '../doors.ts'
import { OWN_MACHINES_FLAG, OwnMachineServices } from '../index.ts'
import { CallAnswer, HealthAnswer, MachineCall, MachineReport, readAs, type StreamOpen } from '../wire/messages.ts'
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
export const FAST: NonNullable<DoorsDeps['timing']> = { pingMs: 100, silentMs: 600, holdMs: 150, copyMs: 400, handshakeMs: 1_500 }
export const FAST_LINE: Partial<LineTiming> = { connectMs: 1_000, handshakeMs: 1_500, pingMs: 100, silentMs: 600, reportMs: 200, againMs: 100, refusedMs: 500, leaveMs: 500 }

export interface Copy {
  app: WorldApp
  machines: OwnMachineServices
  servers: RunningServers
  log: ReturnType<typeof createCapturingLogger>
  stop(): void
}

export interface MachinesWorld {
  w: OrgsWorld
  ctx: TwoOrgContext
  network: TestNetwork
  copies: Copy[]
  flip(enabled: boolean): Promise<void>
  /** Another copy of platform-api on the same database and clock, not yet behind the address. */
  copy(options?: { config?: Partial<PlatformConfig>; deps?: Partial<AppDeps>; timing?: DoorsDeps['timing'] }): Promise<Copy>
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
  onAsked?: (stream: MuxStream, header: Extract<StreamOpen, { k: 'call' | 'ws' | 'health' }>) => boolean
  timing?: Partial<LineTiming>
  clockMs?: number
  start?: boolean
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
  logs: Array<Record<string, unknown>>
  self: MachineSelf
  stop(): Promise<void>
}

export async function machinesWorld(tag: string): Promise<MachinesWorld> {
  const w = await orgsWorld()
  const ctx = await twoOrgs(w, tag)
  const network = new TestNetwork()
  const switches = staticFlagSource()
  switches.rows.set(OWN_MACHINES_FLAG, { enabled: true, percent: 100 })
  const flags = new FlagService({ env: 'test', source: switches, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, now: () => w.clock.now })
  await flags.start()
  const copies: Copy[] = []
  const programs: TestProgram[] = []

  const copy: MachinesWorld['copy'] = async (options = {}) => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const config = { publicUrl: network.url, port: 0, internalPort: 0, ...options.config }
    const metrics = createHttpMetrics()
    const rateLimitStore = new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 })
    const machines = new OwnMachineServices({
      config: { ...w.config, ...config },
      db: w.t.db,
      auditSink: w.deps.auditSink,
      logger: log.logger,
      keys: w.deps.keys,
      rateLimitStore,
      registry: metrics.registry,
      now: () => w.clock.now,
      enabled: (orgId) => flags.isEnabled(OWN_MACHINES_FLAG, { orgId }),
      timing: options.timing ?? FAST,
    })
    const app = w.app({ config, deps: { flags, logger: log.logger, metrics, rateLimitStore, ownMachines: machines, ...options.deps } })
    const webSockets = new WebSocketRouteRegistry()
    webSockets.register(machines.doors.route)
    const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
    const made: Copy = {
      app,
      machines,
      servers,
      log,
      stop() {
        network.targets = network.targets.filter((port) => port !== servers.public.port)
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
    async flip(enabled) {
      switches.rows.set(OWN_MACHINES_FLAG, { enabled, percent: 100 })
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
        // ten a minute from one address
        const paired = await ask().catch((err: unknown) => {
          if (!(err instanceof Refused) || err.status !== 429) throw err
          w.clock.now += 61_000
          return ask()
        })
        identity = { machineId: paired.machineId, server: way.server, name: paired.name, organisation: paired.organisation, certificate: { ...paired.certificate, privateKey: own.privateKey }, before: null, next: null }
      }
      const program: TestProgram = { line: null!, identity, calls: [], refusals: [], logs: [], self, stop: () => program.line.stop() }
      const say = (level: string) => (event: string, fields: Record<string, unknown> = {}) => void program.logs.push({ level, event, ...fields })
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
        onRefused: (code) => void program.refusals.push(code),
        log: { info: say('info'), warn: say('warn') },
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
      network.close()
      flags.stop()
      await w.close()
    },
  }
  const first = await copy()
  network.targets = [first.servers.public.port!]
  return world
}

/** Until `look` answers something, or a time is over. */
export async function until<T>(look: () => T | Promise<T>, withinMs = 5_000, what = 'it'): Promise<NonNullable<T>> {
  const end = performance.now() + withinMs
  for (;;) {
    const found = await look()
    if (found) return found as NonNullable<T>
    if (performance.now() > end) throw new Error(`${what} did not happen within ${withinMs} ms`)
    await Bun.sleep(20)
  }
}

export const healthAnswer = (status: number | null, body = '{}'): string => JSON.stringify({ status, body } satisfies HealthAnswer)
