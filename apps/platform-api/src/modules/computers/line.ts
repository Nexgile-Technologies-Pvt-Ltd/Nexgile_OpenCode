/**
 * The door for a computer that lets the cloud use a folder (CLI-7): `GET /api/v1/computers/line`, a WebSocket that the desktop app opens. Its first message holds the
 * secret of the share. A page of the browser is refused (it sends an Origin), and so is whoever says nothing for five seconds.
 *
 * A line that is open is looked at every ten seconds (`look`): when the share is over, its person left or is signed out, or the organisation does not allow it any
 * more, it closes, and what was under way ends with it.
 */
import type { ServerWebSocket } from 'bun'
import type { Db } from '@nexgile/db'
import { COMPUTER_LINE, COMPUTER_LINE_CLOSED, COMPUTER_LINE_PATH, COMPUTER_LINE_VERSION, FromComputer, readLine, type ToComputer } from '@nexgile/platform-client/computer-line'
import type { Logger } from '../../observability/logger.ts'
import type { WebSocketData, WebSocketRoute } from '../../server.ts'
import { type CameFrom, fromRequest } from '../address-lists/came-from.ts'
import type { ComputerHub, HeldLine } from './hub.ts'
import type { ComputerService, NotAllowed } from './service.ts'
import { dropLine, findComputer, lineIsThere, takeLine } from './store.ts'

/** Sockets that did not say yet who they are. */
const STRANGERS = 500
const PER_ADDRESS_MINUTE = 120
export const LOOK_MS = 10_000

export interface LinesDeps {
  db: Db
  service: ComputerService
  hub: ComputerHub
  logger: Logger
  now(): number
  trustProxyHops: number
  /** The organisation lets nobody in from there (CTL-4). */
  isOutside(from: CameFrom, orgId: string): boolean
  mayKnock(clientIp: string, perMinute: number): Promise<boolean>
  metrics: { open(n: number): void; ended(reason: string): void }
  timing?: Partial<{ helloMs: number; pingMs: number; silentMs: number; lookMs: number }>
}

interface Door {
  stage: 'waits' | 'signs_in' | 'open' | 'over'
  timer: ReturnType<typeof setTimeout> | null
  heardAt: number
  from: CameFrom
  line: HeldLine | null
  drained: Array<() => void>
}
type Socket = ServerWebSocket<WebSocketData<{ door: Door }>>

export class ComputerLines {
  private strangers = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private lookedAt = -Infinity
  private looking: Promise<void> | null = null
  private readonly doors = new Map<string, Socket>()
  private readonly timing: { helloMs: number; pingMs: number; silentMs: number; lookMs: number }
  private isClosed = false

  constructor(private readonly o: LinesDeps) {
    this.timing = { helloMs: COMPUTER_LINE.helloMs, pingMs: COMPUTER_LINE.pingMs, silentMs: COMPUTER_LINE.silentMs, lookMs: LOOK_MS, ...o.timing }
  }

