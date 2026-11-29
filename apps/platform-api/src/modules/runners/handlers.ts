/**
 * The workspace routes (PLT-07 step 9).
 *
 * POST   /api/v1/orgs/:orgId/workspaces                         workspaces.create       workspace.create
 * GET    /api/v1/orgs/:orgId/workspaces                         workspaces.list         workspace.list
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId            workspaces.get          workspace.connect or workspace.manage
 * PATCH  /api/v1/orgs/:orgId/workspaces/:workspaceId            workspaces.update       the owner or workspace.manage
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/start      workspaces.start        workspace.connect or workspace.manage
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/stop       workspaces.stop         the owner, editors or workspace.manage
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId            workspaces.delete       the owner or workspace.manage
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/events     workspaces.events.list  workspace.connect or workspace.manage
 *
 * The binder checks organisation membership (`workspace.list`, every role, or `workspace.create`); the workspace rules
 * come from the caller's access (`myAccess`: their workspace role, or `manage` for organisation owners and admins who
 * were not added) and are refused with an audited `AuthzRefusal`. A workspace the organisation does not have (or a
 * deleted one) answers 404. Changes run in their own transaction (`authz-only`), so the reconciler is kicked only
 * after they commit. Limits (step 11): creates 10 an hour per person (refused ones included); starts and stops 30 an
 * hour per workspace (counted after authorization); reads 300 a minute per person.
 */
import type { OrgTx } from '@nexgile/db'
import type { OrgRole, ROUTES, WorkspaceAccessLevel } from '@nexgile/platform-client'
import { AuthzRefusal, orgScope } from '../../authz/authorize.ts'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { decodeCursor } from '../orgs/store.ts'
import { quotaExceeded, WorkspaceUnavailableError, type RunnerServices } from './index.ts'
import {
  countRunning,
  countWorkspaces,
  getWorkspace,
  insertEvent,
  insertWorkspace,
  listEvents,
  listWorkspaceViews,
  lockOrgLimits,
  lockWorkspace,
  repositoriesOf,
  setDesiredState,
  updateWorkspace,
  workspaceView,
  type WorkspaceChanges,
  type WorkspaceView,
} from './store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the runners module writes its own audit rows (workspace.*) in the transaction of the change'

/** Starts and stops of one workspace in an hour (step 11), counted together after authorization. */
export const START_STOPS_PER_WORKSPACE_HOUR = 30

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CREATES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3600 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const iso = (d: Date) => d.toISOString()

export function workspaceJson(v: WorkspaceView, myAccess: WorkspaceAccessLevel) {
  return {
    id: v.id,
    name: v.name,
    kind: v.kind,
    state: v.state,
    stateReason: v.stateReason,
    desiredState: v.desiredState,
    stateChangedAt: iso(v.stateChangedAt),
    resourceClass: v.resourceClass,
    idleStopMinutes: v.idleStopMinutes,
    timeZone: v.timeZone,
    owner: { userId: v.ownerUserId, displayName: v.ownerDisplayName },
    repositories: v.repositories,
    lastActiveAt: v.lastActiveAt ? iso(v.lastActiveAt) : null,
    createdAt: iso(v.createdAt),
    myAccess,
  }
}

