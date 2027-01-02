/**
 * IMP-11: the rows of retiring a feature (`feature_retirements`, `feature_retirement_work`), and what the feature still has:
 * open specs, places in the code, test cases. Whoever writes holds the project's row and the document's.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { z } from 'zod'
import { RETIREMENT_LIMITS, type RetirementCase, type RetirementCode, type RetirementPart, type RetirementState, type RetirementWorkDecision, type WorkItemRefView } from '@nexgile/platform-client'
import { evidenceOf } from '../impact/starts.ts'
import { uuidArray } from '../work-items/rules.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface RetirementRow {
  id: string
  projectId: string
  documentId: string
  version: number
  state: RetirementState
  reason: string
  retireOn: string
  replacedBy: string | null
  touched: string
  told: string
  approverId: string | null
  specId: string | null
  /** The work item made for each part. */
  parts: Partial<Record<RetirementPart, string>>
  askedBy: string | null
  askedAt: Date
  decidedBy: string | null
  /** The approver somebody stood in for. */
  decidedFor: string | null
  decidedAt: Date | null
  decisionNote: string | null
  retiredAt: Date | null
  backBy: string | null
  backAt: Date | null
  backReason: string | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", document_id as "documentId", version, state, reason, retire_on::text as "retireOn", replaced_by as "replacedBy", touched, told, approver_id as "approverId", spec_id as "specId", parts,
  asked_by as "askedBy", asked_at as "askedAt", decided_by as "decidedBy", decided_for as "decidedFor", decided_at as "decidedAt", decision_note as "decisionNote", retired_at as "retiredAt", back_by as "backBy",
  back_at as "backAt", back_reason as "backReason"`

/** The plan of a feature that is not over: it waits, is approved, or the feature is retired. */
export async function currentPlan(tx: OrgTx, documentId: string): Promise<RetirementRow | null> {
  const [row] = await tx.named('specs.retirement.current')<RetirementRow>`
    select ${COLUMNS(tx)} from feature_retirements where org_id = ${tx.orgId} and document_id = ${documentId} and state in ('waiting', 'approved', 'retired')`
  return row ?? null
}

/** The plans of a feature that are over, the newest first. */
export async function earlierPlans(tx: OrgTx, documentId: string, limit: number): Promise<RetirementRow[]> {
  const rows = await tx.named('specs.retirement.earlier')<RetirementRow>`
    select ${COLUMNS(tx)} from feature_retirements where org_id = ${tx.orgId} and document_id = ${documentId} and state in ('refused', 'withdrawn', 'brought_back')
    order by asked_at desc, id desc limit ${limit}`
  return [...rows]
}

export async function insertPlan(tx: OrgTx, r: RetirementRow, at: Date): Promise<void> {
  await tx.named('specs.retirement.insert')`
    insert into feature_retirements (id, org_id, project_id, document_id, version, state, reason, retire_on, replaced_by, touched, told, approver_id, spec_id, parts, asked_by, asked_at, updated_at)
    values (${r.id}, ${tx.orgId}, ${r.projectId}, ${r.documentId}, ${r.version}, ${r.state}, ${r.reason}, ${r.retireOn}::date, ${r.replacedBy}, ${r.touched}, ${r.told}, ${r.approverId}, ${r.specId}, ${r.parts}::jsonb,
      ${r.askedBy}, ${r.askedAt}, ${at})`
}

/** Writes the plan as its next version. */
export async function writePlan(tx: OrgTx, r: RetirementRow, at: Date): Promise<RetirementRow> {
  await tx.named('specs.retirement.write')`
    update feature_retirements set version = version + 1, state = ${r.state}, reason = ${r.reason}, retire_on = ${r.retireOn}::date, replaced_by = ${r.replacedBy}, touched = ${r.touched}, told = ${r.told},
      approver_id = ${r.approverId}, spec_id = ${r.specId}, parts = ${r.parts}::jsonb, asked_by = ${r.askedBy}, asked_at = ${r.askedAt}, decided_by = ${r.decidedBy}, decided_for = ${r.decidedFor},
      decided_at = ${r.decidedAt}, decision_note = ${r.decisionNote}, retired_at = ${r.retiredAt}, back_by = ${r.backBy}, back_at = ${r.backAt}, back_reason = ${r.backReason}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${r.id}`
  return { ...r, version: r.version + 1 }
}

// ── for the rest of the platform ─────────────────────────────────────────────

/** Since when a feature is retired, why, and with which spec: its rules end with it. Null for a feature that is live. */
export async function retiredWith(tx: OrgTx, documentId: string): Promise<{ at: Date; reason: string | null; specId: string | null } | null> {
  const [row] = await tx.named('specs.retirement.of_rules')<{ at: Date; reason: string | null; specId: string | null }>`
    select d.retired_at as at, r.reason, r.spec_id as "specId" from spec_documents d
    left join feature_retirements r on r.org_id = d.org_id and r.document_id = d.id and r.state = 'retired'
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.retired_at is not null`
  return row ?? null
}

/** Whether the spec `specId` is the one that retires the feature `documentId`: its text stays what the feature was. */
export const IS_ITS_RETIREMENT = (tx: OrgTx, documentId: SqlFragment, specId: string | SqlFragment): SqlFragment => tx.fragment`
  exists (select 1 from feature_retirements t where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.spec_id = ${specId} and t.state in ('waiting', 'approved', 'retired'))`

export interface RetiredFeatureRow {
  id: string
  name: string
  title: string
  retiredAt: Date
  replacedBy: string | null
}

/** The retired features of a project, the newest first. */
export async function retiredFeatures(tx: OrgTx, projectId: string): Promise<RetiredFeatureRow[]> {
  const rows = await tx.named('specs.retirement.retired')<RetiredFeatureRow>`
    select d.id, d.name, d.title, d.retired_at as "retiredAt", (select n.title from spec_documents n where n.org_id = d.org_id and n.id = r.replaced_by and n.deleted_at is null) as "replacedBy"
    from spec_documents d left join feature_retirements r on r.org_id = d.org_id and r.document_id = d.id and r.state = 'retired'
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is not null
    order by d.retired_at desc, ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit ${RETIREMENT_LIMITS.listed}`
  return [...rows]
}

/** The day of each live feature of a project whose end is approved. */
export async function retiringFeatures(tx: OrgTx, projectId: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.retirement.retiring')<{ documentId: string; retireOn: string }>`
    select document_id as "documentId", retire_on::text as "retireOn" from feature_retirements where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'approved'`
  return new Map(rows.map((r) => [r.documentId, r.retireOn]))
}

// ── what the feature still has ───────────────────────────────────────────────

/** A feature that can take the place of another: a live one of the project. Its title in any state, for an answer. */
export async function featureRef(tx: OrgTx, id: string, opts: { liveIn?: string } = {}): Promise<{ id: string; name: string; title: string } | null> {
  const [row] = await tx.named('specs.retirement.feature_ref')<{ id: string; name: string; title: string }>`
    select id, name, title from spec_documents where org_id = ${tx.orgId} and id = ${id} and kind = 'feature' and spec_id is null and deleted_at is null
      ${opts.liveIn ? tx.fragment`and project_id = ${opts.liveIn} and retired_at is null` : tx.fragment``}`
  return row ?? null
}

type ItemView = z.infer<typeof WorkItemRefView>

/** Work items by their ids, as far as they are there. */
export async function itemViews(tx: OrgTx, ids: readonly string[]): Promise<Map<string, ItemView>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.retirement.items')<ItemView>`
    select w.id, p.key || '-' || w.number as key, w.title, w.status, st.name as "statusName"
    from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id left join spec_work_item_statuses st on st.org_id = w.org_id and st.id = w.status_id
    where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