  readonly route: WebSocketRoute<{ door: Door }> = {
    kind: 'computers',
    match: (url) => url.pathname === COMPUTER_LINE_PATH,
    upgrade: async (request, _server, { requestId, clientIp }) => {
      const no = (status: number, code: string, message: string, headers: Record<string, string> = {}) => Response.json({ error: { code, message, requestId } }, { status, headers })
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return no(426, 'bad_request', 'Expected a WebSocket.')
      if (request.headers.has('origin')) return no(403, 'forbidden', 'This address is for the desktop app, not for pages.')
      if (this.isClosed || this.strangers >= STRANGERS || !(await this.o.mayKnock(clientIp, PER_ADDRESS_MINUTE))) return no(429, 'rate_limited', 'Too many computers connect at this moment.', { 'Retry-After': '10' })
      return { data: { door: { stage: 'waits', timer: null, heardAt: 0, from: fromRequest(request, clientIp, this.o.trustProxyHops), line: null, drained: [] } } }
    },
    handlers: {
      open: (ws) => {
        this.strangers++
        ws.data.door.timer = setTimeout(() => this.refuse(ws, 'protocol'), this.timing.helloMs)
      },
      message: (ws, message) => {
        const { door } = ws.data
        door.heardAt = performance.now()
        if (door.stage === 'over' || door.stage === 'signs_in') return
        const said = typeof message === 'string' && message.length <= COMPUTER_LINE.messageBytes ? readLine(FromComputer, message) : null
        if (!said) return this.refuse(ws, 'protocol')
        if (door.stage === 'waits') {
          if (said.t !== 'hello' || said.version > COMPUTER_LINE_VERSION) return this.refuse(ws, 'protocol')
          door.stage = 'signs_in'
          return void this.signIn(ws, said).catch((err: unknown) => {
            this.o.logger.error('The line of a computer could not be opened', { event: 'computers.line_failed', err })
            this.refuse(ws, 'moving')
          })
        }
        if (said.t === 'hello') return this.refuse(ws, 'protocol')
        // for a call that nobody waits for any more it is dropped
        if (said.t !== 'pong') door.line?.under.get(said.id)?.(said)
      },
      drain: (ws) => {
        for (const go of ws.data.door.drained.splice(0)) go()
      },
      close: (ws, code) => this.gone(ws, code),
    },
  }

  private known(door: Door): void {
    if (!door.timer) return
    clearTimeout(door.timer)
    door.timer = null
    this.strangers--
  }

  private refuse(ws: Socket, why: keyof typeof COMPUTER_LINE_CLOSED): void {
    ws.close(COMPUTER_LINE_CLOSED[why], why)
  }

  private async signIn(ws: Socket, { computerId, secret }: Extract<FromComputer, { t: 'hello' }>): Promise<void> {
    const { db, service, hub, logger, now } = this.o
    const { door } = ws.data
    const found = await service.withSecret(computerId, secret)
    if ('no' in found) return this.refuse(ws, CLOSES[found.no])
    const { row } = found
    if (this.o.isOutside(door.from, row.orgId)) return this.refuse(ws, 'outside')
    const lineId = Bun.randomUUIDv7()
    const organisation = await db.withOrg(row.orgId, async (tx) => {
      if (!(await takeLine(tx, row.id, { id: lineId, address: hub.address }, new Date(now())))) return null
      const [org] = await tx.named('computers.organisation')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
      return org?.name ?? ''
    }, { name: 'computers.line_take' })
    if (organisation === null) return this.refuse(ws, 'over')
    // whoever knocked is gone meanwhile
    if (ws.readyState !== WebSocket.OPEN) return void (await this.drop(row.orgId, row.id, lineId))
    this.known(door)
    const line: HeldLine = {
      orgId: row.orgId, computerId: row.id, lineId, under: new Map(),
      send: (message) => this.send(ws, message),
      close: (code, reason) => ws.close(code, reason),
    }
    door.line = line
    door.stage = 'open'
    this.doors.set(lineId, ws)
    hub.hold(line)
    this.timer ??= setInterval(() => this.beat(), Math.min(this.timing.pingMs, this.timing.lookMs))
    this.timer.unref?.()
    this.o.metrics.open(hub.lines.length)
    await line.send({ t: 'welcome', until: row.until.toISOString(), organisation })
    logger.info('A computer is connected', { event: 'computers.connected', org_id: row.orgId, computer_id: row.id, user_id: row.userId })
  }

  private async send(ws: Socket, message: ToComputer): Promise<void> {
    if (ws.readyState !== WebSocket.OPEN) throw new Error('the line is closed')
    // -1: it waits in this program until the other side has read more
    if (ws.sendText(JSON.stringify(message)) === -1) await new Promise<void>((resolve) => ws.data.door.drained.push(resolve))
  }

