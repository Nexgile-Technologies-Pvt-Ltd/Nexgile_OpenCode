/** DPH-7: the pairs of a project, with what goes along and what speaks against joining them, and the joins that can be taken back (join.ts). */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_PAIRS_LISTED, type FeaturePairs } from '@nexgile/platform-client'
import { requirementsOfChange } from '@nexgile/spec-model/change-requirements'
import { SPECS_RETENTION_DAYS } from '../store.ts'
import { whyNot } from './join-reasons.ts'
import { takeBackUntil } from './join.ts'
import { pairsOf } from './pairs.ts'
import { draftFeatures } from './work.ts'

/**
 * Only a feature of which nothing is built and that nobody approved is listed: what is new about any other one is a change, and its spec is the
 * right place for it. One whose joining stopped in the middle is listed in any case.
 */
export async function featurePairs(tx: OrgTx, projectId: string, now: number): Promise<FeaturePairs> {
  const found = await pairsOf(tx, projectId)
  const begun = new Set((await tx.named('specs.one_page.join.begun')<{ featureId: string }>`select feature_id as "featureId" from feature_joins where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'writing'`).map((r) => r.featureId))
  const drafts = await draftFeatures(tx, projectId, found.map((p) => p.featureId))
  const all = found.filter((p) => begun.has(p.featureId) || drafts.has(p.featureId))
  const pairs = all.slice(0, FEATURE_PAIRS_LISTED)
  const reasons = await whyNot(tx, projectId, pairs)
  const facts = new Map(
    (pairs.length === 0
      ? []
      : await tx.named('specs.one_page.join.counts')<{ id: string; markdown: string; approval: 'given' | 'asked' | null; comments: number; items: number; tests: number }>`
          select s.id, r.markdown, case when coalesce(s.workflow -> 'approvals', '{}'::jsonb) <> '{}'::jsonb then 'given'
              when exists (select 1 from spec_phase_approvals a where a.org_id = s.org_id and a.spec_id = s.id and a.withdrawn_at is null)
                or exists (select 1 from spec_review_requests a where a.org_id = s.org_id and a.spec_id = s.id and a.closed_at is null) then 'asked' end as approval,
            (select count(*)::int from spec_comment_threads t join spec_documents d on d.org_id = t.org_id and d.id = t.document_id and d.deleted_at is null where t.org_id = s.org_id and d.spec_id = s.id) as comments,
            (select count(*)::int from work_items i where i.org_id = s.org_id and i.spec_id = s.id) as items,
            (select count(distinct c.case_id)::int from test_case_criteria c where c.org_id = s.org_id and c.spec_id = s.id) as tests
          from specs s join spec_documents r on r.org_id = s.org_id and r.spec_id = s.id and r.kind = 'requirements' and r.deleted_at is null
          where s.org_id = ${tx.orgId} and s.id = any(${`{${pairs.map((p) => p.specId).join(',')}}`}::uuid[])`
    ).map((r) => [r.id, r]),
  )
  const since = new Date(now - SPECS_RETENTION_DAYS * 86_400_000)
  const joined = await tx.named('specs.one_page.join.joined_ones')<{ joinId: string; featureId: string; featureName: string; featureTitle: string; specSlug: string; specTitle: string; joinedAt: Date; state: string; total: number }>`
    select j.id as "joinId", f.id as "featureId", f.name as "featureName", f.title as "featureTitle", j.spec_slug as "specSlug", j.spec_title as "specTitle", j.joined_at as "joinedAt", j.state, count(*) over ()::int as total
    from feature_joins j join spec_documents f on f.org_id = j.org_id and f.id = j.feature_id and f.deleted_at is null
    where j.org_id = ${tx.orgId} and j.project_id = ${projectId} and (j.state = 'taking_back' or (j.state = 'joined' and j.joined_at > ${since} and j.spec_id is not null)) and j.joined_at is not null
    order by j.joined_at desc, j.id limit ${FEATURE_PAIRS_LISTED}`
  return {
    pairs: pairs.flatMap((p, i) => {
      const f = facts.get(p.specId)
      if (!f) return []
      return [
        {
          ...p,
          reasons: reasons[i]!.reasons,
          isBegun: begun.has(p.featureId),
          counts: { requirements: requirementsOfChange(f.markdown).length, comments: f.comments, items: f.items, tests: f.tests },
          approval: f.approval,
        },
      ]
    }),
    total: all.length,
    joined: joined.map(({ state, total: _total, joinedAt, ...j }) => ({ ...j, joinedAt: joinedAt.toISOString(), until: takeBackUntil(joinedAt).toISOString(), isBeingTakenBack: state === 'taking_back' })),
    joinedTotal: joined[0]?.total ?? 0,
  }
}
