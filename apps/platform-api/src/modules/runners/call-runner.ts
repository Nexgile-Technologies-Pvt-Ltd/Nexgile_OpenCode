/**
 * Platform services calling a workspace's runner (PLT-15 step 8): `callRunner` for a channel that answers, and
 * `subscribeRunner` for a push channel (such as SAG-01's `specs:agentJobFinished`). This is the only way a platform
 * service reaches a runner; the gateway (PLT-08) is for people.
 *
 * Each call:
 * 1. is refused before any network call when the channel is not in the service's entry of `PLATFORM_SERVICES`
 *    (`@nexgile/platform-client/internal`; the runner checks the same map) or `actingFor` is not a user id or an
 *    automation id: `RunnerCallError` `refused`. For somebody who has one chat of the workspace and nothing else (`actingFor.oneChat`, SHW-4) the same
 *    happens to every channel outside the list of `one-chat.ts`, and to a call on it that names another chat;
 * 2. with `wake` (the default) asks PLT-07's `ensureRunning(orgId, workspaceId, 'platform_call')`, which starts a
 *    stopped workspace and waits up to its start timeout (audited `workspace.started`, actor `platform:<service>`);
 *    without it, a workspace that is not running now is `workspace_unavailable`;
 * 3. opens (or reuses) a `WsRpcClient` to the runner's RPC endpoint with a token from `signWithPlatformKey`
 *    (`typ: nexgile-platform-call+jwt`, `PlatformCallClaims`: `sub: platform:<service>`, `act.sub` the person or
 *    `automation:<id>`, 60 s). A connection belongs to one runner instance, service and `act`; it is reused by the
 *    next call of the same three and closed after 60 s without a call or a subscription. It never reconnects by
 *    itself (a token is single use at the runner): the next call opens a new one. A runner opens its RPC listener a
 *    moment after it registers and answers health (the real runner loads its engine first, about a second), so while
 *    the instance is warming up (less than 30 s since it became ready) a connection refused before the handshake is
 *    opened again, with a new token and a short backoff: nothing was sent yet;
 *    A runner whose repositories are cloned for the first time opens its listener only when they are there, which takes
 *    minutes for a very large one. A caller that can wait says how long (`startingMs`): the connection is then opened
 *    again until the instance takes it or its heartbeat says that the clone is over, and `timeoutMs` counts from there.
 *    For the others the call fails with the detail `starting`, so that a page says that the agent starts;
 *    A call is sent only when the subscriptions of the same workspace, service and person that were asked for before it
 *    listen (or could not be opened): the runner may push its answer in the same moment;
 * 4. answers within `timeoutMs` (default 30 s, counted from when the runner is reached) or rejects with
 *    `RunnerCallError`. A call is never sent after its time is up.
 *
 * `RunnerCallError.reason`: `timeout`; `workspace_unavailable` (not running and not woken, the start failed or timed
 * out; `detail` is PLT-07's reason); `refused` (the allow-list here, the runner's handshake, or the runner refused the
 * channel: `detail` names which); `disconnected` (the connection could not be made or was lost); `runner_error` (the
 * runner's handler answered with an error: `detail` is its code). `callRunner` never retries a call it sent: a runner
 * channel may not be idempotent, so the service decides.
 *
 * With a `wss://` endpoint the runner's certificate is checked against RUNNER_TLS_CA_FILE when it is set, else
 * against the system's authorities; the check is never turned off. The file is read again when it changes, so a
 * rotated CA is trusted from the next connection on, without a restart (tls-ca-file.ts).
 *
 * Every call writes the log line `runner.platform_call` (`platform_service`, channel, workspace, runner instance,
 * acting for, duration, outcome) and counts `runner_platform_calls_total{service,channel,outcome}` (a service or
 * channel outside `PLATFORM_SERVICES` is counted as `unknown` or `other`). A subscription writes one line when it
 * opens (outcome `subscribed`, or why it could not) and one when it ends (`closed`, or why).
 */
