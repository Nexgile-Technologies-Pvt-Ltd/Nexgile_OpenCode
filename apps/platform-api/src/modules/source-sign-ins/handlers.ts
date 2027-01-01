/**
 * WEB-16's hosted source sign-in and a workspace's source list (step 4 and step 9 of the issue).
 *
 * Public (`@nexgile/platform-client` schemas/source-sign-ins.ts):
 * GET /api/v1/oauth/source-callback                          sourceSignIns.callback      the person who started the sign-in
 * GET /api/v1/orgs/:orgId/workspaces/:workspaceId/sources    sourceSignIns.listSources   workspace.connect
 *
 * Runner (internal listener, PLT-15's session token; the workspace comes from the credential):
 * POST /internal/v1/runner/source-sign-ins                   runner.sourceSignIns.create  a sign-in about to open a provider's page
 *
 * The record: `expiresAt` is in the future and at most 10 minutes ahead (30 s are allowed for the clocks' difference,
 * and the row never lives past 10 minutes from now), `userId` holds a role on the runner's workspace (403 otherwise),
 * at most `SOURCE_SIGN_INS_PENDING_PER_WORKSPACE` sign-ins of a workspace are pending at once (429 above), and a
 * state hash recorded already is 409. Only the SHA-256 of the state is stored.
 *
 * The callback (a top-level navigation from the provider, so no CSRF token; the session cookie is `SameSite=Lax`, so
 * the redirect carries it; `signedOut` lets a caller without a usable session reach the handler) always answers 303 to `/oauth/done?result=<result>[&source=<slug>]`, with
 * `Cache-Control: no-store` and `Referrer-Policy: no-referrer`; its steps are in callback.ts. The code, the state and
 * the provider's `error_description` reach no log line, metric, audit row or answer: the access log has the route id,
 * never the query. Each callback counts `source_sign_ins_total{result}` and logs `source_sign_in_callback` (ids and
 * reason codes).
 *
 * The list asks the running workspace's runner (`cloud-workspace:list-sources`, 10 s, never waking it) and answers its
 * sources as `WorkspaceSource` (never a URL, header or credential); a workspace that is not running answers
 * `{ sources: null, reason: 'workspace_stopped' }`, and a runner that does not answer 503 `unavailable`.
 */
import { OAUTH_DONE_PATH, type ROUTES } from '@nexgile/platform-client'
import { CloudWorkspaceSources, SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS, SOURCE_SIGN_INS_PENDING_PER_WORKSPACE } from '@nexgile/platform-client/internal'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import { endOwnSignIn, isOwnState } from '../../data-connections/own-sign-in.ts'
import { placeFor } from '../runners/access.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { metaOf } from '../person-sources/handlers.ts'
import { isPersonState } from '../person-sources/sign-ins.ts'
import { runSourceCallback, SOURCE_OAUTH_SERVICE, type CallbackPorts } from './callback.ts'
import { createSourceSignInMetrics } from './metrics.ts'
import { consumeSignIn, insertSignIn, lockWorkspaceSignIns, pendingSignIns, stateHashFromBase64url } from './store.ts'

type Routes = typeof ROUTES

/** How long the runner has to list its sources. */
export const LIST_TIMEOUT_MS = 10_000
/** The difference between the runner's clock and this one that a record's `expiresAt` may carry. */
export const CLOCK_SKEW_MS = 30_000
/** A workspace at its pending limit is asked to wait this long. */
export const PENDING_RETRY_SECONDS = 60

const CALLBACKS_PER_PERSON: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Callbacks without a session (and every caller of one address): enough for a shared office, not for guessing. */
const CALLBACKS_PER_ADDRESS: RateLimitRule = { key: 'ip', limit: 60, windowSeconds: 60 }
const LISTS_PER_PERSON: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const RUNNER_RECORDS: RateLimitRule = { key: 'runner', limit: 120, windowSeconds: 60 }

export interface SourceSignInHandlerOptions {
  /** The callback's own start limit (tests shorten it). */
  startTimeoutMs?: number
  /** Of the systems that are asked like a database (tests: the one of their world). */
  data?: DataEnv
}

