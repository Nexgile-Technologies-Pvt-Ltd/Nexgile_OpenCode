/**
 * The door for SSH into a workspace and its ports (CLI-4, docs/cloud/ssh.md): `GET /api/v1/tunnels/line`, a WebSocket that the `nexgile` program opens for each
 * connection. Its first message holds the ticket. A page of the browser is refused (it sends an Origin), and so is whoever says nothing for five seconds.
 *
 * Whoever may come is led to the workspace, which is woken when it sleeps, over a second WebSocket to its runner. From then on what one side says goes to the other
 * one as it is; nothing of it is kept, counted beyond its size, or logged. Neither side sends more than the other one takes (`tunnel-line.ts`), so what waits here is
 * at most one window in each direction. Whoever does not keep to that is closed.
 *
 * Every three seconds (`LOOK_MS`) it is asked whether whoever is there may still be there: a right that is taken away ends the line within five.
 */
import type { ServerWebSocket } from 'bun'
import {
  TUNNEL_CALL_MAX_LIFETIME_SECONDS, TUNNEL_CALL_NOT_ALLOWED, TUNNEL_CALL_PATH, TUNNEL_CALL_SIGN_IN_HEADER, TUNNEL_CALL_TOKEN_HEADER, TUNNEL_CALL_TOKEN_TYP, type TunnelCallClaims, type TunnelSignIn,
} from '@nexgile/platform-client/internal'
import { writeAddress } from '@nexgile/platform-client'
import {
  LineSays, readTunnelText, ToProgram, TUNNEL_CLOSED_WITH_NO, TUNNEL_LINE, TUNNEL_LINE_PATH, TUNNEL_LINE_VERSION, TunnelHello, type TunnelNo,
} from '@nexgile/platform-client/tunnel-line'
import type { PlatformConfig } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'
import type { WebSocketData, WebSocketRoute } from '../../server.ts'
import { type CameFrom, fromRequest } from '../address-lists/came-from.ts'
import type { KeyServices } from '../keys/index.ts'
import { baseOf } from '../previews/door.ts'
import { WorkspaceUnavailableError } from '../runners/errors.ts'
import type { RunnerServices, RunningRunner } from '../runners/index.ts'
import { proxyTo } from '../runners/provider.ts'
import { caFileReader } from '../runners/tls-ca-file.ts'
import type { Allowed, Ticket, TunnelService } from './service.ts'

/** Sockets that did not say yet who they are. */
const STRANGERS = 1_000
/** A page behind a forwarded port opens many connections at once. */
const PER_ADDRESS_MINUTE = 1_200
export const LOOK_MS = 3_000
const DIAL_MS = 15_000
const DIAL_AGAIN_MS = 500
/** An answer about somebody's rights holds for so long while the workspace starts. */
const ASK_AGAIN_MS = 1_000
const PING_MS = 30_000
const WAKE_POLL_MS = 500
const SAY_WAKING_MS = 2_000
/** A line can be open for days, and whoever is there counts as being there (`TunnelService.visits`). */
const VISIT_AGAIN_MS = 3_600_000
/** One window that is under way, one that the other side has said it took while it still waits here, and room for what is small. */
const MOST_WAITING = 2 * TUNNEL_LINE.windowBytes + 1024 * 1024

export interface LinesDeps {
  config: PlatformConfig
  service: TunnelService
  runners: Pick<RunnerServices, 'runningEndpoint' | 'wake'>
  keys: Pick<KeyServices, 'signing' | 'runnerClock'>
  logger: Logger
  now(): number
  mayKnock(clientIp: string, perMinute: number): Promise<boolean>
  metrics: { open(n: number): void; ended(kind: string, reason: string): void; bytes(direction: 'up' | 'down', n: number): void }
  timing?: Partial<Timing>
}
interface Timing { helloMs: number; lookMs: number; dialMs: number; wakeMs: number; wakePollMs: number; pingMs: number }

interface Door {
  stage: 'waits' | 'comes_in' | 'open' | 'over'
  timer: ReturnType<typeof setTimeout> | null
  from: CameFrom
  ticket: Ticket | null
  runner: WebSocket | null
  began: number
  /** When it was last written down that the person is there. */
  visitAt: number
  up: number
  down: number
  requestId: string
  why: string | null
}
type Socket = ServerWebSocket<WebSocketData<{ door: Door }>>
/** What a dial came to: the line is open, or why it is not. `again`: the runner was not there yet. */
type Dialled = 'open' | 'again' | TunnelNo

