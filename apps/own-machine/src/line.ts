/**
 * MCH-9 (#2334): the one connection of this machine to Nexgile. The program opens it and keeps it open; nothing on this machine or in the company's network
 * has to be reached from outside. What is said over it stands in `apps/platform-api/src/modules/own-machines/wire`.
 *
 * - It comes back by itself: when it breaks, when the network was away, when the machine slept. Tries are a second or two apart with some chance in it, and each
 *   has a few seconds, so that a machine is there again within ten seconds of the network.
 * - A copy of the platform that stops says so (`moving`): another connection is opened first, and then this one is left.
 * - What the platform refuses (the machine was removed, the certificate ended, a second program has the same one) is tried again every five minutes: somebody
 *   may put it right without coming to this machine.
 */
import { hostname } from 'node:os'
import type { MachineSelf } from '@nexgile/platform-client/schemas/own-machines'
import { HANDSHAKE_MS, Hello, LINE_PATH, MachineReport, PING_MS, readAs, Refused, type Refusal, RenewAnswer, REPORT_MS, ReportAnswer, signedText, SILENT_MS, StreamOpen, Welcome } from '../../platform-api/src/modules/own-machines/wire/messages.ts'
import { CLOSED, Mux, type Header, type MuxStream } from '../../platform-api/src/modules/own-machines/wire/mux.ts'
import { wireOf } from '../../platform-api/src/modules/own-machines/wire/sockets.ts'
import { newKey, publicKeyFor, signedWith, type Identity } from './identity.ts'
import { errorWords, type Log } from './log.ts'
import { lineSocket, type Way } from './way.ts'

/** What the platform asks: work, a WebSocket of a runner, or its health. */
export type Asked = Extract<StreamOpen, { k: 'call' | 'ws' | 'preview' | 'health' }>

export interface LineOptions {
  way: Way
  /** Who this machine is. The line renews the certificate, and says when it has another one. */
  identity: Identity
  keep(identity: Identity): void
  self(): MachineSelf
  report(): Promise<Omit<MachineReport, 'now' | 'self'>>
  onAsked(stream: MuxStream, header: Asked): void
  /** After each time that the machine was let in. */
  onConnected?(welcome: Welcome): void
  onRefused?(code: Refusal): void
  onReport?(answer: ReportAnswer): void
  log: Log
  now?(): number
  timing?: Partial<LineTiming>
}

export interface LineTiming {
  connectMs: number
  handshakeMs: number
  pingMs: number
  silentMs: number
  reportMs: number
  /** Between two tries, and as much again by chance. */
  againMs: number
  refusedMs: number
  /** How long an older connection is kept for what still runs through it. */
  leaveMs: number
}

export const TIMING: LineTiming = { connectMs: 4_000, handshakeMs: HANDSHAKE_MS, pingMs: PING_MS, silentMs: SILENT_MS, reportMs: REPORT_MS, againMs: 1_000, refusedMs: 5 * 60_000, leaveMs: 30_000 }

/** These end by themselves in a moment, or with a new start of the program. */
const SOON: ReadonlySet<Refusal> = new Set(['busy'])
/** Another certificate of this machine may be the right one. */
const OF_CERTIFICATE: ReadonlySet<Refusal> = new Set(['certificate_unknown', 'certificate_ended'])

/** As the platform asks for it (`RENEW_DAYS`). */
const RENEW_BEFORE_MS = 10 * 86_400_000

interface Held {
  /** What it was opened with. */
  certificateId: string
  mux: Mux
  socket: WebSocket
  welcome: Welcome
  timers: Array<ReturnType<typeof setInterval>>
}

type Tried = { held: Held } | { refused: Refusal } | { failed: string }

export class Line {
  /** Made anew at each start: two programs with one certificate are told apart by it. */
  readonly run = crypto.randomUUID()
  private held: Held | null = null
  private isStopped = false
  private readonly wakers = new Set<() => void>()
  private readonly timing: LineTiming
  private isMoving = false
  private isRenewing = false
  /** What the platform said last; null while it let the machine in. */
  refusal: Refusal | null = null
  /** How far this clock is from the platform's, in milliseconds. */
  clockMs: number | null = null

  constructor(private readonly o: LineOptions) {
    this.timing = { ...TIMING, ...o.timing }
  }

