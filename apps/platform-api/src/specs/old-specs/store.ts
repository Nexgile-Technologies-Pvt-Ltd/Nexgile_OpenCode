/**
 * RUL-9: the rows of `old_spec_plans`, `old_spec_files` and `old_spec_findings`, and what the plan's folder or source holds
 * now. Whoever changes a plan or one of its files holds the plan's row.
 */
import type { OrgTx } from '@nexgile/db'
import { OLD_SPEC_LIMITS, type OldSpecPause, type OldSpecPlanState } from '@nexgile/platform-client'
import { KNOWLEDGE_IMAGE_CONTENT_TYPES } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { SaidDifference } from '@nexgile/spec-model/old-spec-kinds'
import { knowledgeReadScopes } from '../../knowledge/authz.ts'
import type { SimilarPair } from '../../knowledge/copies/groups.ts'
import { keptAmong } from '../../knowledge/labels/kept.ts'
import { modelOfJobs } from '../../knowledge/labels/model.ts'
import { inScopes } from '../../knowledge/shared/rule.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { FileNow, SortedFile } from './sort.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface PlanRow {
  id: string
  projectId: string
  folderId: string | null
  sourceId: string | null
  name: string
  state: OldSpecPlanState
  pause: OldSpecPause | null
  error: string | null
  budgetUsd: number | null
  spentUsd: number
  runs: number
  failures: number
  /** Files past the limit of a plan. */
  tooMany: number
  agentJobId: string | null
  createdBy: string | null
  startedBy: string | null
  createdAt: Date
  lookedAt: Date
  startedAt: Date | null
  endedAt: Date | null
}

export interface FileRow extends SortedFile {
  id: string
  name: string
  covered: boolean | null
  unproven: number
  run: number | null
  costUsd: number
  comparedAt: Date | null
}

export interface CodePlace {
  repository: string
  path: string
  from: number
  to: number
  commit: string
}

export interface FindingRow {
  id: string
  planFileId: string
  /** The findings of near-copies with the same words share it. */
  sameId: string
  kind: 'differs' | 'only_old'
  title: string | null
  quote: string
  headingPath: string[]
  documentId: string | null
  ruleId: string | null
  documentQuote: string | null
  documentHeading: string | null
  pointId: string | null
  pointState: 'waiting' | 'made' | 'refused' | null
  pointError: string | null
  codeState: 'found' | 'otherwise' | 'not_found' | 'not_looked' | null
  code: CodePlace[]
  agentJobId: string | null
  /** OLD-4: of which kind the difference is; null when neither a document nor the code says otherwise. */
  difference: SaidDifference | null
  /** What the old file says nothing about. */
  silent: string | null
  page: number | null
  /** The largest amount of money that either side names. */
  amount: number | null
  /** SHA-256 of the sentences that the two sides stand on, by which a decision finds them again (known.ts). */
  oldKeys: string[]
  nowKeys: string[]
}

// ---- plans ----

