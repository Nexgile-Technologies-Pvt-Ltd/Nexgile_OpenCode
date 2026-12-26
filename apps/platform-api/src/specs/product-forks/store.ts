/**
 * RPO-15: the rows of `project_forks`, `fork_comparisons` and `fork_comparison_items`. Whoever changes them holds the forks of
 * the project (`lockForks`): one fork of a project is looked at at a time, and the agent reads a few cells of all of them.
 */
import type { OrgTx } from '@nexgile/db'
import type { ForkCause, ForkFiles, ForkFindingKind, ForkHistory, ForkReason, ForkState, ForkVerdict } from '@nexgile/platform-client'
import type { StoredPair, StoredPlace, StoredSide } from './cells.ts'

export interface ForkRow {
  repositoryId: string
  baseId: string
  name: string
  position: number
}

export interface ComparisonRow {
  id: string
  projectId: string
  repositoryId: string
  state: ForkState
  error: string | null
  errorSide: 'base' | 'fork' | null
  baseCommit: string | null
  forkCommit: string | null
  history: ForkHistory | null
  ancestor: string | null
  ancestorAt: Date | null
  behind: number | null
  ahead: number | null
  files: ForkFiles
  createdBy: string | null
  startedBy: string | null
  createdAt: Date
  lookedAt: Date | null
  startedAt: Date | null
  endedAt: Date | null
}

/** What the agent says is different: what each side does and the lines that show it; `says` null: it does nothing of the kind. */
export interface StoredFinding {
  kind: ForkFindingKind
  cause: ForkCause | null
  title: string
  ref: string | null
  /** The rule's words when it was read, and as they are for the fork. */
  rule: string | null
  ruleText: string | null
  /** What the one number is that differs in the rule. */
  valueName: string | null
  /** SCP-10: the last suggestion that was made of it. */
  suggestionId: string | null
  /** Of one that is about none of the feature's rules: a sign of the rules the agent was told of (`fitting.ts`). */
  toldOf?: string
  base: { says: string | null; code: StoredSide }
  fork: { says: string | null; code: StoredSide }
}

export interface CellRow {
  id: string
  comparisonId: string
  position: number
  documentId: string | null
  area: string | null
  verdict: ForkVerdict
  cause: ForkCause | null
  reason: ForkReason | null
  files: ForkFiles
  morePlaces: number
  digest: string | null
  state: 'waiting' | 'reading' | 'done' | 'failed' | null
  agentJobId: string | null
  error: string | null
  findings: StoredFinding[]
  /** SCP-10: the last suggestion that the whole feature is not for the fork. */
  suggestionId: string | null
  /** Of all tries for this comparison. */
  costUsd: number
  /** Of the tries before the last one; of findings that were kept from the comparison before: what reading them cost then. */
  costBeforeUsd: number
}

/** What it cost to read what the cell says, for this comparison or for one before that said the same. */
export const readingCost = (c: Pick<CellRow, 'costUsd' | 'costBeforeUsd'>): number => c.costUsd || c.costBeforeUsd

/** A cell with the files the agent reads and the lines a person opens. */
export interface WholeCell extends CellRow {
  pairs: StoredPair[]
  places: StoredPlace[]
}

export async function lockForks(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.product_forks.lock')`select pg_advisory_xact_lock(hashtextextended(${`product_forks:${tx.orgId}:${projectId}`}, 0))`
}

// ---- the forks ----

export async function readForks(tx: OrgTx, projectId: string): Promise<ForkRow[]> {
  return tx.named('specs.product_forks.forks')<ForkRow>`
    select repository_id as "repositoryId", base_id as "baseId", name, position from project_forks where org_id = ${tx.orgId} and project_id = ${projectId} order by position, repository_id`
}

