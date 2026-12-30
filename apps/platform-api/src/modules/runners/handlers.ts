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
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/access     workspaces.access.list  workspace.connect or workspace.manage
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId  workspaces.access.set     the owner
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId  workspaces.access.remove  the owner
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/transfer   workspaces.transfer     workspace.manage, once the owner left
 * GET    /api/v1/orgs/:orgId/workspace-line                     workspaces.line         workspace.list (TIM-4: who is busy, and what of the caller waits)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/workspace-line  specs.projects.workspaceLine  specs.project.view (the same, for a guest of the project too)
 * POST   /api/v1/orgs/:orgId/workspace-line/workspaces/:workspaceId/ask  workspaces.line.ask  workspace.list, while something of the caller waits
 *
 * Access (step 1, D11; access.ts): the owner adds members as `editor` or `viewer` (an organisation `viewer` only as
 * `viewer`, 403 otherwise); the owner's own row cannot change (409); a person who is not a member answers 404. The
 * access routes answer 409 for an agent's workspace. A transfer is for a workspace whose owner left the
 * organisation (409 while the owner is a member), to a member whose organisation role is owner, admin or editor.
 *
 * The binder checks organisation membership (`workspace.list`, every role, or `workspace.create`); the workspace rules
 * come from the caller's access (`myAccess`: their workspace role, or `manage` for organisation owners and admins who
 * were not added) and are refused with an audited `AuthzRefusal`. A workspace the organisation does not have (or a
 * deleted one) answers 404. Changes run in their own transaction (`authz-only`), so the reconciler is kicked only
 * after they commit. Limits (step 11): creates 10 an hour per person (refused ones included); starts and stops 30 an
 * hour per workspace (counted after authorization); reads 300 a minute per person.
 */
import type { OrgTx } from '@nexgile/db'
import { isAgentWorkspace, WORKSPACE_ACCESS_MAX, WORKSPACE_LINE_LIMITS, type OrgRole, type ROUTES, type WorkspaceAccessLevel, type WorkspaceKind } from '@nexgile/platform-client'
import { AuthzRefusal, orgScope } from '../../authz/authorize.ts'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { decodeCursor } from '../orgs/store.ts'
import { createWorkspaceDeletionRequest } from '../../privacy/requests.ts'
import { checkCapacity } from './capacity.ts'
import { notifyWorkspaceTransferred } from '../../notifications/producers.ts'
import { countAccess, deleteAccess, listAccess, lockMembership, notifyAccess, ownerIsMember, putAccess, setOwner, storedRole, type AccessEntry } from './access.ts'
import { ownerLeftConflict, quotaExceeded, workspaceDeletedConflict, WorkspaceUnavailableError, type RunnerServices } from './index.ts'
import { tokenCreatorLeftConflict } from './errors.ts'
import { plainRequest, type WorkspacePlace } from './line/line.ts'
import { askForWorkspace, whoIsBusy } from './line/who.ts'
import { leaveLine } from './line/store.ts'
import { workspaceSubject } from './line/subjects.ts'
import { projectResource, traceProject } from '../../specs/http.ts'
import { CODE_UPLOADS_FLAG } from '../../specs/code-imports/service.ts'
import { uploadsFor } from '../../specs/code-imports/workspaces.ts'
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
  orgSuspended,
  PERSONAL_CREATED,
  personalWorkspaceId,
  repositoriesOf,
  setDesiredState,
  transition,
  updateWorkspace,
  workspaceView,
  type WorkspaceChanges,
  type WorkspaceRow,
  type WorkspaceView,
} from './store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the runners module writes its own audit rows (workspace.*) in the transaction of the change'

/** Starts and stops of one workspace in an hour (step 11), counted together after authorization. */
export const START_STOPS_PER_WORKSPACE_HOUR = 30
/**
 * Workspaces one organisation may create in an hour (OPS-13's bound: 20 an hour or stricter), counted after
 * authorization from all its members, on top of each person's 10 an hour.
 */
export const WORKSPACE_CREATES_PER_ORG_HOUR = 20
const WORKSPACE_CREATES_WITHOUT_LIMIT = 500

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CREATES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3600 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const iso = (d: Date) => d.toISOString()

