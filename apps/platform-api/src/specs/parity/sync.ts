/**
 * RPL-1: the rows of a parity plan, and bringing them up to date with the feature documents of both sides
 * (`reconcile.ts` says how). `syncPlan` runs before every answer and every change: when no feature document of a side
 * was edited, moved, deleted or added since the last time (`parity_plans.synced`), it reads one row and stops.
 *
 * Under the plan's row lock, so that two readers do not write the same items. It reads the rules of a document again
 * first when they are behind its text (`syncFeatureRules`), in the order of the documents' ids.
 */
import type { OrgTx } from '@nexgile/db'
import { PARITY_LIMITS } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { findLiveProject } from '../authz.ts'
import { BEHIND, syncFeatureRules } from '../feature-rules.ts'
import { HOLDS } from '../rule-certainty.ts'
import { arrangeFeatures, liveFeatures, type ArrangedFeature } from '../feature-tree.ts'
import { uuidArray } from '../work-items/rules.ts'
import { reconcile, type ItemRow, type Reconciled, type SideFeature, type SideNow, type SideRule, type TargetRow } from './reconcile.ts'

export interface PlanRow {
  id: string
  projectId: string
  name: string
  newFeatureId: string | null
  newFeatureTitle: string | null
  oldProjectId: string | null
  oldProjectName: string
  oldFeatureId: string | null
  oldFeatureTitle: string | null
  version: number
  synced: string | null
  syncedAt: Date | null
  createdBy: string | null
  createdAt: Date
}

const PLAN = (tx: OrgTx) => tx.fragment`
  p.id, p.project_id as "projectId", p.name, p.new_feature_id as "newFeatureId", p.new_feature_title as "newFeatureTitle", p.old_project_id as "oldProjectId",
  p.old_project_name as "oldProjectName", p.old_feature_id as "oldFeatureId", p.old_feature_title as "oldFeatureTitle", p.version, p.synced, p.synced_at as "syncedAt",
  p.created_by as "createdBy", p.created_at as "createdAt"`

