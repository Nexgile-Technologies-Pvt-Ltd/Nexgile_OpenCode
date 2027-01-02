/**
 * One browser connection of the gateway (PLT-08 steps 4 to 7, 10, 11): the handshake, the runner connection, the
 * relay and the close. Sockets are passed in, so the integration test drives the real thing through Bun.serve and the
 * module holds no process state of its own (index.ts keeps the connections of the instance).
 *
 * States: `handshake` (waiting up to 5 s for the browser's `handshake`), `connecting` (waking the runner, signing the
 * runner token, opening the runner connection and waiting for its `handshake_ack`; browser messages wait in a queue
 * of at most 64), `open` (relaying), `lost` (the runner went away; the close code is being decided) and `closed`.
 * Every browser message counts against the connection's limits first (limits.ts), the handshake included.
 */
import type { ServerWebSocket } from 'bun'
import type { PersonPlace } from '@nexgile/platform-client'
import type { RunnerTokenSubject } from '@nexgile/platform-client/internal'
import type { GatewayConfig } from '../../config.ts'
import type { Principal } from '../../http/context.ts'
import type { Logger } from '../../observability/logger.ts'
import type { RequestSpan } from '../../observability/tracing.ts'
import type { WebSocketData } from '../../server.ts'
import type { CameFrom } from '../address-lists/came-from.ts'
import { BUN_WS_MAX_MESSAGE_BYTES } from '@nexgile/shared/protocol'
import type { RunningRunner } from '../runners/index.ts'
import type { ChannelTable, NotAllowed } from './channel-policy.ts'
import { ABNORMAL_CLOSE, CLOSE, GOING_AWAY, INTERNAL_ERROR, NORMAL_CLOSE } from './close-codes.ts'
import { checkClientHandshake, filterHandshakeAck, parseEnvelope, rewriteHandshake, type Envelope } from './handshake.ts'
import { ConnectionLimits, rateLimitedEnvelope, type TokenBucket } from './limits.ts'
import type { ConnectionKind, GatewayMetrics } from './metrics.ts'
import { Relay } from './relay.ts'
import { openUpstream, UpstreamError, type Upstream } from './upstream.ts'

/**
 * What the upgrade puts in `ws.data` (server.ts adds `kind`, `requestId` and `clientIp`). A token connection (HND-05)
 * gets its person, grant and role from its handshake, before its GatewayConnection is made (index.ts).
 */
export interface GatewayData extends Record<string, unknown> {
  connectionId: string
  /** `cookie`: the web app's session (PLT-08); `token`: the desktop app's OAuth access token (HND-05). */
  connectionKind: ConnectionKind
  userId: string
  /** The web session of a cookie connection; null for a token connection. */
  sessionId: string | null
  /** The OAuth grant and client of a token connection; null for a cookie connection. */
  grantId: string | null
  clientId: string | null
  /** When a token connection's access token expires (epoch milliseconds): the connection closes 4106 then. */
  tokenExpiresAtMs: number | null
  orgId: string
  workspaceId: string
  /** What the person is in the workspace and may do there (`placeFor`): the runner token's `role` and rights, and the channel policy's. */
  place: PersonPlace
  displayName: string
  /**
   * OPS-04: the W3C `traceparent` the upgrade carried (the header, or the web app's `traceparent` query parameter),
   * validated; the connection's span continues it and the runner connection carries the span on. Absent: a new trace.
   */
  traceparent?: string | null
  /** From where they came (CTL-4), and who they are: null until the handshake of a token connection. A list that is changed later ends the connection. */
  from: CameFrom | undefined
  caller: Principal | null
}

export type GatewaySocket = ServerWebSocket<WebSocketData<GatewayData>>

/** Browser messages kept while the runner connection opens. */
export const CONNECTING_QUEUE_MAX = 64
/**
 * Bytes queued toward the runner before the connection is closed 4107 (the runner is not keeping up). One message may be as large as
 * GATEWAY_MAX_MESSAGE_BYTES, and all of it waits here at first: a file of 7 MB closed the connection while this was 8 MiB (#2305).
 */
