/**
 * LRN-2: one skill that nobody of the project used in a year, though the project holds what it works on. Counted, never asked of a model, and
 * with the rights of whoever asks: "Find contradictions. 14 of your pages are linked with each other."
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { SkillUseFact, SkillUseList } from '@nexgile/platform-client'
import { ofToday } from '../past-work/today.ts'

interface Fact {
  fact: SkillUseFact
  /** The skill of Nexgile that works on it. */
  source: string
  /** Fewer are done by hand. */
  atLeast: number
  count(tx: OrgTx, projectId: string): SqlFragment
}

const OPEN = `{backlog,ready,blocked,in_progress,in_review}`
const itemsOf = (tx: OrgTx, projectId: string) => tx.fragment`from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and ${ofToday(tx, 'work_items')}`

/** What is found first is suggested. */
export const FACTS: readonly Fact[] = [
  {
    fact: 'linked_pages',
    source: 'builtin/find-contradictions',
    atLeast: 5,
    count: (tx, projectId) => tx.fragment`select count(distinct p.id) from spec_document_links l
      join spec_documents a on a.org_id = l.org_id and a.id = l.document_id and a.deleted_at is null and a.kind <> 'skill'
      join spec_documents b on b.org_id = l.org_id and b.id = l.target_document_id and b.deleted_at is null and b.kind <> 'skill' and b.id <> a.id
      cross join lateral (values (a.id), (b.id)) as p (id)
      where l.org_id = ${tx.orgId} and l.project_id = ${projectId}`,
  },
  {
    fact: 'specs_without_tests',
    source: 'builtin/draft-test-cases',
    atLeast: 3,
    count: (tx, projectId) => tx.fragment`select count(*) from specs s
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
        and exists (select 1 from spec_documents d where d.org_id = s.org_id and d.spec_id = s.id and d.kind = 'requirements' and d.deleted_at is null and d.markdown ~ '\\mSHALL\\M')
        and not exists (select 1 from test_case_criteria c join test_cases t on t.org_id = c.org_id and t.id = c.case_id and t.deleted_at is null where c.org_id = s.org_id and c.spec_id = s.id)`,
  },
  {
    fact: 'new_feedback',
    source: 'builtin/triage-feedback',
    atLeast: 5,
    count: (tx, projectId) => tx.fragment`select count(*) from feedback_items where org_id = ${tx.orgId} and project_id = ${projectId} and status = 'new'`,
  },
  {
    fact: 'open_themes',
    source: 'builtin/groom-themes',
    atLeast: 10,
    count: (tx, projectId) => tx.fragment`select count(*) from feedback_themes where org_id = ${tx.orgId} and project_id = ${projectId} and status = 'open'`,
  },
  {
    fact: 'items_without_phase',
    source: 'builtin/phase-planning',
    atLeast: 10,
    count: (tx, projectId) => tx.fragment`select count(*) ${itemsOf(tx, projectId)} and phase_id is null and status = any(${OPEN}::text[])`,
  },
  {
    fact: 'open_items',
    source: 'builtin/duplicate-check',
    atLeast: 20,
    count: (tx, projectId) => tx.fragment`select count(*) ${itemsOf(tx, projectId)} and status = any(${OPEN}::text[])`,
  },
]

/** `unused`: the project's copies that nobody used, by what they are copies of. */
export async function suggestedSkill(tx: OrgTx, projectId: string, unused: ReadonlyMap<string, string>): Promise<SkillUseList['suggestion']> {
  for (const { fact, source, atLeast, count } of FACTS) {
    const skillId = unused.get(source)
    if (!skillId) continue
    const [row] = await tx.named('specs.skill_uses.fact')<{ n: number }>`select (${count(tx, projectId)})::int as n`
    if (row && row.n >= atLeast) return { skillId, fact, count: row.n }
  }
  return null
}
