/**
 * The runner gateway (PLT-08): `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/rpc`, the one door from a person's
 * browser to their workspace's runner. docs/cloud/runner-gateway.md describes it for clients and operators.
 *
 * `createGateway(deps)` returns the WebSocket route main.ts registers on the public listener (kind `gateway`) and the
 * instance's bookkeeping: its open connections, the heartbeat (30 s), the `gateway_connections` touch (30 s), the
 * session and access re-check (60 s), the revocation listeners, and the shutdown hook.
 *
 * Upgrade checks, in this order, each answered as plain HTTP before any upgrade:
 * 1. `Origin` exactly one of PLATFORM_ALLOWED_ORIGINS (403; a missing Origin too), `Sec-Fetch-Site`, when sent,
 *    `same-origin` or `same-site` (403); a GET with `Upgrade: websocket` (405, 400).
 * 2. The session cookie (PLT-03's authenticator: 401, with the cookie cleared when it is bad), then OPS-14's
 *    `requireLegalAcceptance` (403 `legal_not_accepted` until the person accepted the current legal documents).
 * 3. The upgrade rate (30 a minute per person, 1,200 per address; 429 with Retry-After). It runs before the database
 *    work of the next steps on purpose, so a client stuck in a reconnect loop costs a counter, not a transaction.
 * 4. `workspace.connect` (PLT-04, PLT-07's grant): 404 for a non-member or another organisation's workspace, 403
 *    for a member without access; a workspace being deleted is 404 and a failed one 409 `workspace_failed`.
 * 5. The connection limits (per person, workspace and organisation, counted in `gateway_connections` under advisory
 *    locks: 429 `too_many_connections`). The row is inserted here, in the authorization transaction.
 *
 * Token connections (HND-05, token.ts): the desktop app asks with `?auth=token` and sends an OAuth access token for
 * `/gateway` in its `handshake`; checks 1 to 3 become a 400 for a token in the address, the kill switch
 * `cloud.desktop_workspaces` (403) and the rate by address, and checks 4 and 5 run once the token is verified, with
 * close codes instead of HTTP answers (see `admitToken`).
 *
 * Closes are named in close-codes.ts; the table and what a client does after each is `GATEWAY_CLOSE_CODES`
 * (packages/platform-client/src/gateway.ts).
 */
import { hostname } from 'node:os'
import { GATEWAY_RESOURCE_PATH, gatewayCloseInfo, type PersonPlace, ROUTES, samePlace, writeAddress } from '@nexgile/platform-client'
import { orgHalted } from '../../authz/halted.ts'
import { recordActivity } from '../../audit/activity.ts'
import type { OAuthPrincipal, Principal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError, toErrorResponse } from '../../http/errors.ts'
import { requireLegalAcceptance } from '../../legal/acceptance.ts'
import { deniedError, hasToSignInThere } from '../../authz/authorize.ts'
import type { Logger } from '../../observability/logger.ts'
import { parseTraceparent } from '../../observability/tracing.ts'
import type { WebSocketRoute } from '../../server.ts'
import { type CameFrom, comesFrom, fromRequest, whereFrom } from '../address-lists/came-from.ts'
import { nextIdleExpiry, sessionState, shouldTouch } from '../identity/session-expiry.ts'
import { OAUTH_GRANT_REVOKED_CHANNEL } from '../oauth/grants.ts'
import { SESSION_REVOKED_CHANNEL } from '../identity/store.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../orgs/store.ts'
import { placeFor, WORKSPACE_ACCESS_CHANNEL } from '../runners/access.ts'
import { RUNNER_WARMUP_MS } from '../runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../runners/errors.ts'
import type { RunningRunner } from '../runners/index.ts'
import { getWorkspace, markWorkspaceActive } from '../runners/store.ts'
import { recordBreakGlass } from '../sso/break-glass.ts'
import { channelGates } from '../../flags/registry.ts'
import type { ChannelTable } from './channel-policy.ts'
import { ABNORMAL_CLOSE, CLOSE, INTERNAL_ERROR } from './close-codes.ts'
import { CONNECTING_QUEUE_MAX, GatewayConnection, UPSTREAM_QUEUE_MAX_BYTES, type ConnectionContext, type GatewayData, type GatewaySocket } from './connection.ts'
import { HANDSHAKE_TIMEOUT_MS } from './handshake.ts'
import { rateLimitedEnvelope, UserBuckets } from './limits.ts'
import { createGatewayMetrics, type ConnectionKind, type GatewayMetrics, type TokenHandshakeFailure } from './metrics.ts'
import { closeConnection, closeInstanceRows, reserveConnection, TOUCH_INTERVAL_MS, touchConnections } from './registry.ts'
import { DESKTOP_WORKSPACES_FLAG, hasTokenInQuery, msUntilExpiry, readTokenHandshake, TOKEN_FLAG_CHECK_MS, tokenFailure, wantsTokenConnection } from './token.ts'
import { tlsCaReader } from './upstream.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

export { GATEWAY_CLOSE_CODES } from '@nexgile/platform-client'
export { CLOSE } from './close-codes.ts'
export type { GatewayData } from './connection.ts'

export const GATEWAY_ROUTE = ROUTES['workspaces.rpc']
export const GATEWAY_KIND = 'gateway'
const PATH = /^\/api\/v1\/orgs\/([^/]+)\/workspaces\/([^/]+)\/rpc$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const UPGRADES_PER_MINUTE_PER_USER = 30
/** Everybody in an office has one address, and after an update of the service all of them connect again at once. */
export const UPGRADES_PER_MINUTE_PER_IP = 1_200
/** How long the runner may take to run when a connection wakes it, before the browser gets 4101. */
export const WAKE_BUDGET_MS = 5_000
export const WAKE_POLL_MS = 500
/** How long the runner connection may take to open and answer the handshake, before the browser gets 4103. */
export const UPSTREAM_TIMEOUT_MS = 5_000
export const HEARTBEAT_INTERVAL_MS = 30_000
export const RECHECK_INTERVAL_MS = 60_000
/** A reserved row whose socket never opened is closed with 1006 after this long. */
export const PENDING_OPEN_MS = 30_000
const RECHECK_CONCURRENCY = 8
/** A wake older than this no longer counts toward `gateway_wake_seconds`. */
const WAKE_METRIC_MAX_AGE_MS = 15 * 60_000

/**
 * OPS-04: the upgrade's W3C trace context: its `traceparent` header, else the web app's `traceparent` query parameter
 * (a browser cannot set headers on a WebSocket upgrade). Null when absent or malformed: the connection starts a trace.
 */
export function upgradeTraceparent(req: Request, url: URL): string | null {
  const parent = parseTraceparent(req.headers.get('traceparent')) ?? parseTraceparent(url.searchParams.get('traceparent'))
  return parent ? `00-${parent.traceId}-${parent.parentSpanId}-01` : null
}