export const UPSTREAM_QUEUE_MAX_BYTES = BUN_WS_MAX_MESSAGE_BYTES + 8 * 1024 * 1024
/** One message in RELAY_SAMPLE has its relay time measured (`gateway_relay_latency_seconds`). */
const RELAY_SAMPLE = 100
/** OPS-04: task starts one connection waits on at once (`gateway_task_start_seconds`); more are not measured. */
export const TASK_STARTS_MAX = 16
/**
 * OPS-04: a connection that woke its runner and sends `sessions:sendMessage` this soon after the runner's
 * `handshake_ack` had the send waiting on the wake (the client connects on the call and sends right after the ack),
 * so that task start counts from the upgrade, as `runner_was="stopped"`.
 */
export const WOKE_SEND_WINDOW_MS = 2_000
/** OPS-04: projects whose coordinator session one connection remembers (`threads:getProject` answers); more are not. */
export const COORDINATORS_MAX = 64
/** OPS-04: `threads:getProject` answers one connection waits for at once; more are not read. */
export const PROJECT_READS_MAX = 16
/**
 * OPS-04: how long a project chat message whose coordinator had no session yet waits to learn that session's id from
 * a `threads:getProject` answer; then it is dropped, measured as nothing.
 */
export const UNKNOWN_COORDINATOR_MS = 10 * 60_000
/** OPS-04: sessions whose first event one such message remembers while it waits. */
const FIRST_EVENTS_MAX = 64
const SEND_MESSAGE_CHANNEL = 'sessions:sendMessage'
/** THR-03: the person's message in a project's chat, which its coordinator's session answers. */
const CHAT_MESSAGE_CHANNEL = 'threads:sendMessage'
/** THR-03: a project's chat and threads, `coordinatorSessionId` among them. */
const PROJECT_READ_CHANNEL = 'threads:getProject'
const SESSION_EVENT_CHANNEL = 'session:event'

/** OPS-04: a task start waiting for its first session event (`gateway_task_start_seconds`). */
interface TaskStart {
  requestId: string
  atMs: number
  runnerWas: 'running' | 'stopped'
}

/**
 * OPS-04: a project chat message sent before this connection knew the project's coordinator session (the project's
 * first message makes it): the first event of each session after the send, until an answer names the coordinator.
 */
interface ChatStart extends TaskStart {
  firstEvents: Map<string, number>
}

/** What a connection needs of its gateway (index.ts). */
export interface ConnectionContext {
  config: GatewayConfig
  logger: Logger
  metrics: GatewayMetrics
  table: ChannelTable | undefined
  handshakeTimeoutMs: number
  upstreamTimeoutMs: number
  warmupMs: number
  upstreamQueueMaxBytes: number
  /** OPS-16: the feature flag that switches `channel` off for this organisation and person now, or null. */
  disabledBy?(channel: string, orgId: string, userId: string): string | null
  shuttingDown(): boolean
  /** The runner of the workspace, woken when needed; null after the connection was closed (4101, 4102) meanwhile. */
  ensureRunner(conn: GatewayConnection): Promise<RunningRunner | null>
  signRunnerToken(subject: RunnerTokenSubject): Promise<string>
  /** A runner took no token: the time in it may have been wrong, and the person's page connects again in a moment. */
  runnerRefused(): void
  /** RUNNER_TLS_CA_FILE's text (throws `tls_ca_unreadable`). */
  tlsCa(): string | null
  /** RUNNER_DIAL_PROXY, or null. */
  dialProxy?: string | null
  /** The close code after the runner closed: 4102 when the workspace no longer runs, else 4103. */
  codeAfterRunnerLoss(conn: GatewayConnection): Promise<number>
  /** Called once the runner accepted the handshake (audit `workspace.connected`, log). */
  opened(conn: GatewayConnection): void
  /** They asked for something here that they may not do. Called once for each thing: a page that tries again tells nothing new. */
  notAllowed(conn: GatewayConnection, what: NotAllowed): void
  /** Called once with the socket's close (row, activity, metrics, log). */
  closed(conn: GatewayConnection, code: number, reason: string): void
}

