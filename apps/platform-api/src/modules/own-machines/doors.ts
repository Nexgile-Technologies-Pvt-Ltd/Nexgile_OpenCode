/**
 * MCH-9 (#2334): the end of a machine's connection that is here (`GET /api/v1/machines/line`, a WebSocket of the public listener).
 *
 * The program opens it, so nothing in the company's network has to be reached from outside. It says who it is with a signature over a word of ours
 * (wire/messages.ts), and from then on work for it, the sockets of its runners and what those ask of the platform go through this one connection
 * (wire/mux.ts).
 *
 * - **One machine, one program.** When another start of the program knocks while a connection is written down, the one before is asked first, wherever it is. It
 *   answers: the new one is a copy, is refused, and an administrator reads so on the page. It does not: the machine began again, and the new one takes over.
 *   The same start of the program (`run`) has one connection after another, when the network was cut or this copy of platform-api stops: it takes over at once.
 * - **While it lasts** this side asks every `PING_MS` whether the other is there, writes down every `HOLD_MS` that it is, and looks whether the machine still
 *   has this connection, was removed, or the switch is off. So all of these count within ten seconds, whichever copy a person was connected to.
 * - **The program may be somebody's own**, and this process serves everybody. So what a machine brings and nobody has read has a limit (`UNREAD_BYTES`), a
 *   report counts once a second, and a certificate is renewed when it is due.
 * - **When this copy stops**, each program hears `moving` and connects once more, to another copy, before this one closes.
 */
import { randomBytes } from 'node:crypto'
import { BUN_WS_MAX_MESSAGE_BYTES } from '@nexgile/shared/protocol'
import type { ServerWebSocket } from 'bun'
import type { Logger } from '../../observability/logger.ts'
import type { WebSocketData, WebSocketRoute } from '../../server.ts'
import type { HeldLine, MachineHub } from './hub.ts'
import type { MachineRow } from './store.ts'
import { dropLine, isConnected, isOutdated, machineOf, setNotice, takeLine, touchLine, updateSelf } from './store.ts'
import type { OwnMachines, SignedIn } from './service.ts'
import { HANDSHAKE_MS, Here, LINE_PATH, MachineReport, PING_MS, PROTOCOLS, readAs, RenewAsk, SILENT_MS, StreamOpen, type Refusal } from './wire/messages.ts'
import { CLOSED, Mux, type Header, type MuxStream } from './wire/mux.ts'
import { serverWire } from './wire/sockets.ts'

/** How often a held connection is written down as there. */
export const HOLD_MS = 10_000
/** So long the program before has to answer that it is still there. */
export const COPY_MS = 3_000
/** Two reports of one connection are at least so far apart; the program sends one every `REPORT_MS`. */
export const REPORT_GAP_MS = 1_000
/** What one machine may have brought that nobody here has read: eight of the longest messages of a runner. */
export const UNREAD_BYTES = 8 * BUN_WS_MAX_MESSAGE_BYTES
/** Connections that have not said who they are. */
const STRANGERS = 1_000
/** From one address: a company with a thousand machines begins again at the same moment. */
export const PER_ADDRESS_MINUTE = 1_200

const REFUSAL_WORDS: Record<Refusal, string> = {
  certificate_unknown: 'There is no such certificate. Pair the machine with a new key.',
  certificate_ended: 'This certificate has ended. Pair the machine again with a new key.',
  signature_invalid: 'The signature is wrong. Is this the address with which the machine was paired?',
  machine_removed: 'This machine was removed from the organisation.',
  another_copy: 'Another program with the same certificate is connected. Each machine needs a key of its own.',
  feature_disabled: 'Machines of your own are turned off for this organisation.',
  too_new: 'This program is newer than the platform. Use the one that the platform serves.',
  malformed: 'This is not what a machine says.',
  busy: 'Too many machines connect at this moment.',
}