import {
  actingForSubject,
  PLATFORM_CALL_MAX_LIFETIME_SECONDS,
  PLATFORM_CALL_TOKEN_TYP,
  PLATFORM_SERVICE_NAME,
  PLATFORM_SERVICES,
  PlatformCallClaims,
  platformServiceEntry,
  runnerTokenAudience,
  type PlatformCallActingFor,
  type PlatformServiceEntry,
} from '@nexgile/platform-client/internal'
import { oneChatRefusal } from '@nexgile/shared/protocol/one-chat'
import { WsRpcClient, type TransportConnectionState, type WsRpcClientOptions } from '@nexgile/server-core/transport/client'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import type { RunnerClock } from '../keys/runner-clock.ts'
import { WorkspaceUnavailableError } from './errors.ts'
import type { RunnerServices, RunningRunner } from './index.ts'
import { proxyTo, type RunnerEndpoint } from './provider.ts'
import { caFileReader } from './tls-ca-file.ts'

export const DEFAULT_CALL_TIMEOUT_MS = 30_000
/** The longest `timeoutMs` a call may ask for. */
export const MAX_CALL_TIMEOUT_MS = 600_000
/** A connection with no call and no subscription for this long is closed. */
export const IDLE_CONNECTION_MS = 60_000
/** Longest wait for the runner's handshake answer (within the call's own timeout). */
export const CONNECT_TIMEOUT_MS = 10_000
/** How long after an instance became ready a refused connection is opened again (its listener may not be up yet). */
export const RUNNER_WARMUP_MS = 30_000
const WARMUP_RETRY_FIRST_MS = 100
const WARMUP_RETRY_MAX_MS = 1_000
/** The longest `startingMs` a call may ask for: the first clone of a repository ends after 10 minutes (NEXGILE_GIT_CLONE_TIMEOUT_MS). */
export const MAX_STARTING_MS = 660_000
const STARTING_RETRY_FIRST_MS = 250
const STARTING_RETRY_MAX_MS = 2_000
/** Pushes a subscription keeps while its reader is behind; older ones are dropped (and logged once). */
export const SUBSCRIPTION_BUFFER = 1000

export type RunnerCallFailure = 'timeout' | 'workspace_unavailable' | 'refused' | 'disconnected' | 'runner_error'

/** Why a call to a runner did not answer. The calling service maps it to its own answer. */
export class RunnerCallError extends Error {
  readonly code = 'runner_call_failed'
  constructor(
    readonly reason: RunnerCallFailure,
    message: string,
    /** More about it: PLT-07's reason, the refusal (`channel_not_allowed`, `handshake_refused`, a runner code), the runner's error code. */
    readonly detail: string | null = null,
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'RunnerCallError'
  }
}

export interface RunnerCallTarget {
  orgId: string
  workspaceId: string
}

export interface RunnerCallOptions {
  /** The calling service: a key of `PLATFORM_SERVICES`. */
  service: string
  /** The person or automation the call acts for (`act.sub` of the token; the runner logs it). */
  actingFor: PlatformCallActingFor
  /** From when the runner is reached to the answer (default 30 s, at most 10 minutes). */
  timeoutMs?: number
  /** Start a stopped workspace first (default true). `unless_stopped`: only one that fell asleep by itself, because whoever stopped it wants it to rest. */
  wake?: boolean | 'unless_stopped'
  /** How long to wait, before `timeoutMs` counts, for a runner that still gets its repositories (default 0, at most 11 minutes). */
  startingMs?: number
  /** Ends that wait: the call rejects with `disconnected` (`stopped`). */
  signal?: AbortSignal
  /** Such calls come several times in a second: one that succeeded is counted, and gets no line in the log (MCH-2). */
  isOften?: boolean
}

export interface SubscribeRunnerOptions extends Omit<RunnerCallOptions, 'timeoutMs' | 'startingMs'> {
  /** Ends the subscription. */
  signal?: AbortSignal
  /** For opening the connection (default 30 s). */
  timeoutMs?: number
}

/** `T` is what the caller expects the channel to answer (`unknown` unless given: it is never inferred from where the answer goes). */
export type CallRunner = <T = unknown>(target: RunnerCallTarget, channel: string, args: readonly unknown[], opts: RunnerCallOptions) => Promise<NoInfer<T>>
export type SubscribeRunner = (target: RunnerCallTarget, channel: string, opts: SubscribeRunnerOptions) => AsyncIterable<unknown>

/** What a service that calls runners takes as a dependency (`createFakeRunnerCalls` gives the same shape for tests). */
export interface RunnerCallDeps {
  callRunner: CallRunner
  subscribeRunner: SubscribeRunner
}

export interface RunnerCalls extends RunnerCallDeps {
  /** Open connections (tests, the shutdown log). */
  openConnections(): number
  /** Closes every connection; calls and subscriptions on them end `disconnected`. */
  close(): void
}