/** The callback's ports in the service: PostgreSQL, the authorizer, PLT-07's runners, PLT-15's calls and the audit sink. */
export function callbackPorts(deps: AppDeps, options: SourceSignInHandlerOptions = {}): CallbackPorts {
  return {
    now: () => new Date(deps.now()),
    consume: (hash, at) => deps.db.system('source_sign_in.lookup', (tx) => consumeSignIn(tx, hash, at), { name: 'source_sign_ins.lookup' }),
    isMember: (orgId, userId) =>
      deps.db.withOrg(orgId, async (tx) => (await tx.named('source_sign_ins.member')`select 1 from memberships where org_id = ${orgId} and user_id = ${userId}`).length > 0, {
        name: 'source_sign_ins.member',
      }),
    async access(row, userId) {
      const decided = await deps.authorizer.inOrg(
        { kind: 'user', userId, sessionId: '' },
        'workspace.connect',
        { orgId: row.orgId, resource: { type: 'workspace', id: row.workspaceId, orgId: row.orgId } },
        ({ tx }) => placeFor(tx, row.workspaceId, userId),
        { name: 'source_sign_ins.authorize' },
      )
      return decided.allowed ? { allowed: true, place: decided.value } : { allowed: false, reason: decided.decision.reason, member: decided.decision.reason !== 'not_member' }
    },
    ensureRunning: (row, userId) => deps.runners.ensureRunning(row.orgId, row.workspaceId, 'platform_call', { actor: { type: 'user', id: userId } }),
    callRunner: deps.runnerCalls.callRunner,
    audit: (event) => deps.auditSink.record(event),
    ...(options.startTimeoutMs !== undefined ? { startTimeoutMs: options.startTimeoutMs } : {}),
  }
}