export interface DoorsDeps {
  service: OwnMachines
  hub: MachineHub
  logger: Logger
  now(): number
  /** Where other copies of platform-api find this one. */
  address(): string
  inward(from: { machineId: string; clientIp: string }, stream: MuxStream, ask: Extract<StreamOpen, { k: 'http' }>): Promise<void>
  /** The machine is there, after a time without a connection or at the first one: what waited for it goes on. */
  onBack(me: SignedIn): Promise<void>
  /** One more from this address. */
  mayKnock(clientIp: string, perMinute: number): Promise<boolean>
  metrics?: { connected(n: number): void; opened(how: 'first' | 'again' | 'taken_over'): void; lost(reason: string): void }
  /** Test hook. */
  timing?: Partial<{ pingMs: number; silentMs: number; holdMs: number; copyMs: number; handshakeMs: number; reportGapMs: number }>
}

interface Door {
  nonce: string
  stage: 'waits' | 'signs_in' | 'open' | 'over'
  timer: ReturnType<typeof setTimeout> | null
  line: HeldLine | null
}
type Socket = ServerWebSocket<WebSocketData<{ door: Door }>>

export class MachineDoors {
  private strangers = 0
  private readonly timers = new Map<string, Array<ReturnType<typeof setInterval>>>()
  private readonly timing: { pingMs: number; silentMs: number; holdMs: number; copyMs: number; handshakeMs: number; reportGapMs: number }
  /** When each connection last reported. */
  private readonly reported = new Map<string, number>()

  constructor(private readonly o: DoorsDeps) {
    this.timing = { pingMs: PING_MS, silentMs: SILENT_MS, holdMs: HOLD_MS, copyMs: COPY_MS, handshakeMs: HANDSHAKE_MS, reportGapMs: REPORT_GAP_MS, ...o.timing }
  }

  readonly route: WebSocketRoute<{ door: Door }> = {
    kind: 'own-machines',
    match: (url) => url.pathname === LINE_PATH,
    upgrade: async (request, _server, meta) => {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return Response.json({ error: { code: 'bad_request', message: 'Expected a WebSocket.', requestId: meta.requestId } }, { status: 426 })
      if (this.strangers >= STRANGERS || !(await this.o.mayKnock(meta.clientIp, PER_ADDRESS_MINUTE))) {
        return Response.json({ error: { code: 'rate_limited', message: REFUSAL_WORDS.busy, requestId: meta.requestId } }, { status: 429, headers: { 'Retry-After': '10' } })
      }
      return { data: { door: { nonce: randomBytes(24).toString('base64url'), stage: 'waits', timer: null, line: null } } }
    },
    handlers: {
      open: (ws) => {
        const { door } = ws.data
        this.strangers++
        door.timer = setTimeout(() => this.refuse(ws, 'malformed'), this.timing.handshakeMs)
        ws.sendText(JSON.stringify({ t: 'hello', nonce: door.nonce, now: this.o.now(), protocols: PROTOCOLS }))
      },
      message: (ws, message) => {
        const { door } = ws.data
        if (door.stage === 'open') {
          if (typeof message === 'string') return ws.close(CLOSED.protocol, 'text')
          return door.line!.mux.receive(message)
        }
        if (door.stage !== 'waits') return
        const here = typeof message === 'string' && message.length <= 64 * 1024 ? readAs(Here, message) : null
        if (!here) return this.refuse(ws, 'malformed')
        door.stage = 'signs_in'
        void this.signIn(ws, here).catch((err: unknown) => {
          this.o.logger.error('A machine could not sign in', { event: 'machines.sign_in_failed', err })
          this.refuse(ws, 'busy')
        })
      },
      drain: (ws) => ws.data.door.line?.mux.drained(),
      close: (ws, code) => {
        const { door } = ws.data
        this.known(door)
        door.stage = 'over'
        door.line?.mux.lost(`closed (${code})`)
      },
    },
  }

  /** It is no stranger any more: it said who it is, was refused, or went. */
  private known(door: Door): void {
    if (!door.timer) return
    clearTimeout(door.timer)
    door.timer = null
    this.strangers--
  }

  private refuse(ws: Socket, code: Refusal): void {
    const { door } = ws.data
    if (door.stage === 'over' || door.stage === 'open') return
    this.known(door)
    door.stage = 'over'
    ws.sendText(JSON.stringify({ t: 'refused', code, message: REFUSAL_WORDS[code] }))
    ws.close(CLOSED.refused, code)
  }