export function workspaceJson(v: WorkspaceView, myAccess: WorkspaceAccessLevel, canRun = false, line?: WorkspacePlace) {
  return {
    id: v.id,
    ...(v.personal ? { cowork: { canRun } } : {}),
    name: v.name,
    kind: v.kind,
    state: v.state,
    stateReason: v.stateReason,
    desiredState: v.desiredState,
    stateChangedAt: iso(v.stateChangedAt),
    resourceClass: v.resourceClass,
    idleStopMinutes: v.idleStopMinutes,
    timeZone: v.timeZone,
    owner: { userId: v.ownerUserId, displayName: v.ownerDisplayName, left: v.ownerLeft },
    repositories: v.repositories,
    lastActiveAt: v.lastActiveAt ? iso(v.lastActiveAt) : null,
    createdAt: iso(v.createdAt),
    myAccess,
    ...(v.kind === 'specs_agent' ? { project: v.project } : {}),
    ...(line ? { line } : {}),
  }
}

/**
 * Who acts: a signed-in person, or an API token (PLT-14) on the routes that take one, acting for its owner (personal)
 * or its creator (service). The person owns what is created and is named in workspace events; the audit row names the
 * token (`actor_type = 'api_token'`).
 */
function actorOf(ctx: RequestContext): { userId: string; tokenId: string | null; requestId: string; ip: string; userAgent: string | null } {
  const base = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
  if (ctx.principal.kind === 'api_token') return { ...base, userId: ctx.principal.userId, tokenId: ctx.principal.tokenId }
  // HND-05: the desktop's `/api` token lists the workspaces its person may open (`workspaces:connect` reaches only
  // `workspaces.list` here); it acts as that person.
  if (ctx.principal.kind === 'oauth') return { ...base, userId: ctx.principal.userId, tokenId: null }
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { ...base, userId: ctx.principal.userId, tokenId: null }
}

function roleOf(ctx: RequestContext): OrgRole {
  if (!ctx.org) throw new Error(`route ${ctx.route.id} has no organisation scope`)
  return ctx.org.role
}

type Need = 'any' | 'operate' | 'own'

/** The caller's access if it allows `need`; an audited refusal otherwise (SAG-07's code index routes use it too). */
export function allowed(v: WorkspaceView, need: Need): WorkspaceAccessLevel {
  const target = { workspace_id: v.id }
  const access = v.myAccess
  if (!access) throw new AuthzRefusal('workspace.connect', 'resource', 'forbidden', { target, message: 'You were not added to this workspace.' })
  // An organisation owner or admin keeps workspace.manage when the owner also added them as editor or viewer.
  if (need === 'operate' && access === 'viewer' && !v.orgAdmin) throw new AuthzRefusal('workspace.manage', 'workspace_viewer', 'forbidden', { target, message: 'Viewers cannot stop a workspace.' })
  if (need === 'own' && access !== 'owner' && !v.orgAdmin) {
    throw new AuthzRefusal('workspace.manage', 'not_workspace_owner', 'forbidden', { target, message: 'Only the owner or an organisation admin can change or delete this workspace.' })
  }
  return access
}

const deletedConflict = workspaceDeletedConflict

/** Only the owner changes the access list (an admin's `manage` does not). */
function ownerOnly(v: WorkspaceView): void {
  if (v.myAccess !== 'owner') {
    throw new AuthzRefusal('workspace.manage', 'not_workspace_owner', 'forbidden', { target: { workspace_id: v.id }, message: 'Only the owner of this workspace can change who has access.' })
  }
}

const agentConflict = (kind: WorkspaceKind) =>
  new ApiError('conflict', kind === 'studio_agent' ? "The workspace of Studio's assistant has no access list: nobody connects to it." : "A project agent's workspace has no access list: nobody connects to it.", { details: { reason: kind } })

const notMember = () => new ApiError('not_found', 'This person is not a member of the organisation.')

const orgViewerRefused = () =>
  new ApiError('forbidden', 'An organisation viewer can only be a workspace viewer.', { details: { reason: 'org_viewer' } })

function accessJson(e: AccessEntry) {
  return { userId: e.userId, displayName: e.displayName, role: e.role, addedBy: e.addedBy, createdAt: iso(e.createdAt) }
}

