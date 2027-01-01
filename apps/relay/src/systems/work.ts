/**
 * MCH-12 (#2337): the connections of programs in a workspace to the systems of the relay's file. For each one Nexgile gives an order with
 * the relay's word for the system and the name that the program called it by, never an address. The relay opens a line of its own to
 * Nexgile for it (`packages/tunnel/src/index.ts`), then the way to the system, and passes on what goes through.
 *
 * What went through is in the relay's log, one line for each connection when it is over and one an hour while it lasts: who, which
 * system, how many requests and bytes, and when. Never what they said.
 */
import type { Duplex } from 'node:stream'
import { RELAY_LIMITS, type RelayOrder, type RelaySystem, type RelaySystemsBody } from '@nexgile/platform-client/schemas/relay'
import { tunnelWordOf, TunnelStream } from '@nexgile/tunnel'
import { secretOf } from '../config.ts'
import type { Identity } from '../identity.ts'
import { errorWords, type Log } from '../log.ts'
import type { Server } from '../server.ts'
import { VERSION } from '../version.ts'
import type { Authority } from './authority.ts'
import { checkSystem } from './check.ts'
import { isLimited, isWebKind, readsOnly, type System } from './config.ts'
import { connectTo, failureOf, SystemFailed, securedOver, type ConnectDeps, type SystemProblem } from './connect.ts'
import { HttpPassage, pipeBoth } from './http.ts'
import { PacedStream, Pace } from './pace.ts'
import { servePostgres } from './postgres.ts'
import { SecuredStream } from './secured.ts'
import { signInOf } from './sign-in.ts'

export type TunnelOrder = Extract<RelayOrder, { do: 'tunnel' }>

/** Nexgile gives a line to one of its processes, and the other end can be at another one. */
const LINE_TRIES = 3
const LINE_MS = 15_000
const RECORD_MS = 60 * 60_000
/** Systems that are looked at beside each other. */
const CHECKS_AT_ONCE = 10

export interface SystemWorkDeps {
  server: Server
  systems: readonly System[]
  /** Null: the file has no `https` system and none that the relay signs in to. */
  authority: Authority | null
  connect: ConnectDeps
  log: Log
}

export class SystemWork {
  private readonly byRef: ReadonlyMap<string, System>
  private readonly problems = new Map<string, SystemProblem | null>()
  private readonly open = new Map<string, { system: string; end(): void }>()
  private readonly paces = new Map<string, Pace>()
  private told = ''

  constructor(private readonly deps: SystemWorkDeps) {
    this.byRef = new Map(deps.systems.map((s) => [s.ref, s]))
    for (const { ref, bytesPerSecond } of deps.systems) if (bytesPerSecond) this.paces.set(ref, new Pace(bytesPerSecond))
  }

  get hasSystems(): boolean {
    return this.deps.systems.length > 0
  }
  get free(): number {
    return this.hasSystems ? RELAY_LIMITS.tunnelsAtOnce - this.open.size : 0
  }

  // ── what is told of them ───────────────────────────────────────────────────

  tell(): RelaySystemsBody {
    return {
      version: VERSION,
      systems: this.deps.systems.map((system): RelaySystem => ({
        ref: system.ref,
        kind: system.kind,
        name: system.name,
        address: system.address,
        hosts: system.hosts,
        port: system.port,
        reads: readsOnly(system),
        limited: isLimited(system),
        signsIn: system.signIn !== null,
        problem: this.problems.get(system.ref) ?? null,
      })),
      authority: this.deps.authority?.certificate ?? null,
    }
  }

  /** Looks at each one, and says it when something is new, or `again`. A file without a system says so once, so that those of before are gone. */
  async check(me: Identity, signal: AbortSignal, again = false): Promise<void> {
    const { systems, log, connect } = this.deps
    const left = [...systems]
    await Promise.all(
      Array.from({ length: CHECKS_AT_ONCE }, async () => {
        for (let system = left.shift(); system && !signal.aborted; system = left.shift()) {
          const problem = await checkSystem(system, connect)
          const before = this.problems.get(system.ref)
          if (before !== problem) log[problem ? 'warn' : 'info']('system.checked', { system: system.ref, problem })
          this.problems.set(system.ref, problem)
        }
      }),
    )
    if (signal.aborted) return
    const body = this.tell()
    const text = `${me.relayId} ${JSON.stringify(body)}`
    if (text === this.told && !again) return
    await this.deps.server.systems(me, body)
    this.told = text
  }

  // ── the connections ────────────────────────────────────────────────────────

