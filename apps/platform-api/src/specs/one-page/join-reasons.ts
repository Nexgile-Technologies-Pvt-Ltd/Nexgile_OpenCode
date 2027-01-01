/**
 * DPH-7: why a feature and its second page cannot be joined now (join.ts). Joining puts the spec away, so nothing may be going on with it, and
 * nothing that is kept outside the project's pages may stand on it: a signature, a release, a publication. Each reason goes away by something a
 * person can do, and the page says what (`docs/specs/features.md#one-page-for-each-feature`).
 */
import type { OrgTx } from '@nexgile/db'
import type { PairReason, PairUse } from '@nexgile/platform-client'
import { parseTasksMd } from '@nexgile/spec-model/tasks-md'

export interface PairReasons {
  featureId: string
  specId: string
  reasons: PairReason[]
}

const USES = ['release', 'publication', 'priorities', 'goals', 'shared', 'tracker', 'request', 'feedback', 'move', 'contract', 'api', 'examples', 'rehearsal', 'retirement', 'summary'] as const satisfies readonly PairUse[]
type Uses = { [K in (typeof USES)[number]]: boolean }

interface Found extends Uses {
  featureId: string
  specId: string
  building: number
  agent: boolean
  suggestions: number
  changes: number
  twoDesigns: boolean
  signed: boolean
  access: boolean
  approved: boolean
}

/** What speaks against joining each pair; an empty list for one that can be joined. */
export async function whyNot(tx: OrgTx, projectId: string, pairs: ReadonlyArray<{ featureId: string; specId: string }>): Promise<PairReasons[]> {
  if (pairs.length === 0) return []
  const rows = await tx.named('specs.one_page.join.reasons')<Found>`
    with p as materialized (select f, s from jsonb_to_recordset((${{ v: pairs.map((p) => ({ f: p.featureId, s: p.specId })) }}::jsonb) -> 'v') as r(f uuid, s uuid)),
    d as materialized (select d.id, d.spec_id, d.kind, coalesce(d.is_written, true) as is_written from spec_documents d join p on p.s = d.spec_id where d.org_id = ${tx.orgId} and d.deleted_at is null)
    select p.f as "featureId", p.s as "specId",
      (select count(*)::int from work_items i where i.org_id = ${tx.orgId} and i.spec_id = p.s and i.status in ('in_progress', 'in_review')) as building,
      exists (select 1 from agent_jobs j where j.org_id = ${tx.orgId} and j.status in ('queued', 'dispatched', 'running') and (j.spec_id = p.s or j.document_id = p.f)) as agent,
      (select count(*)::int from spec_suggestions g where g.org_id = ${tx.orgId} and g.status = 'pending' and (g.document_id = p.f or g.document_id in (select d.id from d where d.spec_id = p.s)))
        + (select count(*)::int from spec_held_texts h where h.org_id = ${tx.orgId} and h.state in ('waiting', 'sending') and (h.document_id = p.f or h.document_id in (select d.id from d where d.spec_id = p.s))) as suggestions,
      (select count(*)::int from spec_rule_changes c where c.org_id = ${tx.orgId} and c.spec_id = p.s and c.status = 'active' and c.criterion_gone_at is null) as changes,
      exists (select 1 from d where d.spec_id = p.s and d.kind = 'design' and d.is_written)
        and exists (select 1 from spec_documents o where o.org_id = ${tx.orgId} and o.design_feature_id = p.f and o.deleted_at is null) as "twoDesigns",
      exists (select 1 from approval_signatures a where a.org_id = ${tx.orgId} and a.spec_id = p.s) or exists (select 1 from approval_signing_requests a where a.org_id = ${tx.orgId} and a.spec_id = p.s and a.closed_at is null) as signed,
      ${otherReaders(tx)} as access,
      exists (select 1 from spec_documents o where o.org_id = ${tx.orgId} and o.id = p.f and o.lock = 'approved') as approved,
      exists (select 1 from spec_release_documents r where r.org_id = ${tx.orgId} and r.spec_id = p.s) or exists (select 1 from spec_release_approvals r where r.org_id = ${tx.orgId} and r.spec_id = p.s)
        or exists (select 1 from scope_plans r where r.org_id = ${tx.orgId} and r.spec_id = p.s and r.release_id is not null)
        or exists (select 1 from spec_releases r where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.deleted_at is null and r.scope->>'type' = 'specs' and jsonb_exists(r.scope->'specIds', p.s::text)) as release,
      exists (select 1 from spec_publications r where r.org_id = ${tx.orgId} and r.spec_id = p.s and r.wanted) or exists (select 1 from published_pages r where r.org_id = ${tx.orgId} and (r.spec_id = p.s or r.document_id in (select d.id from d where d.spec_id = p.s))) as publication,
      exists (select 1 from scope_plans r where r.org_id = ${tx.orgId} and r.spec_id = p.s) or exists (select 1 from requirement_scope r where r.org_id = ${tx.orgId} and r.document_id in (select d.id from d where d.spec_id = p.s)) as priorities,
      exists (select 1 from requirement_goals r where r.org_id = ${tx.orgId} and r.document_id in (select d.id from d where d.spec_id = p.s)) as goals,
      exists (select 1 from shared_requirements r where r.org_id = ${tx.orgId} and r.document_id in (select d.id from d where d.spec_id = p.s)) as shared,
      exists (select 1 from plan_tickets r where r.org_id = ${tx.orgId} and r.spec_id = p.s) or exists (select 1 from plan_ticket_runs r where r.org_id = ${tx.orgId} and r.spec_id = p.s) as tracker,
      exists (select 1 from project_requests r where r.org_id = ${tx.orgId} and r.spec_id = p.s) as request,
      exists (select 1 from feedback_theme_answers r where r.org_id = ${tx.orgId} and r.spec_id = p.s) or exists (select 1 from feedback_links r where r.org_id = ${tx.orgId} and r.to_kind = 'spec' and r.to_id = p.s) as feedback,
      exists (select 1 from parity_steps r where r.org_id = ${tx.orgId} and r.spec_id = p.s) as move,
      exists (select 1 from contract_scope_marks r where r.org_id = ${tx.orgId} and r.spec_id = p.s) as contract,
      exists (select 1 from spec_documents r where r.org_id = ${tx.orgId} and r.spec_id = p.s and r.deleted_at is null and r.kind not in ('requirements', 'design', 'tasks')) as api,
      exists (select 1 from ai_target_cases r where r.org_id = ${tx.orgId} and r.spec_id = p.s) as examples,
      exists (select 1 from spec_migration_rehearsals r where r.org_id = ${tx.orgId} and r.spec_id = p.s) as rehearsal,
      exists (select 1 from feature_retirements r where r.org_id = ${tx.orgId} and r.spec_id = p.s) or exists (select 1 from feature_retirement_work r where r.org_id = ${tx.orgId} and r.spec_id = p.s) as retirement,
      exists (select 1 from document_summaries r where r.org_id = ${tx.orgId} and r.of_kind = 'spec' and r.of_id = p.s) as summary
    from p`
  const loose = await looseTasks(tx, pairs.map((p) => p.specId))
  const of = new Map(rows.map((r) => [r.featureId + r.specId, r]))
  return pairs.map(({ featureId, specId }) => {
    const r = of.get(featureId + specId)!
    const uses = USES.filter((use) => r[use])
    const tasks = loose.get(specId) ?? 0
    const reasons: PairReason[] = [
      ...(r.building > 0 ? [{ reason: 'building' as const, count: r.building }] : []),
      ...(r.agent ? [{ reason: 'agent' as const }] : []),
      ...(r.suggestions > 0 ? [{ reason: 'suggestions' as const, count: r.suggestions }] : []),
      ...(r.changes > 0 ? [{ reason: 'rule_changes' as const, count: r.changes }] : []),
      ...(tasks > 0 ? [{ reason: 'tasks' as const, count: tasks }] : []),
      ...(r.approved ? [{ reason: 'page_approved' as const }] : []),
      ...(r.twoDesigns ? [{ reason: 'two_designs' as const }] : []),
      ...(r.signed ? [{ reason: 'signed' as const }] : []),
      ...(r.access ? [{ reason: 'access' as const }] : []),
      ...(uses.length > 0 ? [{ reason: 'used' as const, uses: [...uses] }] : []),
    ]
    return { featureId, specId, reasons }
  })
}