export async function readPlan(tx: OrgTx, projectId: string, planId: string, opts: { lock?: boolean } = {}): Promise<PlanRow | null> {
  const rows = await tx.named('specs.parity.plan')<PlanRow>`
    select ${PLAN(tx)} from parity_plans p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.id = ${planId} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return rows[0] ?? null
}

export async function readPlans(tx: OrgTx, projectId: string): Promise<PlanRow[]> {
  return tx.named('specs.parity.plans')<PlanRow>`
    select ${PLAN(tx)} from parity_plans p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} order by p.created_at, p.id limit ${PARITY_LIMITS.plansPerProject}`
}

const ITEM = (tx: OrgTx) => tx.fragment`
  i.id, i.level, i.parent_id as "parentId", i.position, i.depth, i.old_feature_id as "oldFeatureId", i.old_rule_id as "oldRuleId", i.old_name as "oldName", i.old_ref as "oldRef",
  i.old_text as "oldText", i.old_digest as "oldDigest", i.old_gone as "oldGone", i.old_gone_at as "oldGoneAt", i.late, i.state, i.decision, i.agreed_at is not null as agreed, i.judged,
  i.look_again as "lookAgain", i.look_again_at as "lookAgainAt", i.version,
  exists (select 1 from parity_events e where e.org_id = i.org_id and e.item_id = i.id) as touched`

export const TARGET = (tx: OrgTx) => tx.fragment`
  t.id, t.item_id as "itemId", t.feature_id as "featureId", t.rule_id as "ruleId", t.name, t.ref, t.text, t.digest, t.gone, t.gone_at as "goneAt"`

/** Which side a plan's folder is: `gone` when its document was deleted (its title is still known). */
export interface PlanSides {
  old: { state: 'live' | 'project_gone' | 'folder_gone'; features: ArrangedFeature[]; elsewhere: Set<string> }
  new: { state: 'live' | 'project_gone' | 'folder_gone'; features: ArrangedFeature[]; elsewhere: Set<string> }
}

/** The folder and everything below it, in tree order and with levels that begin at 1; null: the project has no such feature. */
export function folderOf(arranged: readonly ArrangedFeature[], folderId: string | null): ArrangedFeature[] | null {
  if (folderId === null) return [...arranged]
  const from = arranged.findIndex((f) => f.id === folderId)
  if (from < 0) return null
  const top = arranged[from]!.level
  let to = from + 1
  while (to < arranged.length && arranged[to]!.level > top) to++
  return arranged.slice(from, to).map((f) => ({ ...f, level: f.level - top + 1 }))
}

interface SideKey {
  projectId: string | null
  featureId: string | null
  featureTitle: string | null
}
const oldKey = (p: PlanRow): SideKey => ({ projectId: p.oldProjectId, featureId: p.oldFeatureId, featureTitle: p.oldFeatureTitle })
const newKey = (p: PlanRow): SideKey => ({ projectId: p.projectId, featureId: p.newFeatureId, featureTitle: p.newFeatureTitle })

async function sideTree(tx: OrgTx, side: SideKey): Promise<PlanSides['old']> {
  if (!side.projectId || !(await findLiveProject(tx, side.projectId))) return { state: 'project_gone', features: [], elsewhere: new Set() }
  const arranged = arrangeFeatures(await liveFeatures(tx, side.projectId))
  // a folder whose document was purged has a title and no id: never the whole tree
  const inside = side.featureTitle !== null && side.featureId === null ? null : folderOf(arranged, side.featureId)
  const ids = new Set((inside ?? []).map((f) => f.id))
  return { state: inside === null ? 'folder_gone' : 'live', features: inside ?? [], elsewhere: new Set(arranged.filter((f) => !ids.has(f.id)).map((f) => f.id)) }
}

/** What the feature documents of a plan's two projects look like now: another value after any edit, move, delete or new one. */
async function fingerprint(tx: OrgTx, plan: PlanRow): Promise<string> {
  const projects = [plan.projectId, ...(plan.oldProjectId ? [plan.oldProjectId] : [])]
  const rows = await tx.named('specs.parity.fingerprint')<{ id: string; live: boolean; print: string | null }>`
    select p.id, p.archived_at is null as live,
           (select md5(string_agg(concat_ws(':', d.id, d.revision, d.parent_id, coalesce(d.position, '-'), d.title), '|' order by d.id))
            from spec_documents d where d.org_id = p.org_id and d.project_id = p.id and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null) as print
    from spec_projects p where p.org_id = ${tx.orgId} and p.id = any(${uuidArray(projects)}::uuid[])`
  const print = (id: string | null) => {
    const row = rows.find((r) => r.id === id)
    return !row || !row.live ? 'gone' : (row.print ?? 'empty')
  }
  return [print(plan.oldProjectId), print(plan.projectId), plan.oldFeatureId ?? (plan.oldFeatureTitle === null ? 'all' : 'gone'), plan.newFeatureId ?? (plan.newFeatureTitle === null ? 'all' : 'gone')].join(' ')
}

export const digestOf = (text: string): string => new Bun.CryptoHasher('sha256').update(ruleKey(text)).digest('hex').slice(0, 32)

/** The rules of `trees`, read again where a document is newer than they are, and a hash of what each feature says. */
async function sidesNow(tx: OrgTx, trees: PlanSides, at: Date): Promise<{ old: SideNow | null; new: SideNow | null }> {
  const ids = [...new Set([...trees.old.features, ...trees.new.features].map((f) => f.id))]
  const rules = new Map<string, SideRule[]>()
  const texts = new Map<string, string>()
  if (ids.length > 0) {
    const behind = await tx.named('specs.parity.behind')<{ id: string }>`
      select id from spec_documents d where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and ${BEHIND(tx)} order by id`
    for (const { id } of behind) await syncFeatureRules(tx, id, at)
    const rows = await tx.named('specs.parity.rules')<{ id: string; documentId: string; ref: string | null; text: string }>`
      select id, document_id as "documentId", ref, text from feature_rules
      where org_id = ${tx.orgId} and document_id = any(${uuidArray(ids)}::uuid[]) and gone_at is null and ${HOLDS(tx, tx.fragment`feature_rules`)} order by document_id, position, id`
    for (const r of rows) {
      const list = rules.get(r.documentId)
      const rule = { id: r.id, ref: r.ref, text: r.text, digest: digestOf(r.text) }
      if (list) list.push(rule)
      else rules.set(r.documentId, [rule])
    }
    const without = ids.filter((id) => !rules.has(id))
    if (without.length > 0) {
      const hashes = await tx.named('specs.parity.texts')<{ id: string; hash: string }>`
        select id, md5(regexp_replace(lower(markdown), '\\s+', ' ', 'g')) as hash from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(without)}::uuid[])`
      for (const h of hashes) texts.set(h.id, h.hash)
    }
  }
  const feature = (f: ArrangedFeature): SideFeature => {
    const mine = rules.get(f.id) ?? []
    // the order of the rules is not what they say
    const digest = mine.length > 0 ? digestOf(mine.map((r) => r.digest).sort().join(' ')) : (texts.get(f.id) ?? '')
    return { id: f.id, title: f.title, depth: f.level, digest, rules: mine }
  }
  const side = (s: PlanSides['old']): SideNow | null => (s.state === 'project_gone' ? null : { features: s.features.map(feature), elsewhere: s.elsewhere })
  return { old: side(trees.old), new: side(trees.new) }
}

const iso = (d: Date | null) => d?.toISOString() ?? null

async function write(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, r: Reconciled, at: Date): Promise<void> {
  if (r.deleteTargets.length > 0) await tx.named('specs.parity.targets_delete')`delete from parity_targets where org_id = ${tx.orgId} and id = any(${uuidArray(r.deleteTargets)}::uuid[])`
  if (r.deleteItems.length > 0) await tx.named('specs.parity.items_delete')`delete from parity_items where org_id = ${tx.orgId} and id = any(${uuidArray(r.deleteItems)}::uuid[])`
  const itemRow = (i: ItemRow) => ({
    id: i.id,
    level: i.level,
    parent_id: i.parentId,
    position: i.position,
    depth: i.depth,
    old_feature_id: i.oldFeatureId,
    old_rule_id: i.oldRuleId,
    old_name: i.oldName,
    old_ref: i.oldRef,
    old_text: i.oldText,
    old_digest: i.oldDigest,
    old_gone: i.oldGone,
    old_gone_at: iso(i.oldGoneAt),
    late: i.late,
    state: i.state,
    look_again: i.lookAgain,
    look_again_at: iso(i.lookAgainAt),
    version: i.version,
  })
  // features first: a rule names its feature's item
  for (const level of ['feature', 'rule'] as const) {
    const rows = r.insertItems.filter((i) => i.level === level).map(itemRow)
    if (rows.length === 0) continue
    await tx.named('specs.parity.items_insert')`
      insert into parity_items (id, org_id, project_id, plan_id, level, parent_id, position, depth, old_feature_id, old_rule_id, old_name, old_ref, old_text, old_digest, late, state, created_at, updated_at)
      select w.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, w.level, w.parent_id, w.position, w.depth, w.old_feature_id, w.old_rule_id, w.old_name, w.old_ref, w.old_text, w.old_digest, w.late, w.state, ${at}, ${at}
      from jsonb_to_recordset(${rows}::jsonb) as w(id uuid, level text, parent_id uuid, position integer, depth smallint, old_feature_id uuid, old_rule_id uuid, old_name text, old_ref text, old_text text, old_digest text, late boolean, state text)`
  }
  if (r.updateItems.length > 0) {
    await tx.named('specs.parity.items_update')`
      update parity_items i set parent_id = w.parent_id, position = w.position, depth = w.depth, old_name = w.old_name, old_ref = w.old_ref, old_text = w.old_text, old_digest = w.old_digest,
        old_gone = w.old_gone, old_gone_at = w.old_gone_at, state = w.state, look_again = array(select jsonb_array_elements_text(w.look_again)), look_again_at = w.look_again_at, version = w.version, updated_at = ${at}
      from jsonb_to_recordset(${r.updateItems.map(itemRow)}::jsonb) as w(id uuid, parent_id uuid, position integer, depth smallint, old_name text, old_ref text, old_text text, old_digest text, old_gone text, old_gone_at timestamptz,
        state text, look_again jsonb, look_again_at timestamptz, version integer)
      where i.org_id = ${tx.orgId} and i.id = w.id`
  }
  const targetRow = (t: TargetRow) => ({ id: t.id, item_id: t.itemId, feature_id: t.featureId, rule_id: t.ruleId, name: t.name, ref: t.ref, text: t.text, digest: t.digest, gone: t.gone, gone_at: iso(t.goneAt) })
  if (r.insertTargets.length > 0) await insertTargets(tx, plan, r.insertTargets, null, at)
  if (r.updateTargets.length > 0) {
    await tx.named('specs.parity.targets_update')`
      update parity_targets t set feature_id = w.feature_id, name = w.name, ref = w.ref, text = w.text, digest = w.digest, gone = w.gone, gone_at = w.gone_at
      from jsonb_to_recordset(${r.updateTargets.map(targetRow)}::jsonb) as w(id uuid, feature_id uuid, name text, ref text, text text, digest text, gone text, gone_at timestamptz)
      where t.org_id = ${tx.orgId} and t.id = w.id`
  }
  if (r.events.length > 0) {
    const batch = Bun.randomUUIDv7()
    await insertEvents(tx, plan, r.events.map((e) => ({ itemId: e.itemId, kind: e.kind, data: { why: e.why } })), { batch, userId: null, at })
  }
}

export async function insertTargets(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, rows: readonly TargetRow[], userId: string | null, at: Date): Promise<void> {
  const values = rows.map((t) => ({ id: t.id, item_id: t.itemId, feature_id: t.featureId, rule_id: t.ruleId, name: t.name, ref: t.ref, text: t.text, digest: t.digest }))
  await tx.named('specs.parity.targets_insert')`
    insert into parity_targets (id, org_id, project_id, plan_id, item_id, feature_id, rule_id, name, ref, text, digest, created_by, created_at)
    select w.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, w.item_id, w.feature_id, w.rule_id, w.name, w.ref, w.text, w.digest, ${userId}, ${at}
    from jsonb_to_recordset(${values}::jsonb) as w(id uuid, item_id uuid, feature_id uuid, rule_id uuid, name text, ref text, text text, digest text)`
}

export async function insertEvents(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, events: ReadonlyArray<{ itemId: string; kind: string; data: Record<string, unknown> }>, by: { batch: string; userId: string | null; at: Date }): Promise<void> {
  if (events.length === 0) return
  const values = events.map((e) => ({ id: Bun.randomUUIDv7(), item_id: e.itemId, kind: e.kind, data: e.data }))
  await tx.named('specs.parity.events_insert')`
    insert into parity_events (id, org_id, project_id, plan_id, item_id, batch_id, kind, actor_user_id, data, at)
    select w.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, w.item_id, ${by.batch}, w.kind, ${by.userId}, w.data, ${by.at}
    from jsonb_to_recordset(${values}::jsonb) as w(id uuid, item_id uuid, kind text, data jsonb)`
}

/**
 * The plan with its items up to date, or null when there is none. With `lock`, the plan's row is held for the change
 * that follows; with `force`, the items are compared also when no document changed (after a decision or another pair);
 * with `scope`, a side has another folder than before, so what comes up now is not a late addition.
 */
export async function syncPlan(tx: OrgTx, projectId: string, planId: string, at: Date, opts: { lock?: boolean; force?: boolean; scope?: boolean } = {}): Promise<PlanRow | null> {
  let plan = await readPlan(tx, projectId, planId, { lock: opts.lock })
  if (!plan) return null
  let print = await fingerprint(tx, plan)
  if (!opts.force && plan.synced === print) return plan
  if (!opts.lock) {
    plan = await readPlan(tx, projectId, planId, { lock: true })
    if (!plan) return null
    print = await fingerprint(tx, plan)
    if (plan.synced === print) return plan
  }
  const trees: PlanSides = { old: await sideTree(tx, oldKey(plan)), new: await sideTree(tx, newKey(plan)) }
  const sides = await sidesNow(tx, trees, at)
  const items = await tx.named('specs.parity.items_all')<ItemRow>`select ${ITEM(tx)} from parity_items i where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id}`
  const targets = await tx.named('specs.parity.targets_all')<TargetRow>`select ${TARGET(tx)} from parity_targets t where t.org_id = ${tx.orgId} and t.plan_id = ${plan.id} order by t.created_at, t.id`
  await write(tx, plan, reconcile({ items, targets, ...sides, later: plan.syncedAt !== null && !opts.scope, at, newId: () => Bun.randomUUIDv7() }), at)
  // the last names of the folders and of the old project
  const titleOf = (side: PlanSides['old'], folderId: string | null, was: string | null) => (folderId === null ? was : (side.features.find((f) => f.id === folderId)?.title ?? was))
  const oldTitle = titleOf(trees.old, plan.oldFeatureId, plan.oldFeatureTitle)
  const newTitle = titleOf(trees.new, plan.newFeatureId, plan.newFeatureTitle)
  const [kept] = await tx.named('specs.parity.synced')<{ oldProjectName: string }>`
    update parity_plans p set synced = ${print}, synced_at = ${at}, old_feature_title = ${oldTitle}, new_feature_title = ${newTitle},
      old_project_name = coalesce((select o.name from spec_projects o where o.org_id = p.org_id and o.id = p.old_project_id), p.old_project_name)
    where p.org_id = ${tx.orgId} and p.id = ${plan.id} returning p.old_project_name as "oldProjectName"`
  return { ...plan, synced: print, syncedAt: at, oldFeatureTitle: oldTitle, newFeatureTitle: newTitle, oldProjectName: kept!.oldProjectName }
}

/** Where a side of the plan stands: its project may be archived, its folder deleted. */
export async function sideState(tx: OrgTx, plan: PlanRow, side: 'old' | 'new'): Promise<PlanSides['old']['state']> {
  const key = side === 'old' ? oldKey(plan) : newKey(plan)
  if (!key.projectId || !(await findLiveProject(tx, key.projectId))) return 'project_gone'
  if (key.featureTitle === null) return 'live'
  if (key.featureId === null) return 'folder_gone'
  const rows = await tx.named('specs.parity.folder')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${key.projectId} and id = ${key.featureId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null`
  return rows.length > 0 ? 'live' : 'folder_gone'
}