  private async signIn(ws: Socket, here: Here): Promise<void> {
    const { service, now, logger } = this.o
    const { door, clientIp } = ws.data
    if (here.self.protocol > PROTOCOLS.max) return this.refuse(ws, 'too_new')
    const me = await service.signIn(here, door.nonce, clientIp)
    if ('refused' in me) {
      logger.info('A machine was refused', { event: 'machines.refused', reason: me.refused })
      return this.refuse(ws, me.refused)
    }
    const lineId = Bun.randomUUIDv7()
    const taken = await this.take(me, here, lineId)
    if (typeof taken === 'string') {
      if (taken === 'another_copy') await service.refused(me.orgId, me.machineId, 'another_copy', clientIp)
      logger.warn('A machine was refused', { event: 'machines.refused', reason: taken, org_id: me.orgId, machine_id: me.machineId })
      return this.refuse(ws, taken)
    }
    // whoever knocked is gone meanwhile
    if (ws.data.door.stage !== 'signs_in') return void (await this.drop(me, lineId))
    this.known(door)

    const line: HeldLine = {
      orgId: me.orgId,
      machineId: me.machineId,
      lineId,
      run: here.run,
      mux: new Mux(serverWire(ws), { isOpener: false, unreadBytes: UNREAD_BYTES, onOpen: (stream, header) => this.asked(me, lineId, clientIp, stream, header), onDown: (reason) => this.down(me, lineId, reason) }),
      close: (code, reason) => ws.close(code, reason),
    }
    door.line = line
    door.stage = 'open'
    ws.sendText(JSON.stringify({ t: 'welcome', machineId: me.machineId, name: taken.row.name, line: lineId, outdated: isOutdated(here.self) }))
    this.o.hub.hold(line)
    this.watch(me, line)
    this.o.metrics?.connected(this.o.hub.lines.length)
    this.o.metrics?.opened(taken.how)
    logger.info('A machine is connected', { event: 'machines.connected', org_id: me.orgId, machine_id: me.machineId, version: here.self.version, how: taken.how })
    if (Math.abs(me.clockMs) > 5_000) logger.warn('The clock of a machine is wrong', { event: 'machines.clock', org_id: me.orgId, machine_id: me.machineId, clock_ms: me.clockMs })
    void now
    await this.o.onBack(me)
  }

  /** Writes this connection down as the machine's, or says why it is not. */
  private async take(me: SignedIn, here: Here, lineId: string): Promise<{ row: MachineRow; how: 'first' | 'again' | 'taken_over' } | Refusal> {
    const { service, hub, now } = this.o
    const { db } = service.deps
    for (let tries = 0; tries < 5; tries++) {
      const before = await db.withOrg(me.orgId, (tx) => machineOf(tx, me.machineId), { name: 'machines.line_before' })
      if (!before) return 'machine_removed'
      let how: 'first' | 'again' | 'taken_over' = before.lastSeenAt ? 'again' : 'first'
      if (before.lineId && before.lineRun !== here.run && isConnected(before, now())) {
        if (await hub.isAlive({ orgId: me.orgId, machineId: me.machineId, lineId: before.lineId, address: before.lineAddress! }, this.timing.copyMs)) return 'another_copy'
        how = 'taken_over'
      }
      const at = new Date(now())
      const row = await db.withOrg(
        me.orgId,
        async (tx) => {
          if (!(await takeLine(tx, { machineId: me.machineId, before: before.lineId, lineId, run: here.run, address: this.o.address(), clockMs: me.clockMs, at }))) return null
          await updateSelf(tx, me.machineId, here.self, at)
          await service.certificateUsed(tx, me)
          if (before.notice?.kind === 'clock' && Math.abs(me.clockMs) < 60_000) await setNotice(tx, me.machineId, null)
          return machineOf(tx, me.machineId)
        },
        { name: 'machines.line_take' },
      )
      if (row) return { row, how }
    }
    return 'busy'
  }

  private async drop(me: Pick<SignedIn, 'orgId' | 'machineId'>, lineId: string): Promise<void> {
    await this.o.service.deps.db
      .withOrg(me.orgId, (tx) => dropLine(tx, me.machineId, lineId, new Date(this.o.now())), { name: 'machines.line_drop' })
      .catch((err: unknown) => this.o.logger.warn('The end of a machine\'s connection could not be written down', { event: 'machines.drop_failed', machine_id: me.machineId, error_message: err instanceof Error ? err.message.slice(0, 200) : 'error' }))
  }

