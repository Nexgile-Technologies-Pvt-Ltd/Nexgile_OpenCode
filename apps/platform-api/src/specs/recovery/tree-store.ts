/**
 * WHL-2: the rows of the tree of a long recovery run (`recovery_features`, `recovery_tree_changes`, and `tree`, `tree_version`
 * and `model_word` of `recovery_runs`; docs/specs/recovery-runs.md#the-tree-of-the-product). Whoever changes the tree holds the run's row.
 *
 * `writeTree` is how an agent that read the product stores what it found: the whole tree at once, in the place of the one before.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_TREE_LIMITS, type RecoveryChangedBy, type RecoveryTreeLeftOut, type RecoveryTreeQuestion, type RecoveryTreeRead, type RecoveryTreeShared } from '@nexgile/platform-client'
import { inOrder, type ProductFeature } from '@nexgile/spec-model/product-tree'
import { uuidArray } from '../work-items/rules.ts'
import type { RunRow } from './store.ts'

/** What stands beside the features: what was read, what is no feature and why, and the parts that several features use. */
export interface TreeBeside {
  read: RecoveryTreeRead[]
  leftOut: RecoveryTreeLeftOut[]
  shared: RecoveryTreeShared[]
  /** WHL-7, of a product without code: the questions whose answer changes the tree, and what nobody wrote. */
  questions?: TreeQuestionRow[]
  needs?: string[]
}

export interface TreeQuestionRow extends Omit<RecoveryTreeQuestion, 'answer'> {
  answer: {
    /** Null: in own words, which are in `text`. */
    option: number | null
    text: string
    userId: string
    at: string
    /** What it had the agent change (`recovery_tree_changes`); null: the tree was so already, or nothing of it could be changed any more. */
    askId: string | null
    /** The change that it made by itself, without the agent: a feature that it asks for is no idea any more. */
    stepId?: string
    /** With one of the two: the answer before it, which holds again once the change is taken back. */
    was?: TreeQuestionRow['answer']
  } | null
}

type RunRef = Pick<RunRow, 'id' | 'projectId'>

const FEATURE = (tx: OrgTx) => tx.fragment`
  f.id, f.parent_id as "parentId", f.position, f.code, f.name, f.sentence, f.places, f.sources, f.differences, f.files, f.requirements, f.later, f.idea, f.state, f.reason, f.left_with as "leftWith",
  f.document_id as "documentId", f.changed, f.changed_by as "changedBy", f.approved_at as "approvedAt", f.version`

