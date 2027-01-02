/**
 * How far the clauses of a contract are (SCP-2), worked out from the requirements that answer them:
 *
 * - a requirement of a spec: the spec's work items that name it (`sameRequirement`: a criterion of it, or the requirement
 *   it is in). While none of the spec's items names a requirement, the tasks of its tasks document that do;
 * - a place of a feature document: all the work of the specs that change the feature.
 *
 * Nothing begun is `not_started`, all of it done is `done`, anything between is `in_work`. A canceled item is no work, and a
 * clause whose requirements nobody works on yet is not started. That the customer accepted it is what a person says
 * (`answers.ts`); it goes before what is worked out here.
 */
import type { OrgTx } from '@nexgile/db'
import type { ClauseDelivery } from '@nexgile/platform-client'
import { writtenAnchorId } from '@nexgile/spec-model'
import { sameRequirement } from '@nexgile/spec-model/point-changes'
import { effectiveStatus, parseTasksMd } from '@nexgile/spec-model/tasks-md'
import { uuidArray } from '../../modules/storage/lifecycle.ts'

export interface Delivery {
  state: Exclude<ClauseDelivery, 'accepted'>
  total: number
  done: number
}
export const NOT_STARTED: Delivery = { state: 'not_started', total: 0, done: 0 }

interface Link {
  demandId: string
  /** Null: the whole spec, for a place of a feature it changes. */
  anchor: string | null
  specId: string
}

/** Something to do, and the requirements it names. */
interface Work {
  id: string
  requirements: readonly string[]
  isDone: boolean
  isBegun: boolean
}

async function worksOf(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, Work[]>> {
  const items = await tx.named('specs.demands.work_items')<{ id: string; specId: string; status: string; requirements: string[] }>`
    select id, spec_id as "specId", status, requirement_ids::text[] as requirements from work_items
    where org_id = ${tx.orgId} and spec_id = any(${uuidArray(specIds)}::uuid[]) and status <> 'canceled'`
  const works = new Map<string, Work[]>()
  for (const { id, specId, status, requirements } of items) {
    works.set(specId, [...(works.get(specId) ?? []), { id, requirements: requirements ?? [], isDone: status === 'done', isBegun: status !== 'backlog' && status !== 'ready' }])
  }
  // a team that ticks its tasks in the document, or whose items say nothing of requirements
  const byTasks = [...new Set(specIds)].filter((id) => !works.get(id)?.some((w) => w.requirements.length > 0))
  if (byTasks.length === 0) return works
  const documents = await tx.named('specs.demands.tasks')<{ id: string; specId: string; markdown: string }>`
    select id, spec_id as "specId", markdown from spec_documents where org_id = ${tx.orgId} and spec_id = any(${uuidArray(byTasks)}::uuid[]) and kind = 'tasks' and deleted_at is null`
  for (const { id, specId, markdown } of documents) {
    const parsed = parseTasksMd(markdown)
    const tasks = parsed.tasks.map((t): Work => {
      const status = effectiveStatus(parsed, t.id)
      return { id: `${id} ${t.id}`, requirements: t.requirements, isDone: status === 'done', isBegun: status === 'done' || status === 'in_progress' }
    })
    if (tasks.some((t) => t.requirements.length > 0)) works.set(specId, tasks)
  }
  return works
}

/** How far each of these demands of the project is; one that no requirement answers is not among them. */
export async function deliveriesOf(tx: OrgTx, projectId: string, demandIds: readonly string[]): Promise<Map<string, Delivery>> {
  const out = new Map<string, Delivery>()
  if (demandIds.length === 0) return out
  const links = await tx.named('specs.demands.delivered_by')<Link>`
    select r.demand_id as "demandId", case when d.spec_id is not null then r.anchor end as anchor, s.id as "specId"
    from demand_requirements r
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
    left join spec_feature_links f on d.spec_id is null and f.org_id = d.org_id and f.document_id = d.id
    join specs s on s.org_id = d.org_id and s.id = case when d.spec_id is null then f.spec_id else d.spec_id end and s.deleted_at is null
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.demand_id = any(${uuidArray(demandIds)}::uuid[]) and r.status = 'accepted' and r.anchor_gone_at is null`
  if (links.length === 0) return out
  const works = await worksOf(tx, links.map((l) => l.specId))
  for (const [demandId, own] of Map.groupBy(links, (l) => l.demandId)) {
    const work = new Map<string, Work>()
    for (const { anchor, specId } of own) {
      const id = anchor === null ? null : writtenAnchorId(anchor).id
      for (const w of works.get(specId) ?? []) if (id === null || w.requirements.some((named) => sameRequirement(named, id))) work.set(w.id, w)
    }
    const all = [...work.values()]
    const done = all.filter((w) => w.isDone).length
    out.set(demandId, { state: all.length > 0 && done === all.length ? 'done' : all.some((w) => w.isBegun) ? 'in_work' : 'not_started', total: all.length, done })
  }
  return out
}