export interface OpenSpecRow {
  id: string
  slug: string
  title: string
}

const OPEN_SPECS = (tx: OrgTx, documentId: string, but: string | null) => tx.fragment`
  spec_feature_links l join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null and s.finished_at is null
  where l.org_id = ${tx.orgId} and l.document_id = ${documentId} and s.id is distinct from ${but}::uuid`

/** The specs that change the feature and are not finished, but the one that retires it. */
export async function openSpecs(tx: OrgTx, documentId: string, but: string | null, limit: number): Promise<{ specs: OpenSpecRow[]; total: number }> {
  const rows = await tx.named('specs.retirement.open_specs')<OpenSpecRow & { total: number }>`
    select s.id, s.slug, s.title, count(*) over ()::int as total from ${OPEN_SPECS(tx, documentId, but)} order by ${nameOrder(tx, tx.fragment`s.title`)}, s.id limit ${limit}`
  return { specs: rows.map(({ total: _t, ...r }) => r), total: rows[0]?.total ?? 0 }
}

/** The open work items of these specs. */
export async function openItems(tx: OrgTx, specIds: readonly string[], limit: number): Promise<Array<ItemView & { specId: string }>> {
  if (specIds.length === 0) return []
  const rows = await tx.named('specs.retirement.open_items')<ItemView & { specId: string }>`
    select w.id, p.key || '-' || w.number as key, w.title, w.status, st.name as "statusName", w.spec_id as "specId"
    from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id left join spec_work_item_statuses st on st.org_id = w.org_id and st.id = w.status_id
    where w.org_id = ${tx.orgId} and w.spec_id = any(${uuidArray(specIds)}::uuid[]) and w.status not in ('done', 'canceled') order by w.number limit ${limit}`
  return [...rows]
}