export class TunnelLines {
  private strangers = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private pings: ReturnType<typeof setInterval> | null = null
  private looking: Promise<void> | null = null
  private readonly open = new Set<Socket>()
  private readonly timing: Timing
  private readonly tlsCa: () => string | null
  private isClosed = false

  constructor(private readonly o: LinesDeps) {
    this.timing = { helloMs: TUNNEL_LINE.helloMs, lookMs: LOOK_MS, dialMs: DIAL_MS, wakeMs: TUNNEL_LINE.wakeMs, wakePollMs: WAKE_POLL_MS, pingMs: PING_MS, ...o.timing }
    this.tlsCa = caFileReader(o.config.runners.tlsCaFile, () => new Error('RUNNER_TLS_CA_FILE cannot be read'))
  }

  readonly route: WebSocketRoute<{ door: Door }> = {
    kind: 'tunnels',
    match: (url) => url.pathname === TUNNEL_LINE_PATH,
    upgrade: async (request, _server, { requestId, clientIp }) => {
      const no = (status: number, code: string, message: string, headers: Record<string, string> = {}) => Response.json({ error: { code, message, requestId } }, { status, headers })
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return no(426, 'bad_request', 'Expected a WebSocket.')
      if (request.headers.has('origin')) return no(403, 'forbidden', 'This address is for the nexgile program, not for pages.')
      if (this.isClosed || this.strangers >= STRANGERS || !(await this.o.mayKnock(clientIp, PER_ADDRESS_MINUTE))) return no(429, 'rate_limited', 'Too many connections at this moment.', { 'Retry-After': '10' })
      const from = fromRequest(request, clientIp, this.o.config.trustProxyHops)
      return { data: { door: { stage: 'waits', timer: null, from, ticket: null, runner: null, began: performance.now(), visitAt: 0, up: 0, down: 0, requestId, why: null } } }
    },
    handlers: {
      open: (ws) => {
        this.strangers++
        ws.data.door.timer = setTimeout(() => this.refuse(ws, 'protocol'), this.timing.helloMs)
      },
      message: (ws, message) => this.heard(ws, message),
      close: (ws, code) => this.gone(ws, code),
    },
  }

  private heard(ws: Socket, message: string | Buffer): void {
    const { door } = ws.data
    if (door.stage === 'over') return
    if (door.stage === 'waits') {
      const hello = typeof message === 'string' ? readTunnelText(TunnelHello, message) : null
      if (!hello || hello.version > TUNNEL_LINE_VERSION) return this.refuse(ws, 'protocol')
      this.known(door)
      door.stage = 'comes_in'
      return void this.comeIn(ws, hello).catch((err: unknown) => {
        this.o.logger.error('A line into a workspace could not be opened', { event: 'tunnels.line_failed', request_id: door.requestId, err })
        this.refuse(ws, 'failed')
      })
    }
    // nothing is said before the other end is there
    if (door.stage !== 'open' || !door.runner) return this.refuse(ws, 'protocol')
    if (typeof message === 'string' ? !readTunnelText(LineSays, message) : message.length > TUNNEL_LINE.frameBytes) return this.refuse(ws, 'protocol')
    if (door.runner.readyState !== WebSocket.OPEN) return
    if (typeof message !== 'string') door.up += message.length
    door.runner.send(message)
    if (door.runner.bufferedAmount > MOST_WAITING) this.refuse(ws, 'protocol')
  }

  private known(door: Door): void {
    if (!door.timer) return
    clearTimeout(door.timer)
    door.timer = null
    this.strangers--
  }

  private say(ws: Socket, message: ToProgram): void {
    if (ws.readyState === WebSocket.OPEN) ws.sendText(JSON.stringify(message))
  }

  /** There is no connection, or no more. */
  private refuse(ws: Socket, why: TunnelNo): void {
    const { door } = ws.data
    if (door.stage === 'over') return
    door.stage = 'over'
    door.why = why
    this.say(ws, { t: 'no', why })
    // first the runner, which has to hear this reason: `ws.close` calls `gone` at once, which closes it as well
    door.runner?.close(why === 'not_allowed' || why === 'off' ? TUNNEL_CALL_NOT_ALLOWED : 1000)
    ws.close(TUNNEL_CLOSED_WITH_NO, why)
  }

