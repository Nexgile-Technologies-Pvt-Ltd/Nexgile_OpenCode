/**
 * The routes of the machines of threads (MCH-1; packages/platform-client/src/schemas/thread-machines.ts lists them), behind
 * `cloud.thread_machines`: while it is off for the organisation nothing new starts, and what is there can still be seen,
 * stopped and deleted.
 *
 * Rights are those of the workspace, read again with every call: whoever may open it sees its machines; its owner, its editors
 * and the organisation's admins change them, an audited refusal for everybody else. A workspace or a machine that the caller's
 * organisation does not have answers 404, and so does the workspace of an agent of the platform, which has no threads.
 */
import type { OrgTx } from '@nexgile/db'
import type { ROUTES } from '@nexgile/platform-client'
import { AuthzRefusal, orgScope } from '../../../authz/authorize.ts'
import { WithStatus, type HandlerDef } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import type { RateLimitRule } from '../../../http/middleware/rate-limit.ts'
import { ownerLeftConflict, workspaceDeletedConflict, WorkspaceUnavailableError } from '../errors.ts'
import { actorOf, allowed } from '../handlers.ts'
import { getWorkspace, workspaceView, type WorkspaceView } from '../store.ts'
import type { ThreadActor } from './machines.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the runners module writes its own audit rows (thread_machine.*) in the transaction of the change'

/** Starts of the machines of one workspace's threads in an hour, counted after authorization. */
export const THREAD_STARTS_PER_WORKSPACE_HOUR = 120

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

/** Refuses the start of one more machine for a thread of the workspace when there were too many in the last hour, by whomever. */
export async function mayStartMore(deps: Pick<AppDeps, 'rateLimitStore' | 'metrics' | 'now'>, workspaceId: string): Promise<void> {
  const quota = await deps.rateLimitStore.hit(`threadMachines.start:${workspaceId}`, THREAD_STARTS_PER_WORKSPACE_HOUR, 3600)
  if (quota.allowed) return
  const retryAfter = Math.max(1, Math.ceil((quota.resetAt - deps.now()) / 1000))
  deps.metrics.rateLimitRefusals.inc({ route: 'threadMachines.start' })
  throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
}

const mayChange = (v: WorkspaceView): boolean => v.orgAdmin || v.myAccess === 'owner' || v.myAccess === 'editor'

export function threadMachineHandlers(deps: AppDeps): {
  'threadMachines.list': HandlerDef<Routes['threadMachines.list']>
  'threadMachines.start': HandlerDef<Routes['threadMachines.start']>
  'threadMachines.get': HandlerDef<Routes['threadMachines.get']>
  'threadMachines.update': HandlerDef<Routes['threadMachines.update']>
  'threadMachines.stop': HandlerDef<Routes['threadMachines.stop']>
  'threadMachines.end': HandlerDef<Routes['threadMachines.end']>
  'threadMachines.load': HandlerDef<Routes['threadMachines.load']>
} {
  const seen = async (tx: OrgTx, ctx: RequestContext, workspaceId: string): Promise<WorkspaceView> => {
    const view = ctx.org ? await workspaceView(tx, workspaceId, actorOf(ctx).userId, ctx.org.role) : null
    if (!view || view.kind !== 'interactive') throw new ApiError('not_found')
    allowed(view, 'any')
    return view
  }
  const byOf = (ctx: RequestContext): ThreadActor => {
    const { userId, tokenId, requestId, ip, userAgent } = actorOf(ctx)
    return { userId, requestId, ip, userAgent, actor: tokenId ? { type: 'api_token', id: tokenId } : { type: 'user', id: userId } }
  }
  /** A change with the rights of this moment, then one step of the reconciler where it runs in this process. */
  const change = async <T extends { id: string }>(ctx: RequestContext, p: { orgId: string; workspaceId: string }, name: string, run: (tx: OrgTx, view: WorkspaceView, by: ThreadActor) => Promise<T>): Promise<T> => {
    const by = byOf(ctx)
    const machine = await deps.db.withOrg(
      p.orgId,
      async (tx) => {
        const view = await seen(tx, ctx, p.workspaceId)
        if (!mayChange(view)) throw new AuthzRefusal('workspace.manage', 'workspace_viewer', 'forbidden', { target: { workspace_id: view.id }, message: 'Viewers cannot change the machines of threads.' })
        return run(tx, view, by)
      },
      { userId: by.userId, name },
    )
    await deps.runners.kick(p.orgId, machine.id)
    return machine
  }

  return {
    'threadMachines.list': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const view = await seen(tx, ctx, params.workspaceId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: await deps.threadMachines.read(tx, view.id, mayChange(view)) }
      },
    },

    'threadMachines.get': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const view = await seen(tx, ctx, params.workspaceId)
        const [machine] = await deps.threadMachines.read(tx, view.id, mayChange(view), params.machineId)
        if (!machine) throw new ApiError('not_found')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { machine }
      },
    },

    'threadMachines.load': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { userId } = actorOf(ctx)
        const parentId = await deps.db.withOrg(params.orgId, async (tx) => (await seen(tx, ctx, params.workspaceId)).id, { userId, name: 'threadMachines.load' })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { load: await deps.threadMachines.load(params.orgId, parentId, params.machineId, userId) }
      },
    },

    'threadMachines.start': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const machine = await change(ctx, params, 'threadMachines.start', async (tx, view, by) => {
          await mayStartMore(deps, view.id)
          try {
            return await deps.threadMachines.start(tx, (await getWorkspace(tx, view.id))!, body, by)
          } catch (error) {
            if (error instanceof WorkspaceUnavailableError) throw error.reason === 'owner_left' ? ownerLeftConflict() : workspaceDeletedConflict()
            throw error
          }
        })
        return new WithStatus(202, { machine })
      },
    },

    'threadMachines.update': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return { machine: await change(ctx, params, 'threadMachines.update', (tx, view, by) => deps.threadMachines.keep(tx, view.id, params.machineId, body.keep, by)) }
      },
    },

    'threadMachines.stop': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        return { machine: await change(ctx, params, 'threadMachines.stop', (tx, view, by) => deps.threadMachines.stop(tx, view.id, params.machineId, by)) }
      },
    },

    'threadMachines.end': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return new WithStatus(202, { machine: await change(ctx, params, 'threadMachines.end', (tx, view, by) => deps.threadMachines.end(tx, view.id, params.machineId, body.now, by)) })
      },
    },
  }
}