function actorOf(ctx: RequestContext) {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

function roleOf(ctx: RequestContext): OrgRole {
  if (!ctx.org) throw new Error(`route ${ctx.route.id} has no organisation scope`)
  return ctx.org.role
}

type Need = 'any' | 'operate' | 'own'

/** The caller's access if it allows `need`; an audited refusal otherwise. */
function allowed(v: WorkspaceView, need: Need): WorkspaceAccessLevel {
  const target = { workspace_id: v.id }
  const access = v.myAccess
  if (!access) throw new AuthzRefusal('workspace.connect', 'resource', 'forbidden', { target, message: 'You were not added to this workspace.' })
  if (need === 'operate' && access === 'viewer') throw new AuthzRefusal('workspace.manage', 'workspace_viewer', 'forbidden', { target, message: 'Viewers cannot stop a workspace.' })
  if (need === 'own' && access !== 'owner' && access !== 'manage') {
    throw new AuthzRefusal('workspace.manage', 'not_workspace_owner', 'forbidden', { target, message: 'Only the owner or an organisation admin can change or delete this workspace.' })
  }
  return access
}

const deletedConflict = () => new ApiError('conflict', 'This workspace is being deleted.', { details: { reason: 'workspace_deleted' } })

export function workspaceHandlers(deps: AppDeps): {
  'workspaces.create': HandlerDef<Routes['workspaces.create']>
  'workspaces.list': HandlerDef<Routes['workspaces.list']>
  'workspaces.get': HandlerDef<Routes['workspaces.get']>
  'workspaces.update': HandlerDef<Routes['workspaces.update']>
  'workspaces.start': HandlerDef<Routes['workspaces.start']>
  'workspaces.stop': HandlerDef<Routes['workspaces.stop']>
  'workspaces.delete': HandlerDef<Routes['workspaces.delete']>
  'workspaces.events.list': HandlerDef<Routes['workspaces.events.list']>
} {
  const runners = (): RunnerServices => deps.runners

  const rateLimited = (route: string, resetAt: number) => {
    const retryAfter = Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    return new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  /** The workspace locked for a change, and the caller's view of it (404 when the organisation has none). */
  const locked = async (tx: OrgTx, ctx: RequestContext, workspaceId: string) => {
    await lockWorkspace(tx, workspaceId)
    const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
    const view = ws ? await workspaceView(tx, workspaceId, actorOf(ctx).userId, roleOf(ctx)) : null
    if (!ws || !view) throw new ApiError('not_found')
    return { ws, view }
  }

  const reread = async (tx: OrgTx, ctx: RequestContext, workspaceId: string, access: WorkspaceAccessLevel) => {
    const view = await workspaceView(tx, workspaceId, actorOf(ctx).userId, roleOf(ctx))
    if (!view) throw new ApiError('not_found')
    return workspaceJson(view, view.myAccess ?? access)
  }

  const startStopLimit = async (workspaceId: string) => {
    const quota = await deps.rateLimitStore.hit(`workspaces.start_stop:${workspaceId}`, START_STOPS_PER_WORKSPACE_HOUR, 3600)
    if (!quota.allowed) throw rateLimited('workspaces.start_stop', quota.resetAt)
  }

  const auditEvent = (ctx: RequestContext, orgId: string, workspaceId: string) => {
    const actor = actorOf(ctx)
    return { orgId, actor: { type: 'user' as const, id: actor.userId }, target: { type: 'workspace', id: workspaceId }, outcome: 'success' as const, requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent }
  }

  return {
    'workspaces.create': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { provider } = runners().require()
        const actor = actorOf(ctx)
        const limits = runners().config
        const id = Bun.randomUUIDv7()
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const found = new Map((await repositoriesOf(tx, body.repositoryIds)).map((r) => [r.id, r]))
            // Another organisation's repository answers like an unknown one: 404, naming nothing.
            if (body.repositoryIds.some((rid) => !found.has(rid.toLowerCase()))) throw new ApiError('not_found', 'A repository of this workspace was not found.')
            const removed = body.repositoryIds.find((rid) => found.get(rid.toLowerCase())?.removed)
            if (removed) throw new ApiError('conflict', 'A repository of this workspace is no longer reachable.', { details: { reason: 'repository_removed', repositoryId: removed } })
            await lockOrgLimits(tx)
            if ((await countWorkspaces(tx)) >= limits.maxWorkspaces) throw quotaExceeded('workspaces', limits.maxWorkspaces)
            if ((await countRunning(tx, null)) >= limits.maxRunning) throw quotaExceeded('running', limits.maxRunning)
            const at = new Date(deps.now())
            await insertWorkspace(tx, {
              id,
              name: body.name,
              ownerUserId: actor.userId,
              kind: 'interactive',
              specProjectId: null,
              resourceClass: body.resourceClass,
              idleStopMinutes: body.idleStopMinutes,
              timeZone: body.timeZone,
              provider: provider.name,
              repositoryIds: body.repositoryIds.map((r) => r.toLowerCase()),
              ownerAccess: true,
              desiredReason: 'created',
              at,
            })
            await insertEvent(tx, id, null, 'pending', 'created', { type: 'user', id: actor.userId }, at)
            await deps.auditSink.record(
              {
                ...auditEvent(ctx, params.orgId, id),
                action: 'workspace.created',
                details: { kind: 'interactive', resource_class: body.resourceClass, repositories: body.repositoryIds.length, idle_stop_minutes: body.idleStopMinutes },
              },
              tx,
            )
            return reread(tx, ctx, id, 'owner')
          },
          { userId: actor.userId, name: 'workspaces.create' },
        )
        await runners().kick(params.orgId, id)
        return new WithStatus(201, { workspace })
      },
    },

    'workspaces.list': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, role } = orgScope(ctx)
        if (query.kind === 'specs_agent' && role !== 'owner' && role !== 'admin') {
          throw new AuthzRefusal('workspace.manage', 'role', 'forbidden', { message: "Only organisation owners and admins see the project agents' workspaces." })
        }
        const page = await listWorkspaceViews(tx, { kind: query.kind, viewerId: actorOf(ctx).userId, orgRole: role, limit: query.limit, cursor: decodeCursor(query.cursor) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: page.items.filter((v) => v.myAccess !== null).map((v) => workspaceJson(v, v.myAccess as WorkspaceAccessLevel)), nextCursor: page.nextCursor }
      },
    },

    'workspaces.get': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, role } = orgScope(ctx)
        const view = await workspaceView(tx, params.workspaceId, actorOf(ctx).userId, role)
        if (!view) throw new ApiError('not_found')
        const access = allowed(view, 'any')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { workspace: workspaceJson(view, access) }
      },
    },

    'workspaces.update': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'own')
            if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw deletedConflict()
            const changes: WorkspaceChanges = {}
            const fields: Array<'name' | 'resource_class' | 'idle_stop_minutes' | 'time_zone'> = []
            if (body.name !== undefined && body.name !== ws.name) {
              changes.name = body.name
              fields.push('name')
            }
            if (body.resourceClass !== undefined && body.resourceClass !== ws.resourceClass) {
              changes.resourceClass = body.resourceClass
              fields.push('resource_class')
            }
            if (body.idleStopMinutes !== undefined && body.idleStopMinutes !== ws.idleStopMinutes) {
              changes.idleStopMinutes = body.idleStopMinutes
              fields.push('idle_stop_minutes')
            }
            if (body.timeZone !== undefined && body.timeZone !== ws.timeZone) {
              changes.timeZone = body.timeZone
              fields.push('time_zone')
            }
            if (fields.length > 0) {
              await updateWorkspace(tx, ws.id, changes)
              await deps.auditSink.record(
                {
                  ...auditEvent(ctx, params.orgId, ws.id),
                  action: 'workspace.updated',
                  details: { fields, ...(changes.resourceClass ? { resource_class: changes.resourceClass } : {}), ...(changes.idleStopMinutes !== undefined ? { idle_stop_minutes: changes.idleStopMinutes } : {}) },
                },
                tx,
              )
            }
            return reread(tx, ctx, ws.id, access)
          },
          { userId: actor.userId, name: 'workspaces.update' },
        )
        return { workspace }
      },
    },

    'workspaces.start': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        runners().require()
        const actor = actorOf(ctx)
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'any')
            await startStopLimit(ws.id)
            let changed: boolean
            try {
              changed = await runners().requestRunning(tx, ws, 'api_start')
            } catch (err) {
              if (err instanceof WorkspaceUnavailableError) throw deletedConflict()
              throw err
            }
            if (changed) await deps.auditSink.record({ ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.started', details: { reason: 'api_start', from_state: ws.state } }, tx)
            return reread(tx, ctx, ws.id, access)
          },
          { userId: actor.userId, name: 'workspaces.start' },
        )
        await runners().kick(params.orgId, params.workspaceId)
        return { workspace }
      },
    },

    'workspaces.stop': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        runners().require()
        const actor = actorOf(ctx)
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'operate')
            if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw deletedConflict()
            await startStopLimit(ws.id)
            if (await runners().requestStop(tx, ws, 'api_stop')) {
              await deps.auditSink.record({ ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.stopped', details: { reason: 'api_stop', from_state: ws.state } }, tx)
            }
            return reread(tx, ctx, ws.id, access)
          },
          { userId: actor.userId, name: 'workspaces.stop' },
        )
        await runners().kick(params.orgId, params.workspaceId)
        return { workspace }
      },
    },

    'workspaces.delete': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'own')
            if (body.confirmName.trim() !== ws.name) throw new ApiError('confirm_mismatch', "Type the workspace's name to confirm.")
            if (ws.desiredState !== 'deleted') {
              await setDesiredState(tx, ws.id, 'deleted', 'api_delete')
              await deps.auditSink.record(
                { ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.deleted', details: { from_state: ws.state, volume_retention_days: runners().config.volumeRetentionDays } },
                tx,
              )
            }
            return reread(tx, ctx, ws.id, access)
          },
          { userId: actor.userId, name: 'workspaces.delete' },
        )
        await runners().kick(params.orgId, params.workspaceId)
        return new WithStatus(202, { workspace })
      },
    },

    'workspaces.events.list': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx, role } = orgScope(ctx)
        const view = await workspaceView(tx, params.workspaceId, actorOf(ctx).userId, role)
        if (!view) throw new ApiError('not_found')
        allowed(view, 'any')
        const page = await listEvents(tx, view.id, { limit: query.limit, cursor: decodeCursor(query.cursor) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return {
          items: page.items.map((e) => ({ id: e.id, at: iso(e.at), fromState: e.fromState, toState: e.toState, reason: e.reason, actorType: e.actorType, actorId: e.actorId })),
          nextCursor: page.nextCursor,
        }
      },
    },
  }
}
