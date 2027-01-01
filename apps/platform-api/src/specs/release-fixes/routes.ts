/**
 * RPO-14: the routes of the fixes on release branches (`SPECS_RELEASE_FIXES_ROUTES`). Everyone with a role on the project
 * reads the list; whoever may write work items makes one of a fix, closes a fix that the default branch does not need, with
 * a reason, and opens it again.
 *
 * Each change writes its activity and audit rows (`specs.release_fixes.*`) with ids: never a branch, a path or a reason.
 * While `specs.release_fixes` is off the list answers the state `off` and the binder refuses the others.
 */
import { RELEASE_FIX_LIMITS, type SPECS_RELEASE_FIXES_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { lockProject } from '../project-docs.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { createWorkItem } from '../work-items/service.ts'
import { releaseBranchSwitches } from './index.ts'
import { closeFix, lockFix, openFix, openFixCount, setItem, type StoredFix } from './store.ts'
import { filesOf, releaseFixesView, repositoriesOf } from './view.ts'
import { workItemFor } from './work-item.ts'

const GONE = 'This fix is no longer on the list.'

export function releaseFixesHandlers(deps: AppDeps): Handlers<typeof SPECS_RELEASE_FIXES_ROUTES> {
  const on = releaseBranchSwitches(deps)
  const view = (tx: OrgTx, orgId: string, projectId: string) => releaseFixesView(tx, projectId, { fixes: on.watched(orgId), releases: on.releases(orgId) })

  const record = (tx: OrgTx, ctx: RequestContext, fix: StoredFix, verb: 'specs.release_fixes.item_made' | 'specs.release_fixes.not_needed' | 'specs.release_fixes.opened', itemId?: string) => {
    const actor = actorOf(ctx)
    return recordSpecsEvent(tx, specsContext(deps, ctx), {
      projectId: fix.projectId,
      verb,
      objectType: 'spec_project_repository',
      objectId: fix.repositoryId,
      ...eventActor(actor),
      data: { project_id: fix.projectId, fix_id: fix.id, ...(itemId ? { work_item_id: itemId } : {}) },
      meta: actor.meta,
    })
  }

  const write = { authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  return {
    'specs.releaseFixes.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return view(orgScope(ctx).tx, params.orgId, params.projectId)
      },
    },

    'specs.releaseFixes.makeItem': {
      ...write,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        // the project before the fix, as for the notice of the waiting ones: the item counts on in the project
        await lockProject(tx, params.projectId)
        const fix = await lockFix(tx, params.projectId, params.fixId)
        if (!fix) throw new ApiError('not_found', GONE)
        // two people at once: one item. A fix that the default branch has by now needs none
        if (fix.itemId === null && fix.closedAt === null) {
          const repo = (await repositoriesOf(tx, params.projectId)).get(fix.repositoryId)
          if (!repo) throw new ApiError('not_found', GONE)
          const item = await createWorkItem(tx, workItemsContext(deps, ctx), actorOf(ctx), params.projectId, workItemFor(fix, repo, filesOf(fix.places)))
          await setItem(tx, fix.id, item.id)
          await record(tx, ctx, fix, 'specs.release_fixes.item_made', item.id)
        }
        return view(tx, params.orgId, params.projectId)
      },
    },

    'specs.releaseFixes.close': {
      ...write,
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const fix = await lockFix(tx, params.projectId, params.fixId)
        if (!fix) throw new ApiError('not_found', GONE)
        // two people at once: the first reason stays
        if (await closeFix(tx, fix.id, { outcome: 'not_needed', userId: actorOf(ctx).userId, reason: body.reason }, new Date(deps.now()))) await record(tx, ctx, fix, 'specs.release_fixes.not_needed')
        return view(tx, params.orgId, params.projectId)
      },
    },

    'specs.releaseFixes.open': {
      ...write,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const fix = await lockFix(tx, params.projectId, params.fixId)
        if (!fix) throw new ApiError('not_found', GONE)
        // what a push closed is not a person's to open: the next push says it again when it is so
        if (fix.outcome === 'on_main' || fix.outcome === 'taken_back') throw new ApiError('conflict', 'A later push closed this fix.')
        if (fix.outcome === 'not_needed') {
          if ((await openFixCount(tx, params.projectId)) >= RELEASE_FIX_LIMITS.open) throw new ApiError('conflict', `A project has at most ${RELEASE_FIX_LIMITS.open} open fixes. Close others first.`)
          await openFix(tx, fix.id)
          await record(tx, ctx, fix, 'specs.release_fixes.opened')
        }
        return view(tx, params.orgId, params.projectId)
      },
    },
  }
}