/** The spec of a plan while it is there. */
export async function specRef(tx: OrgTx, specId: string): Promise<OpenSpecRow | null> {
  const [row] = await tx.named('specs.retirement.spec_ref')<OpenSpecRow>`select id, slug, title from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
  return row ?? null
}

export async function isUnfinished(tx: OrgTx, specId: string): Promise<boolean> {
  const rows = await tx.named('specs.retirement.unfinished')`select 1 from specs where org_id = ${tx.orgId} and id = ${specId} and finished_at is null`
  return rows.length > 0
}

/** Whether an open spec of the feature, or an open work item of one, has this id. An item stays until what is decided about it is stored: whoever deletes it has it before that, too. */
export async function isOpenWork(tx: OrgTx, documentId: string, but: string | null, kind: 'spec' | 'work_item', id: string): Promise<boolean> {
  const rows =
    kind === 'spec'
      ? await tx.named('specs.retirement.is_open_spec')`select 1 from ${OPEN_SPECS(tx, documentId, but)} and s.id = ${id}`
      : await tx.named('specs.retirement.is_open_item')`
          select 1 from work_items w where w.org_id = ${tx.orgId} and w.id = ${id} and w.status not in ('done', 'canceled') and w.spec_id in (select s.id from ${OPEN_SPECS(tx, documentId, but)}) for key share of w`
  return rows.length > 0
}

export interface WorkAnswerRow {
  specId: string | null
  workItemId: string | null
  decision: RetirementWorkDecision
  note: string | null
  decidedBy: string | null
  decidedAt: Date
}

export async function workAnswers(tx: OrgTx, retirementId: string): Promise<WorkAnswerRow[]> {
  const rows = await tx.named('specs.retirement.answers')<WorkAnswerRow>`
    select spec_id as "specId", work_item_id as "workItemId", decision, note, decided_by as "decidedBy", decided_at as "decidedAt" from feature_retirement_work where org_id = ${tx.orgId} and retirement_id = ${retirementId}`
  return [...rows]
}

/** Writes what a person decided about one spec or work item, in place of what was decided before; null takes it back. */
export async function writeAnswer(
  tx: OrgTx,
  plan: Pick<RetirementRow, 'id' | 'projectId'>,
  of: { specId: string } | { workItemId: string },
  answer: { decision: RetirementWorkDecision; note: string | null; by: string; at: Date } | null,
): Promise<void> {
  const specId = 'specId' in of ? of.specId : null
  const workItemId = 'workItemId' in of ? of.workItemId : null
  await tx.named('specs.retirement.answer_drop')`
    delete from feature_retirement_work where org_id = ${tx.orgId} and retirement_id = ${plan.id} and spec_id is not distinct from ${specId}::uuid and work_item_id is not distinct from ${workItemId}::uuid`
  if (!answer) return
  await tx.named('specs.retirement.answer')`
    insert into feature_retirement_work (id, org_id, project_id, retirement_id, spec_id, work_item_id, decision, note, decided_by, decided_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${plan.projectId}, ${plan.id}, ${specId}, ${workItemId}, ${answer.decision}, ${answer.note}, ${answer.by}, ${answer.at})`
}

const FIRST_WORDS = 80
const short = (text: string) => (Array.from(text).length > FIRST_WORDS ? `${Array.from(text).slice(0, FIRST_WORDS - 1).join('')}…` : text)

/**
 * The places in the code the feature still names: links of its text, and the lines its rules were read in. What the last look
 * at the repository did not find any more is gone (`design-docs/push-rechecks.ts`, `rule-evidence/pushes.ts` keep looking after
 * the feature is retired). A place that several rules name is there once.
 */
export async function codeOf(tx: OrgTx, documentId: string): Promise<RetirementCode[]> {
  const links = await tx.named('specs.retirement.code_links')<RetirementCode>`
    select coalesce(r.full_name, l.link_repository) as repository, l.target_path as path, l.line_from as "lineFrom", l.line_to as "lineTo", null as rule, l.status = 'ok' as checked
    from spec_document_links l left join spec_project_repositories c on c.org_id = l.org_id and c.id = l.link_repository_id left join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where l.org_id = ${tx.orgId} and l.document_id = ${documentId} and l.kind = 'code' and l.status <> 'missing' and l.target_path is not null order by l.position`
  const evidence = (await evidenceOf(tx, [documentId])).map(
    (e): RetirementCode => ({ repository: e.repository, path: e.path, lineFrom: e.lineFrom, lineTo: e.lineTo, rule: e.ref ?? short(e.text), checked: e.state !== 'unchecked' }),
  )
  const seen = new Set<string>()
  return [...evidence, ...links].filter((p) => {
    const key = JSON.stringify([p.repository, p.path, p.lineFrom, p.lineTo])
    return !seen.has(key) && !!seen.add(key)
  })
}

/**
 * The live test cases, not Deprecated, that check a rule of the feature or a criterion of one of its specs, and nothing that
 * stays: no rule of another live feature, and no criterion of a spec that changes another live feature or none.
 */
export async function casesOf(tx: OrgTx, documentId: string, limit: number): Promise<{ cases: RetirementCase[]; total: number }> {
  const others = (spec: SqlFragment) => tx.fragment`exists (
    select 1 from spec_feature_links o join spec_documents d on d.org_id = o.org_id and d.id = o.document_id and d.deleted_at is null and d.retired_at is null and d.id <> ${documentId}
    where o.org_id = ${tx.orgId} and o.spec_id = ${spec})`
  const mine = (spec: SqlFragment) => tx.fragment`exists (select 1 from spec_feature_links o where o.org_id = ${tx.orgId} and o.spec_id = ${spec} and o.document_id = ${documentId})`
  const rows = await tx.named('specs.retirement.cases')<RetirementCase & { total: number }>`
    select c.id, c.number, c.title, c.status, count(*) over ()::int as total
    from test_cases c
    where c.org_id = ${tx.orgId} and c.project_id = (select project_id from spec_documents where org_id = ${tx.orgId} and id = ${documentId}) and c.deleted_at is null and c.status <> 'deprecated'
      and (
        exists (select 1 from test_case_rules l join feature_rules f on f.org_id = l.org_id and f.id = l.rule_id and f.document_id = ${documentId} where l.org_id = c.org_id and l.case_id = c.id and l.status = 'accepted')
        or exists (select 1 from test_case_criteria k where k.org_id = c.org_id and k.case_id = c.id and ${mine(tx.fragment`k.spec_id`)})
      )
      and not exists (
        select 1 from test_case_rules l join feature_rules f on f.org_id = l.org_id and f.id = l.rule_id and f.gone_at is null
          join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null and d.retired_at is null and d.id <> ${documentId}
        where l.org_id = c.org_id and l.case_id = c.id and l.status = 'accepted')
      and not exists (
        select 1 from test_case_criteria k where k.org_id = c.org_id and k.case_id = c.id and (not ${mine(tx.fragment`k.spec_id`)} or ${others(tx.fragment`k.spec_id`)}))
    order by c.number limit ${limit}`
  return { cases: rows.map(({ total: _t, ...c }) => c), total: rows[0]?.total ?? 0 }
}