export interface GatewayOptions {
  /** This instance in `gateway_connections.instance_id` (default: host, process id and a random part). */
  instanceId?: string
  handshakeTimeoutMs?: number
  wakeBudgetMs?: number
  wakePollMs?: number
  upstreamTimeoutMs?: number
  upstreamQueueMaxBytes?: number
  heartbeatMs?: number
  touchMs?: number
  recheckMs?: number
  /** How often token connections read `cloud.desktop_workspaces` (HND-05; default 10 s). */
  flagCheckMs?: number
  warmupMs?: number
  pendingOpenMs?: number
  /** false: no intervals (tests call the ticks themselves). */
  timers?: boolean
  /** The channel table (default RUN-10's `CLOUD_CHANNELS`). */
  table?: ChannelTable
  metrics?: GatewayMetrics
}

export interface Gateway {
  route: WebSocketRoute<GatewayData>
  instanceId: string
  metrics: GatewayMetrics
  /** Open connections on this instance. */
  readonly size: number
  connections(): GatewayConnection[]
  /** Start the listeners and the intervals. */
  start(): Promise<void>
  /** Close every connection with 4108, its runner connection with 1001, and mark the rows closed. */
  shutdown(): Promise<void>
  heartbeatTick(): void
  touchTick(): Promise<void>
  recheckTick(): Promise<void>
  /** Closes token connections while `cloud.desktop_workspaces` is off for them (HND-05; every 10 s). */
  flagTick(): void
  /** Resolves when the row updates, activity and audit writes started so far are done. */
  idle(): Promise<void>
}

type Refusal = { error: ApiError; outcome: string }

/** `gateway_closes_total`'s label: the standard codes and the gateway's own, anything else (a browser's 4xxx) `other`. */
function closeLabel(code: number): string {
  return (code >= 1000 && code <= 1015) || gatewayCloseInfo(code) ? String(code) : 'other'
}