type State = 'handshake' | 'connecting' | 'open' | 'lost' | 'closed'

function asText(message: string | Buffer | Uint8Array): string | null {
  if (typeof message === 'string') return message
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(message)
  } catch {
    return null
  }
}

const byteLength = (message: string | Buffer | Uint8Array): number => (typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength)

export class GatewayConnection {
  readonly data: GatewayData
  readonly log: Logger
  readonly openedAtMs = Date.now()
  state: State = 'handshake'
  runnerInstanceId: string | null = null
  /** The code and reason key this side closed with (null: the browser closed, or not closed yet). */
  closeCode: number | null = null
  closeReason: string | null = null
  reachedOpen = false
  missedPongs = 0
  messagesIn = 0
  messagesOut = 0
  bytesIn = 0
  bytesOut = 0
  readonly span: RequestSpan
  /** OPS-04: this connection found its workspace not running and waited for the wake (index.ts `ensureRunner`). */
  wokeRunner = false

  private readonly limits: ConnectionLimits
  /**
   * OPS-04: task starts by session id, until the session's first event comes back: `sessions:sendMessage` forwarded
   * (a chat), and `threads:sendMessage` (the project chat) to a project whose coordinator session is known.
   */
  private readonly taskStarts = new Map<string, TaskStart>()
  /** OPS-04: each project's coordinator session, by the project's id and its slug, as `threads:getProject` answered. */
  private readonly coordinators = new Map<string, string>()
  /** OPS-04: `threads:getProject` requests forwarded, by request id, until their answer. */
  private readonly projectReads = new Set<string>()
  /** OPS-04: project chat messages waiting to learn their coordinator's session, by the project as the browser named it. */
  private readonly chatStarts = new Map<string, ChatStart>()
  private ackAtMs: number | null = null
  private sentMessage = false
  private relay: Relay | null = null
  private upstream: Upstream | null = null
  private queue: string[] = []
  private handshakeTimer: ReturnType<typeof setTimeout> | null
  private ackTimer: ReturnType<typeof setTimeout> | null = null
  private sample = 0
  /** What they asked for and may not do, each written down once (`notAllowed`). */
  private readonly refusedFor = new Set<string>()
  private ackStarted = 0

  constructor(
    readonly ws: GatewaySocket,
    private readonly ctx: ConnectionContext,
    userBucket: TokenBucket,
    span: RequestSpan,
  ) {
    this.data = ws.data
    this.span = span
    // OPS-04: every line of the connection carries its trace (the web app's, continued) and the upgrade's request id
    this.log = ctx.logger.child({
      connection_id: this.data.connectionId,
      workspace_id: this.data.workspaceId,
      org_id: this.data.orgId,
      user_id: this.data.userId,
      trace_id: span.traceId,
      span_id: span.spanId,
      ...(typeof ws.data.requestId === 'string' ? { request_id: ws.data.requestId } : {}),
    })
    this.limits = new ConnectionLimits(ctx.config, userBucket)
    this.handshakeTimer = setTimeout(() => this.close(CLOSE.protocolViolation, 'handshake_timeout'), ctx.handshakeTimeoutMs)
  }

  get id(): string {
    return this.data.connectionId
  }

  /** The relay's pending server-to-client requests (tests). */
  get pendingCount(): number {
    return this.relay?.pendingCount ?? 0
  }

  /** OPS-04: when the oldest task start still waiting for its first session event began (epoch ms), or null. */
  get oldestTaskStartMs(): number | null {
    let oldest: number | null = null
    for (const start of this.taskStarts.values()) if (oldest === null || start.atMs < oldest) oldest = start.atMs
    return oldest
  }