  get isConnected(): boolean {
    return this.held !== null && !this.held.mux.down
  }

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }

  /** Begins, and goes on until `stop`. */
  start(): void {
    void this.keepOn()
  }

  /** A stream to the platform; null while there is no connection. */
  begin(header: StreamOpen): MuxStream | null {
    return this.isConnected ? this.held!.mux.begin(header) : null
  }

  /** Resolves when the machine is connected. */
  async connected(withinMs: number): Promise<boolean> {
    const until = performance.now() + withinMs
    while (!this.isConnected && !this.isStopped && performance.now() < until) await this.pause(Math.min(50, until - performance.now()))
    return this.isConnected
  }

  async stop(): Promise<void> {
    this.isStopped = true
    for (const wake of this.wakers) wake()
    const { held } = this
    this.held = null
    if (held) this.leave(held, 1000, 'the program stops')
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.wakers.delete(done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.wakers.add(done)
    })
  }

  private async keepOn(): Promise<void> {
    let tries = 0
    while (!this.isStopped) {
      if (this.isConnected) {
        await this.pause(60_000)
        continue
      }
      const tried = await this.connect()
      if ('held' in tried) {
        tries = 0
        this.take(tried.held)
        continue
      }
      if ('refused' in tried) {
        const { refused } = tried
        if (OF_CERTIFICATE.has(refused) && this.otherCertificate()) continue
        if (this.refusal !== refused) this.o.log.warn('machine.refused', { reason: refused })
        this.refusal = refused
        if (!SOON.has(refused)) this.o.onRefused?.(refused)
        await this.pause((SOON.has(refused) ? 5 * this.timing.againMs : this.timing.refusedMs) * (0.8 + Math.random() * 0.4))
        continue
      }
      // the first is said, and then one in fifty: a network that is away for a night does not fill the log
      if (tries++ % 50 === 0) this.o.log.warn('line.no_connection', { reason: tried.failed, tries })
      await this.pause(this.timing.againMs * (1 + Math.random()))
    }
  }

  /** One try, from the first byte to being let in. */
  private connect(): Promise<Tried> {
    const { way, identity, log } = this.o
    const { certificate } = identity
    return new Promise((resolve) => {
      let isOver = false
      let mux: Mux | null = null
      let socket: WebSocket
      try {
        socket = lineSocket(way, LINE_PATH)
      } catch (err) {
        return resolve({ failed: String(errorWords(err).message ?? 'no connection') })
      }
      const over = (tried: Tried) => {
        if (isOver) return
        isOver = true
        clearTimeout(timer)
        if (!('held' in tried)) socket.close()
        resolve(tried)
      }
      let timer = setTimeout(() => over({ failed: 'nobody answered in time' }), this.timing.connectMs)
      socket.addEventListener('open', () => {
        clearTimeout(timer)
        timer = setTimeout(() => over({ failed: 'the platform said nothing' }), this.timing.handshakeMs)
      })
      socket.addEventListener('error', () => over({ failed: 'the connection could not be opened' }))
      socket.addEventListener('close', (event) => {
        over({ failed: `closed (${event.code})` })
        mux?.lost(`closed (${event.code})`)
      })
      socket.addEventListener('message', (event) => {
        if (mux) {
          if (typeof event.data === 'string') return socket.close(1000, 'text')
          return mux.receive(new Uint8Array(event.data as ArrayBuffer))
        }
        if (isOver || typeof event.data !== 'string') return
        const hello = readAs(Hello, event.data)
        if (hello) {
          const now = this.now()
          this.clockMs = now - hello.now
          const signed = signedText({ platform: way.server, nonce: hello.nonce, certificate: certificate.id, run: this.run, now })
          return socket.send(JSON.stringify({ t: 'here', certificate: certificate.id, run: this.run, now, self: this.o.self(), signature: signedWith(certificate.privateKey, signed) }))
        }
        const refused = readAs(Refused, event.data)
        if (refused) return over({ refused: refused.code })
        const welcome = readAs(Welcome, event.data)
        if (!welcome) return over({ failed: 'the platform said something that this program does not know' })
        const held: Held = { certificateId: certificate.id, mux: null!, socket, welcome, timers: [] }
        mux = held.mux = new Mux(wireOf(socket), { isOpener: true, onOpen: (stream, header) => this.asked(held, stream, header), onDown: (reason) => this.down(held, reason) })
        log.info('line.connected', { machine: welcome.machineId, line: welcome.line, clock_ms: this.clockMs })
        over({ held })
      })
    })
  }

  private take(held: Held): void {
    const { before } = this
    this.held = held
    this.refusal = null
    held.timers.push(this.watch(held), setInterval(() => void this.report(held), this.timing.reportMs))
    const { identity, way } = this.o
    if (identity.name !== held.welcome.name || identity.before || identity.server !== way.server) this.keep({ name: held.welcome.name, before: null, server: way.server })
    if (before && before !== held) {
      const isIdle = setInterval(() => before.mux.open === 0 && gone(), 200)
      const late = setTimeout(() => gone(), this.timing.leaveMs)
      const gone = () => {
        clearInterval(isIdle)
        clearTimeout(late)
        this.leave(before, 1000, 'the machine has another connection')
      }
    }
    void this.report(held)
    this.o.onConnected?.(held.welcome)
  }

  private get before(): Held | null {
    return this.held && !this.held.mux.down ? this.held : null
  }

  private leave(held: Held, code: number, reason: string): void {
    for (const timer of held.timers) clearInterval(timer)
    held.mux.lost(reason)
    held.socket.close(code, reason)
  }

  /** Asks whether the platform is there. After a sleep, which a gap between two rounds shows, it does not wait long for the answer. */
  private watch(held: Held): ReturnType<typeof setInterval> {
    let last = Date.now()
    return setInterval(() => {
      const slept = Date.now() - last > 3 * this.timing.pingMs
      last = Date.now()
      void held.mux.ping(slept ? Math.min(3_000, this.timing.silentMs) : this.timing.silentMs).then((ms) => {
        if (ms !== null || held.mux.down) return
        held.mux.lost('the platform does not answer')
        held.socket.close(1000, 'no answer')
      })
    }, this.timing.pingMs)
  }

  private down(held: Held, reason: string): void {
    for (const timer of held.timers) clearInterval(timer)
    if (this.held !== held) return
    this.held = null
    if (!this.isStopped) this.o.log.warn('line.broke', { reason })
    for (const wake of this.wakers) wake()
  }

  private keep(change: Partial<Identity>): void {
    Object.assign(this.o.identity, change)
    this.o.keep(this.o.identity)
  }

  /** The platform does not know the newest certificate (it went back to an older state of its database): the one before may still count. */
  private otherCertificate(): boolean {
    const { before, certificate } = this.o.identity
    if (!before || Date.parse(before.expiresAt) <= this.now()) return false
    this.o.log.warn('certificate.before', { refused: certificate.id })
    this.keep({ certificate: before, before: null, next: null })
    return true
  }

  private asked(held: Held, stream: MuxStream, header: Header): void {
    const read = StreamOpen.safeParse(header)
    if (!read.success) return stream.close(CLOSED.unknown, 'this program does not know that')
    switch (read.data.k) {
      case 'moving':
        stream.close()
        return void this.move(held)
      case 'call':
      case 'ws':
      case 'preview':
      case 'health':
        return this.o.onAsked(stream, read.data)
      default:
        return stream.close(CLOSED.unknown, 'nothing for a machine')
    }
  }

  /** This copy of the platform stops: another connection first. The load balancer may give this copy once more, which refuses nobody until it is gone. */
  private async move(held: Held): Promise<void> {
    if (this.isMoving) return
    this.isMoving = true
    this.o.log.info('line.moving')
    try {
      for (let tries = 0; tries < 20 && !this.isStopped && this.held === held && !held.mux.down; tries++) {
        const tried = await this.connect()
        if ('held' in tried) {
          if (this.isStopped) return this.leave(tried.held, 1000, 'the program stops')
          return this.take(tried.held)
        }
        await this.pause(this.timing.againMs * (1 + Math.random()))
      }
    } finally {
      this.isMoving = false
    }
  }

  private async report(held: Held): Promise<void> {
    try {
      const report = { ...(await this.o.report()), self: this.o.self(), now: this.now() }
      const answer = await this.say(held, { k: 'report' }, report, (message) => readAs(ReportAnswer, message))
      if (!answer) return
      this.clockMs = this.now() - answer.now
      if (answer.name !== this.o.identity.name) this.keep({ name: answer.name })
      this.o.onReport?.(answer)
      // it was renewed over this connection already, unless that one ends soon, too
      const { certificate } = this.o.identity
      if (answer.renew && (certificate.id === held.certificateId || Date.parse(certificate.expiresAt) - answer.now < RENEW_BEFORE_MS)) await this.renew(held)
    } catch (err) {
      this.o.log.warn('report.failed', errorWords(err))
    }
  }

  /**
   * A new key, and a certificate for it. The key is written down first: when the answer is lost, the same key asks again. The connection goes on with the one that
   * it began with, so nobody's terminal is cut; the next connection uses the new one.
   */
  private async renew(held: Held): Promise<void> {
    if (this.isRenewing) return
    this.isRenewing = true
    try {
      const { identity } = this.o
      if (!identity.next) this.keep({ next: { privateKey: newKey().privateKey } })
      const { privateKey } = identity.next!
      const answer = await this.say(held, { k: 'renew' }, { publicKey: publicKeyFor(privateKey) }, (message) => readAs(RenewAnswer, message))
      if (!answer) return
      this.keep({ certificate: { ...answer.certificate, privateKey }, before: identity.certificate, next: null })
      this.o.log.info('certificate.renewed', { certificate: answer.certificate.id, ends: answer.certificate.expiresAt })
    } finally {
      this.isRenewing = false
    }
  }

  private say<A>(held: Held, header: StreamOpen, body: unknown, read: (message: string | Uint8Array) => A | null): Promise<A | null> {
    const stream = held.mux.begin(header)
    return new Promise((resolve) => {
      const timer = setTimeout(() => (stream.close(), resolve(null)), this.timing.handshakeMs)
      const done = (value: A | null) => (clearTimeout(timer), resolve(value))
      stream.handle({ onMessage: (message) => (done(read(message)), stream.close()), onClose: () => done(null) })
      stream.send(JSON.stringify(body))
      stream.end()
    })
  }
}

/** The name that a new machine gets when nobody gives one: the first part of its host's name, which its company chose. */
export const defaultName = (): string => hostname().split('.')[0]!.slice(0, 100) || 'machine'
