/**
 * The numbers in the side menu of a project (SHL-1): `GET /api/v1/orgs/:orgId/spec-projects/:projectId/menu-counts`
 * (`specs.projects.menuCounts`, `specs.project.view`, session only). What each one counts is said at `ProjectMenuCounts` of
 * platform-client.
 *
 * The menu stands on every page of a project, so it does not ask for the home (some twenty queries): this is one query, in a
 * transaction of the person, whose row-level security leaves out what somebody with a part of the project does not see.
 */
import type { OrgTx } from '@nexgile/db'
import type { ProjectMenuCounts, SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { allowedSpecsActions, findLiveProject, isReadOnly } from './authz.ts'
import { actorOf, projectResource, READS, traceProject } from './http.ts'
import { writingIn } from './recovery/run-writing.ts'
import { waitingThreads } from './waiting-threads.ts'
import { ofToday } from './past-work/today.ts'

/** The documents that stand under Requirements: those of a spec, the features and the product documents. The others have a place of their own. */
const IN_REQUIREMENTS: readonly SpecDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'contract', 'feature', 'product', 'steering']

export async function menuCounts(tx: OrgTx, projectId: string, userId: string, sees: { feedback: boolean }): Promise<ProjectMenuCounts> {
  const [n] = await tx.named('specs.menu_counts')<ProjectMenuCounts>`
    select
      (select count(*)::int from (${waitingThreads(tx, projectId, userId)}) waits
        join spec_documents d on d.org_id = ${tx.orgId} and d.id = waits.document_id and d.deleted_at is null and d.kind = any(${IN_REQUIREMENTS as string[]}::text[])
        left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.spec_id is null or s.deleted_at is null) as requirements,
      (select count(*)::int from work_items w
        where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.assignee_user_id = ${userId}::uuid and w.status = 'in_progress' and ${ofToday(tx)}
          and (w.spec_id is null or not exists (select 1 from specs s where s.org_id = w.org_id and s.id = w.spec_id and s.deleted_at is not null))) as work,
      case when ${sees.feedback}::boolean then (select count(*)::int from feedback_items f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.status = 'new') end as feedback`
  return n!
}

export function menuCountHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_HOME_ROUTES, 'specs.projects.menuCounts'>> {
  return {
    'specs.projects.menuCounts': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const project = await findLiveProject(tx, params.projectId)
            if (!project) throw new ApiError('not_found')
            const { role, areas, guest } = await allowedSpecsActions(tx, actor, project)
            if (!role) throw new ApiError('not_found')
            // RPL-9: nobody can do anything about them
            if (await isReadOnly(tx, project.id)) return { requirements: 0, work: 0, feedback: areas || guest ? null : 0 }
            const counts = await menuCounts(tx, project.id, actor.userId, { feedback: !areas && !guest })
            const writing = areas || guest ? null : await writingIn(tx, project.id)
            return writing ? { ...counts, writing } : counts
          },
          { userId: actor.userId, name: 'specs.projects.menuCounts.read' },
        )
      },
    },
  }
}
