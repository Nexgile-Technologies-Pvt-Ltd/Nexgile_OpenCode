/**
 * "Go on where you were" on a project's home (SHL-4): `GET …/opened` (`specs.projects.opened`). A browser remembers which documents
 * and work items somebody opened last, and nobody else does; the server only says what those are now, and why they matter to this person:
 * an approval they were asked for, comments and suggestions that wait for them, an item that is blocked or that an agent builds.
 *
 * The ids come from a browser, so every one is read with the person's own rights: what they may not see is left out like what is gone.
 * Runs belong to the whole project, so somebody with a part of it, and a guest, are not told that an agent builds an item.
 */
import type { OrgTx } from '@nexgile/db'
import { CLOUD_RUN_ACTIVE_STATUSES, WORK_ITEM_LIMITS, workItemKey, type ProjectOpened, type ProjectOpenedDocument, type ProjectOpenedWorkItem, type SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { allowedSpecsActions, findLiveProject, type SpecsProjectRef } from './authz.ts'
import { openApprovals } from './home-lists.ts'
import { actorOf, projectResource, READS, traceProject } from './http.ts'
import { deputiesNow } from './deputies/store.ts'
import { waitingThreads } from './waiting-threads.ts'

const uuids = (ids: readonly string[]): string => `{${ids.join(',')}}`

interface Who {
  userId: string
  mayDecide: boolean
}

async function openedDocuments(tx: OrgTx, project: SpecsProjectRef, ids: readonly string[], who: Who, asked: ReadonlySet<string>): Promise<ProjectOpenedDocument[]> {
  if (ids.length === 0) return []
  // a note of the organisation's own knowledge belongs to no project
  const rows = await tx.named('specs.opened.documents')<Omit<ProjectOpenedDocument, 'asksApproval'>>`
    select d.id as "documentId", d.kind, left(d.title, 200) as title, left(s.title, 200) as "specName", coalesce(t.n, 0) as comments,
      case when ${who.mayDecide} then (select count(*)::int from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id and g.status = 'pending' and g.author_user_id is distinct from ${who.userId}::uuid) else 0 end as suggestions
    from spec_documents d
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    left join (select w.document_id, count(*)::int as n from (${waitingThreads(tx, project.id, who.userId)}) w group by w.document_id) t on t.document_id = d.id
    where d.org_id = ${tx.orgId} and d.id = any(${uuids(ids)}::uuid[]) and d.deleted_at is null and s.deleted_at is null
      and (d.project_id = ${project.id} or (d.project_id is null and d.kind = 'knowledge'))`
  return rows.map((r) => ({ ...r, asksApproval: asked.has(r.documentId) }))
}

async function openedWorkItems(tx: OrgTx, project: SpecsProjectRef, ids: readonly string[], seesRuns: boolean): Promise<ProjectOpenedWorkItem[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('specs.opened.work_items')<Omit<ProjectOpenedWorkItem, 'key'> & { projectKey: string; number: number }>`
    select w.id as "workItemId", p.key as "projectKey", w.number, left(w.title, ${WORK_ITEM_LIMITS.titleChars}) as title, w.status,
      case when w.status = 'blocked' then left(coalesce(w.blocked_reason, ''), 300) end as "blockedReason",
      ${seesRuns} and exists (select 1 from work_item_runs r where r.org_id = w.org_id and r.work_item_id = w.id and r.status = any(${`{${CLOUD_RUN_ACTIVE_STATUSES.join(',')}}`}::text[])) as "agentAtWork"
    from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    left join specs s on s.org_id = w.org_id and s.id = w.spec_id
    where w.org_id = ${tx.orgId} and w.project_id = ${project.id} and w.id = any(${uuids(ids)}::uuid[]) and s.deleted_at is null`
  return rows.map(({ projectKey, number, ...r }) => ({ ...r, key: workItemKey(projectKey, number) }))
}

export function openedHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_HOME_ROUTES, 'specs.projects.opened'>> {
  return {
    'specs.projects.opened': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const read = async (tx: OrgTx): Promise<ProjectOpened> => {
          const project = await findLiveProject(tx, params.projectId)
          if (!project) throw new ApiError('not_found')
          const { role, allowed, areas, guest } = await allowedSpecsActions(tx, actor, project)
          if (!role) throw new ApiError('not_found')
          const { userId } = actor
          const approvals = query.documents.length === 0 ? [] : await openApprovals(tx, project, userId, role, deputiesNow(deps, tx.orgId))
          return {
            documents: await openedDocuments(tx, project, query.documents, { userId, mayDecide: allowed.includes('suggestion.decide') }, new Set(approvals.map((a) => a.documentId))),
            workItems: await openedWorkItems(tx, project, query.workItems, !areas && !guest),
          }
        }
        return deps.db.withOrg(params.orgId, read, { userId: actor.userId, name: 'specs.projects.opened' })
      },
    },
  }
}