/** Writes the forks of a project. What was compared of one that stays with its base is kept. */
export async function writeForks(tx: OrgTx, projectId: string, baseId: string | null, forks: ReadonlyArray<{ repositoryId: string; name: string }>, by: string, at: Date): Promise<void> {
  const rows = forks.map((f, i) => ({ ...f, position: i + 1 }))
  await tx.named('specs.product_forks.forks_delete')`
    delete from project_forks where org_id = ${tx.orgId} and project_id = ${projectId}
      and (base_id is distinct from ${baseId}::uuid or repository_id not in (select w."repositoryId" from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w("repositoryId" uuid)))`
  if (rows.length === 0) return
  await tx.named('specs.product_forks.forks_write')`
    insert into project_forks (org_id, project_id, repository_id, base_id, name, position, created_by, created_at)
    select ${tx.orgId}, ${projectId}, w."repositoryId", ${baseId}, w.name, w.position, ${by}, ${at} from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w("repositoryId" uuid, name text, position int)
    on conflict (org_id, repository_id) do update set name = excluded.name, position = excluded.position`
}

// ---- the comparisons ----

const COMPARISON = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", repository_id as "repositoryId", state, error, error_side as "errorSide", base_commit as "baseCommit", fork_commit as "forkCommit", history, ancestor, ancestor_at as "ancestorAt",
  behind, ahead, jsonb_build_object('same', files_same, 'changed', files_changed, 'missing', files_missing, 'only', files_only) as files, created_by as "createdBy", started_by as "startedBy",
  created_at as "createdAt", looked_at as "lookedAt", started_at as "startedAt", ended_at as "endedAt"`

/** The comparisons of a project, the newest first. */
export async function readComparisons(tx: OrgTx, projectId: string): Promise<ComparisonRow[]> {
  return tx.named('specs.product_forks.comparisons')<ComparisonRow>`
    select ${COMPARISON(tx)} from fork_comparisons where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc`
}

export async function readComparison(tx: OrgTx, id: string, projectId: string | null = null): Promise<ComparisonRow | null> {
  const [row] = await tx.named('specs.product_forks.comparison')<ComparisonRow>`
    select ${COMPARISON(tx)} from fork_comparisons where org_id = ${tx.orgId} and id = ${id} and (${projectId}::uuid is null or project_id = ${projectId}::uuid)`
  return row ?? null
}

export async function insertComparison(tx: OrgTx, c: { projectId: string; repositoryId: string; createdBy: string; at: Date }): Promise<void> {
  await tx.named('specs.product_forks.comparison_insert')`
    insert into fork_comparisons (id, org_id, project_id, repository_id, state, created_by, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${c.repositoryId}, 'waiting', ${c.createdBy}, ${c.at}, ${c.at})`
}

/** Writes what of a comparison changes while it goes on. */
export async function writeComparison(tx: OrgTx, c: ComparisonRow, at: Date): Promise<void> {
  await tx.named('specs.product_forks.comparison_update')`
    update fork_comparisons set state = ${c.state}, error = ${c.error}, error_side = ${c.errorSide}, base_commit = ${c.baseCommit}, fork_commit = ${c.forkCommit}, history = ${c.history}, ancestor = ${c.ancestor},
      ancestor_at = ${c.ancestorAt}, behind = ${c.behind}, ahead = ${c.ahead}, files_same = ${c.files.same}, files_changed = ${c.files.changed}, files_missing = ${c.files.missing}, files_only = ${c.files.only},
      started_by = ${c.startedBy}, looked_at = ${c.lookedAt}, started_at = ${c.startedAt}, ended_at = ${c.endedAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${c.id}`
}

/** Deletes the other comparisons of a fork: those that `keep` takes the place of. `unread`: only the ones that never came to a table. */
export async function deleteOthers(tx: OrgTx, keep: Pick<ComparisonRow, 'id' | 'repositoryId'>, unread = false): Promise<void> {
  await tx.named('specs.product_forks.comparison_delete')`
    delete from fork_comparisons where org_id = ${tx.orgId} and repository_id = ${keep.repositoryId} and id <> ${keep.id} and (not ${unread}::boolean or looked_at is null)`
}

// ---- the cells ----

const CELL = (tx: OrgTx) => tx.fragment`
  i.id, i.comparison_id as "comparisonId", i.position, i.document_id as "documentId", i.area, i.verdict, i.cause, i.reason,
  jsonb_build_object('same', i.files_same, 'changed', i.files_changed, 'missing', i.files_missing, 'only', i.files_only) as files,
  i.more_places as "morePlaces", i.digest, i.state, i.agent_job_id as "agentJobId", i.error, i.findings, i.suggestion_id as "suggestionId", i.cost_usd::float8 as "costUsd", i.cost_before_usd::float8 as "costBeforeUsd"`

/** The cells of these comparisons, without the files and the lines. */
export async function readCells(tx: OrgTx, comparisonIds: readonly string[]): Promise<CellRow[]> {
  if (comparisonIds.length === 0) return []
  return tx.named('specs.product_forks.cells')<CellRow>`
    select ${CELL(tx)} from fork_comparison_items i where i.org_id = ${tx.orgId} and i.comparison_id = any(array(select value::uuid from jsonb_array_elements_text((${{ v: comparisonIds }}::jsonb) -> 'v'))) order by i.comparison_id, i.position, i.id`
}

export async function readCell(tx: OrgTx, by: { id: string } | { jobId: string }): Promise<WholeCell | null> {
  const [row] = await tx.named('specs.product_forks.cell')<WholeCell>`
    select ${CELL(tx)}, i.pairs, i.places from fork_comparison_items i where i.org_id = ${tx.orgId} and ${'id' in by ? tx.fragment`i.id = ${by.id}` : tx.fragment`i.agent_job_id = ${by.jobId}`}`
  return row ?? null
}

export type NewCell = Omit<WholeCell, 'id' | 'comparisonId' | 'agentJobId' | 'suggestionId' | 'costUsd'>

/** Cells in one statement: one can name some hundred files. */
const CELLS_AT_ONCE = 50

/** The cells of a comparison; one whose feature was deleted meanwhile is left out. */
export async function insertCells(tx: OrgTx, comparison: Pick<ComparisonRow, 'id' | 'projectId'>, cells: readonly NewCell[], at: Date): Promise<void> {
  for (let i = 0; i < cells.length; i += CELLS_AT_ONCE) {
    const rows = cells.slice(i, i + CELLS_AT_ONCE).map((c) => ({ ...c, id: Bun.randomUUIDv7() }))
    await tx.named('specs.product_forks.cells_insert')`
      insert into fork_comparison_items (id, org_id, project_id, comparison_id, position, document_id, area, verdict, cause, reason, files_same, files_changed, files_missing, files_only, pairs, places, more_places, digest, state, error, findings, cost_before_usd, read_at, created_at, updated_at)
      select w.id, ${tx.orgId}, ${comparison.projectId}, ${comparison.id}, w.position, w."documentId", w.area, w.verdict, w.cause, w.reason, (w.files->>'same')::int, (w.files->>'changed')::int, (w.files->>'missing')::int, (w.files->>'only')::int,
        w.pairs, w.places, w."morePlaces", w.digest, w.state, w.error, w.findings, w."costBeforeUsd", case when w.state = 'done' then ${at}::timestamptz end, ${at}, ${at}
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as w(id uuid, position int, "documentId" uuid, area text, verdict text, cause text, reason text, files jsonb, pairs jsonb, places jsonb, "morePlaces" int, digest text, state text, error text, findings jsonb, "costBeforeUsd" numeric)
      where w."documentId" is null or exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.id = w."documentId" and d.deleted_at is null)`
  }
}

/** Writes how far the reading of a cell is. */
export async function writeCell(tx: OrgTx, c: Pick<CellRow, 'id' | 'state' | 'agentJobId' | 'error' | 'findings' | 'suggestionId' | 'costUsd' | 'costBeforeUsd'>, at: Date): Promise<void> {
  await tx.named('specs.product_forks.cell_update')`
    update fork_comparison_items set state = ${c.state}, agent_job_id = ${c.agentJobId}, error = ${c.error}, findings = (${{ v: c.findings }}::jsonb) -> 'v', suggestion_id = ${c.suggestionId}, cost_usd = ${c.costUsd}, cost_before_usd = ${c.costBeforeUsd},
      read_at = case when ${c.state === 'done'} then ${at}::timestamptz else read_at end, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${c.id}`
}