export function workspaceHandlers(deps: AppDeps): {
  'workspaces.create': HandlerDef<Routes['workspaces.create']>
  'workspaces.list': HandlerDef<Routes['workspaces.list']>
  'workspaces.get': HandlerDef<Routes['workspaces.get']>
  'workspaces.update': HandlerDef<Routes['workspaces.update']>
  'workspaces.start': HandlerDef<Routes['workspaces.start']>
  'workspaces.stop': HandlerDef<Routes['workspaces.stop']>
  'workspaces.delete': HandlerDef<Routes['workspaces.delete']>
  'workspaces.events.list': HandlerDef<Routes['workspaces.events.list']>
  'workspaces.access.list': HandlerDef<Routes['workspaces.access.list']>
  'workspaces.access.set': HandlerDef<Routes['workspaces.access.set']>
  'workspaces.access.remove': HandlerDef<Routes['workspaces.access.remove']>
  'workspaces.transfer': HandlerDef<Routes['workspaces.transfer']>
  'workspaces.line': HandlerDef<Routes['workspaces.line']>
  'specs.projects.workspaceLine': HandlerDef<Routes['specs.projects.workspaceLine']>
  'workspaces.line.ask': HandlerDef<Routes['workspaces.line.ask']>
} {
  const runners = (): RunnerServices => deps.runners
  const coworkEnabled = () => !!(runners().provider || runners().config.sharedFly)
  // Only the signed-in owner of a private, repo-free reservation can use
  // the local API to request work from staging. It has no provider credentials.
  const requireRunner = (ctx: RequestContext, view: WorkspaceView) => {
    if (runners().config.sharedFly && ctx.principal.kind === 'user' && view.personal &&
        view.myAccess === 'owner' && view.ownerUserId === ctx.principal.userId && !view.repositories.length) return
    runners().require()
  }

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
    return workspaceJson(view, view.myAccess ?? access, coworkEnabled(), (await runners().line.placesOf(tx)).get(workspaceId))
  }

  /** TIM-4: the start of a workspace that waits in line while all are busy. True: it starts now, with its audit row. */
  const askInLine = async (tx: OrgTx, ctx: RequestContext, ws: WorkspaceRow): Promise<boolean> => {
    const { actor, requestId, ip, userAgent } = auditEvent(ctx, tx.orgId, ws.id)
    const answer = await runners().line.ask(tx, ws, { ...plainRequest(ws, 'api_start', actor), userId: actorOf(ctx).userId, from: { requestId, ip, userAgent } })
    return answer.state === 'started' && answer.isNew
  }

  const startStopLimit = async (workspaceId: string) => {
    const quota = await deps.rateLimitStore.hit(`workspaces.start_stop:${workspaceId}`, START_STOPS_PER_WORKSPACE_HOUR, 3600)
    if (!quota.allowed) throw rateLimited('workspaces.start_stop', quota.resetAt)
  }

  /** As many as the organisation may have, when its plan gives it more than the hour's number for every other one. */
  const createLimit = async (tx: OrgTx) => {
    const most = (await deps.usage.quotas.planOf(tx)).limits['workspaces.max']
    const given = most === null ? WORKSPACE_CREATES_WITHOUT_LIMIT : most > runners().config.maxWorkspaces ? most : 0
    const quota = await deps.rateLimitStore.hit(`workspaces.create:${tx.orgId}`, Math.max(WORKSPACE_CREATES_PER_ORG_HOUR, given), 3600)
    if (!quota.allowed) throw rateLimited('workspaces.create', quota.resetAt)
  }

  const auditEvent = (ctx: RequestContext, orgId: string, workspaceId: string) => {
    const actor = actorOf(ctx)
    return { orgId, actor: actor.tokenId ? { type: 'api_token' as const, id: actor.tokenId } : { type: 'user' as const, id: actor.userId }, target: { type: 'workspace', id: workspaceId }, outcome: 'success' as const, requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent }
  }

  // TIM-4: who is busy, and what of the caller waits
  const lineEnv = () => ({ db: deps.db, line: runners().line })
  const viewerOf = (ctx: RequestContext) => ({ userId: actorOf(ctx).userId, role: roleOf(ctx), isGuest: ctx.org?.projectGuest !== undefined })

  return {
    'workspaces.create': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const personal = body.personal === true
        if (personal && ctx.principal.kind !== 'user') throw new ApiError('forbidden')
        const provider = personal ? runners().provider : runners().require().provider
        const actor = actorOf(ctx)
        const limits = runners().config
        const id = Bun.randomUUIDv7()
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            // The creator's membership, held until commit: a removal in progress finishes first (access.ts). A service
            // token whose creator left (PLT-14) would make a workspace owned by a non-member: 409, saying so.
            if (!(await lockMembership(tx, actor.userId))) {
              throw ctx.principal.kind === 'api_token' && ctx.principal.tokenKind === 'service' ? tokenCreatorLeftConflict() : new ApiError('not_found')
            }
            const found = new Map((await repositoriesOf(tx, body.repositoryIds, { hosts: true })).map((r) => [r.id, r]))
            // RPO-17: uploaded code, for a person who may edit in its project
            const others = body.repositoryIds.filter((rid) => !found.has(rid.toLowerCase()))
            if (deps.flags.isEnabled(CODE_UPLOADS_FLAG, { orgId: params.orgId })) for (const u of await uploadsFor(tx, actor.userId, others)) found.set(u.repositoryId, { id: u.repositoryId, removed: false })
            // Another organisation's repository answers like an unknown one: 404, naming nothing. So does an imported
            // database (DBR-1.2), which only a project's agents read, and an upload that the person may not take.
            if (body.repositoryIds.some((rid) => !found.has(rid.toLowerCase()))) throw new ApiError('not_found', 'A repository of this workspace was not found.')
            const removed = body.repositoryIds.find((rid) => found.get(rid.toLowerCase())?.removed)
            if (removed) throw new ApiError('conflict', 'A repository of this workspace is no longer reachable.', { details: { reason: 'repository_removed', repositoryId: removed } })
            await lockOrgLimits(tx)
            // A suspension that committed since the route's authorization (it takes this lock first, OPS-13).
            if (await orgSuspended(tx)) throw new ApiError('org_suspended')
            if (personal) {
              const existing = await personalWorkspaceId(tx, actor.userId)
              if (existing) return reread(tx, ctx, existing, 'owner')
            } else {
              // A person's own workspace is made once, by the first chat: on the morning a company begins, by everybody at once.
              await createLimit(tx)
            }
            const { line } = runners()
            // TIM-4: while all are busy a new workspace waits in line for its first start
            const waits = !personal && line.isOn(tx.orgId) && !(await line.hasRoom(tx))
            // A personal workspace starts through the normal start checks on first use.
            const starts = !personal && !waits
            await runners().quota.beforeCreate(tx, body.resourceClass, starts)
            if (starts) await checkCapacity(tx, limits.maxRunningRunners, deps.metrics.capacityRejected)
            const at = new Date(deps.now())
            const reason = personal ? PERSONAL_CREATED : 'created'
            await insertWorkspace(tx, {
              id,
              name: body.name,
              ownerUserId: actor.userId,
              kind: 'interactive',
              specProjectId: null,
              resourceClass: body.resourceClass,
              idleStopMinutes: body.idleStopMinutes,
              timeZone: body.timeZone,
              provider: provider?.name ?? 'unassigned',
              initiallyStopped: !starts,
              repositoryIds: body.repositoryIds.map((r) => r.toLowerCase()),
              ownerAccess: true,
              desiredReason: reason,
              at,
            })
            await insertEvent(tx, id, null, starts ? 'pending' : 'stopped', reason, { type: 'user', id: actor.userId }, at)
            await deps.auditSink.record(
              {
                ...auditEvent(ctx, params.orgId, id),
                action: 'workspace.created',
                details: { kind: 'interactive', resource_class: body.resourceClass, repositories: body.repositoryIds.length, idle_stop_minutes: body.idleStopMinutes },
              },
              tx,
            )
            if (!personal && line.isOn(tx.orgId)) await askInLine(tx, ctx, (await getWorkspace(tx, id))!)
            return reread(tx, ctx, id, 'owner')
          },
          { userId: actor.userId, name: 'workspaces.create' },
        )
        if (!personal) await runners().kick(params.orgId, id)
        return new WithStatus(201, { workspace })
      },
    },

    'workspaces.list': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, role } = orgScope(ctx)
        if (isAgentWorkspace(query.kind) && role !== 'owner' && role !== 'admin') {
          throw new AuthzRefusal('workspace.manage', 'role', 'forbidden', { message: "Only organisation owners and admins see the workspaces of agents." })
        }
        const page = await listWorkspaceViews(tx, { kind: query.kind, viewerId: actorOf(ctx).userId, orgRole: role, limit: query.limit, cursor: decodeCursor(query.cursor) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const places = await runners().line.placesOf(tx)
        return { items: page.items.filter((v) => v.myAccess !== null).map((v) => workspaceJson(v, v.myAccess as WorkspaceAccessLevel, coworkEnabled(), places.get(v.id))), nextCursor: page.nextCursor }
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
        return { workspace: workspaceJson(view, access, coworkEnabled(), (await runners().line.placesOf(tx)).get(view.id)) }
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
              await runners().quota.beforeResize(tx, body.resourceClass)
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
        const actor = actorOf(ctx)
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'any')
            requireRunner(ctx, view)
            await startStopLimit(ws.id)
            let changed: boolean
            const inLine = runners().line.isOn(tx.orgId)
            try {
              changed = inLine ? await askInLine(tx, ctx, ws) : await runners().requestRunning(tx, ws, 'api_start')
            } catch (err) {
              if (err instanceof WorkspaceUnavailableError) throw err.reason === 'owner_left' ? ownerLeftConflict() : deletedConflict()
              throw err
            }
            // Start from the standard provisioning path exactly once. A worker
            // on an earlier release also creates the volume and protector key.
            if (changed && view.personal && ws.state === 'stopped' && !ws.volumeRef && !ws.providerRef) {
              await transition(tx, ws, 'pending', 'api_start', { type: 'user', id: actor.userId }, new Date(deps.now()))
            }
            if (changed && !inLine) await deps.auditSink.record({ ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.started', details: { reason: 'api_start', from_state: ws.state } }, tx)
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
        const actor = actorOf(ctx)
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'operate')
            requireRunner(ctx, view)
            if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw deletedConflict()
            await startStopLimit(ws.id)
            if (ws.desiredState !== 'running') await leaveLine(tx, workspaceSubject(ws.id), new Date(deps.now()), 'taken_out')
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
              await leaveLine(tx, workspaceSubject(ws.id), new Date(deps.now()), 'gone')
              await setDesiredState(tx, ws.id, 'deleted', 'api_delete')
              await deps.auditSink.record(
                { ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.deleted', details: { from_state: ws.state, volume_retention_days: runners().config.volumeRetentionDays } },
                tx,
              )
              // OPS-07: the request that deletes the rest of its data (snapshots, objects, secrets, rows) once the
              // volume's retention ends.
              const at = new Date(deps.now())
              await createWorkspaceDeletionRequest(tx, ws.id, {
                requestedBy: actor.userId,
                source: 'api',
                at,
                hardDeleteAfter: new Date(at.getTime() + runners().config.volumeRetentionDays * 86_400_000),
                audit: deps.auditSink,
                who: { actor: { type: 'user', id: actor.userId }, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) },
              })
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

    'workspaces.access.list': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, role } = orgScope(ctx)
        const view = await workspaceView(tx, params.workspaceId, actorOf(ctx).userId, role)
        if (!view) throw new ApiError('not_found')
        allowed(view, 'any')
        if (isAgentWorkspace(view.kind)) throw agentConflict(view.kind)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: (await listAccess(tx, view.id)).map(accessJson) }
      },
    },

    'workspaces.access.set': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const userId = params.userId.toLowerCase()
        const access = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            // The member's row before the workspace (the order of a member removal, access.ts).
            const orgRole = await lockMembership(tx, userId)
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            allowed(view, 'any')
            if (isAgentWorkspace(ws.kind)) throw agentConflict(ws.kind)
            ownerOnly(view)
            if (view.personal) throw new ApiError('forbidden', 'Personal workspaces cannot be shared.')
            if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw deletedConflict()
            if (userId === ws.ownerUserId) throw new ApiError('conflict', "The owner's access cannot be changed.", { details: { reason: 'owner' } })
            if (!orgRole) throw notMember()
            if (orgRole === 'viewer' && body.role === 'editor') throw orgViewerRefused()
            const previous = await storedRole(tx, ws.id, userId)
            if (previous === 'owner') throw new ApiError('conflict', "The owner's access cannot be changed.", { details: { reason: 'owner' } })
            if (previous !== body.role) {
              if (!previous && (await countAccess(tx, ws.id)) >= WORKSPACE_ACCESS_MAX) {
                throw new ApiError('conflict', `A workspace can have at most ${WORKSPACE_ACCESS_MAX} people on its access list.`, { details: { reason: 'access_list_full', max: WORKSPACE_ACCESS_MAX } })
              }
              await putAccess(tx, { workspaceId: ws.id, userId, role: body.role, addedBy: actor.userId, at: new Date(deps.now()) })
              await deps.auditSink.record(
                { ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.access_granted', details: { user_id: userId, role: body.role, ...(previous ? { previous_role: previous } : {}) } },
                tx,
              )
              await notifyAccess(tx, ws.id, userId, body.role)
            }
            const entry = (await listAccess(tx, ws.id, userId))[0]
            if (!entry) throw new Error(`workspace ${ws.id}: the access row of ${userId} is missing after the change`)
            return accessJson(entry)
          },
          { userId: actor.userId, name: 'workspaces.access.set' },
        )
        return { access }
      },
    },

    'workspaces.access.remove': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        const userId = params.userId.toLowerCase()
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await lockMembership(tx, userId)
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            allowed(view, 'any')
            if (isAgentWorkspace(ws.kind)) throw agentConflict(ws.kind)
            ownerOnly(view)
            if (userId === ws.ownerUserId) throw new ApiError('conflict', "The owner's access cannot be removed.", { details: { reason: 'owner' } })
            const previous = await storedRole(tx, ws.id, userId)
            if (!previous) throw new ApiError('not_found', 'This person is not on the access list.')
            if (previous === 'owner') throw new ApiError('conflict', "The owner's access cannot be removed.", { details: { reason: 'owner' } })
            await deleteAccess(tx, ws.id, userId)
            await deps.auditSink.record({ ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.access_revoked', details: { user_id: userId, role: previous, reason: 'removed_by_owner' } }, tx)
            await notifyAccess(tx, ws.id, userId, null)
          },
          { userId: actor.userId, name: 'workspaces.access.remove' },
        )
        return undefined
      },
    },

    'workspaces.transfer': {
      authz: { action: 'workspace.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const toUserId = body.toUserId.toLowerCase()
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const orgRole = await lockMembership(tx, toUserId)
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'own')
            if (view.personal) throw new ApiError('forbidden', 'Personal workspaces cannot be transferred.')
            if (ws.kind === 'studio_agent') throw new ApiError('conflict', "The workspace of Studio's assistant belongs to an owner of the organisation, and changes with them.", { details: { reason: 'studio_agent' } })
            if (ws.kind === 'specs_agent') throw new ApiError('conflict', "A project agent's workspace changes owner with its spec project.", { details: { reason: 'specs_agent' } })
            if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw deletedConflict()
            if (await ownerIsMember(tx, ws)) {
              throw new ApiError('conflict', 'The owner of this workspace is still a member of the organisation; only a workspace whose owner left is transferred.', { details: { reason: 'owner_is_member' } })
            }
            if (!orgRole) throw notMember()
            if (orgRole === 'viewer') throw new ApiError('forbidden', 'An organisation viewer cannot own a workspace.', { details: { reason: 'org_viewer' } })
            const at = new Date(deps.now())
            await setOwner(tx, ws.id, toUserId, actor.userId, at)
            await notifyWorkspaceTransferred(deps.notifier, tx, ws, { toUserId, byUserId: actor.userId, at })
            await deps.auditSink.record({ ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.transferred', details: { from_user_id: ws.ownerUserId, to_user_id: toUserId } }, tx)
            await notifyAccess(tx, ws.id, toUserId, 'owner')
            return reread(tx, ctx, ws.id, access)
          },
          { userId: actor.userId, name: 'workspaces.transfer' },
        )
        return { workspace }
      },
    },

    'workspaces.line': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => whoIsBusy(lineEnv(), params.orgId, viewerOf(ctx)),
    },

    'specs.projects.workspaceLine': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return whoIsBusy(lineEnv(), params.orgId, viewerOf(ctx))
      },
    },

    'workspaces.line.ask': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: 'it changes nothing: it tells the people whose work goes on in a workspace that somebody waits for one' },
      async handle(ctx, { params }) {
        const { userId } = actorOf(ctx)
        const workspaceId = params.workspaceId.toLowerCase()
        const people = await askForWorkspace({ db: deps.db, notifier: deps.notifier, now: deps.now }, params.orgId, userId, workspaceId, async () => {
          const asked = await deps.rateLimitStore.hit(`workspaces.line.ask:${workspaceId}:${userId}`, WORKSPACE_LINE_LIMITS.asksPerHour, 3600)
          if (!asked.allowed) throw rateLimited('workspaces.line.ask', asked.resetAt)
        })
        return { people }
      },
    },
  }
}
