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
 * come from the caller's access (`myAccess`: their place in it, or `manage` for those who may manage every workspace and
 * were not added) and are refused with an audited `AuthzRefusal`. A workspace the organisation does not have (or a
 * deleted one) answers 404. Changes run in their own transaction (`authz-only`), so the reconciler is kicked only
 * after they commit. Limits (step 11): creates 10 an hour per person (refused ones included); starts and stops 30 an
 * hour per workspace (counted after authorization); reads 300 a minute per person.
 */
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { canWorkInWorkspaces, COWORK_RIGHTS, isAgentWorkspace, type MachineKind, type OrgRole, ownsIt, type ROUTES, WORKSPACE_ACCESS_MAX, WORKSPACE_LINE_LIMITS, type WorkspaceAccessEntry, type WorkspaceAccessLevel, worksThere } from '@nexgile/platform-client'
import { AuthzRefusal, isServiceToken, orgScope } from '../../authz/authorize.ts'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { decodeCursor } from '../orgs/store.ts'
import { createWorkspaceDeletionRequest } from '../../privacy/requests.ts'
import { notifyWorkspaceTransferred } from '../../notifications/producers.ts'
import { ownAnswerIn } from '../../data-connections/rows-of-person.ts'
import { countAccess, deleteAccess, listAccess, lockMembership, notifyAccess, ownerIsThere, putAccess, setOwner, storedRole, type AccessEntry, isOwnersRole } from './access.ts'
import { ownerLeftConflict, quotaExceeded, workspaceDeletedConflict, WorkspaceUnavailableError, type RunnerServices } from './index.ts'
import { AWAY_MS } from '../own-machines/store.ts'
import { changeClosedPlace, closedPlace, dropClosedPlace, workspaceClosed } from '../repository-rights/places.ts'
import { isAtWork } from './at-work.ts'
import { askInLine, createWorkspace, type WorkspaceAsker } from './create.ts'
import { noCardInCloud } from './errors.ts'
import type { WorkspacePlace } from './line/line.ts'
import { askForWorkspace, whoIsBusy } from './line/who.ts'
import { leaveLine } from './line/store.ts'
import { workspaceSubject } from './line/subjects.ts'
import { projectResource, traceProject } from '../../specs/http.ts'
import {
  countRunning,
  countWorkspaces,
  getWorkspace,
  listEvents,
  listWorkspaceViews,
  lockWorkspace,
  setDesiredState,
  transition,
  updateWorkspace,
  workspaceView,
  type WorkspaceChanges,
  type WorkspaceRow,
  type WorkspaceView,
} from './store.ts'
import { mayHaveSize } from '../rule-sets/hold.ts'
import { isOlder } from '../rule-sets/older.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the runners module writes its own audit rows (workspace.*) in the transaction of the change'

/** Starts and stops of one workspace in an hour (step 11), counted together after authorization. */
export const START_STOPS_PER_WORKSPACE_HOUR = 30
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CREATES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3600 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const iso = (d: Date) => d.toISOString()

/**
 * MCH-9: a person learns that the workspace runs on a machine of the organisation and whether that is there; its name is for owners and admins. MCH-10: the name of
 * its pool is for everybody, and one that has no machine yet says that it waits for one.
 */
function runsOnJson({ machine, pool, managesAll }: WorkspaceView, now: number) {
  if (!machine) return pool ? { kind: 'own_machines' as const, state: pool.isGone ? ('no_pool' as const) : ('waits' as const), since: null, pool: pool.name } : undefined
  const { removedAt, seenAt, emptiesAt } = machine
  const state = removedAt ? ('removed' as const) : machine.isLinked && seenAt && now - seenAt.getTime() < AWAY_MS ? ('works' as const) : ('away' as const)
  const since = state === 'works' ? null : (removedAt ?? seenAt)
  return { kind: 'own_machines' as const, state, since: since ? iso(since) : null, ...(emptiesAt && !removedAt ? { endsAt: iso(emptiesAt) } : {}), ...(managesAll ? { machine: { id: machine.id, name: machine.name } } : {}), ...(pool ? { pool: pool.name } : {}) }
}

export function workspaceJson(v: WorkspaceView, myAccess: WorkspaceAccessLevel, now: number, canRun = false, line?: WorkspacePlace) {
  const runsOn = runsOnJson(v, now)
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
    ...(worksThere({ role: myAccess }) && myAccess !== 'manage' && v.myRights.length < COWORK_RIGHTS.length ? { myRights: [...v.myRights] } : {}),
    ...(v.kind === 'specs_agent' ? { project: v.project } : {}),
    ...(line ? { line } : {}),
    ...(runsOn ? { runsOn } : {}),
    ...(v.system === 'linux' ? {} : { system: v.system }),
    ...(isOlder(v, now) ? { isOlder: true as const } : {}),
  }
}

