/**
 * RPL-8: the rows of merges of products (`product_merges`, `product_merge_sides`, `product_merge_rows`,
 * `product_merge_features`). Whoever writes holds the row of the merge.
 */
import type { OrgTx } from '@nexgile/db'
import type { MergeChoice, MergeRisk, MergeSide, ParityState } from '@nexgile/platform-client'
import { HOLDS } from '../rule-certainty.ts'
import { uuidArray } from '../work-items/rules.ts'

export interface MergeRow {
  id: string
  projectId: string
  name: string
  version: number
  createdBy: string | null
  createdAt: Date
}

export interface SideRow {
  side: MergeSide
  planId: string
}

/** A rule as it was when a difference was read from it. */
export interface RuleRef {
  id: string
  digest: string
}
/** What the agent says of a row: how its sides differ, or that `same` is the same feature. `refused`: a person did not want it. */
export interface RowProposal {
  difference: string | null
  rules: RuleRef[]
  same: string | null
  at: string
  refused?: boolean
}

export interface FeatureRow {
  id: string
  rowId: string
  side: MergeSide
  itemId: string
  title: string
  position: number
  depth: number
  gone: boolean
  documentId: string | null
  state: ParityState
  waiting: boolean
  customers: number | null
  since: number | null
  risk: MergeRisk | null
  cost: string | null
  /** The features above it in its product, the nearest first. */
  above: Array<Pick<FeatureRow, 'id' | 'title'>>
}

export interface RowRow {
  id: string
  version: number
  name: string | null
  choice: MergeChoice | null
  side: MergeSide | null
  reason: string | null
  ownerId: string | null
  decidedBy: string | null
  decidedAt: Date | null
  difference: string | null
  differenceRules: RuleRef[]
  differenceFrom: 'agent' | 'person' | null
  differenceBy: string | null
  differenceAt: Date | null
  proposal: RowProposal | null
  featureId: string | null
  madeAt: Date | null
  /** In the order of the sides and of their trees. */
  features: FeatureRow[]
}

const MERGE = (tx: OrgTx) => tx.fragment`id, project_id as "projectId", name, version, created_by as "createdBy", created_at as "createdAt"`

export async function readMerges(tx: OrgTx, projectId: string): Promise<MergeRow[]> {
  return tx.named('specs.product_merge.list')<MergeRow>`select ${MERGE(tx)} from product_merges where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at, id`
}