export function sourceSignInHandlers(
  deps: AppDeps,
  options: SourceSignInHandlerOptions = {},
): {
  'sourceSignIns.callback': HandlerDef<Routes['sourceSignIns.callback']>
  'sourceSignIns.listSources': HandlerDef<Routes['sourceSignIns.listSources']>
  'runner.sourceSignIns.create': HandlerDef<Routes['runner.sourceSignIns.create']>
} {
  const metrics = createSourceSignInMetrics(deps.metrics.registry)
  const now = () => new Date(deps.now())
  const ports = callbackPorts(deps, options)

  return {
    'sourceSignIns.callback': {
      // The recorded sign-in, the person who started it and their role are checked in callback.ts (steps 2 to 4).
      authz: async () => 'allow',
      signedOut: { handler: 'a provider sends the person back here; without a session they still get /oauth/done?result=signed_out, not a 401' },
      rateLimit: [CALLBACKS_PER_PERSON, CALLBACKS_PER_ADDRESS],
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('Referrer-Policy', 'no-referrer')
        // CTL-7: the sign-in of a person with their own account comes back to the same address, which is registered at the services
        if (isPersonState(query.state)) {
          const { result, source, log } = await deps.personSources.finish(ctx.principal.kind === 'user' ? ctx.principal.userId : null, query, metaOf(ctx))
          metrics.callbacks.inc({ result })
          ctx.log[result === 'wrong_account' ? 'warn' : 'info']("A person's sign-in at a source came back", { event: 'person_sources.callback', result, ...log })
          return { location: `${OAUTH_DONE_PATH}?${new URLSearchParams({ kind: 'person-source', result, ...(source ? { source } : {}) })}` }
        }
        // ACR-8: so does the one of a person at a system that a chat asks like a database
        if (isOwnState(query.state)) {
          const { result, system, log } = await endOwnSignIn(deps, options.data ?? dataEnv(deps), ctx, query)
          metrics.callbacks.inc({ result })
          ctx.log[result === 'wrong_account' || result === 'forbidden' ? 'warn' : 'info']("A person's sign-in at a system that is asked like a database came back", { event: 'data.own_sign_in', result, ...log })
          return { location: `${OAUTH_DONE_PATH}?${new URLSearchParams({ kind: 'system', result, ...(system ? { system } : {}) })}` }
        }
        const caller = ctx.principal.kind === 'user' ? { kind: 'user' as const, userId: ctx.principal.userId } : { kind: 'other' as const }
        const request = { ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null, requestId: ctx.requestId }
        const outcome = await runSourceCallback(caller, query, request, {
          ...ports,
          // An audit row that cannot be written is logged; the person still gets their answer.
          audit: (event) => ports.audit(event).catch((err: unknown) => ctx.log.error('Audit event could not be written', { event: 'audit_failed', route: ctx.route.id, err })),
        })
        metrics.callbacks.inc({ result: outcome.result })
        const level = outcome.result === 'wrong_account' || outcome.result === 'forbidden' ? 'warn' : 'info'
        ctx.log[level]('Source sign-in callback', { event: 'source_sign_in_callback', result: outcome.result, ...outcome.log })
        const target = new URLSearchParams({ result: outcome.result })
        if (outcome.source) target.set('source', outcome.source)
        return { location: `${OAUTH_DONE_PATH}?${target}` }
      },
    },

    'sourceSignIns.listSources': {
      authz: {
        action: 'workspace.connect',
        orgFrom: 'params.orgId',
        resource: ({ params }) => ({ type: 'workspace', id: params.workspaceId, orgId: params.orgId }),
        transaction: 'authz-only',
      },
      rateLimit: LISTS_PER_PERSON,
      audit: null,
      async handle(ctx, { params }) {
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        const target = { orgId: params.orgId, workspaceId: params.workspaceId }
        const stopped = { sources: null, reason: 'workspace_stopped' as const }
        // Never woken to answer a list.
        if (!(await deps.runners.runningEndpoint(target.orgId, target.workspaceId))) return stopped
        let raw: unknown
        try {
          raw = await deps.runnerCalls.callRunner(target, 'cloud-workspace:list-sources', [], {
            service: SOURCE_OAUTH_SERVICE,
            actingFor: { userId: ctx.principal.userId },
            timeoutMs: LIST_TIMEOUT_MS,
            wake: false,
          })
        } catch (err) {
          if (!(err instanceof RunnerCallError)) throw err
          if (err.reason === 'workspace_unavailable') return stopped
          ctx.log.warn('Workspace sources could not be listed', { event: 'source_list_failed', reason: err.reason, detail: err.detail, org_id: target.orgId, workspace_id: target.workspaceId })
          throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
        }
        const parsed = CloudWorkspaceSources.safeParse(raw)
        if (!parsed.success) {
          ctx.log.warn('Workspace sources could not be listed', { event: 'source_list_failed', reason: 'runner_answer_invalid', org_id: target.orgId, workspace_id: target.workspaceId })
          throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
        }
        return { sources: parsed.data.sources }
      },
    },

    'runner.sourceSignIns.create': {
      authz: runnerRoute,
      rateLimit: RUNNER_RECORDS,
      audit: { none: 'a recorded sign-in changes no setting; how it ends is audited as source.signed_in by the callback' },
      async handle(ctx, { body }) {
        const p = runnerPrincipal(ctx)
        const at = now()
        const asked = Date.parse(body.expiresAt)
        const latest = at.getTime() + SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS * 1000
        const refuse = (outcome: string) => {
          metrics.records.inc({ outcome: `refused_${outcome}` })
          ctx.log.warn('Source sign-in not recorded', { event: 'source_sign_in_refused', reason: outcome, org_id: p.orgId, workspace_id: p.workspaceId, flow_id: body.flowId })
        }
        if (!(asked > at.getTime()) || asked > latest + CLOCK_SKEW_MS) {
          refuse('expires_at')
          throw new ApiError('validation_failed', undefined, {
            details: [{ path: 'body.expiresAt', message: `Must be in the future and at most ${SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS} seconds ahead.` }],
          })
        }
        const outcome = await deps.db.withOrg(
          p.orgId,
          async (tx) => {
            if (!(await placeFor(tx, p.workspaceId, body.userId))) return 'not_on_workspace' as const
            await lockWorkspaceSignIns(tx, p.workspaceId)
            if ((await pendingSignIns(tx, p.workspaceId, at)) >= SOURCE_SIGN_INS_PENDING_PER_WORKSPACE) return 'too_many_pending' as const
            const inserted = await insertSignIn(tx, {
              stateHash: stateHashFromBase64url(body.stateHash),
              workspaceId: p.workspaceId,
              userId: body.userId,
              flowId: body.flowId,
              sourceSlug: body.sourceSlug,
              createdAt: at,
              expiresAt: new Date(Math.min(asked, latest)),
            })
            return inserted ? ('recorded' as const) : ('exists' as const)
          },
          { name: 'source_sign_ins.record' },
        )
        switch (outcome) {
          case 'not_on_workspace':
            refuse(outcome)
            throw new ApiError('forbidden', "This person is not on the workspace's access list.")
          case 'too_many_pending':
            refuse(outcome)
            deps.metrics.rateLimitRefusals.inc({ route: ctx.route.id })
            throw new ApiError('rate_limited', 'Too many sign-ins are waiting in this workspace.', {
              headers: { 'Retry-After': String(PENDING_RETRY_SECONDS) },
              details: { retryAfterSeconds: PENDING_RETRY_SECONDS, reason: 'too_many_pending', max: SOURCE_SIGN_INS_PENDING_PER_WORKSPACE },
            })
          case 'exists':
            refuse(outcome)
            throw new ApiError('conflict', 'This sign-in is recorded already.', { details: { reason: 'sign_in_exists' } })
        }
        metrics.records.inc({ outcome: 'recorded' })
        ctx.log.info('Source sign-in recorded', { event: 'source_sign_in_recorded', org_id: p.orgId, workspace_id: p.workspaceId, flow_id: body.flowId, user_id: body.userId })
        return { recorded: true as const }
      },
    },
  }
}