/**
 * Who acts: a signed-in person, or an API token (PLT-14) on the routes that take one, acting for its owner (personal)
 * or its creator (service). The person owns what is created and is named in workspace events; the audit row names the
 * token (`actor_type = 'api_token'`).
 */
export function actorOf(ctx: RequestContext): { userId: string; tokenId: string | null; requestId: string; ip: string; userAgent: string | null } {
  const base = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
  if (ctx.principal.kind === 'api_token') return { ...base, userId: ctx.principal.userId, tokenId: ctx.principal.tokenId }
  // HND-05: the desktop's `/api` token lists the workspaces its person may open (`workspaces:connect` reaches only
  // `workspaces.list` here); it acts as that person.
  if (ctx.principal.kind === 'oauth') return { ...base, userId: ctx.principal.userId, tokenId: null }
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { ...base, userId: ctx.principal.userId, tokenId: null }
}

function standingOfCaller(ctx: RequestContext): Standing {
  if (!ctx.org) throw new Error(`route ${ctx.route.id} has no organisation scope`)
  return ctx.org.standing
}

type Need = 'any' | 'operate' | 'own'

/** The caller's access if it allows `need`; an audited refusal otherwise (SAG-07's code index routes use it too). */
export function allowed(v: WorkspaceView, need: Need): WorkspaceAccessLevel {
  const target = { workspace_id: v.id }
  const access = v.myAccess
  if (!access) throw new AuthzRefusal('workspace.connect', 'resource', 'forbidden', { target, message: 'You were not added to this workspace.' })
  // Whoever may manage every workspace keeps that when the owner also added them as editor or viewer.
  if (need === 'operate' && !worksThere({ role: access }) && !v.managesAll) throw new AuthzRefusal('workspace.manage', 'workspace_viewer', 'forbidden', { target, message: 'Viewers cannot stop a workspace.' })
  if (need === 'own' && !ownsIt({ role: access }) && !v.managesAll) {
    throw new AuthzRefusal('workspace.manage', 'not_workspace_owner', 'forbidden', { target, message: 'Only the owner or an organisation admin can change or delete this workspace.' })
  }
  return access
}

const deletedConflict = workspaceDeletedConflict

/** Only the owner changes the access list (an admin's `manage` does not). */
function ownerOnly(v: WorkspaceView): void {
  if (!v.myAccess || !ownsIt({ role: v.myAccess })) {
    throw new AuthzRefusal('workspace.manage', 'not_workspace_owner', 'forbidden', { target: { workspace_id: v.id }, message: 'Only the owner of this workspace can change who has access.' })
  }
}

const AGENT_HAS_NO_LIST: Record<Exclude<MachineKind, 'interactive'>, string> = {
  specs_agent: "A project agent's workspace has no access list: nobody connects to it.",
  studio_agent: "The workspace of Studio's assistant has no access list: nobody connects to it.",
  review_agent: 'A workspace of the automatic review has no access list: nobody connects to it.',
  search_agent: 'A workspace in which a repository is searched has no access list: nobody connects to it.',
  environment_build: 'The machine of a build has no access list: nobody connects to it.',
  code_index: 'The machine of the code index has no access list: nobody connects to it.',
  thread: 'The machine of a thread has no access list of its own: it is open to whoever may open its workspace.',
}
const agentConflict = (kind: Exclude<MachineKind, 'interactive'>) => new ApiError('conflict', AGENT_HAS_NO_LIST[kind], { details: { reason: kind } })

const notMember = () => new ApiError('not_found', 'This person is not a member of the organisation.')

const orgViewerRefused = () =>
  new ApiError('forbidden', 'An organisation viewer can only be a workspace viewer.', { details: { reason: 'org_viewer' } })

function accessJson(e: AccessEntry) {
  return { userId: e.userId, displayName: e.displayName, role: e.role, addedBy: e.addedBy, createdAt: iso(e.createdAt) }
}
type AccessJson = z.input<typeof WorkspaceAccessEntry>