const PLAN = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", folder_id as "folderId", source_id as "sourceId", name, state, pause, error, budget_usd::float8 as "budgetUsd", spent_usd::float8 as "spentUsd", runs, failures, too_many as "tooMany",
  agent_job_id as "agentJobId", created_by as "createdBy", started_by as "startedBy", created_at as "createdAt", looked_at as "lookedAt", started_at as "startedAt", ended_at as "endedAt"`

/** Whose plan it is: null when the folder or the source has one already. */
export async function insertPlan(tx: OrgTx, p: Pick<PlanRow, 'id' | 'projectId' | 'folderId' | 'sourceId' | 'name'> & { createdBy: string; at: Date }): Promise<boolean> {
  const rows = await tx.named('specs.old_specs.insert')<{ id: string }>`
    insert into old_spec_plans (id, org_id, project_id, folder_id, source_id, name, created_by, created_at, looked_at, updated_at)
    values (${p.id}, ${tx.orgId}, ${p.projectId}, ${p.folderId}::uuid, ${p.sourceId}::uuid, ${p.name}, ${p.createdBy}, ${p.at}, ${p.at}, ${p.at}) on conflict do nothing returning id`
  return rows.length > 0
}

export async function planOfPlace(tx: OrgTx, projectId: string, place: Pick<PlanRow, 'folderId' | 'sourceId'>): Promise<PlanRow | null> {
  const [row] = await tx.named('specs.old_specs.of_place')<PlanRow>`
    select ${PLAN(tx)} from old_spec_plans where org_id = ${tx.orgId} and project_id = ${projectId} and (folder_id = ${place.folderId}::uuid or source_id = ${place.sourceId}::uuid) limit 1`
  return row ?? null
}

export async function listPlans(tx: OrgTx, projectId: string): Promise<PlanRow[]> {
  return tx.named('specs.old_specs.list')<PlanRow>`select ${PLAN(tx)} from old_spec_plans where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc limit ${OLD_SPEC_LIMITS.plans}`
}

/** A plan by its id; `projectId` absent: of any project (a job). */
export async function readPlan(tx: OrgTx, id: string, opts: { projectId?: string; lock?: boolean } = {}): Promise<PlanRow | null> {
  const [row] = await tx.named('specs.old_specs.read')<PlanRow>`
    select ${PLAN(tx)} from old_spec_plans where org_id = ${tx.orgId} and id = ${id} and (${opts.projectId ?? null}::uuid is null or project_id = ${opts.projectId ?? null}::uuid)
    ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

