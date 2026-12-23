/**
 * The rows of `spec_rule_holds` (IMP-2, migration 0269): rules whose behaviour of today a work item holds with tests. A
 * hold counts while its item is there and not canceled.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkItemStatus } from '@nexgile/platform-client'
import { uuidArray } from '../work-items/rules.ts'

export interface HoldRow {
  specId: string
  ruleId: string
  ref: string | null
  text: string
  itemId: string
  itemNumber: number
  projectKey: string
  title: string
  status: WorkItemStatus
  caseId: string | null
  caseNumber: number | null
  tests: string[]
  testsRepositoryId: string | null
}

type Where = { ruleIds: readonly string[] } | { documentIds: readonly string[] } | { itemIds: readonly string[] } | { specIds: readonly string[] } | { projectId: string; testsRepositoryId: string }

/** Holds that count, the newest item first; those of one item in the order of their document. */
export async function holdsOf(tx: OrgTx, where: Where): Promise<HoldRow[]> {
  const which =
    'ruleIds' in where ? tx.fragment`h.rule_id = any(${uuidArray([...where.ruleIds])}::uuid[])`
    : 'documentIds' in where ? tx.fragment`r.document_id = any(${uuidArray([...where.documentIds])}::uuid[])`
    : 'itemIds' in where ? tx.fragment`h.item_id = any(${uuidArray([...where.itemIds])}::uuid[])`
    : 'specIds' in where ? tx.fragment`h.spec_id = any(${uuidArray([...where.specIds])}::uuid[])`
    : tx.fragment`h.project_id = ${where.projectId} and h.tests_repository_id = ${where.testsRepositoryId} and cardinality(h.tests) > 0`
  return tx.named('specs.holds.read')<HoldRow>`
    select h.spec_id as "specId", h.rule_id as "ruleId", r.ref, r.text, w.id as "itemId", w.number as "itemNumber", p.key as "projectKey", w.title, w.status,
           t.id as "caseId", t.number as "caseNumber", h.tests, h.tests_repository_id as "testsRepositoryId"
    from spec_rule_holds h
    join work_items w on w.org_id = h.org_id and w.id = h.item_id and w.status <> 'canceled'
    join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    join feature_rules r on r.org_id = h.org_id and r.id = h.rule_id
    left join test_cases t on t.org_id = h.org_id and t.id = h.case_id and t.deleted_at is null
    where h.org_id = ${tx.orgId} and ${which}
    order by w.number desc, r.document_id, r.position, r.id, h.id`
}

export interface NewHold {
  ruleId: string
  itemId: string
  caseId: string | null
}

/** One that is there already stays as it is; for an item that another spec had made, what is known of its tests is taken along. */
export async function insertHolds(tx: OrgTx, spec: { id: string; projectId: string }, by: string, at: Date, holds: readonly NewHold[]): Promise<void> {
  if (holds.length === 0) return
  const rows = holds.map((h) => ({ id: Bun.randomUUIDv7(), ...h }))
  await tx.named('specs.holds.insert')`
    insert into spec_rule_holds (id, org_id, project_id, spec_id, rule_id, item_id, case_id, tests, tests_repository_id, created_by, created_at)
    select v.id, ${tx.orgId}, ${spec.projectId}, ${spec.id}, v."ruleId", v."itemId", v."caseId", coalesce(k.tests, '{}'), k.tests_repository_id, ${by}, ${at}
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as v(id uuid, "ruleId" uuid, "itemId" uuid, "caseId" uuid)
    left join lateral (select o.tests, o.tests_repository_id from spec_rule_holds o where o.org_id = ${tx.orgId} and o.item_id = v."itemId" and o.rule_id = v."ruleId" limit 1) k on true
    on conflict (org_id, spec_id, rule_id, item_id) do nothing`
}

/** The files of tests that name each rule of the items, as the check of their pull request read them. */
export async function writeTests(tx: OrgTx, repositoryId: string, itemIds: readonly string[], tests: ReadonlyMap<string, readonly string[]>): Promise<void> {
  const rows = [...tests].map(([ruleId, files]) => ({ ruleId, files }))
  if (rows.length === 0) return
  await tx.named('specs.holds.write_tests')`
    update spec_rule_holds h set tests = array(select jsonb_array_elements_text(v.files)), tests_repository_id = ${repositoryId}
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as v("ruleId" uuid, files jsonb)
    where h.org_id = ${tx.orgId} and h.rule_id = v."ruleId" and h.item_id = any(${uuidArray([...itemIds])}::uuid[])`
}

/** The rules that the specs of these items change. */
export async function rulesChangedBy(tx: OrgTx, itemIds: readonly string[]): Promise<{ specIds: Set<string>; ruleIds: Set<string> }> {
  const rows = await tx.named('specs.holds.changed_rules')<{ specId: string; ruleId: string | null }>`
    select distinct w.spec_id as "specId", c.rule_id as "ruleId" from work_items w
    left join spec_rule_changes c on c.org_id = w.org_id and c.spec_id = w.spec_id and c.status = 'active' and c.criterion_gone_at is null
    where w.org_id = ${tx.orgId} and w.id = any(${uuidArray([...itemIds])}::uuid[]) and w.spec_id is not null`
  return { specIds: new Set(rows.map((r) => r.specId)), ruleIds: new Set(rows.flatMap((r) => r.ruleId ?? [])) }
}