  // ---- browser side ----

  onBrowserMessage(message: string | Buffer): void {
    if (this.state === 'closed' || this.closeCode !== null) return
    const size = byteLength(message)
    this.messagesIn++
    this.bytesIn += size
    const verdict = this.limits.admit(size)
    if (!verdict.ok) {
      this.sendBrowser(rateLimitedEnvelope(verdict.retryAfterSeconds))
      this.close(CLOSE.rateLimited, verdict.limit)
      return
    }
    const text = asText(message)
    if (text === null) {
      this.close(CLOSE.protocolViolation, 'not_json')
      return
    }
    switch (this.state) {
      case 'handshake': {
        if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
        this.handshakeTimer = null
        const check = checkClientHandshake(text)
        if (!check.ok) {
          this.close(CLOSE.protocolViolation, check.reason)
          return
        }
        this.state = 'connecting'
        void this.connect(check.envelope)
        return
      }
      case 'connecting':
        if (this.queue.length >= CONNECTING_QUEUE_MAX) {
          this.close(CLOSE.protocolViolation, 'queue_full')
          return
        }
        this.queue.push(text)
        return
      case 'open':
        this.relayFromBrowser(text)
        return
      default:
        return
    }
  }

  private relayFromBrowser(text: string): void {
    const relay = this.relay
    const upstream = this.upstream
    if (!relay || !upstream) return
    const started = this.sample++ % RELAY_SAMPLE === 0 ? performance.now() : null
    const v = relay.fromBrowser(text)
    switch (v.act) {
      case 'forward':
        upstream.send(text)
        if (v.type === 'request' && (text.includes(SEND_MESSAGE_CHANNEL) || text.includes(CHAT_MESSAGE_CHANNEL) || text.includes(PROJECT_READ_CHANNEL))) this.noteTaskStart(text)
        this.ctx.metrics.messages.inc({ direction: 'to_runner', type: v.type })
        this.ctx.metrics.bytes.inc({ direction: 'to_runner' }, Buffer.byteLength(text))
        if (started !== null) this.ctx.metrics.relayLatency.observe({ direction: 'to_runner' }, (performance.now() - started) / 1000)
        if (upstream.bufferedAmount > this.ctx.upstreamQueueMaxBytes) this.close(CLOSE.tooSlow, 'runner_too_slow')
        return
      case 'refuse':
        this.ctx.metrics.refusedChannels.inc({ code: v.code })
        this.ctx.metrics.messages.inc({ direction: 'to_browser', type: 'refusal' })
        if (v.flag) this.log.info('Call refused: a feature flag is off', { event: 'feature_disabled', flag: v.flag })
        if (v.lacks && !this.refusedFor.has(v.lacks.action)) {
          this.refusedFor.add(v.lacks.action)
          this.ctx.notAllowed(this, v.lacks)
        }
        this.sendBrowser(v.reply)
        return
      case 'drop':
        return
      case 'close':
        this.close(v.code, v.reason)
        return
    }
  }