export function createGateway(deps: AppDeps, options: GatewayOptions = {}): Gateway {
  const { config, db, logger } = deps
  const metrics = options.metrics ?? createGatewayMetrics(deps.metrics.registry)
  const instanceId = (options.instanceId ?? `${hostname().replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60)}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`).slice(0, 128)
  const log = logger.child({ component: 'gateway', instance_id: instanceId })
  const conns = new Map<string, GatewayConnection>()
  // OPS-04 "Task queue age": the oldest task start any connection of this instance still waits on
  metrics.taskStartPendingOldest.collect(() => {
    let oldest: number | null = null
    for (const conn of conns.values()) {
      const at = conn.oldestTaskStartMs
      if (at !== null && (oldest === null || at < oldest)) oldest = at
    }
    return oldest === null ? 0 : Math.max(0, (Date.now() - oldest) / 1000)
  })
  const pendingOpen = new Map<string, { orgId: string; timer: ReturnType<typeof setTimeout> }>()
  const orgsUsed = new Set<string>()
  const users = new UserBuckets()
  const wakeStarted = new Map<string, number>()
  const background = new Set<Promise<unknown>>()
  const tlsCa = tlsCaReader(config.runners.tlsCaFile)
  const wakeBudgetMs = options.wakeBudgetMs ?? WAKE_BUDGET_MS
  const wakePollMs = options.wakePollMs ?? WAKE_POLL_MS
  const now = () => new Date(deps.now())
  let shuttingDown = false
  let started = false
  const intervals: Array<ReturnType<typeof setInterval>> = []
  const subscriptions: Array<{ unlisten(): Promise<void> }> = []

  const track = (work: () => Promise<unknown>): void => {
    const p = work()
      .catch((err: unknown) => log.error('Gateway bookkeeping failed', { event: 'gateway_bookkeeping_failed', err }))
      .finally(() => background.delete(p))
    background.add(p)
  }

  const noteRunning = (workspaceId: string) => {
    const at = wakeStarted.get(workspaceId)
    if (at === undefined) return
    wakeStarted.delete(workspaceId)
    metrics.wake.observe(undefined, (Date.now() - at) / 1000)
  }

  // OPS-16: channels a feature flag gates (`gates.rpcChannels`), checked against the flag service's memory per call.
  const gatedChannels = channelGates()
  const ctx: ConnectionContext = {
    config: config.gateway,
    logger: log,
    metrics,
    table: options.table,
    disabledBy(channel, orgId, userId) {
      const keys = gatedChannels.get(channel)
      return keys ? deps.flags.firstDisabled(keys, { orgId, userId }) : null
    },
    handshakeTimeoutMs: options.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS,
    upstreamTimeoutMs: options.upstreamTimeoutMs ?? UPSTREAM_TIMEOUT_MS,
    warmupMs: options.warmupMs ?? RUNNER_WARMUP_MS,
    upstreamQueueMaxBytes: options.upstreamQueueMaxBytes ?? UPSTREAM_QUEUE_MAX_BYTES,
    shuttingDown: () => shuttingDown,
    signRunnerToken: (subject) => deps.keys.signRunnerToken(subject),
    runnerRefused: () => void deps.keys.runnerClock.look(),
    tlsCa,
    dialProxy: config.runners.dialProxy,
    async ensureRunner(conn): Promise<RunningRunner | null> {
      const { orgId, workspaceId, userId } = conn.data
      const waiting = () => conn.state === 'connecting' && conn.closeCode === null
      let running = await deps.runners.runningEndpoint(orgId, workspaceId)
      if (running) {
        noteRunning(workspaceId)
        return running
      }
      if (!waiting()) return null
      // OPS-04: a task this connection starts first counts as one started with the runner stopped (connection.ts)
      conn.wokeRunner = true
      try {
        if ((await deps.runners.wake(orgId, workspaceId, 'connect', { actor: { type: 'user', id: userId } })) === 'waiting') {
          // TIM-4: all are busy, and it starts by itself. The client comes back as it does for one that starts, and the workspace says its place.
          conn.close(CLOSE.workspaceStarting, 'workspace_in_line')
          return null
        }
      } catch (err) {
        if (!(err instanceof WorkspaceUnavailableError)) throw err
        conn.log.info('The workspace cannot run', { event: 'gateway_workspace_unavailable', reason: err.reason })
        conn.close(CLOSE.workspaceUnavailable, `workspace_${err.reason}`)
        return null
      }
      if (!wakeStarted.has(workspaceId)) wakeStarted.set(workspaceId, Date.now())
      const deadline = Date.now() + wakeBudgetMs
      for (;;) {
        if (!waiting()) return null
        const left = deadline - Date.now()
        if (left <= 0) {
          // The wake goes on in the background; the client reconnects with backoff (WEB-05 shows the state).
          conn.close(CLOSE.workspaceStarting, 'workspace_starting')
          return null
        }
        await Bun.sleep(Math.min(wakePollMs, left))
        if (!waiting()) return null
        running = await deps.runners.runningEndpoint(orgId, workspaceId)
        if (running) {
          noteRunning(workspaceId)
          return running
        }
      }
    },
    async codeAfterRunnerLoss(conn) {
      const ws = await db.withOrg(conn.data.orgId, (tx) => getWorkspace(tx, conn.data.workspaceId), { name: 'gateway.workspace_after_loss' })
      return !ws || ws.desiredState !== 'running' || ws.state !== 'running' ? CLOSE.workspaceUnavailable : CLOSE.runnerDisconnected
    },
    opened(conn) {
      const d = conn.data
      metrics.connects.inc({ result: 'opened' })
      conn.log.info('Gateway connection opened', { event: 'gateway_connection_opened', runner_instance_id: conn.runnerInstanceId, role: d.place.role })
      const runnerInstanceId = conn.runnerInstanceId
      if (!runnerInstanceId) return
      track(() =>
        db.withOrg(
          d.orgId,
          (tx) =>
            deps.auditSink.record(
              {
                action: 'workspace.connected',
                orgId: d.orgId,
                actor: { type: 'user', id: d.userId },
                target: { type: 'workspace', id: d.workspaceId },
                outcome: 'success',
                details: { connection_id: d.connectionId, runner_instance_id: runnerInstanceId, role: d.place.role },
                requestId: typeof conn.ws.data.requestId === 'string' ? conn.ws.data.requestId : null,
              },
              tx,
            ),
          { name: 'gateway.audit_connected' },
        ),
      )
    },
    notAllowed(conn, { action, reason }) {
      const d = conn.data
      track(() =>
        db.withOrg(
          d.orgId,
          (tx) =>
            deps.auditSink.record(
              {
                action: 'authz.denied', orgId: d.orgId, actor: { type: 'user', id: d.userId }, target: { type: 'workspace', id: d.workspaceId }, outcome: 'denied', details: { action, reason },
                requestId: typeof conn.ws.data.requestId === 'string' ? conn.ws.data.requestId : null, ip: d.from?.address ? writeAddress(d.from.address) : null, userAgent: d.from?.userAgent ?? null,
              },
              tx,
            ),
          { name: 'gateway.audit_not_allowed' },
        ),
      )
    },
    closed(conn, code, reason) {
      const d = conn.data
      if (conns.get(d.connectionId) === conn) {
        conns.delete(d.connectionId)
        users.release(d.userId)
        metrics.connectionsOpen.dec()
        if (d.connectionKind === 'token') metrics.tokenConnectionsOpen.dec()
      }
      const expiry = expiryTimers.get(d.connectionId)
      if (expiry) {
        clearTimeout(expiry)
        expiryTimers.delete(d.connectionId)
      }
      metrics.closes.inc({ kind: d.connectionKind, code: closeLabel(code) })
      // OPS-04's connect SLI: a handshake that never reached the runner's answer because the runner failed it (4103) or
      // the gateway did (1011); a stopped or starting workspace (4101, 4102), the browser leaving and refusals are not
      if (!conn.reachedOpen && (code === CLOSE.runnerDisconnected || code === INTERNAL_ERROR)) metrics.connects.inc({ result: 'failed' })
      if (d.connectionKind === 'token') conn.log.info('Gateway token connection closed', { event: 'gateway.token_closed', close_code: code, reason, grant_id: d.grantId ?? undefined })
      const durationMs = Date.now() - conn.openedAtMs
      conn.log.info('Gateway connection closed', {
        event: 'gateway_connection_closed',
        close_code: code,
        reason,
        duration_ms: durationMs,
        runner_instance_id: conn.runnerInstanceId ?? undefined,
        messages_in: conn.messagesIn,
        messages_out: conn.messagesOut,
        bytes_in: conn.bytesIn,
        bytes_out: conn.bytesOut,
      })
      conn.span.end(
        {
          'nexgile.connection_id': d.connectionId,
          'nexgile.org_id': d.orgId,
          'nexgile.workspace_id': d.workspaceId,
          'nexgile.user_id': d.userId,
          'nexgile.close_code': code,
          ...(conn.runnerInstanceId ? { 'nexgile.runner_instance_id': conn.runnerInstanceId } : {}),
        },
        code === INTERNAL_ERROR ? 500 : 101,
      )
      const at = now()
      track(async () => {
        await closeConnection(db, d.orgId, d.connectionId, code, at)
        if (!conn.reachedOpen) return
        await db.withOrg(
          d.orgId,
          async (tx) => {
            await recordActivity(tx, {
              orgId: d.orgId,
              actor: { type: 'user', id: d.userId },
              verb: 'workspace.disconnected',
              object: { type: 'workspace', id: d.workspaceId },
              workspaceId: d.workspaceId,
              visibility: 'resource',
              summary: { connectionId: d.connectionId, closeCode: Math.min(4999, Math.max(1000, code)), reason: reason.slice(0, 40), durationMs: Math.min(1_000_000_000, Math.max(0, durationMs)) },
            })
            // The idle time counts from the last connection, not from the idle check that last saw it.
            await markWorkspaceActive(tx, [d.workspaceId], at)
          },
          { name: 'gateway.disconnected' },
        )
      })
    },
  }

  // ---- upgrade ----

  const refuse = (requestLog: Logger, requestId: string, r: Refusal, userId?: string, kind: ConnectionKind = 'cookie'): Response => {
    metrics.upgrades.inc({ kind, outcome: r.outcome })
    requestLog.info('Gateway upgrade refused', { event: 'gateway_upgrade_refused', status: r.error.status, reason: r.outcome, route: GATEWAY_ROUTE.id, user_id: userId, connection_kind: kind })
    return toErrorResponse(r.error, requestId)
  }

  const recordDenied = async (input: { requestId: string; clientIp: string; userAgent: string | null; principal: Principal; orgId: string; workspaceId: string; status: number; reason: string }) => {
    try {
      await deps.audit.record({
        action: 'authz.denied',
        outcome: 'denied',
        status: input.status,
        routeId: GATEWAY_ROUTE.id,
        requestId: input.requestId,
        principal: input.principal,
        clientIp: input.clientIp,
        userAgent: input.userAgent,
        target: { org_id: input.orgId, workspace_id: input.workspaceId },
        details: { action: 'workspace.connect', reason: input.reason },
      })
    } catch (err) {
      log.error('Audit event could not be written', { event: 'audit_failed', route: GATEWAY_ROUTE.id, err })
    }
  }

  type Authorized =
    | { kind: 'ok'; place: PersonPlace; displayName: string }
    | { kind: 'gone' }
    | { kind: 'failed' }
    | { kind: 'no_access' }
    | { kind: 'limit'; limit: string; max: number }
    | { kind: 'denied'; status: number; error: ApiError }

  /**
   * PLT-08's checks 4 and 5 for a person (a session's, or a token's for a token connection): `workspace.connect`, the
   * workspace's state, and the connection limits, whose row is inserted in the same transaction. A refusal is audited
   * as `authz.denied` here; the caller answers it (HTTP for a cookie upgrade, a close code for a token connection).
   */
  const authorizeConnection = async (
    principal: Extract<Principal, { kind: 'user' }> | OAuthPrincipal,
    orgId: string,
    workspaceId: string,
    connectionId: string,
    req: { requestId: string; clientIp: string; userAgent: string | null; log: Logger },
  ): Promise<Authorized> => {
    const g = config.gateway
    const who = { orgId, userId: principal.userId }
    // CTL-5: a line is a door of its own, also for a program that never asked for the workspace before. A Git host that does not answer keeps nobody out who was in an hour ago
    await deps.rights.beforeWorkspace(who, workspaceId)
    const noPlace = async (): Promise<Authorized> => {
      const closed = await deps.rights.lineClosed(who, workspaceId)
      if (!closed?.isRepeat) await recordDenied({ requestId: req.requestId, clientIp: req.clientIp, userAgent: req.userAgent, principal, orgId, workspaceId, status: 403, reason: closed ? 'repository_rights' : 'resource' })
      return closed ? { kind: 'denied', status: 403, error: closed.error } : { kind: 'no_access' }
    }
    const result = await deps.authorizer.inOrg(
      principal,
      'workspace.connect',
      { orgId, resource: { type: 'workspace', id: workspaceId, orgId } },
      async ({ tx, breakGlass }) => {
        // PLT-18: an owner let in without the organisation's enforced identity provider, once per session.
        if (breakGlass) await recordBreakGlass(deps, tx, principal, breakGlass, { requestId: req.requestId, ip: req.clientIp, userAgent: req.userAgent, log: req.log })
        const ws = await getWorkspace(tx, workspaceId)
        if (!ws || ws.state === 'deleting' || ws.state === 'deleted' || ws.desiredState === 'deleted') return { kind: 'gone' as const }
        if (ws.state === 'failed') return { kind: 'failed' as const }
        const place = await placeFor(tx, workspaceId, principal.userId)
        if (!place) return { kind: 'no_access' as const }
        const [person] = await tx.named('gateway.person')<{ display_name: string | null; primary_email: string | null }>`
          select display_name, primary_email from users where id = ${principal.userId}`
        const reserved = await reserveConnection(
          tx,
          {
            id: connectionId,
            orgId,
            workspaceId,
            userId: principal.userId,
            sessionId: principal.kind === 'user' ? principal.sessionId : null,
            grantId: principal.kind === 'oauth' ? principal.grantId : null,
            instanceId,
          },
          { perUser: g.maxConnectionsPerUser, perWorkspace: g.maxConnectionsPerWorkspace, perOrg: g.maxConnectionsPerOrg },
          now(),
        )
        if (!reserved.ok) return { kind: 'limit' as const, limit: reserved.limit, max: reserved.max }
        return { kind: 'ok' as const, place, displayName: person?.display_name || person?.primary_email || '' }
      },
      { name: 'gateway.upgrade' },
    )
    if (!result.allowed) {
      let { status } = result.decision
      if (result.decision.reason === 'sso_required') deps.sso.metrics.enforcementRefusals.inc()
      // A workspace being deleted has no grants (403 from the resolver): it is answered as gone.
      if (status === 403 && result.decision.reason !== 'sso_required' && result.decision.reason !== 'address_refused') {
        const ws = await db.withOrg(orgId, (tx) => getWorkspace(tx, workspaceId), { name: 'gateway.workspace_denied' })
        if (!ws || ws.state === 'deleting' || ws.state === 'deleted' || ws.desiredState === 'deleted') status = 404
      }
      if (status === 403 && result.decision.reason === 'resource') return noPlace()
      if (!result.decision.isRepeat?.()) await recordDenied({ requestId: req.requestId, clientIp: req.clientIp, userAgent: req.userAgent, principal, orgId, workspaceId, status, reason: result.decision.reason })
      return { kind: 'denied', status, error: status === 404 ? new ApiError('not_found') : deniedError(result.decision, 'You were not added to this workspace.') }
    }
    return result.value.kind === 'no_access' ? noPlace() : result.value
  }

  /** A reserved row waits PENDING_OPEN_MS for its socket's `open` (a token connection's socket is open already). */
  const holdPendingOpen = (orgId: string, connectionId: string) => {
    orgsUsed.add(orgId)
    const timer = setTimeout(() => {
      if (!pendingOpen.delete(connectionId)) return
      track(() => closeConnection(db, orgId, connectionId, ABNORMAL_CLOSE, now()))
    }, options.pendingOpenMs ?? PENDING_OPEN_MS)
    pendingOpen.set(connectionId, { orgId, timer })
  }

  /** The upgrade's rate by person and by address (by address only for a token upgrade, whose person is not known yet). */
  const upgradeRateRefusal = async (subjects: ReadonlyArray<readonly ['user' | 'ip', number, string]>): Promise<ApiError | null> => {
    for (const [key, limit, subject] of subjects) {
      const hit = await deps.rateLimitStore.hit(`rl|${GATEWAY_ROUTE.id}|${key}|60|${subject}`, limit, 60)
      if (!hit.allowed) {
        const retryAfter = Math.max(1, Math.ceil((hit.resetAt - Date.now()) / 1000))
        deps.metrics.rateLimitRefusals.inc({ route: GATEWAY_ROUTE.id })
        return new ApiError('rate_limited', 'Too many connection attempts; try again later.', {
          headers: { 'Retry-After': String(retryAfter), 'RateLimit-Limit': String(limit * (deps.rateLimitStore.factor ?? 1)), 'RateLimit-Remaining': '0', 'RateLimit-Reset': String(retryAfter) },
          details: { retryAfterSeconds: retryAfter, reason: key === 'user' ? 'too_many_upgrades_user' : 'too_many_upgrades_ip' },
        })
      }
    }
    return null
  }

  /** The data of a socket before its person is known: a token connection until its handshake (`admitToken`). */
  const tokenSocketData = (connectionId: string, orgId: string, workspaceId: string, traceparent: string | null, from: CameFrom): GatewayData => ({
    connectionId,
    connectionKind: 'token',
    userId: '',
    sessionId: null,
    grantId: null,
    clientId: null,
    tokenExpiresAtMs: null,
    orgId,
    workspaceId,
    place: { role: 'viewer', rights: [] },
    displayName: '',
    traceparent,
    from,
    caller: null,
  })

  /** HND-05: the upgrade of a token connection (`?auth=token`; see the module comment and token.ts). */
  const tokenUpgrade = async (req: Request, match: RegExpExecArray | null, requestId: string, clientIp: string, requestLog: Logger): Promise<Response | { data: GatewayData }> => {
    const refuseToken = (error: ApiError, outcome: string) => refuse(requestLog, requestId, { error, outcome }, undefined, 'token')
    if (req.method !== 'GET') return refuseToken(new ApiError('method_not_allowed', undefined, { headers: { Allow: 'GET' } }), 'method')
    if ((req.headers.get('upgrade') ?? '').toLowerCase() !== 'websocket') return refuseToken(new ApiError('bad_request', 'Expected a WebSocket upgrade request.'), 'not_websocket')
    const orgId = match?.[1] ?? ''
    const workspaceId = match?.[2] ?? ''
    if (!UUID.test(orgId) || !UUID.test(workspaceId)) return refuseToken(new ApiError('not_found'), 'not_found')
    if (!deps.flags.isEnabled(DESKTOP_WORKSPACES_FLAG, { orgId })) {
      metrics.tokenHandshakeFailures.inc({ reason: 'disabled' })
      return refuseToken(new ApiError('feature_disabled', undefined, { details: { flag: DESKTOP_WORKSPACES_FLAG } }), 'feature_disabled')
    }
    const limited = await upgradeRateRefusal([['ip', UPGRADES_PER_MINUTE_PER_IP, `ip:${networkOf(clientIp)}`]])
    if (limited) return refuseToken(limited, 'rate_limited')
    metrics.upgrades.inc({ kind: 'token', outcome: 'accepted' })
    return { data: tokenSocketData(Bun.randomUUIDv7(), orgId.toLowerCase(), workspaceId.toLowerCase(), upgradeTraceparent(req, new URL(req.url)), fromRequest(req, clientIp, config.trustProxyHops)) }
  }

  const upgrade: WebSocketRoute<GatewayData>['upgrade'] = async (req, _server, meta) => {
    const { requestId, clientIp } = meta
    const requestLog = log.child({ request_id: requestId, route: GATEWAY_ROUTE.id })
    let kind: ConnectionKind = 'cookie'
    try {
      const url = new URL(req.url)
      const match = PATH.exec(url.pathname)
      if (wantsTokenConnection(url)) kind = 'token'
      // HND-05: a token never travels in the address, where a proxy or a log could keep it
      if (hasTokenInQuery(url)) {
        return refuse(requestLog, requestId, { error: new ApiError('bad_request', 'Send the token in the handshake message, never in the address.'), outcome: 'token_in_url' }, undefined, kind)
      }
      if (kind === 'token') return await tokenUpgrade(req, match, requestId, clientIp, requestLog)
      const origin = req.headers.get('origin')
      if (!origin || !config.allowedOrigins.includes(origin)) {
        return refuse(requestLog, requestId, { error: new ApiError('forbidden', 'This origin may not connect.'), outcome: 'origin' })
      }
      const fetchSite = req.headers.get('sec-fetch-site')
      if (fetchSite !== null && fetchSite !== 'same-origin' && fetchSite !== 'same-site') {
        return refuse(requestLog, requestId, { error: new ApiError('forbidden', 'Cross-site connections are refused.'), outcome: 'origin' })
      }
      if (req.method !== 'GET') return refuse(requestLog, requestId, { error: new ApiError('method_not_allowed', undefined, { headers: { Allow: 'GET' } }), outcome: 'method' })
      if ((req.headers.get('upgrade') ?? '').toLowerCase() !== 'websocket') {
        return refuse(requestLog, requestId, { error: new ApiError('bad_request', 'Expected a WebSocket upgrade request.'), outcome: 'not_websocket' })
      }

      let principal
      try {
        principal = await deps.authenticator.authenticate({ request: req, route: GATEWAY_ROUTE, requestId, clientIp, log: requestLog })
      } catch (err) {
        if (err instanceof ApiError) return refuse(requestLog, requestId, { error: err, outcome: err.status === 401 ? 'unauthenticated' : 'error' })
        throw err
      }
      if (principal.kind !== 'user') return refuse(requestLog, requestId, { error: new ApiError('unauthenticated'), outcome: 'unauthenticated' })
      const user = principal
      // OPS-14: a person who has not accepted the current legal documents gets no connection (403 legal_not_accepted)
      try {
        await requireLegalAcceptance(deps.legal, user, GATEWAY_ROUTE.id)
      } catch (err) {
        if (err instanceof ApiError) return refuse(requestLog, requestId, { error: err, outcome: 'legal_not_accepted' }, user.userId)
        throw err
      }

      const limited = await upgradeRateRefusal([
        ['user', UPGRADES_PER_MINUTE_PER_USER, `user:${user.userId}`],
        ['ip', UPGRADES_PER_MINUTE_PER_IP, `ip:${networkOf(clientIp)}`],
      ])
      if (limited) return refuse(requestLog, requestId, { error: limited, outcome: 'rate_limited' }, user.userId)

      const orgId = match?.[1] ?? ''
      const workspaceId = match?.[2] ?? ''
      if (!UUID.test(orgId) || !UUID.test(workspaceId)) {
        return refuse(requestLog, requestId, { error: new ApiError('not_found'), outcome: 'not_found' }, user.userId)
      }
      const connectionId = Bun.randomUUIDv7()
      const v = await authorizeConnection(user, orgId, workspaceId, connectionId, { requestId, clientIp, userAgent: req.headers.get('user-agent'), log: requestLog })
      switch (v.kind) {
        case 'denied':
          return refuse(requestLog, requestId, { error: v.error, outcome: v.status === 404 ? 'not_found' : 'forbidden' }, user.userId)
        case 'gone':
          return refuse(requestLog, requestId, { error: new ApiError('not_found'), outcome: 'not_found' }, user.userId)
        case 'failed':
          return refuse(
            requestLog,
            requestId,
            { error: new ApiError('conflict', 'The workspace failed to start; start it again first.', { details: { reason: 'workspace_failed' } }), outcome: 'workspace_failed' },
            user.userId,
          )
        case 'no_access':
          return refuse(requestLog, requestId, { error: new ApiError('forbidden', 'You were not added to this workspace.'), outcome: 'forbidden' }, user.userId)
        case 'limit':
          return refuse(
            requestLog,
            requestId,
            {
              error: new ApiError('rate_limited', `Too many open connections (${v.limit}: at most ${v.max}).`, { details: { reason: 'too_many_connections', limit: v.limit, max: v.max } }),
              outcome: 'too_many_connections',
            },
            user.userId,
          )
      }
      holdPendingOpen(orgId, connectionId)
      metrics.upgrades.inc({ kind: 'cookie', outcome: 'accepted' })
      return {
        data: {
          connectionId,
          connectionKind: 'cookie',
          userId: user.userId,
          sessionId: user.sessionId,
          grantId: null,
          clientId: null,
          tokenExpiresAtMs: null,
          orgId,
          workspaceId,
          place: v.place,
          displayName: v.displayName,
          traceparent: upgradeTraceparent(req, url),
          from: whereFrom(user),
          caller: user,
        },
      }
    } catch (err) {
      metrics.upgrades.inc({ kind, outcome: 'error' })
      throw err
    }
  }

  // ---- token connections before their person is known (HND-05) ----

  interface Admission {
    ws: GatewaySocket
    timer: ReturnType<typeof setTimeout> | null
    /** Messages after the handshake, while the token is checked (at most CONNECTING_QUEUE_MAX). */
    queue: Array<string | Buffer>
    started: boolean
    closed: boolean
  }
  const admitting = new Map<string, Admission>()
  const expiryTimers = new Map<string, ReturnType<typeof setTimeout>>()

  /** Closes a token connection that never became a GatewayConnection (no row, unless `reserved`). */
  const endAdmission = (a: Admission, code: number, reason: string, failure?: TokenHandshakeFailure) => {
    if (a.closed) return
    a.closed = true
    if (a.timer) clearTimeout(a.timer)
    admitting.delete(a.ws.data.connectionId)
    if (failure) metrics.tokenHandshakeFailures.inc({ reason: failure })
    metrics.closes.inc({ kind: 'token', code: closeLabel(code) })
    log.info('Gateway token connection closed', { event: 'gateway.token_closed', close_code: code, reason, connection_id: a.ws.data.connectionId, user_id: a.ws.data.userId || undefined })
    try {
      a.ws.close(code, reason)
    } catch {
      // the socket went already
    }
  }

  /**
   * A token connection's first message: the handshake with its token (token.ts), then PLT-08's checks 4 and 5 with the
   * token's person. Refusals close the socket: 4104 for a handshake the gateway cannot read, 4106 for a token that may
   * not connect or a person without access, 4102 for a workspace that cannot run or the kill switch, 4105 for the
   * connection limits. Accepted, the socket becomes a GatewayConnection that gets the handshake as a browser's.
   */
  const admitToken = async (a: Admission, first: string | Buffer): Promise<void> => {
    const d = a.ws.data
    const read = readTokenHandshake(first)
    if (!read.ok) {
      if (read.close === 'protocol') return endAdmission(a, CLOSE.protocolViolation, read.reason)
      return endAdmission(a, CLOSE.sessionEnded, read.reason, 'invalid_token')
    }
    const checked = await deps.oauth.verifier.check(read.token, `${config.publicUrl.replace(/\/+$/, '')}${GATEWAY_RESOURCE_PATH}`)
    const failure = tokenFailure(checked.outcome, checked.principal?.scopes ?? null)
    const principal = checked.principal && comesFrom(checked.principal, d.from)
    if (failure || !principal) return endAdmission(a, CLOSE.sessionEnded, failure ?? 'invalid_token', failure ?? 'invalid_token')
    if (a.closed) return
    if (!deps.flags.isEnabled(DESKTOP_WORKSPACES_FLAG, { orgId: d.orgId, userId: principal.userId })) {
      return endAdmission(a, CLOSE.workspaceUnavailable, 'feature_disabled', 'disabled')
    }
    try {
      await requireLegalAcceptance(deps.legal, principal, GATEWAY_ROUTE.id)
    } catch (err) {
      if (err instanceof ApiError) return endAdmission(a, CLOSE.sessionEnded, 'legal_not_accepted')
      throw err
    }
    const requestId = typeof d.requestId === 'string' ? d.requestId : ''
    const clientIp = typeof d.clientIp === 'string' ? d.clientIp : ''
    const requestLog = log.child({ request_id: requestId, route: GATEWAY_ROUTE.id, connection_id: d.connectionId })
    const v = await authorizeConnection(principal, d.orgId, d.workspaceId, d.connectionId, { requestId, clientIp, userAgent: null, log: requestLog })
    switch (v.kind) {
      case 'denied':
        return endAdmission(a, CLOSE.sessionEnded, v.error.code === 'address_refused' ? 'address_refused' : 'access_removed')
      case 'no_access':
        return endAdmission(a, CLOSE.sessionEnded, 'access_removed')
      case 'gone':
        return endAdmission(a, CLOSE.workspaceUnavailable, 'workspace_deleted')
      case 'failed':
        return endAdmission(a, CLOSE.workspaceUnavailable, 'workspace_failed')
      case 'limit':
        a.ws.send(rateLimitedEnvelope(60))
        return endAdmission(a, CLOSE.rateLimited, 'too_many_connections')
    }
    orgsUsed.add(d.orgId)
    if (a.closed) {
      // The desktop went while its token was checked: its row was reserved, so it is closed now.
      track(() => closeConnection(db, d.orgId, d.connectionId, ABNORMAL_CLOSE, now()))
      return
    }
    if (a.timer) clearTimeout(a.timer)
    admitting.delete(d.connectionId)
    Object.assign(d, {
      userId: principal.userId,
      grantId: principal.grantId,
      clientId: principal.clientId,
      tokenExpiresAtMs: principal.expiresAt * 1000,
      place: v.place,
      displayName: v.displayName,
      caller: principal,
    } satisfies Partial<GatewayData>)
    track(() =>
      db.withOrg(
        d.orgId,
        (tx) =>
          deps.auditSink.record(
            {
              action: 'gateway.token_connected',
              orgId: d.orgId,
              actor: { type: 'user', id: principal.userId },
              target: { type: 'workspace', id: d.workspaceId },
              outcome: 'success',
              details: { workspace_id: d.workspaceId, grant_id: principal.grantId, client_id: principal.clientId },
              requestId: requestId || null,
            },
            tx,
          ),
        { name: 'gateway.audit_token_connected' },
      ),
    )
    const conn = startConnection(a.ws)
    metrics.tokenConnectionsOpen.inc()
    const timer = setTimeout(() => conn.close(CLOSE.sessionEnded, 'token_expired'), msUntilExpiry(principal.expiresAt, deps.now()))
    ;(timer as { unref?: () => void }).unref?.()
    expiryTimers.set(d.connectionId, timer)
    conn.onBrowserMessage(first)
    for (const m of a.queue) conn.onBrowserMessage(m)
    a.queue.length = 0
  }

  const onAdmissionMessage = (a: Admission, message: string | Buffer) => {
    if (a.closed) return
    if (a.started) {
      if (a.queue.length >= CONNECTING_QUEUE_MAX) return endAdmission(a, CLOSE.protocolViolation, 'queue_full')
      a.queue.push(message)
      return
    }
    a.started = true
    if (a.timer) clearTimeout(a.timer)
    a.timer = null
    void admitToken(a, message).catch((err: unknown) => {
      log.error('A token connection could not be checked', { event: 'gateway_token_check_failed', connection_id: a.ws.data.connectionId, err })
      endAdmission(a, INTERNAL_ERROR, 'error')
    })
  }

  // ---- socket handlers ----

  const connOf = (ws: GatewaySocket): GatewayConnection | undefined => conns.get(ws.data.connectionId)

  const startConnection = (ws: GatewaySocket): GatewayConnection => {
    const conn = new GatewayConnection(ws, ctx, users.acquire(ws.data.userId), deps.tracer.startRequestSpan('gateway.connection', ws.data.traceparent ?? null))
    conns.set(conn.id, conn)
    metrics.connectionsOpen.inc()
    if (shuttingDown) conn.close(CLOSE.gatewayRestarting, 'gateway_restarting')
    return conn
  }

  const route: WebSocketRoute<GatewayData> = {
    kind: GATEWAY_KIND,
    match: (url) => PATH.test(url.pathname),
    upgrade,
    handlers: {
      open(ws) {
        if (ws.data.connectionKind === 'token') {
          const a: Admission = { ws, timer: null, queue: [], started: false, closed: false }
          admitting.set(ws.data.connectionId, a)
          a.timer = setTimeout(() => endAdmission(a, CLOSE.protocolViolation, 'handshake_timeout', 'timeout'), ctx.handshakeTimeoutMs)
          if (shuttingDown) endAdmission(a, CLOSE.gatewayRestarting, 'gateway_restarting')
          return
        }
        const pending = pendingOpen.get(ws.data.connectionId)
        if (pending) {
          clearTimeout(pending.timer)
          pendingOpen.delete(ws.data.connectionId)
        }
        startConnection(ws)
      },
      message(ws, message) {
        const a = admitting.get(ws.data.connectionId)
        if (a) onAdmissionMessage(a, message)
        else connOf(ws)?.onBrowserMessage(message)
      },
      close(ws, code, reason) {
        const a = admitting.get(ws.data.connectionId)
        if (a) {
          // Before its person was known: no row yet (admitToken closes one it reserved meanwhile).
          a.closed = true
          if (a.timer) clearTimeout(a.timer)
          admitting.delete(ws.data.connectionId)
          metrics.closes.inc({ kind: 'token', code: closeLabel(code || ABNORMAL_CLOSE) })
          return
        }
        const conn = connOf(ws)
        if (conn) conn.onBrowserClose(code, reason)
        else if (ws.data.connectionKind === 'cookie') track(() => closeConnection(db, ws.data.orgId, ws.data.connectionId, code || ABNORMAL_CLOSE, now()))
      },
      pong(ws) {
        connOf(ws)?.onPong()
      },
    },
  }

  // ---- live revocation and the re-checks ----

  const closeWhere = (pred: (c: GatewayConnection) => boolean, code: number, reason: string): number => {
    let n = 0
    for (const c of [...conns.values()]) {
      if (c.closeCode === null && c.state !== 'closed' && pred(c)) {
        c.close(code, reason)
        n++
      }
    }
    return n
  }

  const recheckRole = async (conn: GatewayConnection): Promise<void> => {
    const d = conn.data
    const { place, halted, hasToSignIn } = await db.withOrg(
      d.orgId,
      async (tx) => {
        return {
          place: await placeFor(tx, d.workspaceId, d.userId),
          halted: await orgHalted(tx),
          hasToSignIn: d.caller !== null && (await hasToSignInThere(tx, d.caller, { ssoEnforcementOff: config.sso.enforcementOff })),
        }
      },
      { userId: d.userId, name: 'gateway.role_check' },
    )
    // OPS-13, CTL-9: an organisation an operator suspended, or whose own key was taken away (its notification may have been missed).
    if (halted) conn.close(CLOSE.sessionEnded, halted)
    else if (!samePlace(place, d.place)) conn.close(CLOSE.sessionEnded, place ? 'role_changed' : 'access_removed')
    // LST-3: the organisation turned its own sign-in on meanwhile. The page asks again, and hears where to sign in
    else if (hasToSignIn) conn.close(CLOSE.sessionEnded, 'sso_required')
  }

  /**
   * A token connection's re-check (HND-05): its grant still live, its person still active. The token's own expiry
   * closes it at `tokenExpiresAtMs` (a timer); a revoked grant also arrives as `oauth_grant_revoked` within seconds.
   */
  const recheckGrant = async (conn: GatewayConnection): Promise<boolean> => {
    const d = conn.data
    const rows = await db.withUser(
      d.userId,
      (tx) => tx.named('gateway.grant_check')<{ revoked_at: Date | null; disabled_at: Date | null; deleted_at: Date | null }>`
        select g.revoked_at, coalesce(u.disabled_at, u.suspended_at) as disabled_at, u.deleted_at
        from oauth_grants g join users u on u.id = g.user_id
        where g.id = ${d.grantId}`,
      { name: 'gateway.grant_check' },
    )
    const r = rows[0]
    const reason = !r ? 'grant_gone' : r.revoked_at ? 'grant_revoked' : r.disabled_at || r.deleted_at ? 'user_inactive' : d.tokenExpiresAtMs !== null && d.tokenExpiresAtMs <= deps.now() ? 'token_expired' : null
    if (reason) {
      conn.close(CLOSE.sessionEnded, reason)
      return false
    }
    return true
  }

  const recheckSession = async (conn: GatewayConnection): Promise<boolean> => {
    const d = conn.data
    if (d.connectionKind === 'token') return recheckGrant(conn)
    const nowMs = deps.now()
    const rows = await db.withUser(
      d.userId,
      (tx) => tx.named('gateway.session_check')<{
        revoked_at: Date | null
        last_seen_at: Date
        idle_expires_at: Date
        absolute_expires_at: Date
        disabled_at: Date | null
        deleted_at: Date | null
      }>`
        select s.revoked_at, s.last_seen_at, s.idle_expires_at, s.absolute_expires_at, coalesce(u.disabled_at, u.suspended_at) as disabled_at, u.deleted_at
        from user_sessions s join users u on u.id = s.user_id
        where s.id = ${d.sessionId}`,
      { name: 'gateway.session_check' },
    )
    const r = rows[0]
    if (!r) {
      conn.close(CLOSE.sessionEnded, 'session_gone')
      return false
    }
    const state = sessionState(
      { revokedAt: r.revoked_at, lastSeenAt: r.last_seen_at, idleExpiresAt: r.idle_expires_at, absoluteExpiresAt: r.absolute_expires_at, userDisabledAt: r.disabled_at, userDeletedAt: r.deleted_at },
      nowMs,
    )
    if (state !== 'active') {
      conn.close(CLOSE.sessionEnded, `session_${state}`)
      return false
    }
    // An open connection is use of the session: its idle limit moves as a request's would (at most every 5 minutes).
    if (shouldTouch(r.last_seen_at, nowMs)) {
      const idle = nextIdleExpiry(config.identity, r.absolute_expires_at, nowMs)
      await db.withUser(
        d.userId,
        (tx) => tx.named('gateway.session_touch')`update user_sessions set last_seen_at = ${new Date(nowMs)}, idle_expires_at = ${idle} where id = ${d.sessionId} and revoked_at is null`,
        { name: 'gateway.session_touch' },
      )
    }
    return true
  }

  const forEachLimited = async (items: GatewayConnection[], fn: (c: GatewayConnection) => Promise<void>): Promise<void> => {
    let next = 0
    const worker = async () => {
      while (next < items.length) {
        const c = items[next++]!
        if (c.closeCode !== null || c.state === 'closed') continue
        try {
          await fn(c)
        } catch (err) {
          c.log.warn('Gateway re-check failed', { event: 'gateway_recheck_failed', err })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(RECHECK_CONCURRENCY, items.length) }, worker))
  }

  const recheckTick = async (): Promise<void> => {
    await forEachLimited([...conns.values()], async (c) => {
      if (await recheckSession(c)) await recheckRole(c)
    })
  }

  let recheckQueued = false
  const queueRecheck = () => {
    if (recheckQueued || shuttingDown) return
    recheckQueued = true
    setTimeout(() => {
      recheckQueued = false
      void recheckTick()
    }, 50)
  }

  const parse = (payload: string): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(payload) as unknown
      return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
    } catch {
      return null
    }
  }

  const onSessionRevoked = (payload: string) => {
    const p = parse(payload)
    if (typeof p?.session_id !== 'string') return
    closeWhere((c) => c.data.sessionId === p.session_id, CLOSE.sessionEnded, 'session_revoked')
  }

  const onGrantRevoked = (payload: string) => {
    const grantId = payload.trim().toLowerCase()
    if (!UUID.test(grantId)) return
    closeWhere((c) => c.data.grantId === grantId, CLOSE.sessionEnded, 'grant_revoked')
  }

  /** `cloud.desktop_workspaces` turned off: token connections close with 4102 (every 10 s, so within 30 s). */
  const flagTick = () => {
    closeWhere(
      (c) => c.data.connectionKind === 'token' && !deps.flags.isEnabled(DESKTOP_WORKSPACES_FLAG, { orgId: c.data.orgId, userId: c.data.userId }),
      CLOSE.workspaceUnavailable,
      'feature_disabled',
    )
  }

  const onMembershipChanged = (payload: string) => {
    const p = parse(payload)
    if (typeof p?.org_id !== 'string') return
    if (p.user_id === null || p.user_id === undefined) {
      // The organisation was deleted, suspended by an operator (OPS-13), or its own key does not open its data any more (CTL-9).
      closeWhere((c) => c.data.orgId === p.org_id, CLOSE.sessionEnded, p.reason === 'org_suspended' || p.reason === 'own_key_refused' ? p.reason : 'org_deleted')
      return
    }
    const affected = [...conns.values()].filter((c) => c.data.orgId === p.org_id && c.data.userId === p.user_id)
    void forEachLimited(affected, recheckRole)
  }

  const onWorkspaceAccess = (payload: string) => {
    const p = parse(payload)
    if (typeof p?.org_id !== 'string' || typeof p.workspace_id !== 'string' || typeof p.user_id !== 'string') return
    const affected = [...conns.values()].filter((c) => c.data.orgId === p.org_id && c.data.workspaceId === p.workspace_id && c.data.userId === p.user_id)
    if (p.role === null) {
      for (const c of affected) c.close(CLOSE.sessionEnded, 'access_removed')
      return
    }
    // What they may do there also depends on their roles in the organisation (`placeIn`).
    void forEachLimited(affected, recheckRole)
  }

  const STOPPED_STATES = new Set(['stopping', 'stopped', 'failed', 'deleting', 'deleted'])
  const CANNOT_RUN_STATES = new Set(['failed', 'deleting', 'deleted'])
  const onWorkspaceState = (payload: string) => {
    const p = parse(payload)
    if (typeof p?.workspace_id !== 'string' || typeof p.state !== 'string' || !STOPPED_STATES.has(p.state)) return
    const state = p.state
    // A connection still before its runner (handshake, or waiting for the wake it asked for) is not ended by a stop
    // that finishes now: the start it asked for follows (ensureRunner closes 4101 when that takes too long). Only a
    // workspace that cannot run ends it.
    closeWhere(
      (c) => c.data.workspaceId === p.workspace_id && c.data.orgId === p.org_id && (c.state === 'open' || c.state === 'lost' || CANNOT_RUN_STATES.has(state)),
      CLOSE.workspaceUnavailable,
      `workspace_${state}`,
    )
  }

  const heartbeatTick = () => {
    for (const c of [...conns.values()]) c.heartbeat()
    const old = Date.now() - WAKE_METRIC_MAX_AGE_MS
    for (const [id, at] of wakeStarted) if (at < old) wakeStarted.delete(id)
  }

  const touchTick = async () => {
    const byOrg = new Map<string, string[]>()
    for (const c of conns.values()) {
      if (c.state === 'closed') continue
      const ids = byOrg.get(c.data.orgId) ?? []
      ids.push(c.id)
      byOrg.set(c.data.orgId, ids)
    }
    const at = now()
    for (const [orgId, ids] of byOrg) {
      try {
        await touchConnections(db, orgId, instanceId, ids, at)
      } catch (err) {
        log.warn('Gateway connections could not be touched', { event: 'gateway_touch_failed', org_id: orgId, err })
      }
    }
  }

  const idle = async () => {
    while (background.size > 0) await Promise.allSettled([...background])
  }

  const gateway: Gateway = {
    route,
    instanceId,
    metrics,
    get size() {
      return conns.size
    },
    connections: () => [...conns.values()],
    async start() {
      if (started) return
      started = true
      const listen = async (channel: string, fn: (payload: string) => void) => {
        try {
          subscriptions.push(await db.listen(channel, fn, { onListen: queueRecheck }))
        } catch (err) {
          log.warn('The gateway cannot listen; the 60 s re-check still applies', { event: 'gateway_listen_failed', channel, err })
        }
      }
      await Promise.all([
        listen(SESSION_REVOKED_CHANNEL, onSessionRevoked),
        listen(MEMBERSHIP_CHANGED_CHANNEL, onMembershipChanged),
        listen(WORKSPACE_ACCESS_CHANNEL, onWorkspaceAccess),
        listen('workspace_state', onWorkspaceState),
        listen(OAUTH_GRANT_REVOKED_CHANNEL, onGrantRevoked),
      ])
      // CTL-4: a list that is turned on or changed, and a way back that is over, end what is open already
      const forget = deps.addressLists.onLook(() => closeWhere(({ data }) => data.caller !== null && deps.addressLists.outside(data.caller, data.orgId), CLOSE.sessionEnded, 'address_refused'))
      subscriptions.push({ unlisten: async () => forget() })
      if (options.timers !== false) {
        const every = (ms: number, fn: () => unknown) => {
          const t = setInterval(() => void fn(), ms)
          ;(t as { unref?: () => void }).unref?.()
          intervals.push(t)
        }
        every(options.heartbeatMs ?? HEARTBEAT_INTERVAL_MS, heartbeatTick)
        every(options.touchMs ?? TOUCH_INTERVAL_MS, touchTick)
        every(options.recheckMs ?? RECHECK_INTERVAL_MS, recheckTick)
        every(options.flagCheckMs ?? TOKEN_FLAG_CHECK_MS, flagTick)
      }
    },
    async shutdown() {
      if (shuttingDown) return
      shuttingDown = true
      for (const t of intervals) clearInterval(t)
      intervals.length = 0
      await Promise.allSettled(subscriptions.splice(0).map((s) => s.unlisten()))
      closeWhere(() => true, CLOSE.gatewayRestarting, 'gateway_restarting')
      for (const a of [...admitting.values()]) endAdmission(a, CLOSE.gatewayRestarting, 'gateway_restarting')
      for (const t of expiryTimers.values()) clearTimeout(t)
      expiryTimers.clear()
      const deadline = Date.now() + 3_000
      while (conns.size > 0 && Date.now() < deadline) await Bun.sleep(10)
      for (const { orgId, timer } of pendingOpen.values()) {
        clearTimeout(timer)
        orgsUsed.add(orgId)
      }
      pendingOpen.clear()
      await idle()
      const at = now()
      for (const orgId of orgsUsed) {
        try {
          await closeInstanceRows(db, orgId, instanceId, CLOSE.gatewayRestarting, at)
        } catch (err) {
          log.warn('Gateway rows could not be closed at shutdown', { event: 'gateway_shutdown_rows_failed', org_id: orgId, err })
        }
      }
      log.info('Gateway stopped', { event: 'gateway_stopped' })
    },
    heartbeatTick,
    touchTick,
    recheckTick,
    flagTick,
    idle,
  }
  return gateway
}