/** The part of a `WsRpcClient` a connection uses (tests give their own). */
export interface RunnerRpcClient {
  connect(): void
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, callback: (...args: unknown[]) => void): () => void
  onConnectionStateChanged(callback: (state: TransportConnectionState) => void): () => void
  getConnectionState(): TransportConnectionState
  destroy(): void
}

export interface RunnerCallsOptions {
  runners: Pick<RunnerServices, 'ensureRunning' | 'runningEndpoint'>
  /** PLT-09's `signWithPlatformKey`. */
  sign: (payload: Record<string, unknown>, opts: { typ: string; maxLifetimeSeconds: number }) => Promise<string>
  /** `iss` of the tokens: PLATFORM_PUBLIC_URL. */
  issuer: string
  /** RUNNER_TLS_CA_FILE (null: the system's authorities). */
  tlsCaFile: string | null
  /** RUNNER_DIAL_PROXY: an HTTP proxy of this machine the connection to a runner is opened through; null or absent: none. */
  dialProxy?: string | null
  logger: Logger
  metrics: { runnerPlatformCalls: Counter }
  now?: () => number
  /** The time of the tokens, which looks at the database's clock after a runner refused one (LST-4); `now` by default. */
  clock?: Pick<RunnerClock, 'now' | 'look'>
  /** The allow-list (tests); `PLATFORM_SERVICES` by default. */
  services?: Readonly<Record<string, PlatformServiceEntry>>
  idleConnectionMs?: number
  connectTimeoutMs?: number
  /** RUNNER_WARMUP_MS by default (tests). */
  warmupMs?: number
  /** Makes the RPC client (tests). */
  createClient?: (url: string, options: WsRpcClientOptions) => RunnerRpcClient
}

/** Codes a runner answers when it refuses the caller or the channel (RUN-01, RUN-10). */
const REFUSAL_CODES = new Set(['AUTH_FAILED', 'NOT_OFFERED_IN_CLOUD', 'FORBIDDEN_ROLE', 'CHANNEL_NOT_FOUND', 'CAPABILITY_UNAVAILABLE'])
const TIMEOUT_CODES = new Set(['REQUEST_TIMEOUT', 'CLIENT_REQUEST_TIMEOUT'])

/** The entry of `service`, looking at own keys only (so `constructor` or `__proto__` never match). */
function serviceEntryOf(services: Readonly<Record<string, PlatformServiceEntry>>, service: string): PlatformServiceEntry | undefined {
  if (services === PLATFORM_SERVICES) return platformServiceEntry(service)
  return Object.prototype.hasOwnProperty.call(services, service) ? services[service] : undefined
}

/** For whom a call acts, as its token says it: `act.sub`, and with `chat` the one chat of the workspace that they have (SHW-4). */
interface Acting {
  sub: string
  chat?: string
}
const actingKey = ({ sub, chat }: Acting): string => (chat === undefined ? sub : `${sub}\u0000${chat}`)

/** For whom the call acts, or a refusal (`createFakeRunnerCalls` makes the same checks). `args`: for somebody with one chat, what they name is checked too. */
export function checkPlatformCall(
  services: Readonly<Record<string, PlatformServiceEntry>>, service: string, channel: string, kind: 'channel' | 'push', actingFor: PlatformCallActingFor, args: readonly unknown[] = [],
): { acting: Acting } {
  const entry = serviceEntryOf(services, service)
  if (!entry || !PLATFORM_SERVICE_NAME.test(service)) throw new RunnerCallError('refused', `${service.slice(0, 64)} is not a platform service (PLATFORM_SERVICES)`, 'service_unknown')
  const allowed = kind === 'channel' ? entry.channels : entry.pushes
  if (typeof channel !== 'string' || !allowed.includes(channel)) {
    throw new RunnerCallError('refused', `${String(channel).slice(0, 100)} is not a ${kind === 'channel' ? 'channel' : 'push'} the ${service} service may use (PLATFORM_SERVICES)`, kind === 'channel' ? 'channel_not_allowed' : 'push_not_allowed')
  }
  const chat = 'userId' in actingFor ? actingFor.oneChat : undefined
  const held = kind === 'push' && chat !== undefined ? 'channel' : oneChatRefusal(channel, args, chat)
  if (held) throw new RunnerCallError('refused', `${channel} is not a call that somebody with one chat may make${held === 'chat' ? ' for another chat' : ''}`, `one_chat_${held}`)
  try {
    return { acting: { sub: actingForSubject(actingFor), ...(chat !== undefined && { chat }) } }
  } catch (err) {
    throw new RunnerCallError('refused', err instanceof Error ? err.message : 'actingFor is not valid', 'acting_for_invalid')
  }
}