  /**
   * OPS-04: a request went to the runner. A `sessions:sendMessage` starts a task that waits for its session's first
   * event; a `threads:sendMessage` one that waits for the first event of the project's coordinator session (known from
   * a `threads:getProject` answer, or learned from the next one); a `threads:getProject` is read when it is answered.
   */
  private noteTaskStart(text: string): void {
    const env = parseEnvelope(text)
    if (!env || typeof env.id !== 'string') return
    if (env.channel === PROJECT_READ_CHANNEL) {
      if (this.projectReads.size < PROJECT_READS_MAX) this.projectReads.add(env.id)
      return
    }
    if (env.channel !== SEND_MESSAGE_CHANNEL && env.channel !== CHAT_MESSAGE_CHANNEL) return
    const args = Array.isArray(env.args) ? env.args : []
    const first = !this.sentMessage
    this.sentMessage = true
    const now = Date.now()
    const waitedOnWake = first && this.wokeRunner && this.ackAtMs !== null && now - this.ackAtMs <= WOKE_SEND_WINDOW_MS
    const start: TaskStart = { requestId: env.id, atMs: waitedOnWake ? this.openedAtMs : now, runnerWas: waitedOnWake ? 'stopped' : 'running' }
    if (this.taskStarts.size + this.chatStarts.size >= TASK_STARTS_MAX) return
    if (env.channel === SEND_MESSAGE_CHANNEL) {
      const sessionId = args[0]
      if (typeof sessionId === 'string' && !this.taskStarts.has(sessionId)) this.taskStarts.set(sessionId, start)
      return
    }
    const project = args[1]
    if (typeof project !== 'string') return
    const coordinator = this.coordinators.get(project)
    if (coordinator !== undefined) {
      if (!this.taskStarts.has(coordinator)) this.taskStarts.set(coordinator, start)
    } else if (!this.chatStarts.has(project)) {
      this.chatStarts.set(project, { ...start, firstEvents: new Map() })
    }
  }

  /**
   * OPS-04: a runner message went to the browser while task starts wait. The session's first `session:event` ends its
   * start (`gateway_task_start_seconds`); a refused send (its answer carries `error`) started nothing. A
   * `threads:getProject` answer names the project's coordinator session.
   */
  private noteTaskAnswer(text: string, type: 'response' | 'event' | 'error'): void {
    if (type === 'event') {
      if (!text.includes(SESSION_EVENT_CHANNEL)) return
      const env = parseEnvelope(text)
      const event = env?.channel === SESSION_EVENT_CHANNEL && Array.isArray(env.args) ? (env.args[0] as { sessionId?: unknown } | undefined) : undefined
      const sessionId = typeof event?.sessionId === 'string' ? event.sessionId : null
      if (sessionId === null) return
      const now = Date.now()
      for (const chat of this.chatStarts.values()) {
        if (!chat.firstEvents.has(sessionId) && chat.firstEvents.size < FIRST_EVENTS_MAX) chat.firstEvents.set(sessionId, now)
      }
      const start = this.taskStarts.get(sessionId)
      if (!start) return
      this.taskStarts.delete(sessionId)
      this.ctx.metrics.taskStart.observe({ runner_was: start.runnerWas }, (now - start.atMs) / 1000)
      return
    }
    for (const requestId of this.projectReads) {
      if (!text.includes(requestId)) continue
      const env = parseEnvelope(text)
      if (env?.id !== requestId) continue
      this.projectReads.delete(requestId)
      const state = env.result as { projectId?: unknown; projectSlug?: unknown; coordinatorSessionId?: unknown } | undefined
      if (type === 'response' && state) this.learnCoordinator(typeof state.coordinatorSessionId === 'string' && state.coordinatorSessionId ? state.coordinatorSessionId : null, [state.projectId, state.projectSlug])
      return
    }
    for (const [sessionId, start] of this.taskStarts) {
      if (!text.includes(start.requestId)) continue
      const env = parseEnvelope(text)
      if (env?.id === start.requestId && (env.type === 'error' || env.error !== undefined)) this.taskStarts.delete(sessionId)
      return
    }
    for (const [project, chat] of this.chatStarts) {
      if (!text.includes(chat.requestId)) continue
      const env = parseEnvelope(text)
      if (env?.id === chat.requestId && (env.type === 'error' || env.error !== undefined)) this.chatStarts.delete(project)
      return
    }
  }

