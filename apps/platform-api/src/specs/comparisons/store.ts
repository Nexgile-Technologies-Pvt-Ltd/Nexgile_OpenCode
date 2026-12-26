/** RPO-16: the rows of the comparisons (migration `feature_comparisons`). Rights are the callers' (access.ts). */
import type { OrgTx } from '@nexgile/db'
import type { AgentJobStatus, ComparedEvidence, ComparedFeature, COMPARISON_REASONS } from '@nexgile/platform-client'
import { COMPARISON_LIMITS } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { RULES } from '../rule-certainty.ts'
import { readableComparison, type ComparisonReader } from './access.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'

/** A live feature document `d` (its project is checked apart). */
const LIVE_FEATURE = (tx: OrgTx) => tx.fragment`d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null`
const FEATURE = (tx: OrgTx) => tx.fragment`d.id, left(d.name, 200) as name, left(d.title, 300) as title, d.project_id as "projectId"`

/** One at a time in an organisation: answers and comparisons depend on each other. */
export const lockComparisons = (tx: OrgTx) => tx.named('specs.comparisons.lock')`select pg_advisory_xact_lock(hashtextextended(${`feature_comparisons:${tx.orgId}`}, 0))`

export async function featuresById(tx: OrgTx, ids: readonly string[]): Promise<Map<string, ComparedFeature>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.comparisons.features_by_id')<ComparedFeature>`
    select ${FEATURE(tx)} from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(${uuidArray([...new Set(ids)])}::uuid[]) and ${LIVE_FEATURE(tx)}`
  return new Map(rows.map((r) => [r.id, r]))
}

// ── pairs ───────────────────────────────────────────────────────────────────

export interface PairRow {
  a: string
  b: string
  score: number
  why: Array<(typeof COMPARISON_REASONS)[number]>
  shared: string[]
}

/** What the look found, the most alike first, without the refused pairs. */
export const pairsOf = (tx: OrgTx, lookId: string) => tx.named('specs.comparisons.pairs')<PairRow>`
  select l.feature_a as a, l.feature_b as b, l.score::float8 as score, l.why, l.shared from feature_look_pairs l
  where l.org_id = ${tx.orgId} and l.look_id = ${lookId}
    and not exists (select 1 from feature_pair_refusals r where r.org_id = l.org_id and r.feature_a = l.feature_a and r.feature_b = l.feature_b)
  order by l.score desc, l.feature_a, l.feature_b`

/** Pairs of features of these projects that somebody refused, the newest first. */
export const refusalsOf = (tx: OrgTx, projectIds: readonly string[]) => tx.named('specs.comparisons.refusals')<{ a: string; b: string; byName: string | null; at: Date }>`
  select r.feature_a as a, r.feature_b as b, (select left(u.display_name, 200) from users u where u.id = r.refused_by) as "byName", r.created_at as at
  from feature_pair_refusals r
    join spec_documents x on x.org_id = r.org_id and x.id = r.feature_a and x.deleted_at is null and x.project_id = any(${uuidArray(projectIds)}::uuid[])
    join spec_documents y on y.org_id = r.org_id and y.id = r.feature_b and y.deleted_at is null and y.project_id = any(${uuidArray(projectIds)}::uuid[])
  where r.org_id = ${tx.orgId} order by r.created_at desc, r.feature_a, r.feature_b limit ${COMPARISON_LIMITS.refusals}`

/** Refuses the pair; whether it was not refused before. */
export async function refusePair(tx: OrgTx, [a, b]: readonly [string, string], userId: string, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.comparisons.refuse')`
    insert into feature_pair_refusals (org_id, feature_a, feature_b, refused_by, created_at) values (${tx.orgId}, ${a}, ${b}, ${userId}, ${at}) on conflict do nothing returning 1`
  return rows.length > 0
}
export async function forgetRefusal(tx: OrgTx, [a, b]: readonly [string, string]): Promise<boolean> {
  const rows = await tx.named('specs.comparisons.refusal_forget')`delete from feature_pair_refusals where org_id = ${tx.orgId} and feature_a = ${a} and feature_b = ${b} returning 1`
  return rows.length > 0
}

// ── comparisons ─────────────────────────────────────────────────────────────

export interface ComparisonRowOf {
  id: string
  jobId: string | null
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  comparedAt: Date | null
  comparedByName: string | null
}

/** A comparison that the person may read, or null. */
export async function readComparison(tx: OrgTx, reader: ComparisonReader, id: string, opts: { lock?: boolean } = {}): Promise<ComparisonRowOf | null> {
  const [row] = await tx.named('specs.comparisons.read')<ComparisonRowOf>`
    select c.id, c.job_id as "jobId", c.created_by as "createdBy", c.created_at as "createdAt", c.compared_at as "comparedAt",
           (select left(u.display_name, 200) from users u where u.id = c.created_by) as "createdByName", (select left(u.display_name, 200) from users u where u.id = c.compared_by) as "comparedByName"
    from feature_comparisons c where c.id = ${id} and ${readableComparison(tx, reader)} ${opts.lock ? tx.fragment`for update of c` : tx.fragment``}`
  return row ?? null
}

export interface MemberRow extends ComparedFeature {
  comparisonId: string
  comparedAt: Date | null
  addedAt: Date
}

/** The live features of these comparisons in projects that are not archived, in the order in which they came. */
export async function membersOf(tx: OrgTx, comparisonIds: readonly string[]): Promise<MemberRow[]> {
  if (comparisonIds.length === 0) return []
  return tx.named('specs.comparisons.members')<MemberRow>`
    select ${FEATURE(tx)}, f.comparison_id as "comparisonId", f.compared_at as "comparedAt", f.added_at as "addedAt"
    from feature_comparison_features f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and ${LIVE_FEATURE(tx)}
      join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null
    where f.org_id = ${tx.orgId} and f.comparison_id = any(${uuidArray(comparisonIds)}::uuid[])
    order by f.added_at, d.id`
}

/** The projects and the number of features of each comparison, those in the trash and in archived projects too: they can come back. */
export async function roomIn(tx: OrgTx, comparisonIds: readonly string[]): Promise<Map<string, { projects: string[]; features: number }>> {
  if (comparisonIds.length === 0) return new Map()
  const rows = await tx.named('specs.comparisons.room')<{ id: string; projects: string[]; features: number }>`
    select f.comparison_id as id, array_agg(distinct d.project_id)::text[] as projects, count(*)::int as features
    from feature_comparison_features f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id
    where f.org_id = ${tx.orgId} and f.comparison_id = any(${uuidArray(comparisonIds)}::uuid[]) group by f.comparison_id`
  return new Map(rows.map(({ id, ...room }) => [id, room]))
}

/** The comparisons that the person may read and that have one of these features (null: all of them), the newest first. */
export const comparisonsWith = (tx: OrgTx, reader: ComparisonReader, documentIds: readonly string[] | null, limit: number) => tx.named('specs.comparisons.with')<{ id: string; createdAt: Date; comparedAt: Date | null; isRunning: boolean; rows: number; different: number; onlyInOne: number }>`
  select c.id, c.created_at as "createdAt", c.compared_at as "comparedAt",
         coalesce((select j.status in ('queued', 'dispatched', 'running') from agent_jobs j where j.org_id = c.org_id and j.id = c.job_id), false) as "isRunning",
         (select count(*)::int from feature_comparison_rows r where r.org_id = c.org_id and r.comparison_id = c.id) as rows,
         (select count(*)::int from feature_comparison_rows r where r.org_id = c.org_id and r.comparison_id = c.id and r.result = 'different') as different,
         (select count(*)::int from feature_comparison_rows r where r.org_id = c.org_id and r.comparison_id = c.id and r.result is null) as "onlyInOne"
  from feature_comparisons c
  where ${readableComparison(tx, reader)} and (${documentIds === null} or exists (
    select 1 from feature_comparison_features f where f.org_id = c.org_id and f.comparison_id = c.id and f.document_id = any(${uuidArray(documentIds ?? [])}::uuid[])))
  order by c.created_at desc, c.id desc limit ${limit}`

export async function countComparisons(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('specs.comparisons.count')<{ n: number }>`select count(*)::int as n from feature_comparisons where org_id = ${tx.orgId}`
  return row?.n ?? 0
}

export async function insertComparison(tx: OrgTx, input: { id: string; userId: string; at: Date }): Promise<void> {
  await tx.named('specs.comparisons.insert')`
    insert into feature_comparisons (id, org_id, created_by, created_at, updated_at) values (${input.id}, ${tx.orgId}, ${input.userId}, ${input.at}, ${input.at})`
}

export async function addFeatures(tx: OrgTx, comparisonId: string, documentIds: readonly string[], userId: string, at: Date): Promise<number> {
  const rows = await tx.named('specs.comparisons.add')`
    insert into feature_comparison_features (org_id, comparison_id, document_id, added_by, added_at)
    select ${tx.orgId}, ${comparisonId}, v, ${userId}, ${at} from unnest(${uuidArray(documentIds)}::uuid[]) as v on conflict do nothing returning 1`
  await touch(tx, comparisonId, at)
  return rows.length
}

const touch = (tx: OrgTx, id: string, at: Date) => tx.named('specs.comparisons.touch')`update feature_comparisons set updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`

export async function deleteComparison(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.comparisons.delete')`delete from feature_comparisons where org_id = ${tx.orgId} and id = ${id}`
}

/**
 * Takes a feature out with its rules. A row that has none left goes. What the agent said of the others may be about the
 * feature that went, so a row where they differ says nothing any more; the same stays the same. While its system still has
 * another feature here, a row in which that system has no rule any more goes too: "not found" would say that its documents
 * have none. The other rules of such a row are then listed as not in the table.
 */
export async function takeOut(tx: OrgTx, comparisonId: string, documentId: string, at: Date): Promise<boolean> {
  const gone = await tx.named('specs.comparisons.take_out')`
    delete from feature_comparison_features where org_id = ${tx.orgId} and comparison_id = ${comparisonId} and document_id = ${documentId} returning 1`
  if (gone.length === 0) return false
  const touched = await tx.named('specs.comparisons.take_out_rows')<{ id: string }>`
    with cells as (
      delete from feature_comparison_cells c using feature_rules r
      where c.org_id = ${tx.orgId} and c.comparison_id = ${comparisonId} and r.org_id = c.org_id and r.id = c.rule_id and r.document_id = ${documentId} returning c.row_id
    )
    update feature_comparison_rows w set note = null, result = case when w.result = 'same' then w.result end
    where w.org_id = ${tx.orgId} and w.id in (select row_id from cells) returning w.id`
  await tx.named('specs.comparisons.take_out_unread')`
    delete from feature_comparison_rows w using spec_documents d
    where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(touched.map((r) => r.id))}::uuid[]) and d.org_id = w.org_id and d.id = ${documentId}
      and exists (select 1 from feature_comparison_features f join spec_documents o on o.org_id = f.org_id and o.id = f.document_id where f.org_id = w.org_id and f.comparison_id = w.comparison_id and o.project_id = d.project_id)
      and not exists (select 1 from feature_comparison_cells c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id where c.org_id = w.org_id and c.row_id = w.id and r.project_id = d.project_id)`
  await tidyRows(tx, comparisonId)
  await touch(tx, comparisonId, at)
  return true
}

/** Rows without a rule go, and one that has rules of one system alone compares nothing. */
const tidyRows = async (tx: OrgTx, comparisonId: string) => {
  const systems = tx.fragment`(select count(distinct r.project_id) from feature_comparison_cells c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id where c.org_id = w.org_id and c.row_id = w.id)`
  await tx.named('specs.comparisons.rows_empty')`delete from feature_comparison_rows w where w.org_id = ${tx.orgId} and w.comparison_id = ${comparisonId} and ${systems} = 0`
  await tx.named('specs.comparisons.rows_single')`update feature_comparison_rows w set result = null, note = null where w.org_id = ${tx.orgId} and w.comparison_id = ${comparisonId} and w.result is not null and ${systems} = 1`
}

export interface JobRow {
  id: string
  projectId: string
  requestedBy: string | null
  status: AgentJobStatus
  errorCode: string | null
  byName: string | null
  at: Date
}
export async function jobOf(tx: OrgTx, jobId: string | null): Promise<JobRow | null> {
  if (!jobId) return null
  const [row] = await tx.named('specs.comparisons.job')<JobRow>`
    select j.id, j.project_id as "projectId", j.requested_by as "requestedBy", j.status, j.error_code as "errorCode", (select left(u.display_name, 200) from users u where u.id = j.requested_by) as "byName", j.created_at as at
    from agent_jobs j where j.org_id = ${tx.orgId} and j.id = ${jobId}`
  return row ?? null
}
export async function setJob(tx: OrgTx, comparisonId: string, jobId: string, at: Date): Promise<void> {
  await tx.named('specs.comparisons.set_job')`update feature_comparisons set job_id = ${jobId}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${comparisonId}`
}

// ── the table ───────────────────────────────────────────────────────────────

export interface RuleRow {
  id: string
  documentId: string
  ref: string | null
  text: string
  textKey: string
}

/** The rules in the texts of these documents, in their order (their rows read up to the texts by the caller). */
export async function rulesIn(tx: OrgTx, documentIds: readonly string[]): Promise<RuleRow[]> {
  if (documentIds.length === 0) return []
  return tx.named('specs.comparisons.rules')<RuleRow>`
    select id, document_id as "documentId", left(ref, 80) as ref, text, coalesce(text_key, '') as "textKey" from feature_rules
    where org_id = ${tx.orgId} and document_id = any(${uuidArray(documentIds)}::uuid[]) and gone_at is null order by document_id, position, id`
}

export interface NewRow {
  about: string
  result: 'same' | 'different' | null
  note: string | null
  rules: ReadonlyArray<{ id: string; textKey: string }>
}

/** Puts a new table in the place of the last one. Rules that are gone since are left out. */
export async function replaceRows(tx: OrgTx, comparisonId: string, rows: readonly NewRow[], by: string | null, at: Date): Promise<void> {
  await tx.named('specs.comparisons.rows_clear')`delete from feature_comparison_rows where org_id = ${tx.orgId} and comparison_id = ${comparisonId}`
  const stored = rows.map((r, i) => ({ ...r, id: Bun.randomUUIDv7(), position: i + 1 }))
  await tx.named('specs.comparisons.rows_insert')`
    insert into feature_comparison_rows (id, org_id, comparison_id, position, about, result, note, created_at)
    select r.id, ${tx.orgId}, ${comparisonId}, r.position, r.about, r.result, r.note, ${at}
    from jsonb_to_recordset((${{ rows: stored.map(({ id, position, about, result, note }) => ({ id, position, about, result, note })) }}::jsonb) -> 'rows') as r(id uuid, position int, about text, result text, note text)`
  await tx.named('specs.comparisons.cells_insert')`
    insert into feature_comparison_cells (org_id, comparison_id, row_id, rule_id, text_key)
    select ${tx.orgId}, ${comparisonId}, r.row, f.id, r.key
    from jsonb_to_recordset((${{ cells: stored.flatMap((row) => row.rules.map((rule) => ({ row: row.id, rule: rule.id, key: rule.textKey }))) }}::jsonb) -> 'cells') as r(row uuid, rule uuid, key text)
      join feature_rules f on f.org_id = ${tx.orgId} and f.id = r.rule`
  await tidyRows(tx, comparisonId)
  await tx.named('specs.comparisons.compared')`update feature_comparisons set compared_at = ${at}, compared_by = ${by}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${comparisonId}`
  await tx.named('specs.comparisons.compared_features')`update feature_comparison_features set compared_at = ${at} where org_id = ${tx.orgId} and comparison_id = ${comparisonId}`
}

export interface TableRow {
  id: string
  about: string
  result: 'same' | 'different' | null
  note: string | null
}
export const rowsOf = (tx: OrgTx, comparisonId: string) => tx.named('specs.comparisons.rows')<TableRow>`
  select id, about, result, note from feature_comparison_rows where org_id = ${tx.orgId} and comparison_id = ${comparisonId} order by position`

export interface CellRow extends RuleRow {
  rowId: string
  /** The key of the words that were compared. */
  comparedKey: string
  gone: boolean
}
/** The rules of the table with the words of now, in the order of their documents. */
export const cellsOf = (tx: OrgTx, comparisonId: string) => tx.named('specs.comparisons.cells')<CellRow>`
  select c.row_id as "rowId", c.text_key as "comparedKey", r.id, r.document_id as "documentId", left(r.ref, 80) as ref, r.text, coalesce(r.text_key, '') as "textKey", r.gone_at is not null as gone
  from feature_comparison_cells c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
  where c.org_id = ${tx.orgId} and c.comparison_id = ${comparisonId} order by r.document_id, r.position, r.id`

/**
 * The code that is named for the rules of these documents: up to `COMPARISON_LIMITS.evidence` places for each, and how many there are.
 * The sources and their code are read once, apart: while the statistics do not know rows that were just written, PostgreSQL went
 * through all of them again for each rule, which took more than 15 seconds for 300 rules.
 */
export async function evidenceOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, { places: ComparedEvidence[]; total: number }>> {
  const out = new Map<string, { places: ComparedEvidence[]; total: number }>()
  if (documentIds.length === 0) return out
  const rows = await tx.named('specs.comparisons.evidence')<{ ruleId: string; total: number; repository: string; path: string; lineFrom: number; lineTo: number; commit: string | null; isOld: boolean; provider: string | null; htmlUrl: string | null }>`
    with sources as materialized (
      select s.id, s.document_id, s.anchor, s.wording_key, s.activated_at from requirement_sources s
      where s.org_id = ${tx.orgId} and s.document_id = any(${uuidArray(documentIds)}::uuid[]) and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
    ), code as materialized (
      select x.* from requirement_source_code x where x.org_id = ${tx.orgId} and x.source_id = any(array(select id from sources))
    )
    select e.* from (
      select n.id as "ruleId", x.repository, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.commit_sha as commit, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl",
             (x.state in ('changed', 'gone') or s.wording_key is distinct from coalesce(n.text_key, s.wording_key)) as "isOld", s.activated_at, s.id as source,
             count(*) over (partition by n.id)::int as total, row_number() over (partition by n.id order by s.activated_at desc, s.id) as nth
      from (${RULES(tx, tx.fragment`f.document_id = any(${uuidArray(documentIds)}::uuid[])`)}) n
        join sources s on s.document_id = n.document_id and s.anchor = n.anchor
        join code x on x.source_id = s.id
        left join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
        left join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    ) e where e.nth <= ${COMPARISON_LIMITS.evidence} order by e."ruleId", e.nth`
  for (const { ruleId, total, provider, htmlUrl, commit, repository, path, lineFrom, lineTo, isOld } of rows) {
    const of = out.get(ruleId) ?? { places: [], total }
    of.places.push({ repository, path, lineFrom, lineTo, url: codeLinesUrl({ provider, htmlUrl }, { path, lineFrom, lineTo, commit }), isOld })
    out.set(ruleId, of)
  }
  return out
}

export const textsOf = (tx: OrgTx, documentIds: readonly string[]) => tx.named('specs.comparisons.texts')<{ id: string; markdown: string }>`
  select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(documentIds)}::uuid[])`