  private watch(me: SignedIn, line: HeldLine): void {
    const { service } = this.o
    let isHolding = false
    const ping = setInterval(() => {
      void line.mux.ping(this.timing.silentMs).then((ms) => {
        if (ms === null && !line.mux.down) {
          line.mux.lost('the machine does not answer')
          line.close(CLOSED.gone, 'no answer')
        }
      })
    }, this.timing.pingMs)
    const hold = setInterval(() => {
      if (isHolding) return
      isHolding = true
      void (async () => {
        if (!service.enabled(me.orgId)) return line.close(CLOSED.refused, 'feature_disabled')
        // while PostgreSQL is away the connection stays: nothing was taken from the machine
        const isMine = await service.deps.db.withOrg(me.orgId, (tx) => touchLine(tx, me.machineId, line.lineId, new Date(this.o.now())), { name: 'machines.line_seen' })
        if (!isMine) line.close(CLOSED.refused, 'replaced')
      })()
        .catch((err: unknown) => this.o.logger.warn('A machine\'s connection could not be written down', { event: 'machines.hold_failed', machine_id: me.machineId, error_message: err instanceof Error ? err.message.slice(0, 200) : 'error' }))
        .finally(() => (isHolding = false))
    }, this.timing.holdMs)
    this.timers.set(line.lineId, [ping, hold])
  }

  private down(me: SignedIn, lineId: string, reason: string): void {
    for (const timer of this.timers.get(lineId) ?? []) clearInterval(timer)
    this.timers.delete(lineId)
    this.reported.delete(lineId)
    this.o.hub.letGo({ machineId: me.machineId, lineId })
    this.o.metrics?.connected(this.o.hub.lines.length)
    this.o.metrics?.lost(reason.startsWith('closed') ? 'closed' : 'silent')
    this.o.logger.info('A machine is not connected any more', { event: 'machines.disconnected', org_id: me.orgId, machine_id: me.machineId, reason })
    void this.drop(me, lineId)
  }

  /** The program began a stream. */
  private asked(me: SignedIn, lineId: string, clientIp: string, stream: MuxStream, header: Header): void {
    const { service } = this.o
    const read = StreamOpen.safeParse(header)
    if (!read.success) return stream.close(CLOSED.unknown, 'not known')
    const one = <T>(shape: Parameters<typeof readAs>[0], then: (said: T) => Promise<unknown>) =>
      stream.handle({
        async onMessage(message) {
          const said = readAs(shape, message)
          if (said === null) return stream.close(CLOSED.protocol, 'not in its shape')
          const answer = await then(said as T).catch((err: unknown) => {
            service.deps.logger.warn('What a machine said could not be kept', { event: 'machines.said_failed', machine_id: me.machineId, error_message: err instanceof Error ? err.message.slice(0, 200) : 'error' })
            return null
          })
          if (answer === null) return stream.close(CLOSED.failed, 'not now')
          stream.send(JSON.stringify(answer))
          stream.end()
        },
      })
    switch (read.data.k) {
      case 'http':
        return void this.o.inward({ machineId: me.machineId, clientIp }, stream, read.data)
      case 'report':
        if (performance.now() - (this.reported.get(lineId) ?? Number.NEGATIVE_INFINITY) < this.timing.reportGapMs) return stream.close(CLOSED.refused, 'too often')
        this.reported.set(lineId, performance.now())
        return void one<MachineReport>(MachineReport, async (said) => {
          const row = await service.report(me, lineId, said)
          return row && { now: this.o.now(), name: row.name, isPaused: row.pausedAt !== null, renew: service.isRenewalDue(me) }
        })
      case 'renew':
        return void one<{ publicKey: string }>(RenewAsk, async (said) => {
          const certificate = await service.renew(me, said.publicKey)
          return certificate && { certificate }
        })
      default:
        return stream.close(CLOSED.unknown, 'not known')
    }
  }

  /** This copy stops: every program connects to another one before this one closes. */
  moving(): void {
    for (const line of this.o.hub.lines) line.mux.begin({ k: 'moving' })
  }

  close(): void {
    for (const line of this.o.hub.lines) line.close(CLOSED.gone, 'the server stops')
    for (const list of this.timers.values()) for (const timer of list) clearInterval(timer)
    this.timers.clear()
  }
}