  /**
   * OPS-04: a project's coordinator session as `threads:getProject` answered, under the project's id and its slug (null:
   * it has none, as after Restart). A message waiting for it is measured now; one waiting on a session the
   * coordinator no longer uses waits for its new one instead.
   */
  private learnCoordinator(sessionId: string | null, keys: unknown[]): void {
    for (const key of keys) {
      if (typeof key !== 'string' || !key) continue
      const previous = this.coordinators.get(key)
      if (previous !== undefined && previous !== sessionId) {
        this.coordinators.delete(key)
        const waiting = this.taskStarts.get(previous)
        if (waiting && ![...this.coordinators.values()].includes(previous)) {
          this.taskStarts.delete(previous)
          if (!this.chatStarts.has(key)) this.chatStarts.set(key, { ...waiting, firstEvents: new Map() })
        }
      }
      if (sessionId === null) continue
      if (!this.coordinators.has(key) && this.coordinators.size >= COORDINATORS_MAX) continue
      this.coordinators.set(key, sessionId)
      const chat = this.chatStarts.get(key)
      if (!chat) continue
      this.chatStarts.delete(key)
      const firstAt = chat.firstEvents.get(sessionId)
      if (firstAt !== undefined) this.ctx.metrics.taskStart.observe({ runner_was: chat.runnerWas }, (firstAt - chat.atMs) / 1000)
      else if (!this.taskStarts.has(sessionId)) this.taskStarts.set(sessionId, { requestId: chat.requestId, atMs: chat.atMs, runnerWas: chat.runnerWas })
    }
  }

  /** OPS-04: project chat messages that never learned their coordinator's session are dropped (the heartbeat). */
  private dropStaleChatStarts(now = Date.now()): void {
    for (const [project, chat] of this.chatStarts) if (now - chat.atMs > UNKNOWN_COORDINATOR_MS) this.chatStarts.delete(project)
  }

  /** Send to the browser; a send Bun dropped, or a queue over GATEWAY_MAX_OUTBOUND_QUEUE_BYTES, closes 4107. */
  private sendBrowser(text: string): boolean {
    let sent: number
    try {
      sent = this.ws.send(text)
    } catch {
      return false
    }
    if (sent === 0 || (sent === -1 && this.ws.getBufferedAmount() > this.ctx.config.maxOutboundQueueBytes)) {
      this.close(CLOSE.tooSlow, 'browser_too_slow')
      return false
    }
    this.messagesOut++
    this.bytesOut += Buffer.byteLength(text)
    return true
  }

  onPong(): void {
    this.missedPongs = 0
  }

  /** The heartbeat (index.ts, every 30 s): ping, or end a connection that missed two pongs. */
  heartbeat(): void {
    if (this.state === 'closed') return
    this.relay?.sweep()
    this.dropStaleChatStarts()
    if (this.missedPongs >= 2) {
      this.closeCode ??= ABNORMAL_CLOSE
      this.closeReason ??= 'heartbeat'
      try {
        this.ws.terminate()
      } catch {
        // already gone
      }
      return
    }
    this.missedPongs++
    try {
      this.ws.ping()
    } catch {
      // closing
    }
  }

  // ---- runner side ----

