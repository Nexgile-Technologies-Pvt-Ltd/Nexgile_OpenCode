/** BIG-1: the routes about the room of a project (`packages/platform-client/src/schemas/specs-room.ts`, docs/specs/features.md). */
import type { DeletedFeatures, SPECS_ROOM_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { fullDepthOf } from './full-depth.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from './http.ts'
import { mayGo } from './may-go.ts'
import { deleteProjectDoc, lockProject } from './project-docs.ts'
import type { SpecsChangeActor, SpecsContext } from './store.ts'

type R = typeof SPECS_ROOM_ROUTES

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/**
 * Deletes these features of the project, and with `withDesigns` the designs that say how they work inside. Each goes as one
 * that is deleted by itself: with its line in the activity, and to be restored for 30 days. Those that are gone already, or are
 * no features of this project, are passed over, so a request that is sent again does no harm.
 *
 * With `specs.full_depth` a feature has one design, which goes with it and comes back with it (`deleteProjectDoc`), so `withDesigns` says nothing then.
 */
export async function deleteFeatures(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, { ids, withDesigns }: { ids: readonly string[]; withDesigns: boolean }): Promise<DeletedFeatures> {
  await lockProject(tx, projectId)
  const goWithThem = fullDepthOf(tx.orgId)
  // those below go before the one they stand under: what stays moves up only once
  const rows = await tx.named('specs.room.to_delete')<{ id: string; kind: 'feature' | 'system_design' }>`
    with recursive wanted as (
      select id, parent_id from spec_documents
      where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null and id = any(${uuidArray(ids)}::uuid[])
    ), above (id, at, depth) as (
      select id, parent_id, 0 from wanted
      union all
      select a.id, p.parent_id, a.depth + 1 from above a join spec_documents p on p.org_id = ${tx.orgId} and p.id = a.at where a.depth < 64
    )
    select id, 'feature' as kind, max(depth) as depth from above group by id
    union all
    select d.id, 'system_design', 100 from spec_documents d join wanted w on w.id = d.design_feature_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'system_design' and d.deleted_at is null and ${withDesigns || goWithThem}
    order by depth desc, id`
  for (const { id, kind } of rows) if (kind === 'feature' || !goWithThem) await deleteProjectDoc(tx, ctx, actor, id)
  const features = rows.filter((r) => r.kind === 'feature').length
  return { features, designs: rows.length - features }
}

export function roomHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.room.mayGo': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return mayGo(orgScope(ctx).tx, params.projectId, query.kind, deps.now())
      },
    },
    'specs.room.deleteFeatures': {
      authz: { action: 'specs.spec.delete', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return deleteFeatures(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
      },
    },
  }
}