/** A call's `timeoutMs` (default 30 s), or a refusal when it is not 1 ms to 10 minutes. */
export function callTimeoutOf(ms: number | undefined): number {
  const value = ms ?? DEFAULT_CALL_TIMEOUT_MS
  if (!Number.isInteger(value) || value < 1 || value > MAX_CALL_TIMEOUT_MS) throw new RunnerCallError('refused', `timeoutMs must be a whole number of milliseconds from 1 to ${MAX_CALL_TIMEOUT_MS}`, 'timeout_invalid')
  return value
}

/** Maps what the RPC client threw to a `RunnerCallError`. */
export function runnerCallErrorOf(err: unknown, channel: string): RunnerCallError {
  if (err instanceof RunnerCallError) return err
  const e = err as { kind?: unknown; code?: unknown; message?: unknown } | null
  const message = typeof e?.message === 'string' ? e.message.slice(0, 500) : 'the runner call failed'
  if (e?.kind === 'auth' || e?.kind === 'protocol') return new RunnerCallError('refused', `The runner refused the connection: ${message}`, e.kind === 'auth' ? 'handshake_refused' : 'protocol', { cause: err })
  if (typeof e?.kind === 'string') return new RunnerCallError('disconnected', `The runner could not be reached: ${message}`, e.kind, { cause: err })
  if (typeof e?.code === 'string') {
    if (REFUSAL_CODES.has(e.code)) return new RunnerCallError('refused', `The runner refused ${channel}: ${message}`, e.code, { cause: err })
    if (TIMEOUT_CODES.has(e.code)) return new RunnerCallError('timeout', `${channel} timed out on the runner`, e.code, { cause: err })
    return new RunnerCallError('runner_error', `The runner answered ${channel} with an error: ${message}`, e.code.slice(0, 64), { cause: err })
  }
  if (message.startsWith('Request timeout')) return new RunnerCallError('timeout', `${channel} timed out`, null, { cause: err })
  return new RunnerCallError('disconnected', `The connection to the runner was lost: ${message}`, null, { cause: err })
}

interface Connection {
  key: string
  client: RunnerRpcClient
  /** Settles when the handshake is answered. */
  ready: Promise<void>
  calls: number
  subscriptions: number
  idleTimer: ReturnType<typeof setTimeout> | null
  closed: boolean
  /** Told when the connection ends (subscriptions end `disconnected`). */
  onClose: Set<(error: RunnerCallError) => void>
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
const sleepUnless = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    if (signal?.aborted) done()
    else signal?.addEventListener('abort', done)
  })