  private async connect(handshake: Envelope): Promise<void> {
    let running: RunningRunner | null
    try {
      running = await this.ctx.ensureRunner(this)
    } catch (err) {
      this.log.error('Waking the runner failed', { event: 'gateway_wake_failed', err })
      this.close(INTERNAL_ERROR, 'internal_error')
      return
    }
    if (!running || this.state !== 'connecting') return
    this.runnerInstanceId = running.runnerInstanceId
    let token: string
    try {
      token = await this.ctx.signRunnerToken({
        sub: this.data.userId,
        org: this.data.orgId,
        ws: this.data.workspaceId,
        rid: running.runnerInstanceId,
        role: this.data.place.role,
        rights: this.data.place.rights,
        name: this.data.displayName.slice(0, 200),
        cid: this.data.connectionId,
      })
    } catch (err) {
      this.log.error('The runner token could not be signed', { event: 'gateway_token_failed', err })
      this.close(INTERNAL_ERROR, 'internal_error')
      return
    }
    if (this.state !== 'connecting') return
    const rewritten = rewriteHandshake(handshake, token)
    const started = performance.now()
    const deadline = Date.now() + this.ctx.upstreamTimeoutMs
    const readyAt = running.readyAt
    let upstream: Upstream
    try {
      upstream = await openUpstream(running.endpoint.rpcUrl, {
        tlsCa: this.ctx.tlsCa(),
        proxy: this.ctx.dialProxy ?? null,
        // OPS-04: the runner's spans join this connection's trace (server-core reads the upgrade's header)
        traceparent: `00-${this.span.traceId}-${this.span.spanId}-01`,
        timeoutMs: this.ctx.upstreamTimeoutMs,
        warmingUp: () => readyAt !== null && Date.now() - readyAt.getTime() < this.ctx.warmupMs,
        handlers: {
          onMessage: (data) => this.fromRunner(() => this.onRunnerMessage(data)),
          onClose: (code) => this.fromRunner(() => this.onRunnerClose(code)),
        },
      })
    } catch (err) {
      this.upstreamFailed(err instanceof UpstreamError ? err.reason : 'error', err instanceof UpstreamError ? err.closeCode : null, err)
      return
    }
    if (this.state !== 'connecting') {
      upstream.close(NORMAL_CLOSE, 'browser closed')
      return
    }
    this.upstream = upstream
    const { orgId, userId } = this.data
    const disabledBy = this.ctx.disabledBy
    this.relay = new Relay({
      place: this.data.place,
      capabilities: rewritten.capabilities,
      table: this.ctx.table,
      ...(disabledBy ? { disabledBy: (channel: string) => disabledBy(channel, orgId, userId) } : {}),
    })
    upstream.send(rewritten.text)
    this.ackTimer = setTimeout(
      () => {
        if (this.state === 'connecting') this.upstreamFailed('timeout', null)
      },
      Math.max(1, deadline - Date.now()),
    )
    this.ackStarted = started
  }

  /**
   * Nobody catches what a listener of a socket throws: it would end this service for everybody. What a runner sends may be made for that, such as an answer with a
   * hundred thousand lists inside each other, which can be read and not be written again. So it ends the connection that it came on.
   */
  private fromRunner(work: () => void): void {
    try {
      work()
    } catch (err) {
      this.log.error('What a runner sent could not be handled', { event: 'gateway_runner_message_failed', runner_instance_id: this.runnerInstanceId, err })
      this.close(CLOSE.runnerDisconnected, 'runner_message_failed')
    }
  }

  private onRunnerMessage(data: string | Buffer): void {
    if (this.state === 'closed' || this.state === 'lost' || this.closeCode !== null) return
    const text = asText(data)
    if (this.state === 'connecting') {
      const env = text === null ? null : parseEnvelope(text)
      if (!env) {
        this.upstreamFailed('not_json', null)
        return
      }
      if (env.type === 'handshake_ack') {
        if (this.ackTimer) clearTimeout(this.ackTimer)
        this.ackTimer = null
        this.ctx.metrics.upstreamConnect.observe(undefined, (performance.now() - this.ackStarted) / 1000)
        this.state = 'open'
        this.reachedOpen = true
        this.ackAtMs = Date.now()
        if (!this.sendBrowser(filterHandshakeAck(env, { id: this.data.userId, ...this.data.place }, this.ctx.config, this.ctx.table))) return
        this.ctx.metrics.messages.inc({ direction: 'to_browser', type: 'handshake_ack' })
        this.ctx.opened(this)
        const queued = this.queue
        this.queue = []
        for (const message of queued) {
          if (this.state !== 'open' || this.closeCode !== null) break
          this.relayFromBrowser(message)
        }
        return
      }
      if (env.type === 'error') {
        const code = (env.error as { code?: unknown } | undefined)?.code
        this.ctx.runnerRefused()
        this.upstreamFailed('handshake_refused', null, undefined, typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? code : undefined)
      }
      // anything else before the ack is not for the browser
      return
    }
    if (this.state !== 'open' || !this.relay) return
    const started = this.sample++ % RELAY_SAMPLE === 0 ? performance.now() : null
    if (text === null) {
      this.close(CLOSE.runnerDisconnected, 'runner_not_json')
      return
    }
    const v = this.relay.fromRunner(text)
    switch (v.act) {
      case 'forward':
        if (!this.sendBrowser(text)) return
        if ((this.taskStarts.size > 0 || this.chatStarts.size > 0 || this.projectReads.size > 0) && v.type !== 'request') this.noteTaskAnswer(text, v.type)
        this.ctx.metrics.messages.inc({ direction: 'to_browser', type: v.type })
        this.ctx.metrics.bytes.inc({ direction: 'to_browser' }, Buffer.byteLength(text))
        if (started !== null) this.ctx.metrics.relayLatency.observe({ direction: 'to_browser' }, (performance.now() - started) / 1000)
        return
      case 'answer_runner':
        this.upstream?.send(v.reply)
        this.ctx.metrics.messages.inc({ direction: 'to_runner', type: 'capability_unavailable' })
        return
      case 'drop':
        return
      case 'close':
        this.close(v.code, v.reason)
        return
    }
  }