  private async comeIn(ws: Socket, { ticket: said, look, wake = true }: TunnelHello): Promise<void> {
    const { door } = ws.data
    const { service, logger } = this.o
    const isHere = () => door.stage === 'comes_in' || door.stage === 'open'
    const ticket = await service.read(said)
    if (!ticket) return this.refuse(ws, 'ticket')
    door.ticket = ticket
    let may = await service.may(ticket, door.from)
    if ('no' in may) return this.refuse(ws, may.no)
    let askedAt = performance.now()
    const until = askedAt + this.timing.wakeMs
    let dialUntil: number | null = null
    let hadRightTime = false
    for (;;) {
      const running = await this.running(ws, ticket, wake, until)
      if (!running || door.stage !== 'comes_in') return
      // whoever lost the right while the workspace started does not come in
      if (performance.now() - askedAt > ASK_AGAIN_MS) {
        may = await service.may(ticket, door.from)
        if ('no' in may) return this.refuse(ws, may.no)
        askedAt = performance.now()
      }
      // before the runner hears of them: it asks for what is theirs at once
      if (!door.visitAt) await this.visits([ws], ticket, may)
      if (!isHere()) return
      const came = await this.dial(ws, ticket, may, running, look === true)
      if (!isHere()) return
      if (came === 'open') break
      // a runner says no more about a token that it does not take: the clock of this program may have been wrong (LST-4)
      if (came === 'failed' && !hadRightTime && await this.o.keys.runnerClock.look()) {
        hadRightTime = true
        continue
      }
      // it is stopping at this moment: whoever may start it waits for its end, and then starts it
      if (came === 'workspace_stopped' && performance.now() < until) this.say(ws, { t: 'waking' })
      else if (came !== 'again') return this.refuse(ws, came)
      else {
        // it says that it runs, and does not take a connection yet
        dialUntil ??= performance.now() + this.timing.dialMs
        if (performance.now() > dialUntil) return this.refuse(ws, 'lost')
      }
      await Bun.sleep(DIAL_AGAIN_MS)
    }
    logger.info('A line into a workspace is open', { event: 'tunnels.opened', request_id: door.requestId, ...about(ticket), ms: Math.round(performance.now() - door.began) })
  }

  private isOpen(ws: Socket): void {
    ws.data.door.stage = 'open'
    this.open.add(ws)
    this.o.metrics.open(this.open.size)
    this.timer ??= setInterval(() => { this.looking ??= this.look().finally(() => { this.looking = null }) }, this.timing.lookMs)
    this.timer.unref?.()
    this.pings ??= setInterval(() => this.ping(), this.timing.pingMs)
    this.pings.unref?.()
  }

  /** The runner of the workspace, which is started when it does not run and may be started for this line. Null: whoever asked was told why there is none. */
  private async running(ws: Socket, { org, ws: workspaceId, sub: userId }: Ticket, wake: boolean, until: number): Promise<RunningRunner | null> {
    const { runners, service } = this.o
    let running = await runners.runningEndpoint(org, workspaceId)
    if (running || ws.data.door.stage !== 'comes_in') return running
    if (!wake && (await service.wanted(org, workspaceId)) !== 'running') return this.refuse(ws, 'asleep'), null
    this.say(ws, { t: 'waking' })
    try {
      if ((await runners.wake(org, workspaceId, 'connect', { actor: { type: 'user', id: userId } })) === 'waiting') return this.refuse(ws, 'workspace_busy'), null
    } catch (err) {
      if (!(err instanceof WorkspaceUnavailableError)) throw err
      this.refuse(ws, WHY_NOT[err.reason] ?? 'workspace_failed')
      return null
    }
    for (let saidAt = performance.now(); ws.data.door.stage === 'comes_in';) {
      running = await runners.runningEndpoint(org, workspaceId)
      if (running) return running
      if (performance.now() > until) return this.refuse(ws, 'workspace_slow'), null
      if (performance.now() - saidAt > SAY_WAKING_MS) {
        this.say(ws, { t: 'waking' })
        saidAt = performance.now()
      }
      await Bun.sleep(this.timing.wakePollMs)
    }
    return null
  }