export async function readMerge(tx: OrgTx, projectId: string, mergeId: string, opts: { lock?: boolean } = {}): Promise<MergeRow | null> {
  const [row] = await tx.named('specs.product_merge.get')<MergeRow>`
    select ${MERGE(tx)} from product_merges where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${mergeId} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function insertMerge(tx: OrgTx, merge: Pick<MergeRow, 'id' | 'projectId' | 'name'>, sides: readonly SideRow[], by: string, at: Date): Promise<void> {
  await tx.named('specs.product_merge.insert')`
    insert into product_merges (id, org_id, project_id, name, created_by, created_at, updated_at) values (${merge.id}, ${tx.orgId}, ${merge.projectId}, ${merge.name}, ${by}, ${at}, ${at})`
  const rows = sides.map((s) => ({ ...s, id: Bun.randomUUIDv7() }))
  await tx.named('specs.product_merge.sides_insert')`
    insert into product_merge_sides (id, org_id, project_id, merge_id, side, plan_id)
    select w.id, ${tx.orgId}, ${merge.projectId}, ${merge.id}, w.side, w."planId" from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(id uuid, side text, "planId" uuid)`
}

/** Another version of the merge: everything that changes a row makes one, so that nobody makes a tree they did not see. */
export async function touchMerge(tx: OrgTx, merge: MergeRow, at: Date, name = merge.name): Promise<MergeRow> {
  await tx.named('specs.product_merge.update')`update product_merges set name = ${name}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${merge.id}`
  return { ...merge, name, version: merge.version + 1 }
}

export async function deleteMerge(tx: OrgTx, mergeId: string): Promise<void> {
  await tx.named('specs.product_merge.delete')`delete from product_merges where org_id = ${tx.orgId} and id = ${mergeId}`
}

export async function readSides(tx: OrgTx, mergeId: string): Promise<SideRow[]> {
  return tx.named('specs.product_merge.sides')<SideRow>`select side, plan_id as "planId" from product_merge_sides where org_id = ${tx.orgId} and merge_id = ${mergeId} order by side`
}

/** The merge whose side a parity plan is. */
export async function mergeOfPlan(tx: OrgTx, planId: string): Promise<string | null> {
  const [row] = await tx.named('specs.product_merge.of_plan')<{ id: string }>`select merge_id as id from product_merge_sides where org_id = ${tx.orgId} and plan_id = ${planId}`
  return row?.id ?? null
}

/** Whether products become one in the project and a row has no choice yet. */
export async function hasOpenMerge(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.product_merge.any_open')<{ one: number }>`select 1 as one from product_merge_rows where org_id = ${tx.orgId} and project_id = ${projectId} and choice is null limit 1`
  return rows.length > 0
}

/** An old feature of a side: an item of its parity plan. */
export type ItemOfSide = Omit<FeatureRow, 'id' | 'rowId' | 'customers' | 'since' | 'risk' | 'cost' | 'above'> & Pick<FeatureRow, 'customers' | 'since' | 'risk' | 'cost'> & { id: string | null; rowId: string | null }

/** Every old feature of the sides, in the order of the sides and of their trees, with its row when it has one. */
export async function readFeatures(tx: OrgTx, sides: readonly SideRow[]): Promise<ItemOfSide[]> {
  return tx.named('specs.product_merge.features')<ItemOfSide>`
    select f.id, f.row_id as "rowId", s.side, i.id as "itemId", i.old_name as title, i.position, i.depth::int as depth, i.old_gone is not null as gone, i.old_feature_id as "documentId", i.state,
      (i.state = 'open' and i.decision is not distinct from 'dropped' and i.look_again = '{}') as waiting, f.customers, f.since::int as since, f.risk, f.cost
    from product_merge_sides s join parity_items i on i.org_id = s.org_id and i.plan_id = s.plan_id and i.level = 'feature' and i.old_name is not null
    left join product_merge_features f on f.org_id = i.org_id and f.item_id = i.id
    where s.org_id = ${tx.orgId} and s.plan_id = any(${uuidArray(sides.map((s) => s.planId))}::uuid[]) order by s.side, i.position, i.id`
}

export async function readRows(tx: OrgTx, mergeId: string): Promise<Omit<RowRow, 'features'>[]> {
  return tx.named('specs.product_merge.rows')<Omit<RowRow, 'features'>>`
    select id, version, name, choice, side, reason, owner_id as "ownerId", decided_by as "decidedBy", decided_at as "decidedAt", difference, difference_rules as "differenceRules", difference_from as "differenceFrom",
      difference_by as "differenceBy", difference_at as "differenceAt", proposal, feature_id as "featureId", made_at as "madeAt"
    from product_merge_rows where org_id = ${tx.orgId} and merge_id = ${mergeId} order by id`
}

type Place = Pick<MergeRow, 'id' | 'projectId'>

/** Rows that are new, or changed: a changed one gets its next version from the caller. */
export async function writeRows(tx: OrgTx, merge: Place, rows: readonly Omit<RowRow, 'features'>[], at: Date): Promise<void> {
  if (rows.length === 0) return
  const values = rows.map((r) => ({ ...r, decidedAt: r.decidedAt?.toISOString() ?? null, differenceAt: r.differenceAt?.toISOString() ?? null, madeAt: r.madeAt?.toISOString() ?? null }))
  await tx.named('specs.product_merge.rows_write')`
    insert into product_merge_rows (id, org_id, project_id, merge_id, version, name, choice, side, reason, owner_id, decided_by, decided_at, difference, difference_rules, difference_from, difference_by, difference_at,
      proposal, feature_id, made_at, created_at, updated_at)
    select w.id, ${tx.orgId}, ${merge.projectId}, ${merge.id}, w.version, w.name, w.choice, w.side, w.reason, w."ownerId", w."decidedBy", w."decidedAt", w.difference, w."differenceRules", w."differenceFrom",
      w."differenceBy", w."differenceAt", nullif(w.proposal, 'null'::jsonb), w."featureId", w."madeAt", ${at}, ${at}
    from jsonb_to_recordset((${{ v: values }}::jsonb) -> 'v') as w(id uuid, version int, name text, choice text, side text, reason text, "ownerId" uuid, "decidedBy" uuid, "decidedAt" timestamptz, difference text,
      "differenceRules" jsonb, "differenceFrom" text, "differenceBy" uuid, "differenceAt" timestamptz, proposal jsonb, "featureId" uuid, "madeAt" timestamptz)
    on conflict (id) do update set version = excluded.version, name = excluded.name, choice = excluded.choice, side = excluded.side, reason = excluded.reason, owner_id = excluded.owner_id,
      decided_by = excluded.decided_by, decided_at = excluded.decided_at, difference = excluded.difference, difference_rules = excluded.difference_rules, difference_from = excluded.difference_from,
      difference_by = excluded.difference_by, difference_at = excluded.difference_at, proposal = excluded.proposal, feature_id = excluded.feature_id, made_at = excluded.made_at, updated_at = excluded.updated_at`
}

export async function deleteRows(tx: OrgTx, mergeId: string, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('specs.product_merge.rows_delete')`delete from product_merge_rows where org_id = ${tx.orgId} and merge_id = ${mergeId} and id = any(${uuidArray(ids)}::uuid[])`
}

/** The features' places in the rows, and what people typed about them. */
export async function writeFeatures(tx: OrgTx, merge: Place, features: ReadonlyArray<Pick<FeatureRow, 'id' | 'rowId' | 'side' | 'itemId' | 'customers' | 'since' | 'risk' | 'cost'>>): Promise<void> {
  if (features.length === 0) return
  const values = features.map(({ id, rowId, side, itemId, customers, since, risk, cost }) => ({ id, rowId, side, itemId, customers, since, risk, cost }))
  await tx.named('specs.product_merge.features_write')`
    insert into product_merge_features (id, org_id, project_id, merge_id, row_id, side, item_id, customers, since, risk, cost)
    select w.id, ${tx.orgId}, ${merge.projectId}, ${merge.id}, w."rowId", w.side, w."itemId", w.customers, w.since, w.risk, w.cost
    from jsonb_to_recordset((${{ v: values }}::jsonb) -> 'v') as w(id uuid, "rowId" uuid, side text, "itemId" uuid, customers int, since smallint, risk text, cost text)
    on conflict (id) do update set row_id = excluded.row_id, customers = excluded.customers, since = excluded.since, risk = excluded.risk, cost = excluded.cost`
}

// ---- what the answers show of other tables ----

export interface DocumentRef {
  id: string
  name: string
  title: string
}
/** The live documents with these ids. */
export async function documentsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, DocumentRef>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.product_merge.documents')<DocumentRef>`
    select id, name, title from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and deleted_at is null`
  return new Map(rows.map((r) => [r.id, r]))
}

/** The live features of the target that a side's list pairs these items with, the first of each. */
export async function pairedWith(tx: OrgTx, itemIds: readonly string[]): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map()
  const rows = await tx.named('specs.product_merge.paired')<{ itemId: string; featureId: string }>`
    select distinct on (t.item_id) t.item_id as "itemId", t.feature_id as "featureId" from parity_targets t join spec_documents d on d.org_id = t.org_id and d.id = t.feature_id and d.deleted_at is null
    where t.org_id = ${tx.orgId} and t.item_id = any(${uuidArray(itemIds)}::uuid[]) and t.rule_id is null and t.gone is null order by t.item_id, t.created_at, t.id`
  return new Map(rows.map((r) => [r.itemId, r.featureId]))
}

/** How many rules each of these features has now, by its item. */
export async function ruleCounts(tx: OrgTx, itemIds: readonly string[]): Promise<Map<string, number>> {
  if (itemIds.length === 0) return new Map()
  const rows = await tx.named('specs.product_merge.rule_counts')<{ id: string; n: number }>`
    select parent_id as id, count(*)::int as n from parity_items where org_id = ${tx.orgId} and parent_id = any(${uuidArray(itemIds)}::uuid[]) and old_name is not null and old_gone is null group by 1`
  return new Map(rows.map((r) => [r.id, r.n]))
}

export interface RuleText {
  id: string
  featureId: string
  ref: string | null
  text: string
  /** The first place in the code that it rests on. */
  code: string | null
}
/** The rules with these ids, or of these features, that are in their feature's text now; of a feature without the titles of requirements that have criteria. */
export async function rulesOf(tx: OrgTx, by: { ids: readonly string[] } | { features: readonly string[] }): Promise<RuleText[]> {
  const ids = 'ids' in by ? by.ids : by.features
  if (ids.length === 0) return []
  return tx.named('specs.product_merge.rules')<RuleText>`
    select r.id, r.document_id as "featureId", r.ref, r.text, (
      select c.path || ':' || c.line_from from requirement_sources s join requirement_source_code c on c.org_id = s.org_id and c.source_id = s.id
      where s.org_id = r.org_id and s.document_id = r.document_id and s.anchor = r.ref and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null and c.state <> 'wrong'
      order by s.activated_at, s.id limit 1) as code
    from feature_rules r where r.org_id = ${tx.orgId} and ${'ids' in by ? tx.fragment`r.id` : tx.fragment`r.document_id`} = any(${uuidArray(ids)}::uuid[]) and r.gone_at is null${'ids' in by ? tx.fragment`` : tx.fragment` and ${HOLDS(tx, tx.fragment`r`)}`}
    order by r.document_id, r.position, r.id`
}

export interface PromiseRow {
  featureId: string
  listId: string
  list: string
  hidden: boolean
  demandId: string
  number: string | null
  text: string
}
/**
 * SCP-2: the clauses of the project's contracts that ask for these features: that name the feature, one above it, or a
 * requirement of a spec that changes it. Those that were refused, or are no demand, do not count (demands/scope.ts).
 */
export async function promisesFor(tx: OrgTx, projectId: string, featureIds: readonly string[]): Promise<PromiseRow[]> {
  if (featureIds.length === 0) return []
  return tx.named('specs.product_merge.promises')<PromiseRow>`
    with recursive up as (
      select f.id as feature, f.id as at from unnest(${uuidArray(featureIds)}::uuid[]) f(id)
      union select u.feature, d.parent_id from up u join spec_documents d on d.org_id = ${tx.orgId} and d.id = u.at where d.parent_id is not null
    )
    select distinct u.feature as "featureId", l.id as "listId", l.name as list, l.is_hidden as hidden, c.id as "demandId", c.number, left(c.body, 500) as text, l.name, c.position
    from demand_list_heads(${projectId}) l
    join demands c on c.org_id = ${tx.orgId} and c.list_id = l.id and c.status = 'listed'
    left join demand_answers a on a.org_id = c.org_id and a.project_id = ${projectId} and a.demand_id = c.id
    join demand_requirements r on r.org_id = c.org_id and r.project_id = ${projectId} and r.demand_id = c.id and r.status = 'accepted' and r.anchor_gone_at is null
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
    join up u on (d.spec_id is null and u.at = d.id)
      or (u.at = u.feature and d.spec_id is not null and exists (select 1 from spec_feature_links k where k.org_id = d.org_id and k.spec_id = d.spec_id and k.document_id = u.feature))
    where l.kind = 'contract' and coalesce(a.state, 'open') not in ('refused', 'not_a_demand')
    order by u.feature, l.name, c.position, c.id`
}