  private onRunnerClose(code: number): void {
    if (this.state === 'closed' || this.closeCode !== null) return
    if (this.state === 'connecting') {
      // the runner refused the handshake (its token check, 4005) or went away before answering
      this.upstreamFailed('closed', code)
      return
    }
    if (this.state !== 'open') return
    this.state = 'lost'
    this.log.info('The runner connection closed', { event: 'gateway_upstream_closed', runner_instance_id: this.runnerInstanceId, close_code: code })
    void this.ctx
      .codeAfterRunnerLoss(this)
      .catch(() => CLOSE.runnerDisconnected)
      .then((closeCode) => this.close(closeCode, closeCode === CLOSE.workspaceUnavailable ? 'workspace_stopped' : 'runner_closed'))
  }

  private upstreamFailed(reason: string, closeCode: number | null, err?: unknown, runnerErrorCode?: string): void {
    if (this.closeCode !== null) return
    const fields = { event: 'gateway_upstream_failed', runner_instance_id: this.runnerInstanceId, reason, close_code: closeCode ?? undefined, runner_error_code: runnerErrorCode }
    if (reason === 'tls_ca_unreadable') this.log.error('The runner connection failed', { ...fields, err })
    else this.log.warn('The runner connection failed', fields)
    this.close(CLOSE.runnerDisconnected, 'upstream_failed')
  }

  // ---- closing ----

  /** Close the browser with `code` (once; later calls do nothing). The socket's close handler finishes the rest. */
  close(code: number, reason: string): void {
    if (this.closeCode !== null || this.state === 'closed') return
    this.closeCode = code
    this.closeReason = reason
    this.stopTimers()
    this.closeUpstream()
    try {
      this.ws.close(code, reason.slice(0, 120))
    } catch {
      // already closed
    }
  }

  /** The socket's close handler: idempotent. */
  onBrowserClose(code: number, reason: string): void {
    if (this.state === 'closed') return
    this.state = 'closed'
    this.stopTimers()
    this.closeUpstream()
    this.queue = []
    this.taskStarts.clear()
    this.chatStarts.clear()
    this.projectReads.clear()
    // The browser's own reason text is not kept (it is the browser's words); its code is.
    void reason
    this.ctx.closed(this, this.closeCode ?? code, this.closeReason ?? 'browser_closed')
  }

  private stopTimers(): void {
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    if (this.ackTimer) clearTimeout(this.ackTimer)
    this.handshakeTimer = null
    this.ackTimer = null
  }

  private closeUpstream(): void {
    const upstream = this.upstream
    if (!upstream || upstream.closed) return
    upstream.close(this.ctx.shuttingDown() ? GOING_AWAY : NORMAL_CLOSE, this.ctx.shuttingDown() ? 'gateway restarting' : 'browser closed')
  }
}