/** The plan that an agent job works for. Without `lock` while the job is dispatched: that holds the organisation's jobs, which a plan asks for after its own row. */
export async function planOfJob(tx: OrgTx, jobId: string, { lock }: { lock: boolean }): Promise<PlanRow | null> {
  const [row] = await tx.named('specs.old_specs.of_job')<PlanRow>`select ${PLAN(tx)} from old_spec_plans where org_id = ${tx.orgId} and agent_job_id = ${jobId} ${lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

/** The plans that have the file, for a file that has a new version. */
export async function plansOfFile(tx: OrgTx, fileId: string): Promise<Array<Pick<PlanRow, 'id' | 'state'>>> {
  return tx.named('specs.old_specs.of_file')<Pick<PlanRow, 'id' | 'state'>>`
    select p.id, p.state from old_spec_files f join old_spec_plans p on p.org_id = f.org_id and p.id = f.plan_id where f.org_id = ${tx.orgId} and f.file_id = ${fileId} order by p.id`
}

export async function writePlan(tx: OrgTx, p: PlanRow, at: Date): Promise<void> {
  await tx.named('specs.old_specs.update')`
    update old_spec_plans set state = ${p.state}, pause = ${p.pause}, error = ${p.error}, budget_usd = ${p.budgetUsd}, spent_usd = ${p.spentUsd}, runs = ${p.runs}, failures = ${p.failures}, too_many = ${p.tooMany},
      agent_job_id = ${p.agentJobId}::uuid, started_by = ${p.startedBy}::uuid, looked_at = ${p.lookedAt}, started_at = ${p.startedAt}, ended_at = ${p.endedAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${p.id}`
}

export async function deletePlanRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.old_specs.delete')`delete from old_spec_plans where org_id = ${tx.orgId} and id = ${id}`
}

// ---- files ----

/** The files of a plan in their order: those that the transaction's reader may read. */
export async function readFiles(tx: OrgTx, planId: string): Promise<FileRow[]> {
  return tx.named('specs.old_specs.files')<FileRow>`
    select o.id, f.name, o.file_id as "fileId", o.position, o.state, o.reason, o.copy_of as "copyOf", o.version, o.read_to as "readTo", o.characters, o.covered, o.unproven, o.tries, o.error, o.run, o.cost_usd::float8 as "costUsd", o.compared_at as "comparedAt"
    from old_spec_files o join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
    where o.org_id = ${tx.orgId} and o.plan_id = ${planId} order by o.position, o.id`
}

type FileValues = SortedFile & Partial<Pick<FileRow, 'covered' | 'unproven' | 'run' | 'costUsd' | 'comparedAt'>>

/** Files in one statement. */
const FILES_AT_ONCE = 200

/** Adds the files the plan does not have, and writes the others as they are given. */
export async function writeFiles(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, files: readonly FileValues[], at: Date): Promise<void> {
  for (let i = 0; i < files.length; i += FILES_AT_ONCE) {
    const rows = files.slice(i, i + FILES_AT_ONCE).map((f) => ({
      id: Bun.randomUUIDv7(),
      covered: null,
      unproven: 0,
      run: null,
      costUsd: 0,
      ...f,
      comparedAt: f.comparedAt?.toISOString() ?? null,
    }))
    await tx.named('specs.old_specs.files_write')`
      insert into old_spec_files (id, org_id, project_id, plan_id, file_id, position, state, reason, copy_of, version, read_to, characters, covered, unproven, tries, error, run, cost_usd, compared_at, created_at, updated_at)
      select w.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, k.id, w.position, w.state, w.reason, w."copyOf", w.version, w."readTo", w.characters, w.covered, w.unproven, w.tries, w.error, w.run, w."costUsd", w."comparedAt", ${at}, ${at}
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as w(id uuid, "fileId" uuid, position int, state text, reason text, "copyOf" uuid, version int, "readTo" int, characters int, covered boolean, unproven int, tries int, error text, run int, "costUsd" numeric, "comparedAt" timestamptz)
        join knowledge_files k on k.org_id = ${tx.orgId} and k.id = w."fileId"
      on conflict (org_id, plan_id, file_id) do update set state = excluded.state, reason = excluded.reason, copy_of = excluded.copy_of, version = excluded.version, read_to = excluded.read_to, characters = excluded.characters,
        covered = excluded.covered, unproven = excluded.unproven, tries = excluded.tries, error = excluded.error, run = excluded.run, cost_usd = excluded.cost_usd, compared_at = excluded.compared_at, updated_at = excluded.updated_at`
  }
}

/** Files that are not in the folder any more and were never compared. */
export async function dropFiles(tx: OrgTx, planId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.old_specs.files_drop')`delete from old_spec_files where org_id = ${tx.orgId} and plan_id = ${planId} and id = any(${uuidArray(ids)}::uuid[])`
}

// ---- the folder or the source ----

/** What DRD-1 notes of a file (`KNOWLEDGE_READING_NOTES`): it has no text, or next to nothing of a scan could be read. */
const NO_TEXT = '[{"code": "no_text"}]'
const UNREADABLE = '[{"code": "little_text"}]'

/** `knowledge_files` rows (`f`) that are in the folder, the folders in it, or the source. */
const isInPlace = (tx: OrgTx, place: Pick<PlanRow, 'folderId' | 'sourceId'>) =>
  place.sourceId !== null
    ? tx.fragment`(f.source_id = ${place.sourceId} or exists (select 1 from knowledge_files m where m.org_id = f.org_id and m.id = f.attached_to and m.source_id = ${place.sourceId}))`
    : tx.fragment`f.folder_id in (
        with recursive inside as (
          select id from knowledge_folders where org_id = ${tx.orgId} and id = ${place.folderId}::uuid
          union select c.id from knowledge_folders c join inside i on c.parent_id = i.id where c.org_id = ${tx.orgId}
        ) select id from inside)`

/**
 * What is in the plan's place now, by name, as far as `userId` may read it. A file whose original was withdrawn (TRC-3) is not
 * among them. One that its label keeps from the agent is left out as `label` (SRC-15).
 */
export async function filesNow(tx: OrgTx, plan: Pick<PlanRow, 'projectId' | 'folderId' | 'sourceId'>, userId: string): Promise<FileNow[]> {
  const scopes = await knowledgeReadScopes(tx, userId, plan.projectId)
  const rows = await tx.named('specs.old_specs.files_now')<{ id: string; name: string; version: number | null; ready: boolean; over: boolean; unreadable: boolean; empty: boolean; characters: number; changedAt: Date }>`
    select f.id, f.name, t.version, f.status = 'ready' as ready, f.status in ('refused', 'failed') as over, coalesce(t.characters, 0)::int as characters, coalesce(v.source_modified_at, v.uploaded_at) as "changedAt",
      (v.reading_report @> ${UNREADABLE}::text::jsonb or v.content_type = any(${textArray([...KNOWLEDGE_IMAGE_CONTENT_TYPES])}::text[])) as unreadable, v.reading_report @> ${NO_TEXT}::text::jsonb as empty
    from knowledge_files f
      join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      left join lateral (select max(c.version) as version, sum(char_length(c.text)) as characters from knowledge_chunks c where c.org_id = f.org_id and c.file_id = f.id) t on true
    where f.org_id = ${tx.orgId} and f.status <> 'deleted' and f.withdrawn_at is null and ${inScopes(tx, scopes, plan.projectId)} and ${isInPlace(tx, plan)}
    order by ${nameOrder(tx, tx.fragment`f.name`)}, f.id`
  const model = await modelOfJobs(tx)
  const kept = new Set(await tx.readForModel(model, () => keptAmong(tx, rows.map((r) => r.id))))
  return rows.map(({ ready, over, unreadable, empty, changedAt, ...r }) => ({
    ...r,
    changedAt: changedAt.getTime(),
    leftOut: kept.has(r.id) ? 'label' : over || (ready && unreadable) ? 'unreadable' : !ready ? 'not_ready' : empty || r.version === null ? 'empty' : null,
  }))
}

/** The pairs of files among `ids` that agree (REG-2), without those of which a person said that both count. */
export async function similarPairs(tx: OrgTx, ids: readonly string[]): Promise<SimilarPair[]> {
  if (ids.length < 2) return []
  const rows = await tx.named('specs.old_specs.pairs')<{ aId: string; aName: string; bId: string; bName: string; agreement: number }>`
    select a.id as "aId", a.name as "aName", b.id as "bId", b.name as "bName", p.agreement from knowledge_similar_files p
      join knowledge_files a on a.org_id = p.org_id and a.id = p.file_id join knowledge_files b on b.org_id = p.org_id and b.id = p.other_id
    where p.org_id = ${tx.orgId} and p.kept_at is null and p.file_id = any(${uuidArray(ids)}::uuid[]) and p.other_id = any(${uuidArray(ids)}::uuid[])`
  return rows.map((r) => ({ a: { id: r.aId, name: r.aName }, b: { id: r.bId, name: r.bName }, agreement: r.agreement }))
}

// ---- findings ----

const FINDING = (tx: OrgTx) => tx.fragment`
  x.id, x.plan_file_id as "planFileId", x.same_id as "sameId", x.kind, x.title, x.quote, x.heading_path as "headingPath", x.document_id as "documentId", x.rule_id as "ruleId", x.document_quote as "documentQuote",
  x.document_heading as "documentHeading", x.point_id as "pointId", x.point_state as "pointState", x.point_error as "pointError", x.code_state as "codeState", x.code, x.agent_job_id as "agentJobId",
  x.difference, x.silent, x.page, x.amount::float8 as amount, x.old_keys as "oldKeys", x.now_keys as "nowKeys"`

/** The findings of some files of a plan, the oldest first. */
export async function findingsOf(tx: OrgTx, planFileIds: readonly string[]): Promise<FindingRow[]> {
  if (planFileIds.length === 0) return []
  return tx.named('specs.old_specs.findings_of')<FindingRow>`select ${FINDING(tx)} from old_spec_findings x where x.org_id = ${tx.orgId} and x.plan_file_id = any(${uuidArray(planFileIds)}::uuid[]) order by x.id`
}

export async function insertFindings(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, findings: readonly FindingRow[], at: Date): Promise<void> {
  if (findings.length === 0) return
  await tx.named('specs.old_specs.findings_insert')`
    insert into old_spec_findings (id, org_id, project_id, plan_id, plan_file_id, same_id, kind, title, quote, heading_path, document_id, rule_id, document_quote, document_heading, point_id, point_state, point_error,
      code_state, code, agent_job_id, difference, silent, page, amount, old_keys, now_keys, created_at)
    select w.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, w."planFileId", w."sameId", w.kind, w.title, w.quote, array(select jsonb_array_elements_text(w."headingPath")), w."documentId", w."ruleId", w."documentQuote",
      w."documentHeading", w."pointId", w."pointState", w."pointError", w."codeState", w.code, w."agentJobId", w.difference, w.silent, w.page, w.amount,
      array(select jsonb_array_elements_text(w."oldKeys")), array(select jsonb_array_elements_text(w."nowKeys")), ${at}
    from jsonb_to_recordset((${{ v: findings }}::jsonb) -> 'v')
      as w(id uuid, "planFileId" uuid, "sameId" uuid, kind text, title text, quote text, "headingPath" jsonb, "documentId" uuid, "ruleId" uuid, "documentQuote" text, "documentHeading" text, "pointId" uuid, "pointState" text,
           "pointError" text, "codeState" text, code jsonb, "agentJobId" uuid, difference text, silent text, page int, amount numeric, "oldKeys" jsonb, "nowKeys" jsonb)`
}

/** The findings of a file that is compared again, or those of its first part. */
export async function deleteFindings(tx: OrgTx, planFileId: string): Promise<void> {
  await tx.named('specs.old_specs.findings_delete')`delete from old_spec_findings where org_id = ${tx.orgId} and plan_file_id = ${planFileId}`
}

/**
 * SRC-15: nothing of the file may be kept here any more. What was found in it goes, in every plan, and each of them leaves it
 * out. Whoever removes the file itself needs nothing of this: its rows go with it.
 */
export async function forgetOldSpec(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('specs.old_specs.findings_forget')`
    delete from old_spec_findings x using old_spec_files o where o.org_id = ${tx.orgId} and o.file_id = ${fileId} and x.org_id = o.org_id and x.plan_file_id = o.id`
  // OLD-4: a rule that only this file has too is looked for in the others again
  await tx.named('specs.old_specs.rules_forget')`
    delete from old_spec_rules k using old_spec_files o where o.org_id = ${tx.orgId} and o.file_id = ${fileId} and k.org_id = o.org_id and k.plan_file_id = o.id`
  await tx.named('specs.old_specs.file_forget')`
    update old_spec_files set state = 'left_out', reason = 'label', copy_of = null, version = null, read_to = 0, characters = 0, covered = null, unproven = 0, tries = 0, error = null, compared_at = null, updated_at = now()
    where org_id = ${tx.orgId} and file_id = ${fileId} and state <> 'comparing'`
}

/** The next differences of a plan that have no open point yet: those of near-copies together. */
export async function nextWithoutPoint(tx: OrgTx, planId: string): Promise<Array<FindingRow & { fileId: string }>> {
  return tx.named('specs.old_specs.next_without_point')<FindingRow & { fileId: string }>`
    select ${FINDING(tx)}, o.file_id as "fileId" from old_spec_findings x join old_spec_files o on o.org_id = x.org_id and o.id = x.plan_file_id
    where x.org_id = ${tx.orgId} and x.same_id = (
      select same_id from old_spec_findings where org_id = ${tx.orgId} and plan_id = ${planId} and point_state = 'waiting' order by id limit 1)
    order by x.id`
}

export async function setPoint(tx: OrgTx, findingIds: readonly string[], point: Pick<FindingRow, 'pointId' | 'pointState' | 'pointError'>): Promise<void> {
  await tx.named('specs.old_specs.set_point')`
    update old_spec_findings set point_id = ${point.pointId}::uuid, point_state = ${point.pointState}, point_error = ${point.pointError} where org_id = ${tx.orgId} and id = any(${uuidArray(findingIds)}::uuid[])`
}

/** The point that a difference with the same passage of today's document has: of any plan of the project, the newest. */
export async function pointOfPassage(tx: OrgTx, projectId: string, documentId: string, documentQuote: string): Promise<{ id: string; number: number } | null> {
  const [row] = await tx.named('specs.old_specs.point_of_passage')<{ id: string; number: number }>`
    select p.id, p.number from old_spec_findings x join open_points p on p.org_id = x.org_id and p.id = x.point_id
    where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.document_id = ${documentId} and x.rule_id is null and x.document_quote = ${documentQuote} order by p.number desc limit 1`
  return row ?? null
}