/**
 * Somebody from outside, or somebody it was shared with, reads one of the two and not the other; or an Admin took the mark of restricted sources
 * from one of them, which says nothing about the other.
 */
const otherReaders = (tx: OrgTx) => tx.fragment`(
  exists (select 1 from document_mark_removals r where r.org_id = ${tx.orgId} and (r.document_id = p.f or r.document_id in (select d.id from d where d.spec_id = p.s))) or
  exists (
    with a as (
      select distinct coalesce(g.guest_id, g.invitation_id) as who, g.role, (g.document_id is not distinct from p.f) as is_page from org_guest_grants g
      where g.org_id = ${tx.orgId} and g.ended_at is null and (g.spec_id = p.s or g.document_id = p.f or g.document_id in (select d.id from d where d.spec_id = p.s))
    ) select 1 from a group by who, role having not (bool_or(is_page) and bool_or(not is_page)))
  or exists (
    with a as (
      select distinct h.user_id as who, h.role, (h.document_id = p.f) as is_page from spec_document_shares h
      where h.org_id = ${tx.orgId} and (h.document_id = p.f or h.document_id in (select d.id from d where d.spec_id = p.s))
    ) select 1 from a group by who, role having not (bool_or(is_page) and bool_or(not is_page))))`

/** Of each spec: the tasks of its list that are no work items. The list is not a page of the feature, so they would be out of sight. */
async function looseTasks(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, number>> {
  const lists = await tx.named('specs.one_page.join.task_lists')<{ specId: string; markdown: string; taskIds: string[] }>`
    select d.spec_id as "specId", d.markdown, array(select i.task_ref->>'taskId' from work_items i where i.org_id = d.org_id and i.spec_id = d.spec_id and i.task_ref->>'taskId' <> '') as "taskIds"
    from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = any(${`{${specIds.join(',')}}`}::uuid[]) and d.kind = 'tasks' and d.deleted_at is null and coalesce(d.is_written, true)`
  return new Map(
    lists.map(({ specId, markdown, taskIds }) => {
      const has = new Set(taskIds)
      return [specId, parseTasksMd(markdown).tasks.filter((t) => !has.has(t.id)).length]
    }),
  )
}