  /** What Bun's own WebSocket needs to reach a runner. */
  private connectOptions(base: string): { tls?: { ca: string; rejectUnauthorized: true }; proxy?: string } {
    const ca = base.startsWith('https:') ? this.tlsCa() : null
    return { ...(ca !== null && { tls: { ca, rejectUnauthorized: true as const } }), ...proxyTo(base, this.o.config.runners.dialProxy) }
  }

  private async dial(ws: Socket, ticket: Ticket, { holder, person, host }: Allowed, running: RunningRunner, look: boolean): Promise<Dialled> {
    const { door } = ws.data
    const base = baseOf(running)
    const iat = Math.floor(this.o.keys.runnerClock.now() / 1_000)
    const claims: TunnelCallClaims = {
      iss: this.o.config.publicOrigin, aud: `nexgile-runner:${ticket.ws}`, sub: holder, org: ticket.org, ws: ticket.ws, rid: running.runnerInstanceId, scope: 'tunnel', ...(person !== null && { person }), host,
      to: ticket.to.kind === 'ssh' ? { kind: 'ssh', key: ticket.to.key } : { kind: 'port', port: ticket.to.port, ...(look && { look }) }, ticket: ticket.jti, jti: Bun.randomUUIDv7(), iat, exp: iat + TUNNEL_CALL_MAX_LIFETIME_SECONDS,
    }
    const signIn: TunnelSignIn = { user: ticket.sub, by: ticket.by, isOwn: ticket.to.kind === 'ssh' && ticket.to.isOwn }
    const token = await this.o.keys.signing.sign(claims, { typ: TUNNEL_CALL_TOKEN_TYP, maxLifetimeSeconds: TUNNEL_CALL_MAX_LIFETIME_SECONDS, header: { [TUNNEL_CALL_SIGN_IN_HEADER]: signIn } })
    if (door.stage !== 'comes_in') return 'lost'
    const runner = new WebSocket(`${base.replace(/^http/, 'ws')}${TUNNEL_CALL_PATH}`, { headers: { [TUNNEL_CALL_TOKEN_HEADER]: token }, ...this.connectOptions(base) } as never)
    runner.binaryType = 'nodebuffer'
    door.runner = runner
    return new Promise<Dialled>((resolve) => {
      let isAnswered = false
      const answer = (came: Dialled) => {
        if (isAnswered) return
        isAnswered = true
        clearTimeout(timer)
        if (came !== 'open') runner.close()
        resolve(came)
      }
      const timer = setTimeout(() => answer('lost'), this.timing.dialMs * 4)
      runner.addEventListener('message', ({ data }: MessageEvent) => {
        if (isAnswered) return this.fromRunner(ws, runner, data as string | Buffer)
        const said = typeof data === 'string' ? readTunnelText(ToProgram, data) : null
        if (said?.t === 'waking') return this.say(ws, said)
        if (said?.t === 'no') return answer(said.why)
        if (said?.t !== 'open') return answer('workspace_outdated')
        // here and not where the answer is waited for: the next message may come at once
        if (door.stage === 'comes_in') {
          this.isOpen(ws)
          this.fromRunner(ws, runner, data as string)
        }
        answer('open')
      })
      runner.addEventListener('close', ({ code }) => {
        // 1002: it is a runner, and knows no such address. Its own words would have come before the end
        if (!isAnswered) return answer(code === 1006 ? 'again' : 'workspace_outdated')
        void this.left(ws, runner, code)
      })
      runner.addEventListener('error', () => {})
    })
  }

  private fromRunner(ws: Socket, runner: WebSocket, message: string | Buffer): void {
    const { door } = ws.data
    if (door.runner !== runner || door.stage === 'over') return
    if (typeof message !== 'string') door.down += message.length
    else {
      // what it leads to has ended there: the word is ours, too
      const said = readTunnelText(ToProgram, message)
      if (said?.t === 'no') return said.why === 'workspace_stopped' ? void this.ended(ws) : this.refuse(ws, said.why)
    }
    const sent = ws.send(message)
    if ((sent === 0 && message.length > 0) || ws.getBufferedAmount() > MOST_WAITING) this.refuse(ws, 'protocol')
  }