  /** One connection, until it is over. */
  async work(me: Identity, order: TunnelOrder, stopping: AbortSignal): Promise<void> {
    const system = this.byRef.get(order.source)
    const line = await this.line(me, order.id, stopping)
    if (!line) return
    // the relay was told to end while the line was made
    if (stopping.aborted) return void line.destroy()
    const refuse = (code: string, note: string) => {
      this.deps.log.warn('system.refused', { system: order.source, reason: code, ...order.by })
      line.say({ t: 'failed', code, note })
      line.destroy()
    }
    if (!system) return refuse('system_not_listed', `The relay does not offer ${order.host} any more.`)
    if (!system.hosts.includes(order.host)) return refuse('system_not_listed', `The relay does not offer ${order.host}.`)
    if ([...this.open.values()].filter((o) => o.system === system.ref).length >= system.connections) return refuse('system_busy', `Too many connections to ${order.host} are open at the same time. The relay's file allows ${system.connections}.`)
    const began = Date.now()
    let requests = 0
    let recorded = { requests: 0, bytesUp: 0, bytesDown: 0 }
    let failed: string | null = null
    const counted = new PacedStream(line, this.paces.get(system.ref) ?? null)
    const record = (event: 'system.used' | 'system.in_use') => {
      const { bytesUp, bytesDown } = counted
      const now = { requests, bytesUp, bytesDown }
      this.deps.log.info(event, { system: system.ref, ...order.by, requests: now.requests - recorded.requests, bytesUp: bytesUp - recorded.bytesUp, bytesDown: bytesDown - recorded.bytesDown, seconds: Math.round((Date.now() - began) / 1000), failed })
      recorded = now
    }
    const recording = setInterval(() => record('system.in_use'), RECORD_MS)
    const end = () => counted.destroy()
    this.open.set(order.id, { system: system.ref, end })
    stopping.addEventListener('abort', end, { once: true })
    try {
      await this.serve(system, order, line, counted, () => line.say({ t: 'count', requests: ++requests }))
    } catch (err) {
      const failure = failureOf(err, order.host)
      failed = failure.problem
      line.say({ t: 'failed', code: failure.problem, note: failure.message })
    } finally {
      clearInterval(recording)
      stopping.removeEventListener('abort', end)
      counted.destroy()
      this.open.delete(order.id)
      record('system.used')
    }
  }

  private async serve(system: System, order: TunnelOrder, line: TunnelStream, program: Duplex, onRequest: () => void): Promise<void> {
    const { connect, authority } = this.deps
    const title = order.host
    const leaf = () => authority?.leafFor(order.host) ?? null
    if (system.kind === 'postgres' && system.signIn && 'user' in system.signIn) {
      const { user, password } = system.signIn
      line.say({ t: 'ready' })
      return servePostgres(program, {
        title,
        leaf,
        connect: () => connectTo(system, connect, title),
        secure: (socket) => securedOver(socket, system.host, title, { ...connect, isVerified: system.encryption === 'verified' }),
        encryption: system.encryption,
        user,
        password: () => secretOf(password),
      })
    }
    // the program hears at once when there is no way to the system; the first request, or the program's own first bytes, go over this one
    const first = await connectTo(system, connect, title)
    if (!isWebKind(system.kind)) {
      line.say({ t: 'ready' })
      return pipeBoth(program, first)
    }
    let ready: Duplex | null = first
    let stream = program
    if (system.kind === 'https') {
      const made = leaf()
      if (!made) throw new SystemFailed('wrong_answer', `The relay has no certificate for ${order.host}.`)
      stream = new SecuredStream(program, made, ['http/1.1'])
      stream.on('error', () => undefined)
    }
    line.say({ t: 'ready' })
    try {
      await new HttpPassage({
        system: { name: order.host, kind: system.kind as 'https' | 'http', host: system.host, port: system.port, hosts: system.hosts, rules: system.rules },
        connect: async () => {
          const taken = ready && !ready.destroyed ? ready : null
          ready = null
          return taken ?? connectTo(system, connect, title)
        },
        signIn: () => signInOf(system),
        onRequest,
      }).serve(stream)
      // what was written last is on its way
      if (!stream.writableFinished && !stream.destroyed) await new Promise<void>((resolve) => stream.once('finish', resolve).once('close', resolve))
    } finally {
      ;(ready as Duplex | null)?.destroy()
    }
  }

  /** The line to Nexgile for this order; null: nobody waits for it any more. */
  private async line(me: Identity, orderId: string, stopping: AbortSignal): Promise<TunnelStream | null> {
    for (let tries = 1; tries <= LINE_TRIES && !stopping.aborted; tries++) {
      const found = await this.lineOnce(me, orderId, tries === LINE_TRIES)
      if (found !== 'elsewhere') return found
    }
    return null
  }

  private lineOnce(me: Identity, orderId: string, isLast: boolean): Promise<TunnelStream | 'elsewhere' | null> {
    return new Promise((resolve) => {
      let socket: WebSocket
      try {
        socket = this.deps.server.tunnel(me, orderId)
      } catch (err) {
        this.deps.log.warn('system.no_line', { order: orderId, ...errorWords(err) })
        return resolve(null)
      }
      socket.binaryType = 'nodebuffer' as never
      const timer = setTimeout(() => socket.close(), LINE_MS)
      const stream = new TunnelStream({
        send: (message) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(message as never)
        },
        close: () => socket.close(1000),
      })
      let isKnown = false
      socket.onmessage = ({ data }: MessageEvent<string | Buffer>) => {
        if (!isKnown) {
          // the first word says whether the other end is there
          isKnown = true
          clearTimeout(timer)
          const word = typeof data === 'string' ? tunnelWordOf(data) : null
          if (word?.t === 'elsewhere') {
            stream.destroy()
            return resolve('elsewhere')
          }
          resolve(stream)
        }
        stream.heard(data)
      }
      socket.onopen = () => stream.say({ t: 'beat' })
      socket.onerror = () => undefined
      socket.onclose = () => {
        clearTimeout(timer)
        stream.lost()
        if (!isKnown) this.deps.log.warn('system.no_line', { order: orderId, isLast })
        resolve(null)
      }
    })
  }
}