/** The list, and on it whoever's place is closed because of a repository (CTL-5), with its name when the reader may read it too. `userId`: one of them. */
async function accessEntries({ rights }: Pick<AppDeps, 'rights'>, tx: OrgTx, workspaceId: string, readerId: string | null, userId: string | null = null): Promise<AccessJson[]> {
  const open = (await listAccess(tx, workspaceId, userId)).map(accessJson)
  const { closed, allowed } = await rights.placesOf(tx, workspaceId, readerId, userId)
  if (closed.length + allowed.size === 0) return open
  const held = closed.map((c): AccessJson => ({ ...accessJson(c), closed: c.closed, repositories: c.repositories }))
  const [owner, others] = [[...open, ...held].filter((e) => isOwnersRole(e.role)), [...open, ...held].filter((e) => !isOwnersRole(e.role))]
  // as `listAccess` has them: whoever works there before whoever looks on, which the alphabet says too
  others.sort((a, b) => a.role.localeCompare(b.role) || a.createdAt.localeCompare(b.createdAt) || a.userId.localeCompare(b.userId))
  return [...owner, ...others].map((e) => (allowed.has(e.userId) ? { ...e, allowed: allowed.get(e.userId)! } : e))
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
  const coworkEnabled = (orgId: string) => runners().runsFor(orgId) || !!runners().config.sharedFly
  // Only the signed-in owner of a private, repo-free reservation can use
  // the local API to request work from staging. It has no provider credentials.
  const requireRunner = (ctx: RequestContext, tx: OrgTx, view: WorkspaceView) => {
    if ((view.ownMachineId || view.ownMachinePoolId) && runners().machines) return
    if (runners().runsFor(tx.orgId)) return
    if (runners().config.sharedFly && ctx.principal.kind === 'user' && view.personal &&
        view.ownerUserId === ctx.principal.userId && !view.repositories.length) return
    runners().require()
  }

  const rateLimited = (route: string, resetAt: number) => {
    const retryAfter = Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    return new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  /** CTL-5: whose repositories the caller sees; null: a service token, which is the organisation's own. */
  const readerOf = (ctx: RequestContext): string | null => (isServiceToken(ctx.principal) ? null : actorOf(ctx).userId)
  /** CTL-5: the repositories in it are those that the caller may read. */
  const viewFor = (tx: OrgTx, ctx: RequestContext, workspaceId: string) =>
    deps.rights.shown(tx, readerOf(ctx), () => workspaceView(tx, workspaceId, actorOf(ctx).userId, standingOfCaller(ctx)))

  /** The workspace locked for a change, and the caller's view of it (404 when the organisation has none). */
  const locked = async (tx: OrgTx, ctx: RequestContext, workspaceId: string) => {
    await lockWorkspace(tx, workspaceId)
    const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
    const view = ws ? await viewFor(tx, ctx, workspaceId) : null
    if (!ws || !view) throw new ApiError('not_found')
    return { ws, view }
  }

  const reread = async (tx: OrgTx, ctx: RequestContext, workspaceId: string, access: WorkspaceAccessLevel) => {
    const view = await viewFor(tx, ctx, workspaceId)
    if (!view) throw new ApiError('not_found')
    return workspaceJson(view, view.myAccess ?? access, deps.now(), coworkEnabled(tx.orgId), (await runners().line.placesOf(tx)).get(workspaceId))
  }

  const askerOf = (ctx: RequestContext): WorkspaceAsker => {
    const { userId, tokenId, requestId, ip, userAgent } = actorOf(ctx)
    return { userId, audit: tokenId ? { type: 'api_token', id: tokenId } : { type: 'user', id: userId }, isServiceToken: ctx.principal.kind === 'api_token' && ctx.principal.tokenKind === 'service', requestId, ip, userAgent }
  }

  const startStopLimit = async (workspaceId: string) => {
    const quota = await deps.rateLimitStore.hit(`workspaces.start_stop:${workspaceId}`, START_STOPS_PER_WORKSPACE_HOUR, 3600)
    if (!quota.allowed) throw rateLimited('workspaces.start_stop', quota.resetAt)
  }

  const auditEvent = (ctx: RequestContext, orgId: string, workspaceId: string) => {
    const actor = actorOf(ctx)
    return { orgId, actor: actor.tokenId ? { type: 'api_token' as const, id: actor.tokenId } : { type: 'user' as const, id: actor.userId }, target: { type: 'workspace', id: workspaceId }, outcome: 'success' as const, requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent }
  }

  // TIM-4: who is busy, and what of the caller waits
  const lineEnv = () => ({ db: deps.db, line: runners().line })
  const viewerOf = (ctx: RequestContext) => ({ userId: actorOf(ctx).userId, who: standingOfCaller(ctx), isGuest: ctx.org?.projectGuest !== undefined })

  return {
    'workspaces.create': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const personal = body.personal === true
        if (personal && ctx.principal.kind !== 'user') throw new ApiError('forbidden')
        const made = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { id, isNew } = await createWorkspace(deps, tx, askerOf(ctx), { ...body, runsOn: body.runsOn, personal })
            // CTL-5: the workspace of their own chats, which holds a repository that they may not read any more
            const closed = isNew ? null : await closedPlace(tx, id, actorOf(ctx).userId)
            if (closed) throw workspaceClosed(closed, id)
            return { id, isNew, workspace: await reread(tx, ctx, id, 'owner') }
          },
          { userId: actorOf(ctx).userId, name: 'workspaces.create' },
        )
        if (made.isNew && !personal) await runners().kick(params.orgId, made.id)
        return new WithStatus(201, { workspace: made.workspace })
      },
    },

    'workspaces.list': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        if (isAgentWorkspace(query.kind) && !memberAllows(standing, 'workspace.manage')) {
          throw new AuthzRefusal('workspace.manage', 'role', 'forbidden', { message: "Only organisation owners and admins see the workspaces of agents." })
        }
        const page = await listWorkspaceViews(tx, { kind: query.kind, viewerId: actorOf(ctx).userId, who: standing, limit: query.limit, cursor: decodeCursor(query.cursor) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const places = await runners().line.placesOf(tx)
        return { items: page.items.filter((v) => v.myAccess !== null).map((v) => workspaceJson(v, v.myAccess as WorkspaceAccessLevel, deps.now(), coworkEnabled(tx.orgId), places.get(v.id))), nextCursor: page.nextCursor }
      },
    },

    'workspaces.get': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        const view = await workspaceView(tx, params.workspaceId, actorOf(ctx).userId, standing)
        if (!view) throw new ApiError('not_found')
        const access = allowed(view, 'any')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { workspace: workspaceJson(view, access, deps.now(), coworkEnabled(tx.orgId), (await runners().line.placesOf(tx)).get(view.id)) }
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
              await mayHaveSize(tx, body.resourceClass, { workspaceId: ws.id, people: [ws.ownerUserId] })
              const isElsewhere = await deps.ownMachines.placement.mayHaveSize(tx, ws.id, body.resourceClass)
              if (!isElsewhere && body.resourceClass === 'gpu' && !runners().cardOfCloud(tx.orgId)) throw noCardInCloud()
              await runners().quota.beforeResize(tx, body.resourceClass, isElsewhere)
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
            requireRunner(ctx, tx, view)
            await startStopLimit(ws.id)
            let changed: boolean
            const inLine = await runners().asksInLine(tx, ws)
            try {
              changed = inLine ? await askInLine(deps, tx, askerOf(ctx), ws) : await runners().requestRunning(tx, ws, 'api_start')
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
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'operate')
            requireRunner(ctx, tx, view)
            if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw deletedConflict()
            if (body?.unlessAtWork && ws.desiredState === 'running' && (await isAtWork(tx, ws.id, new Date(deps.now())))) {
              throw new ApiError('conflict', 'An agent works in this workspace now.', { details: { reason: 'workspace_at_work' } })
            }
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
        const { tx, standing } = orgScope(ctx)
        const view = await workspaceView(tx, params.workspaceId, actorOf(ctx).userId, standing)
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
        const { tx, standing } = orgScope(ctx)
        const view = await workspaceView(tx, params.workspaceId, actorOf(ctx).userId, standing)
        if (!view) throw new ApiError('not_found')
        allowed(view, 'any')
        if (view.kind !== 'interactive') throw agentConflict(view.kind)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: await accessEntries(deps, tx, view.id, readerOf(ctx)) }
      },
    },

    'workspaces.access.set': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const userId = params.userId.toLowerCase()
        // CTL-5: what the person may read there is asked before: with a repository that they may not read, their place is closed until an owner allows it by name
        await deps.rights.beforeWork({ orgId: params.orgId, userId }, { workspaceId: params.workspaceId })
        const access = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            // The member's row before the workspace (the order of a member removal, access.ts).
            const member = await lockMembership(tx, userId)
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            allowed(view, 'any')
            if (ws.kind !== 'interactive') throw agentConflict(ws.kind)
            ownerOnly(view)
            if (view.personal) throw new ApiError('forbidden', 'Personal workspaces cannot be shared.')
            if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw deletedConflict()
            if (userId === ws.ownerUserId) throw new ApiError('conflict', "The owner's access cannot be changed.", { details: { reason: 'owner' } })
            if (!member) throw notMember()
            if (worksThere(body) && !canWorkInWorkspaces(member)) throw orgViewerRefused()
            const held = await closedPlace(tx, ws.id, userId)
            const previous = held?.role ?? (await storedRole(tx, ws.id, userId))
            if (previous && isOwnersRole(previous)) throw new ApiError('conflict', "The owner's access cannot be changed.", { details: { reason: 'owner' } })
            if (previous !== body.role) {
              if (!previous && (await countAccess(tx, ws.id)) >= WORKSPACE_ACCESS_MAX) {
                throw new ApiError('conflict', `A workspace can have at most ${WORKSPACE_ACCESS_MAX} people on its access list.`, { details: { reason: 'access_list_full', max: WORKSPACE_ACCESS_MAX } })
              }
              // ACR-5: whoever comes in reads every chat that is there
              const table = previous ? null : await ownAnswerIn(tx, { workspaceId: ws.id, chatId: null })
              if (table !== null) throw new ApiError('conflict', `In this workspace are answers about rows of "${table}" that only the person who asked may see, so nobody else is let in. Make a new workspace to work in together.`, { details: { reason: 'own_rows', table } })
              const place = { workspaceId: ws.id, userId, role: body.role, addedBy: actor.userId }
              if (!held || !(await changeClosedPlace(tx, place))) await putAccess(tx, { ...place, at: new Date(deps.now()) })
              await deps.auditSink.record(
                { ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.access_granted', details: { user_id: userId, role: body.role, ...(previous ? { previous_role: previous } : {}) } },
                tx,
              )
              if (!held) await notifyAccess(tx, ws.id, userId, body.role)
            }
            await deps.rights.settleIn(tx, { userId, workspaceId: ws.id })
            const [entry] = await accessEntries(deps, tx, ws.id, readerOf(ctx), userId)
            if (!entry) throw new Error(`workspace ${ws.id}: the access row of ${userId} is missing after the change`)
            return entry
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
            if (ws.kind !== 'interactive') throw agentConflict(ws.kind)
            ownerOnly(view)
            if (userId === ws.ownerUserId) throw new ApiError('conflict', "The owner's access cannot be removed.", { details: { reason: 'owner' } })
            const previous = (await storedRole(tx, ws.id, userId)) ?? (await closedPlace(tx, ws.id, userId))?.role
            if (!previous) throw new ApiError('not_found', 'This person is not on the access list.')
            if (isOwnersRole(previous)) throw new ApiError('conflict', "The owner's access cannot be removed.", { details: { reason: 'owner' } })
            await deleteAccess(tx, ws.id, userId)
            await dropClosedPlace(tx, ws.id, userId)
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
        await deps.rights.beforeWork({ orgId: params.orgId, userId: toUserId }, { workspaceId: params.workspaceId })
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const member = await lockMembership(tx, toUserId)
            const { ws, view } = await locked(tx, ctx, params.workspaceId)
            const access = allowed(view, 'own')
            if (view.personal) throw new ApiError('forbidden', 'Personal workspaces cannot be transferred.')
            if (ws.kind === 'studio_agent') throw new ApiError('conflict', "The workspace of Studio's assistant belongs to an owner of the organisation, and changes with them.", { details: { reason: 'studio_agent' } })
            if (ws.kind === 'review_agent') throw new ApiError('conflict', 'A workspace of the automatic review belongs to an owner of the organisation, and changes with them.', { details: { reason: 'review_agent' } })
            if (ws.kind === 'search_agent') throw new ApiError('conflict', 'A workspace in which a repository is searched belongs to an owner of the organisation, and changes with them.', { details: { reason: 'search_agent' } })
            if (ws.kind === 'specs_agent') throw new ApiError('conflict', "A project agent's workspace changes owner with its spec project.", { details: { reason: 'specs_agent' } })
            if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw deletedConflict()
            if (await ownerIsThere(tx, ws)) {
              throw new ApiError('conflict', 'The owner of this workspace is still a member of the organisation; only a workspace whose owner left is transferred.', { details: { reason: 'owner_is_member' } })
            }
            if (!member) throw notMember()
            if (!canWorkInWorkspaces(member)) throw new ApiError('forbidden', 'An organisation viewer cannot own a workspace.', { details: { reason: 'org_viewer' } })
            const at = new Date(deps.now())
            await setOwner(tx, ws.id, toUserId, actor.userId, at)
            await notifyWorkspaceTransferred(deps.notifier, tx, ws, { toUserId, byUserId: actor.userId, at })
            await deps.auditSink.record({ ...auditEvent(ctx, params.orgId, ws.id), action: 'workspace.transferred', details: { from_user_id: ws.ownerUserId, to_user_id: toUserId } }, tx)
            await notifyAccess(tx, ws.id, toUserId, 'owner')
            await deps.rights.settleIn(tx, { userId: toUserId, workspaceId: ws.id })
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