  /** The runner closed it: both sides have said everything, or something ended it. */
  private async left(ws: Socket, runner: WebSocket, code: number): Promise<void> {
    const { door } = ws.data
    if (door.runner !== runner || door.stage !== 'open') return
    if (code === 1000) {
      door.stage = 'over'
      door.why = 'done'
      return ws.close(1000)
    }
    await this.ended(ws)
  }

  /** The workspace went away under an open line. One whose container died, or is replaced, starts again by itself: then it was not stopped, and may be asked for at once. */
  private async ended(ws: Socket): Promise<void> {
    const { org, ws: workspaceId } = ws.data.door.ticket!
    this.refuse(ws, ENDED[await this.o.service.wanted(org, workspaceId).catch(() => 'running' as const)])
  }

  private gone(ws: Socket, code: number): void {
    const { door } = ws.data
    this.known(door)
    door.stage = 'over'
    door.runner?.close(1000)
    if (door.ticket) {
      this.o.metrics.ended(door.ticket.to.kind, door.why ?? 'closed')
      this.o.metrics.bytes('up', door.up)
      this.o.metrics.bytes('down', door.down)
      this.o.logger.info('A line into a workspace is closed', {
        event: 'tunnels.closed', request_id: door.requestId, ...about(door.ticket), why: door.why ?? 'closed', close_code: code, bytes_up: door.up, bytes_down: door.down, ms: Math.round(performance.now() - door.began),
      })
    }
    if (this.open.delete(ws)) this.o.metrics.open(this.open.size)
  }

  /** The listener pings the program; the way to the runner stays open however long nobody says anything. */
  private ping(): void {
    for (const { data: { door } } of this.open) if (door.runner?.readyState === WebSocket.OPEN) (door.runner as WebSocket & { ping(): void }).ping()
  }

  /** Closes the lines of whoever may not be there any more. */
  async look(): Promise<void> {
    // one question for all the lines that a page behind a forwarded port has open
    const same = Map.groupBy(this.open, ({ data: { door } }) => {
      const { sub, org, ws, by, to } = door.ticket!
      return JSON.stringify([org, ws, sub, by, to.kind === 'ssh' && to.isOwn, door.from.address && writeAddress(door.from.address)])
    })
    await Promise.all([...same.values()].map(async (lines) => {
      const { ticket, from } = lines[0]!.data.door
      try {
        const may = await this.o.service.may(ticket!, from)
        if ('no' in may) for (const ws of lines) this.refuse(ws, may.no)
        else if (this.o.now() - Math.max(...lines.map((ws) => ws.data.door.visitAt)) > VISIT_AGAIN_MS) await this.visits(lines, ticket!, may)
      } catch (err) {
        // the database is away for a moment: the lines stay
        this.o.logger.warn('The lines into a workspace could not be looked at', { event: 'tunnels.look_failed', ...about(ticket!), error_message: err instanceof Error ? err.message.slice(0, 300) : String(err) })
      }
    }))
  }

  private async visits(lines: readonly Socket[], ticket: Ticket, { person }: Allowed): Promise<void> {
    if (person !== null) await this.o.service.visits(ticket, person)
    for (const ws of lines) ws.data.door.visitAt = this.o.now()
  }

  /** This copy stops: the programs connect to another one. */
  close(): void {
    this.isClosed = true
    if (this.timer) clearInterval(this.timer)
    if (this.pings) clearInterval(this.pings)
    this.timer = this.pings = null
    for (const ws of [...this.open]) this.refuse(ws, 'moving')
  }
}

const about = ({ org, ws, sub, to, jti }: Ticket) => ({ org_id: org, workspace_id: ws, user_id: sub, kind: to.kind, port: to.kind === 'port' ? to.port : null, connection_id: jti })

const ENDED = { running: 'lost', stopped: 'workspace_stopped', deleted: 'workspace_gone' } as const

const WHY_NOT: Partial<Record<WorkspaceUnavailableError['reason'], TunnelNo>> = {
  not_found: 'workspace_gone', deleted: 'workspace_gone', quota: 'workspace_busy', capacity: 'workspace_busy', timeout: 'workspace_slow', suspended: 'not_allowed', feature_disabled: 'off',
}