  private gone(ws: Socket, code: number): void {
    const { door } = ws.data
    this.known(door)
    door.stage = 'over'
    for (const go of door.drained.splice(0)) go()
    const { line } = door
    if (!line) return
    door.line = null
    this.doors.delete(line.lineId)
    this.o.hub.letGo(line)
    for (const tell of [...line.under.values()]) tell(null)
    this.o.metrics.open(this.o.hub.lines.length)
    this.o.metrics.ended(REASONS[code] ?? 'closed')
    this.o.logger.info('The line of a computer is closed', { event: 'computers.disconnected', org_id: line.orgId, computer_id: line.computerId, close_code: code })
    void this.drop(line.orgId, line.computerId, line.lineId)
  }

  private async drop(orgId: string, computerId: string, lineId: string): Promise<void> {
    await this.o.db.withOrg(orgId, (tx) => dropLine(tx, computerId, lineId), { name: 'computers.line_drop' })
      .catch((err: unknown) => this.o.logger.warn('The end of a computer\'s line could not be written down', { event: 'computers.drop_failed', computer_id: computerId, error_message: err instanceof Error ? err.message.slice(0, 300) : String(err) }))
  }

  private beat(): void {
    const now = performance.now()
    for (const ws of this.doors.values()) {
      const { door } = ws.data
      if (now - door.heardAt > this.timing.silentMs) ws.close(COMPUTER_LINE_CLOSED.moving, 'silent')
      else ws.sendText(JSON.stringify({ t: 'ping' } satisfies ToComputer))
    }
    if (now - this.lookedAt < this.timing.lookMs - 100) return
    this.lookedAt = now
    this.looking ??= this.look().finally(() => { this.looking = null })
  }

  /**
   * Closes the lines that may not be there any more, and says of the others that they are. A computer takes the end of its line as the
   * last word, so it hears it when it is written down here, and not before.
   */
  async look(): Promise<void> {
    const { db, hub, service, now } = this.o
    for (const [orgId, lines] of Map.groupBy(hub.lines, (line) => line.orgId)) {
      const over = await db.withOrg(orgId, async (tx) => {
        const over: Array<() => void> = []
        for (const line of lines) {
          const row = await findComputer(tx, line.computerId)
          const from = this.doors.get(line.lineId)?.data.door.from
          if (!row || row.lineId !== line.lineId) over.push(() => line.close(row?.lineId ? COMPUTER_LINE_CLOSED.newer : COMPUTER_LINE_CLOSED.over, row?.lineId ? 'newer' : 'over'))
          else {
            const no = await service.endIfNotAllowed(tx, row)
            if (no) over.push(() => line.close(COMPUTER_LINE_CLOSED[CLOSES[no]], CLOSES[no]))
            else if (!from || this.o.isOutside(from, orgId)) over.push(() => line.close(COMPUTER_LINE_CLOSED.outside, 'outside'))
            else await lineIsThere(tx, row.id, line.lineId, new Date(now()))
          }
        }
        return over
      }, { name: 'computers.look' }).catch((err: unknown) => {
        // the database is away for a moment: the lines stay, and each call asks it for itself
        this.o.logger.warn('The lines of computers could not be looked at', { event: 'computers.look_failed', org_id: orgId, error_message: err instanceof Error ? err.message.slice(0, 300) : String(err) })
        return []
      })
      for (const close of over) close()
    }
  }

  /** This copy stops: the computers connect to another one. */
  close(): void {
    this.isClosed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const ws of [...this.doors.values()]) ws.close(COMPUTER_LINE_CLOSED.moving, 'moving')
  }
}

/** What a computer is told. */
export const CLOSES = { over: 'over', rules: 'not_allowed', left: 'not_allowed' } as const satisfies Record<NotAllowed, keyof typeof COMPUTER_LINE_CLOSED>
const REASONS: Record<number, string> = Object.fromEntries(Object.entries(COMPUTER_LINE_CLOSED).map(([reason, code]) => [code, reason]))