/** Which of these documents are there. Asked for all of them at once: asked beside each row, a table that grew since it was counted last is gone through once for every feature. */
async function documentsThere(tx: OrgTx, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('specs.recovery.features_documents')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and id = any(${ids}::uuid[]) and deleted_at is null`
  return new Set(rows.map((r) => r.id))
}

/** The features of a run, each after the one it is under. */
export async function readFeatures(tx: OrgTx, runId: string): Promise<ProductFeature[]> {
  const rows = await tx.named('specs.recovery.features')<Omit<ProductFeature, 'approvedAt' | 'later' | 'idea'> & { approvedAt: Date | null; later: boolean; idea: string | null }>`
    select ${FEATURE(tx)} from recovery_features f where f.org_id = ${tx.orgId} and f.run_id = ${runId}`
  const there = await documentsThere(tx, [...new Set(rows.flatMap((f) => f.documentId ?? []))])
  return inOrder(rows.map(({ later, idea, ...f }): ProductFeature => ({ ...f, documentId: f.documentId !== null && there.has(f.documentId) ? f.documentId : null, approvedAt: f.approvedAt?.toISOString() ?? null, ...(later ? { later: true } : {}), ...(idea === null ? {} : { idea }) }))).map((o) => o.feature)
}

export async function readBeside(tx: OrgTx, runId: string): Promise<TreeBeside> {
  const [row] = await tx.named('specs.recovery.tree')<{ tree: Partial<TreeBeside> | null }>`select tree from recovery_runs where org_id = ${tx.orgId} and id = ${runId}`
  const { read = [], leftOut = [], shared = [], questions, needs } = row?.tree ?? {}
  return { read, leftOut, shared, ...(questions ? { questions } : {}), ...(needs ? { needs } : {}) }
}

/** The questions with an answer more, or with one taken back. The caller holds the run's row. */
export async function writeQuestions(tx: OrgTx, runId: string, questions: readonly TreeQuestionRow[], at: Date): Promise<void> {
  await tx.named('specs.recovery.tree_questions')`
    update recovery_runs set tree = jsonb_set(tree, '{questions}', (${{ v: questions }}::jsonb) -> 'v'), updated_at = ${at} where org_id = ${tx.orgId} and id = ${runId} and tree is not null`
}

/** WLK-2: whether a file that an agent took for one about another product is read all the same. False: it is none of these, or it is so already. The caller holds the run's row. */
export async function writeFileUse(tx: OrgTx, runId: string, fileId: string, isUsed: boolean, at: Date): Promise<boolean> {
  const { read } = await readBeside(tx, runId)
  if (!read.some((r) => r.id === fileId && r.otherProduct && r.otherProduct.isUsed !== isUsed)) return false
  const now = read.map((r) => (r.id === fileId && r.otherProduct ? { ...r, otherProduct: { ...r.otherProduct, isUsed } } : r))
  await tx.named('specs.recovery.tree_file_use')`update recovery_runs set tree = jsonb_set(tree, '{read}', (${{ v: now }}::jsonb) -> 'v'), updated_at = ${at} where org_id = ${tx.orgId} and id = ${runId}`
  return true
}

/** What was read and what is left out, as the plan of a reading knows it before anybody made a tree (WHL-1): the run has no version of a tree yet. */
export async function writeBeside(tx: OrgTx, runId: string, beside: TreeBeside, at: Date): Promise<void> {
  await tx.named('specs.recovery.tree_beside')`update recovery_runs set tree = ${beside}::jsonb, updated_at = ${at} where org_id = ${tx.orgId} and id = ${runId} and tree_version = 0`
}

/** Rows of one statement: with the many places of large features it stays a few megabytes. */
const FEATURES_AT_ONCE = 200

/** Writes these features as they are now, the ones that are new and the ones that are there. */
export async function putFeatures(tx: OrgTx, run: RunRef, features: readonly ProductFeature[], at: Date): Promise<void> {
  for (let i = 0; i < features.length; i += FEATURES_AT_ONCE) {
    await tx.named('specs.recovery.features_put')`
      insert into recovery_features as f (id, org_id, project_id, run_id, parent_id, position, code, name, sentence, places, sources, differences, files, requirements, later, idea, state, reason, left_with, document_id, changed, changed_by, approved_at, version, created_at, updated_at)
      select w.id, ${tx.orgId}, ${run.projectId}, ${run.id}, w."parentId", w.position, w.code, w.name, w.sentence, w.places, w.sources, w.differences, w.files, w.requirements, coalesce(w.later, false), w.idea, w.state, w.reason, w."leftWith", d.id,
        array(select jsonb_array_elements_text(w.changed)), w."changedBy", w."approvedAt", w.version, ${at}, ${at}
      from jsonb_to_recordset((${{ v: features.slice(i, i + FEATURES_AT_ONCE) }}::jsonb) -> 'v')
        as w(id uuid, "parentId" uuid, position int, code text, name text, sentence text, places jsonb, sources jsonb, differences jsonb, files int, requirements int, later boolean, idea text, state text, reason text, "leftWith" uuid, "documentId" uuid, changed jsonb, "changedBy" text, "approvedAt" timestamptz, version int)
        -- a page that was deleted while the agent read has no row any more
        left join spec_documents d on d.org_id = ${tx.orgId} and d.project_id = ${run.projectId} and d.id = w."documentId"
      on conflict (id) do update set parent_id = excluded.parent_id, position = excluded.position, code = excluded.code, name = excluded.name, sentence = excluded.sentence, places = excluded.places,
        sources = excluded.sources, differences = excluded.differences, files = excluded.files, requirements = excluded.requirements, later = excluded.later, idea = excluded.idea, state = excluded.state, reason = excluded.reason, left_with = excluded.left_with,
        document_id = excluded.document_id, changed = excluded.changed, changed_by = excluded.changed_by, approved_at = excluded.approved_at, version = excluded.version, updated_at = excluded.updated_at
      where f.org_id = ${tx.orgId} and f.run_id = ${run.id}`
  }
}

export async function dropFeatures(tx: OrgTx, runId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.recovery.features_drop')`delete from recovery_features where org_id = ${tx.orgId} and run_id = ${runId} and id = any(${uuidArray(ids)}::uuid[])`
}

/** The next version of the tree. */
export async function nextTreeVersion(tx: OrgTx, runId: string, at: Date): Promise<number> {
  const [row] = await tx.named('specs.recovery.tree_version')<{ version: number }>`
    update recovery_runs set tree_version = tree_version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${runId} returning tree_version as version`
  return row!.version
}

/**
 * Stores the tree that an agent made of the product (`treeOfDraft` makes one of its answer), in the place of the one before with what changed
 * that one. The caller holds the run's row, and says itself in which state the run is now. The answer is the version of the tree.
 */
export async function writeTree(tx: OrgTx, run: RunRef, tree: TreeBeside & { features: readonly ProductFeature[] }, at: Date): Promise<number> {
  await tx.named('specs.recovery.tree_changes_clear')`delete from recovery_tree_changes where org_id = ${tx.orgId} and run_id = ${run.id}`
  await tx.named('specs.recovery.features_clear')`delete from recovery_features where org_id = ${tx.orgId} and run_id = ${run.id}`
  await putFeatures(tx, run, tree.features, at)
  const { read, leftOut, shared, questions, needs } = tree
  await tx.named('specs.recovery.tree_write')`update recovery_runs set tree = ${{ read, leftOut, shared, ...(questions ? { questions } : {}), ...(needs ? { needs } : {}) }}::jsonb where org_id = ${tx.orgId} and id = ${run.id}`
  return nextTreeVersion(tx, run.id, at)
}

/** A person approved these: from now on they stay as they are, and are written. */
export async function approveFeatures(tx: OrgTx, runId: string, ids: readonly string[], at: Date): Promise<void> {
  await tx.named('specs.recovery.features_approve')`
    update recovery_features set approved_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and run_id = ${runId} and id = any(${uuidArray(ids)}::uuid[]) and approved_at is null and state = 'in'`
}

/** BIG-1: how many pages the features that wait for an approval will add to the project; those that have one add none. */
export async function countNewPages(tx: OrgTx, runId: string): Promise<number> {
  const [row] = await tx.named('specs.recovery.features_new')<{ n: number }>`
    select count(*)::int as n from recovery_features where org_id = ${tx.orgId} and run_id = ${runId} and state = 'in' and approved_at is null and document_id is null`
  return row!.n
}

/** Whether features of the tree wait for a person who approves them. */
export async function hasOpenFeatures(tx: OrgTx, runId: string): Promise<boolean> {
  const [row] = await tx.named('specs.recovery.features_open')<{ open: boolean }>`
    select exists (select 1 from recovery_features where org_id = ${tx.orgId} and run_id = ${runId} and state = 'in' and approved_at is null) as open`
  return row!.open
}

// ---- what changed it ----

/** The features before a change: `rows` that are other ones now, or gone; `added`: those that were not there. */
export interface TreeBefore {
  rows: ProductFeature[]
  added: string[]
}

export interface TreeChangeRow {
  id: string
  treeVersion: number | null
  changedBy: RecoveryChangedBy
  userId: string | null
  agentJobId: string | null
  ask: string | null
  state: 'working' | 'made' | 'nothing' | 'failed' | 'taken_back'
  answer: string | null
  error: string | null
  featureIds: string[]
  /** Changes that the agent could not make. */
  skipped: number
  createdAt: Date
  endedAt: Date | null
}

const CHANGE = (tx: OrgTx) => tx.fragment`
  id, tree_version as "treeVersion", changed_by as "changedBy", user_id as "userId", agent_job_id as "agentJobId", ask, state, answer, error, feature_ids::text[] as "featureIds", skipped, created_at as "createdAt", ended_at as "endedAt"`

/** What was asked of the agent in words, the newest of a run: enough to say what became of it. */
const ASKS_KEPT = 100

/** Changes that nobody can take back any more go, so that a tree on which somebody works for days does not grow. */
async function forgetOld(tx: OrgTx, runId: string): Promise<void> {
  await tx.named('specs.recovery.tree_before_forget')`
    update recovery_tree_changes c set before = null from (
      select id, row_number() over (order by tree_version desc) as n from recovery_tree_changes where org_id = ${tx.orgId} and run_id = ${runId} and before is not null
    ) old where c.org_id = ${tx.orgId} and c.id = old.id and old.n > ${RECOVERY_TREE_LIMITS.undoSteps}`
  await tx.named('specs.recovery.tree_changes_forget')`
    delete from recovery_tree_changes c using (
      select id, ask, row_number() over (partition by ask is null order by created_at desc, id desc) as n from recovery_tree_changes where org_id = ${tx.orgId} and run_id = ${runId} and before is null and state <> 'working'
    ) old where c.org_id = ${tx.orgId} and c.id = old.id and (old.ask is null or old.n > ${ASKS_KEPT})`
}

/** Keeps a change that somebody made by hand; the answer is its id. */
export async function insertChange(tx: OrgTx, run: RunRef, change: { userId: string; treeVersion: number; featureIds: readonly string[]; before: TreeBefore }, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.recovery.tree_change_insert')`
    insert into recovery_tree_changes (id, org_id, project_id, run_id, tree_version, changed_by, user_id, state, feature_ids, before, created_at, ended_at)
    values (${id}, ${tx.orgId}, ${run.projectId}, ${run.id}, ${change.treeVersion}, 'person', ${change.userId}, 'made', ${uuidArray(change.featureIds)}::uuid[], ${change.before}::jsonb, ${at}, ${at})`
  await forgetOld(tx, run.id)
  return id
}

/** What a person asked the agent for; false: it changes the tree for somebody already. */
export async function insertAsk(tx: OrgTx, run: RunRef, ask: { id: string; userId: string; text: string }, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.recovery.tree_ask_insert')<{ id: string }>`
    insert into recovery_tree_changes (id, org_id, project_id, run_id, changed_by, user_id, ask, state, created_at)
    values (${ask.id}, ${tx.orgId}, ${run.projectId}, ${run.id}, 'agent', ${ask.userId}, ${ask.text}, 'working', ${at})
    on conflict (org_id, run_id) where state = 'working' do nothing returning id`
  return rows.length > 0
}

export async function setAskJob(tx: OrgTx, id: string, agentJobId: string): Promise<void> {
  await tx.named('specs.recovery.tree_ask_job')`update recovery_tree_changes set agent_job_id = ${agentJobId} where org_id = ${tx.orgId} and id = ${id}`
}

export type AskEnd =
  | { state: 'made'; answer: string | null; skipped: number; treeVersion: number; featureIds: readonly string[]; before: TreeBefore }
  | { state: 'nothing'; answer: string | null; skipped: number }
  | { state: 'failed'; error: string }

/** What became of it; false: it had ended. */
export async function endAsk(tx: OrgTx, runId: string, id: string, end: AskEnd, at: Date): Promise<boolean> {
  const made = end.state === 'made' ? end : null
  const rows = await tx.named('specs.recovery.tree_ask_end')<{ id: string }>`
    update recovery_tree_changes set state = ${end.state}, answer = ${end.state === 'failed' ? null : end.answer}, error = ${end.state === 'failed' ? end.error : null}, skipped = ${end.state === 'failed' ? 0 : end.skipped}, tree_version = ${made?.treeVersion ?? null},
      feature_ids = ${uuidArray(made?.featureIds ?? [])}::uuid[], before = nullif((${{ v: made?.before ?? null }}::jsonb) -> 'v', 'null'::jsonb), ended_at = ${at}
    where org_id = ${tx.orgId} and run_id = ${runId} and id = ${id} and state = 'working' returning id`
  if (rows.length > 0) await forgetOld(tx, runId)
  return rows.length > 0
}

/** The newest thing that somebody asked the agent for. */
export async function readNewestAsk(tx: OrgTx, runId: string): Promise<TreeChangeRow | null> {
  const [row] = await tx.named('specs.recovery.tree_ask')<TreeChangeRow>`
    select ${CHANGE(tx)} from recovery_tree_changes where org_id = ${tx.orgId} and run_id = ${runId} and ask is not null order by created_at desc, id desc limit 1`
  return row ?? null
}

export async function readAsk(tx: OrgTx, runId: string, id: string): Promise<TreeChangeRow | null> {
  const [row] = await tx.named('specs.recovery.tree_ask_one')<TreeChangeRow>`select ${CHANGE(tx)} from recovery_tree_changes where org_id = ${tx.orgId} and run_id = ${runId} and id = ${id}`
  return row ?? null
}

/** The change of an agent job, and the run it is of. */
export async function readAskOfJob(tx: OrgTx, agentJobId: string): Promise<(TreeChangeRow & { runId: string }) | null> {
  const [row] = await tx.named('specs.recovery.tree_ask_of_job')<TreeChangeRow & { runId: string }>`
    select ${CHANGE(tx)}, run_id as "runId" from recovery_tree_changes where org_id = ${tx.orgId} and agent_job_id = ${agentJobId}`
  return row ?? null
}

/** The newest change that was not taken back, with what was there before; null: there is none, or it is too long ago. */
export async function readNewestChange(tx: OrgTx, runId: string): Promise<(Pick<TreeChangeRow, 'id' | 'treeVersion' | 'featureIds'> & { before: TreeBefore }) | null> {
  const [row] = await tx.named('specs.recovery.tree_change_newest')<Pick<TreeChangeRow, 'id' | 'treeVersion' | 'featureIds'> & { before: TreeBefore | null }>`
    select id, tree_version as "treeVersion", feature_ids::text[] as "featureIds", before from recovery_tree_changes
    where org_id = ${tx.orgId} and run_id = ${runId} and state = 'made' order by tree_version desc limit 1`
  return row?.before ? { ...row, before: row.before } : null
}

/** The features that the newest change touched, without what they were: whether it can still be taken back. */
export async function readUndoable(tx: OrgTx, runId: string): Promise<{ featureIds: string[] } | null> {
  const [row] = await tx.named('specs.recovery.tree_change_undoable')<{ featureIds: string[]; kept: boolean }>`
    select feature_ids::text[] as "featureIds", before is not null as kept from recovery_tree_changes where org_id = ${tx.orgId} and run_id = ${runId} and state = 'made' order by tree_version desc limit 1`
  return row?.kept ? { featureIds: row.featureIds } : null
}

export async function takeBackChange(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.recovery.tree_change_back')`update recovery_tree_changes set state = 'taken_back', before = null where org_id = ${tx.orgId} and id = ${id}`
}