export function createRunnerCalls(o: RunnerCallsOptions): RunnerCalls {
  const now = o.now ?? Date.now
  const services: Readonly<Record<string, PlatformServiceEntry>> = o.services ?? PLATFORM_SERVICES
  const idleMs = o.idleConnectionMs ?? IDLE_CONNECTION_MS
  const connectTimeoutMs = o.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
  const warmupMs = o.warmupMs ?? RUNNER_WARMUP_MS
  const createClient = o.createClient ?? ((url, options) => new WsRpcClient(url, options))
  const pool = new Map<string, Connection>()
  /** Connections being opened (their token being signed), by the same key as `pool`. */
  const opening = new Map<string, Promise<Connection>>()
  /** Subscriptions that are being opened, by workspace, service and person. */
  const subscribing = new Map<string, Set<Promise<void>>>()
  /** Read again when the file changes: a rotated CA is trusted from the next connection on (tls-ca-file.ts). */
  const caText = caFileReader(o.tlsCaFile, () => new RunnerCallError('disconnected', `RUNNER_TLS_CA_FILE cannot be read: ${o.tlsCaFile}`, 'tls_ca_unreadable'))

  const metricLabels = (service: string, channel: string, outcome: string) => {
    const entry = serviceEntryOf(services, service)
    const known = !!entry && (entry.channels.includes(channel) || entry.pushes.includes(channel))
    return { service: entry ? service : 'unknown', channel: known ? channel : 'other', outcome }
  }

  function record(target: RunnerCallTarget, service: string, channel: string, actSub: string | null, runnerInstanceId: string | null, started: number, outcome: string, detail: string | null, count = true, isLogged = true): void {
    if (count) o.metrics.runnerPlatformCalls.inc(metricLabels(service, channel, outcome))
    if (!isLogged) return
    const fields = {
      event: 'runner.platform_call',
      platform_service: service.slice(0, 64),
      channel: channel.slice(0, 100),
      org_id: target.orgId,
      workspace_id: target.workspaceId,
      runner_instance_id: runnerInstanceId,
      acting_for: actSub,
      duration_ms: Math.round(performance.now() - started),
      outcome,
      ...(detail ? { detail: detail.slice(0, 100) } : {}),
    }
    if (outcome === 'ok' || outcome === 'subscribed' || outcome === 'closed') o.logger.info('A platform service called a runner', fields)
    else o.logger.warn('A platform call to a runner did not succeed', fields)
  }

  async function reach(target: RunnerCallTarget, service: string, wake: boolean | 'unless_stopped'): Promise<RunningRunner> {
    try {
      if (wake) {
        return await o.runners.ensureRunning(target.orgId, target.workspaceId, 'platform_call', {
          actor: { type: 'system', id: `platform:${service}` }, ...(wake === 'unless_stopped' ? { unlessStopped: true } : {}),
        })
      }
      const running = await o.runners.runningEndpoint(target.orgId, target.workspaceId)
      if (!running) throw new RunnerCallError('workspace_unavailable', 'The workspace is not running, and the call asked not to wake it', 'not_running')
      return running
    } catch (err) {
      if (err instanceof RunnerCallError) throw err
      if (err instanceof WorkspaceUnavailableError) throw new RunnerCallError('workspace_unavailable', `The workspace's runner is not available: ${err.reason}`, err.reason, { cause: err })
      throw new RunnerCallError('workspace_unavailable', "The workspace's runner could not be looked up", 'error', { cause: err })
    }
  }

  function closeConnection(conn: Connection, error: RunnerCallError): void {
    if (conn.closed) return
    conn.closed = true
    if (conn.idleTimer) clearTimeout(conn.idleTimer)
    if (pool.get(conn.key) === conn) pool.delete(conn.key)
    for (const tell of [...conn.onClose]) tell(error)
    conn.onClose.clear()
    try {
      conn.client.destroy()
    } catch {
      // already gone
    }
  }

  function release(conn: Connection): void {
    if (conn.closed || conn.calls > 0 || conn.subscriptions > 0) return
    if (conn.idleTimer) clearTimeout(conn.idleTimer)
    conn.idleTimer = setTimeout(() => closeConnection(conn, new RunnerCallError('disconnected', 'The idle connection was closed', 'idle')), idleMs)
    conn.idleTimer.unref?.()
  }

  /**
   * The pooled connection of the runner instance, service and person, or a new one. Two callers that ask at once share
   * the one being opened (signing its token takes a moment): a subscription and the call that follows it must use the
   * same connection, because a runner answers some channels with a push to the connection that asked (SAG-01's
   * `specs:agentJobFinished`).
   */
  async function open(target: RunnerCallTarget, running: RunningRunner, service: string, acting: Acting): Promise<Connection> {
    const key = `${running.runnerInstanceId}\u0000${running.endpoint.rpcUrl}\u0000${service}\u0000${actingKey(acting)}`
    for (;;) {
      const existing = pool.get(key) ?? (await opening.get(key)?.catch(() => null))
      if (existing && !existing.closed) {
        if (existing.idleTimer) clearTimeout(existing.idleTimer)
        existing.idleTimer = null
        return existing
      }
      if (!opening.has(key)) break
    }
    const made = openNew(target, running, service, acting, key)
    opening.set(key, made)
    try {
      return await made
    } finally {
      if (opening.get(key) === made) opening.delete(key)
    }
  }

  async function openNew(target: RunnerCallTarget, running: RunningRunner, service: string, acting: Acting, key: string): Promise<Connection> {
    const endpoint: RunnerEndpoint = running.endpoint
    const secure = endpoint.rpcUrl.startsWith('wss://')
    if (!secure && !endpoint.rpcUrl.startsWith('ws://')) throw new RunnerCallError('disconnected', 'The runner endpoint is not a WebSocket URL', 'endpoint_invalid')
    const ca = secure ? caText() : null
    const iat = Math.floor((o.clock?.now() ?? now()) / 1000)
    const claims = PlatformCallClaims.parse({
      iss: o.issuer,
      aud: runnerTokenAudience(target.workspaceId),
      sub: `platform:${service}`,
      act: { sub: acting.sub, ...(acting.chat !== undefined && { chat: acting.chat }) },
      org: target.orgId,
      ws: target.workspaceId,
      rid: running.runnerInstanceId,
      scope: 'platform_call',
      jti: crypto.randomUUID(),
      iat,
      exp: iat + PLATFORM_CALL_MAX_LIFETIME_SECONDS,
    })
    const token = await o.sign(claims, { typ: PLATFORM_CALL_TOKEN_TYP, maxLifetimeSeconds: PLATFORM_CALL_MAX_LIFETIME_SECONDS })
    const client = createClient(endpoint.rpcUrl, {
      token,
      mode: 'remote',
      autoReconnect: false,
      connectTimeout: connectTimeoutMs,
      // Each call has its own timer; this one only bounds a request whose caller gave up.
      requestTimeout: MAX_CALL_TIMEOUT_MS,
      ...(ca ? { tlsCa: ca } : {}),
      ...proxyTo(endpoint.rpcUrl, o.dialProxy),
    })
    const conn: Connection = { key, client, ready: Promise.resolve(), calls: 0, subscriptions: 0, idleTimer: null, closed: false, onClose: new Set() }
    conn.ready = new Promise<void>((resolve, reject) => {
      let connected = false
      client.onConnectionStateChanged((state) => {
        if (state.status === 'connected') {
          connected = true
          resolve()
        } else if (state.status === 'failed' || state.status === 'disconnected') {
          const error = runnerCallErrorOf(Object.assign(new Error(state.lastError?.message ?? 'connection closed'), connected ? {} : { kind: state.lastError?.kind ?? 'network', code: state.lastError?.code }), 'the connection')
          if (!connected) reject(error)
          closeConnection(conn, connected ? new RunnerCallError('disconnected', 'The connection to the runner was lost', state.lastClose?.code ? `close_${state.lastClose.code}` : null) : error)
        }
      })
    })
    conn.ready.catch(() => {})
    pool.set(key, conn)
    client.connect()
    return conn
  }

  const listenerKey = (target: RunnerCallTarget, service: string, acting: Acting) => `${target.orgId}\u0000${target.workspaceId}\u0000${service}\u0000${actingKey(acting)}`

  /** Notes a subscription that is being opened, until it listens or could not be opened. */
  function listenFrom(target: RunnerCallTarget, service: string, acting: Acting, opened: Promise<void>): Promise<void> {
    const key = listenerKey(target, service, acting)
    const pending = subscribing.get(key) ?? new Set()
    subscribing.set(key, pending.add(opened))
    const over = () => {
      pending.delete(opened)
      if (pending.size === 0 && subscribing.get(key) === pending) subscribing.delete(key)
    }
    opened.then(over, over)
    return opened
  }

  /**
   * Waits for the subscriptions of the same service, person and workspace that were asked for before a call and are
   * still being opened. The call may be answered with a push at once (a job whose answer the runner has already), and
   * a push that nobody listens to is lost.
   */
  async function listening(target: RunnerCallTarget, service: string, acting: Acting): Promise<void> {
    const pending = subscribing.get(listenerKey(target, service, acting))
    if (pending) await Promise.allSettled([...pending])
  }

  const warmingUp = (running: RunningRunner): boolean => running.readyAt !== null && now() - running.readyAt.getTime() < warmupMs

  /**
   * A workspace that starts again soon may stand at the address of the start before. The runner there refuses a token that names the other one, which says
   * nothing about its version.
   */
  async function isReplaced(target: RunnerCallTarget, called: RunningRunner): Promise<boolean> {
    const there = await o.runners.runningEndpoint(target.orgId, target.workspaceId).catch(() => called)
    return there?.runnerInstanceId !== called.runnerInstanceId
  }

  /**
   * `open`, then the handshake. While the instance is warming up, a connection refused before the handshake (nothing
   * listening yet: `disconnected` `network`) is opened again with a backoff of 100 ms doubling to 1 s, until the
   * warm-up ends or the caller's time is up; any other failure is final.
   */
  async function connect(target: RunnerCallTarget, running: RunningRunner, service: string, acting: Acting, expired: () => boolean): Promise<Connection> {
    let delay = WARMUP_RETRY_FIRST_MS
    let hadRightTime = false
    for (;;) {
      const conn = await open(target, running, service, acting)
      try {
        await conn.ready
        return conn
      } catch (err) {
        const e = runnerCallErrorOf(err, 'the connection')
        if (e.detail === 'handshake_refused' && await isReplaced(target, running)) throw new RunnerCallError('disconnected', 'The workspace was started again while it was called', 'runner_replaced', { cause: e })
        // the clock of this program was wrong, which says nothing about the version of the runner either
        if (e.detail === 'handshake_refused' && !hadRightTime && await o.clock?.look()) {
          hadRightTime = true
          continue
        }
        if (e.reason !== 'disconnected' || e.detail !== 'network' || !warmingUp(running) || expired()) throw e
      }
      await new Promise((resolve) => setTimeout(resolve, delay))
      delay = Math.min(delay * 2, WARMUP_RETRY_MAX_MS)
      if (expired()) throw new RunnerCallError('timeout', 'The runner did not open its connection in time')
    }
  }

  /**
   * `reach`, and with `startingMs` the wait for an instance that is still starting: its connection is opened again
   * until it answers, has started, stops, or the time is up. Nothing is sent meanwhile; the call that follows uses the
   * connection, or meets the same refusal.
   */
  async function reachStarted(target: RunnerCallTarget, service: string, acting: Acting, opts: RunnerCallOptions): Promise<RunningRunner> {
    let running = await reach(target, service, opts.wake ?? true)
    const end = performance.now() + Math.min(opts.startingMs ?? 0, MAX_STARTING_MS)
    for (let delay = STARTING_RETRY_FIRST_MS; running.starting === true && performance.now() < end; delay = Math.min(delay * 2, STARTING_RETRY_MAX_MS)) {
      try {
        await (await open(target, running, service, acting)).ready
        break
      } catch (err) {
        const e = runnerCallErrorOf(err, 'the connection')
        if (e.reason !== 'disconnected' || e.detail !== 'network') throw e
      }
      await sleepUnless(delay, opts.signal)
      if (opts.signal?.aborted) throw new RunnerCallError('disconnected', 'The caller stopped waiting for the runner to start', 'stopped')
      running = await reach(target, service, false)
    }
    return running
  }

  /** Rejects with `timeout` after `ms`, unless `work` settles first; `work` is told when the time is up. */
  async function within<T>(ms: number, channel: string, work: (expired: () => boolean) => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    let over = false
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        over = true
        reject(new RunnerCallError('timeout', `${channel} did not answer within ${ms} ms`))
      }, ms)
    })
    try {
      return await Promise.race([work(() => over), expired])
    } finally {
      clearTimeout(timer)
    }
  }

  const callRunner: CallRunner = async <T,>(target: RunnerCallTarget, channel: string, args: readonly unknown[], opts: RunnerCallOptions): Promise<T> => {
    const started = performance.now()
    const service = String(opts.service)
    let actSub: string | null = null
    let runnerInstanceId: string | null = null
    /** Known to be still starting, and it took no connection yet. */
    let starting = false
    try {
      const { acting } = checkPlatformCall(services, service, channel, 'channel', opts.actingFor, args)
      actSub = acting.sub
      const timeoutMs = callTimeoutOf(opts.timeoutMs)
      const running = await reachStarted(target, service, acting, opts)
      runnerInstanceId = running.runnerInstanceId
      starting = running.starting === true
      const result = await within(timeoutMs, channel, async (expired) => {
        const conn = await connect(target, running, service, acting, expired)
        starting = false
        conn.calls++
        try {
          await listening(target, service, acting)
          // The caller was told `timeout` while the connection opened: the call is not sent.
          if (expired()) throw new RunnerCallError('timeout', `${channel} did not answer within ${timeoutMs} ms`)
          return (await conn.client.invoke(channel, ...args)) as T
        } catch (err) {
          throw runnerCallErrorOf(err, channel)
        } finally {
          conn.calls--
          release(conn)
        }
      })
      record(target, service, channel, actSub, runnerInstanceId, started, 'ok', null, true, !opts.isOften)
      return result
    } catch (err) {
      const failed = runnerCallErrorOf(err, channel)
      const e = starting && (failed.reason === 'timeout' || (failed.reason === 'disconnected' && failed.detail === 'network')) ? new RunnerCallError(failed.reason, 'The runner is still starting', 'starting', { cause: failed }) : failed
      record(target, service, channel, actSub, runnerInstanceId, started, e.reason, e.detail)
      throw e
    }
  }

  const subscribeRunner: SubscribeRunner = (target, channel, opts) => {
    const service = String(opts.service)
    const started = performance.now()
    let checked: { acting: Acting }
    try {
      checked = checkPlatformCall(services, service, channel, 'push', opts.actingFor)
      callTimeoutOf(opts.timeoutMs)
    } catch (err) {
      const e = runnerCallErrorOf(err, channel)
      record(target, service, channel, null, null, started, e.reason, e.detail)
      throw e
    }
    return {
      [Symbol.asyncIterator](): AsyncIterator<unknown> {
        const queue: unknown[] = []
        let waiting: { resolve: (r: IteratorResult<unknown>) => void; reject: (e: unknown) => void } | null = null
        let ended: { error: RunnerCallError | null } | null = null
        let conn: Connection | null = null
        let off: (() => void) | null = null
        let dropped = false
        let runnerInstanceId: string | null = null
        let opened: Promise<void> | null = null

        const finish = (error: RunnerCallError | null) => {
          if (ended) return
          ended = { error }
          off?.()
          opts.signal?.removeEventListener('abort', onAbort)
          if (conn) {
            conn.onClose.delete(onClose)
            conn.subscriptions--
            release(conn)
          }
          if (conn) record(target, service, channel, checked.acting.sub, runnerInstanceId, started, error ? error.reason : 'closed', error?.detail ?? null, false)
          if (waiting) {
            const w = waiting
            waiting = null
            if (error) w.reject(error)
            else w.resolve({ value: undefined, done: true })
          }
        }
        const onAbort = () => finish(null)
        const onClose = (error: RunnerCallError) => finish(error)

        const start = async () => {
          if (opts.signal?.aborted) return finish(null)
          opts.signal?.addEventListener('abort', onAbort, { once: true })
          try {
            const running = await reach(target, service, opts.wake ?? true)
            runnerInstanceId = running.runnerInstanceId
            const c = await within(callTimeoutOf(opts.timeoutMs), channel, async (expired) => {
              const c = await connect(target, running, service, checked.acting, expired)
              if (expired()) {
                release(c)
                throw new RunnerCallError('timeout', `${channel} did not open in time`)
              }
              c.subscriptions++
              return c
            })
            if (ended) {
              c.subscriptions--
              release(c)
              return
            }
            conn = c
            conn.onClose.add(onClose)
            off = conn.client.on(channel, (...payload: unknown[]) => {
              const value = payload.length <= 1 ? payload[0] : payload
              if (waiting) {
                const w = waiting
                waiting = null
                w.resolve({ value, done: false })
                return
              }
              queue.push(value)
              if (queue.length > SUBSCRIPTION_BUFFER) {
                queue.shift()
                if (!dropped) {
                  dropped = true
                  o.logger.warn('A runner subscription dropped pushes its reader had not taken', { event: 'runner_subscription_dropped', platform_service: service, channel, workspace_id: target.workspaceId })
                }
              }
            })
            record(target, service, channel, checked.acting.sub, runnerInstanceId, started, 'subscribed', null)
          } catch (err) {
            const e = runnerCallErrorOf(err, channel)
            record(target, service, channel, checked.acting.sub, runnerInstanceId, started, e.reason, e.detail)
            ended = { error: e }
            opts.signal?.removeEventListener('abort', onAbort)
            throw e
          }
        }

        const nextPush = async (): Promise<IteratorResult<unknown>> => {
          opened ??= listenFrom(target, service, checked.acting, start())
          await opened
          if (queue.length > 0) return { value: queue.shift(), done: false }
          if (ended) {
            if (ended.error) throw ended.error
            return { value: undefined, done: true }
          }
          return new Promise((resolve, reject) => {
            waiting = { resolve, reject }
          })
        }

        return {
          next(): Promise<IteratorResult<unknown>> {
            const push = nextPush()
            // Who reads writes the push before this one down first, and the connection may be lost meanwhile: they hear it when they look. Without
            // this the failure had nobody yet, and Bun ends the process for that.
            push.catch(() => {})
            return push
          },
          async return(): Promise<IteratorResult<unknown>> {
            finish(null)
            return { value: undefined, done: true }
          },
        }
      },
    }
  }

  return {
    callRunner,
    subscribeRunner,
    openConnections: () => pool.size,
    close() {
      for (const conn of [...pool.values()]) closeConnection(conn, new RunnerCallError('disconnected', 'platform-api is shutting down', 'shutdown'))
    },
  }
}
