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
 * 3. The upgrade rate (30 a minute per person, 60 per address; 429 with Retry-After). It runs before the database
 *    work of the next steps on purpose, so a client stuck in a reconnect loop costs a counter, not a transaction.
 * 4. `workspace.connect` (PLT-04, PLT-07's grant): 404 for a non-member or another organisation's workspace, 403
 *    for a member without access; a workspace being deleted is 404 and a failed one 409 `workspace_failed`.
 * 5. The connection limits (per person, workspace and organisation, counted in `gateway_connections` under advisory
 *    locks: 429 `too_many_connections`). The row is inserted here, in the authorization transaction.
 *
 * Closes are named in close-codes.ts; the table and what a client does after each is `GATEWAY_CLOSE_CODES`
 * (packages/platform-client/src/gateway.ts).
 */
import { hostname } from 'node:os'
import { gatewayCloseInfo, ROUTES } from '@nexgile/platform-client'
import { recordActivity } from '../../audit/activity.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError, toErrorResponse } from '../../http/errors.ts'
import { requireLegalAcceptance } from '../../legal/acceptance.ts'
import { deniedError } from '../../authz/authorize.ts'
import type { Logger } from '../../observability/logger.ts'
import type { WebSocketRoute } from '../../server.ts'
import { nextIdleExpiry, sessionState, shouldTouch } from '../identity/session-expiry.ts'
import { SESSION_REVOKED_CHANNEL } from '../identity/store.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../orgs/store.ts'
import { WORKSPACE_ACCESS_CHANNEL, workspaceRoleFor } from '../runners/access.ts'
import { RUNNER_WARMUP_MS } from '../runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../runners/errors.ts'
import type { RunningRunner } from '../runners/index.ts'
import { getWorkspace, markWorkspaceActive } from '../runners/store.ts'
import { recordBreakGlass } from '../sso/break-glass.ts'
import { channelGates } from '../../flags/registry.ts'
import type { ChannelTable } from './channel-policy.ts'
import { ABNORMAL_CLOSE, CLOSE, INTERNAL_ERROR } from './close-codes.ts'
import { GatewayConnection, UPSTREAM_QUEUE_MAX_BYTES, type ConnectionContext, type GatewayData, type GatewaySocket } from './connection.ts'
import { HANDSHAKE_TIMEOUT_MS } from './handshake.ts'
import { UserBuckets } from './limits.ts'
import { createGatewayMetrics, type GatewayMetrics } from './metrics.ts'
import { closeConnection, closeInstanceRows, reserveConnection, TOUCH_INTERVAL_MS, touchConnections } from './registry.ts'
import { tlsCaReader } from './upstream.ts'

export { GATEWAY_CLOSE_CODES } from '@nexgile/platform-client'
export { CLOSE } from './close-codes.ts'
export type { GatewayData } from './connection.ts'

export const GATEWAY_ROUTE = ROUTES['workspaces.rpc']
export const GATEWAY_KIND = 'gateway'
const PATH = /^\/api\/v1\/orgs\/([^/]+)\/workspaces\/([^/]+)\/rpc$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const UPGRADES_PER_MINUTE_PER_USER = 30
export const UPGRADES_PER_MINUTE_PER_IP = 60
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
    tlsCa,
    async ensureRunner(conn): Promise<RunningRunner | null> {
      const { orgId, workspaceId, userId } = conn.data
      const waiting = () => conn.state === 'connecting' && conn.closeCode === null
      let running = await deps.runners.runningEndpoint(orgId, workspaceId)
      if (running) {
        noteRunning(workspaceId)
        return running
      }
      if (!waiting()) return null
      try {
        await deps.runners.wake(orgId, workspaceId, 'connect', { actor: { type: 'user', id: userId } })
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
      conn.log.info('Gateway connection opened', { event: 'gateway_connection_opened', runner_instance_id: conn.runnerInstanceId, role: d.role })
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
                details: { connection_id: d.connectionId, runner_instance_id: runnerInstanceId, role: d.role },
                requestId: typeof conn.ws.data.requestId === 'string' ? conn.ws.data.requestId : null,
              },
              tx,
            ),
          { name: 'gateway.audit_connected' },
        ),
      )
    },
    closed(conn, code, reason) {
      const d = conn.data
      if (conns.get(d.connectionId) === conn) {
        conns.delete(d.connectionId)
        users.release(d.userId)
        metrics.connectionsOpen.dec()
      }
      metrics.closes.inc({ code: closeLabel(code) })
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

  const refuse = (requestLog: Logger, requestId: string, r: Refusal, userId?: string): Response => {
    metrics.upgrades.inc({ outcome: r.outcome })
    requestLog.info('Gateway upgrade refused', { event: 'gateway_upgrade_refused', status: r.error.status, reason: r.outcome, route: GATEWAY_ROUTE.id, user_id: userId })
    return toErrorResponse(r.error, requestId)
  }

  const recordDenied = async (input: { requestId: string; clientIp: string; userAgent: string | null; principal: { kind: 'user'; userId: string; sessionId: string }; orgId: string; workspaceId: string; status: number; reason: string }) => {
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

  const upgrade: WebSocketRoute<GatewayData>['upgrade'] = async (req, _server, meta) => {
    const { requestId, clientIp } = meta
    const requestLog = log.child({ request_id: requestId, route: GATEWAY_ROUTE.id })
    try {
      const match = PATH.exec(new URL(req.url).pathname)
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

      for (const [key, limit, subject] of [
        ['user', UPGRADES_PER_MINUTE_PER_USER, `user:${user.userId}`],
        ['ip', UPGRADES_PER_MINUTE_PER_IP, `ip:${clientIp}`],
      ] as const) {
        const hit = await deps.rateLimitStore.hit(`rl|${GATEWAY_ROUTE.id}|${key}|60|${subject}`, limit, 60)
        if (!hit.allowed) {
          const retryAfter = Math.max(1, Math.ceil((hit.resetAt - Date.now()) / 1000))
          deps.metrics.rateLimitRefusals.inc({ route: GATEWAY_ROUTE.id })
          return refuse(
            requestLog,
            requestId,
            {
              error: new ApiError('rate_limited', 'Too many connection attempts; try again later.', {
                headers: { 'Retry-After': String(retryAfter), 'RateLimit-Limit': String(limit * (deps.rateLimitStore.factor ?? 1)), 'RateLimit-Remaining': '0', 'RateLimit-Reset': String(retryAfter) },
                details: { retryAfterSeconds: retryAfter, reason: key === 'user' ? 'too_many_upgrades_user' : 'too_many_upgrades_ip' },
              }),
              outcome: 'rate_limited',
            },
            user.userId,
          )
        }
      }

      const orgId = match?.[1] ?? ''
      const workspaceId = match?.[2] ?? ''
      if (!UUID.test(orgId) || !UUID.test(workspaceId)) {
        return refuse(requestLog, requestId, { error: new ApiError('not_found'), outcome: 'not_found' }, user.userId)
      }
      const connectionId = Bun.randomUUIDv7()
      const g = config.gateway
      const result = await deps.authorizer.inOrg(
        user,
        'workspace.connect',
        { orgId, resource: { type: 'workspace', id: workspaceId, orgId } },
        async ({ tx, breakGlass }) => {
          // PLT-18: an owner let in without the organisation's enforced identity provider, once per session.
          if (breakGlass) await recordBreakGlass(deps, tx, user, breakGlass, { requestId, ip: clientIp, userAgent: req.headers.get('user-agent'), log: requestLog })
          const ws = await getWorkspace(tx, workspaceId)
          if (!ws || ws.state === 'deleting' || ws.state === 'deleted' || ws.desiredState === 'deleted') return { kind: 'gone' as const }
          if (ws.state === 'failed') return { kind: 'failed' as const }
          const role = await workspaceRoleFor(tx, workspaceId, user.userId)
          if (!role) return { kind: 'no_access' as const }
          const [person] = await tx.named('gateway.person')<{ display_name: string | null; primary_email: string | null }>`
            select display_name, primary_email from users where id = ${user.userId}`
          const reserved = await reserveConnection(
            tx,
            { id: connectionId, orgId, workspaceId, userId: user.userId, sessionId: user.sessionId, instanceId },
            { perUser: g.maxConnectionsPerUser, perWorkspace: g.maxConnectionsPerWorkspace, perOrg: g.maxConnectionsPerOrg },
            now(),
          )
          if (!reserved.ok) return { kind: 'limit' as const, limit: reserved.limit, max: reserved.max }
          return { kind: 'ok' as const, role, displayName: person?.display_name || person?.primary_email || '' }
        },
        { name: 'gateway.upgrade' },
      )
      const userAgent = req.headers.get('user-agent')
      if (!result.allowed) {
        let { status } = result.decision
        if (result.decision.reason === 'sso_required') deps.sso.metrics.enforcementRefusals.inc()
        // A workspace being deleted has no grants (403 from the resolver): it is answered as gone.
        if (status === 403 && result.decision.reason !== 'sso_required') {
          const ws = await db.withOrg(orgId, (tx) => getWorkspace(tx, workspaceId), { name: 'gateway.workspace_denied' })
          if (!ws || ws.state === 'deleting' || ws.state === 'deleted' || ws.desiredState === 'deleted') status = 404
        }
        await recordDenied({ requestId, clientIp, userAgent, principal: user, orgId, workspaceId, status, reason: result.decision.reason })
        return refuse(
          requestLog,
          requestId,
          status === 404 ? { error: new ApiError('not_found'), outcome: 'not_found' } : { error: deniedError(result.decision, 'You were not added to this workspace.'), outcome: 'forbidden' },
          user.userId,
        )
      }
      const v = result.value
      switch (v.kind) {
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
          await recordDenied({ requestId, clientIp, userAgent, principal: user, orgId, workspaceId, status: 403, reason: 'resource' })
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
      orgsUsed.add(orgId)
      const timer = setTimeout(() => {
        if (!pendingOpen.delete(connectionId)) return
        track(() => closeConnection(db, orgId, connectionId, ABNORMAL_CLOSE, now()))
      }, options.pendingOpenMs ?? PENDING_OPEN_MS)
      pendingOpen.set(connectionId, { orgId, timer })
      metrics.upgrades.inc({ outcome: 'accepted' })
      return { data: { connectionId, userId: user.userId, sessionId: user.sessionId, orgId, workspaceId, role: v.role, displayName: v.displayName } }
    } catch (err) {
      metrics.upgrades.inc({ outcome: 'error' })
      throw err
    }
  }

  // ---- socket handlers ----

  const connOf = (ws: GatewaySocket): GatewayConnection | undefined => conns.get(ws.data.connectionId)

  const route: WebSocketRoute<GatewayData> = {
    kind: GATEWAY_KIND,
    match: (url) => PATH.test(url.pathname),
    upgrade,
    handlers: {
      open(ws) {
        const pending = pendingOpen.get(ws.data.connectionId)
        if (pending) {
          clearTimeout(pending.timer)
          pendingOpen.delete(ws.data.connectionId)
        }
        const conn = new GatewayConnection(ws, ctx, users.acquire(ws.data.userId), deps.tracer.startRequestSpan('gateway.connection', null))
        conns.set(conn.id, conn)
        metrics.connectionsOpen.inc()
        if (shuttingDown) conn.close(CLOSE.gatewayRestarting, 'gateway_restarting')
      },
      message(ws, message) {
        connOf(ws)?.onBrowserMessage(message)
      },
      close(ws, code, reason) {
        const conn = connOf(ws)
        if (conn) conn.onBrowserClose(code, reason)
        else track(() => closeConnection(db, ws.data.orgId, ws.data.connectionId, code || ABNORMAL_CLOSE, now()))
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
    const { role, suspended } = await db.withOrg(
      d.orgId,
      async (tx) => {
        const org = await tx.named('gateway.org_check')<{ suspended: boolean }>`select suspended_at is not null as suspended from organizations where id = ${d.orgId}`
        return { role: await workspaceRoleFor(tx, d.workspaceId, d.userId), suspended: org[0]?.suspended === true }
      },
      { userId: d.userId, name: 'gateway.role_check' },
    )
    // OPS-13: an organisation an operator suspended (its notification may have been missed).
    if (suspended) conn.close(CLOSE.sessionEnded, 'org_suspended')
    else if (role !== d.role) conn.close(CLOSE.sessionEnded, role ? 'role_changed' : 'access_removed')
  }

  const recheckSession = async (conn: GatewayConnection): Promise<boolean> => {
    const d = conn.data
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

  const onMembershipChanged = (payload: string) => {
    const p = parse(payload)
    if (typeof p?.org_id !== 'string') return
    if (p.user_id === null || p.user_id === undefined) {
      // The organisation was deleted, or suspended by an operator (OPS-13: `reason: 'org_suspended'`).
      closeWhere((c) => c.data.orgId === p.org_id, CLOSE.sessionEnded, p.reason === 'org_suspended' ? 'org_suspended' : 'org_deleted')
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
    // The effective role also depends on the organisation role (an editor who is an organisation viewer is a viewer).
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
      ])
      if (options.timers !== false) {
        const every = (ms: number, fn: () => unknown) => {
          const t = setInterval(() => void fn(), ms)
          ;(t as { unref?: () => void }).unref?.()
          intervals.push(t)
        }
        every(options.heartbeatMs ?? HEARTBEAT_INTERVAL_MS, heartbeatTick)
        every(options.touchMs ?? TOUCH_INTERVAL_MS, touchTick)
        every(options.recheckMs ?? RECHECK_INTERVAL_MS, recheckTick)
      }
    },
    async shutdown() {
      if (shuttingDown) return
      shuttingDown = true
      for (const t of intervals) clearInterval(t)
      intervals.length = 0
      await Promise.allSettled(subscriptions.splice(0).map((s) => s.unlisten()))
      closeWhere(() => true, CLOSE.gatewayRestarting, 'gateway_restarting')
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
    idle,
  }
  return gateway
}
