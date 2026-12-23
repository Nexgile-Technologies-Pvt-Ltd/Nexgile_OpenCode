/**
 * RPL-1: the changes of a parity plan (docs/specs/parity.md): starting one, pairing, deciding, the second person's
 * answer to a drop, and the proof. Every change holds the plan's row, compares the items with both sides first (so
 * nobody decides on words that changed a moment ago: 409 `parity_item_changed`), writes the history, and works the
 * states out again.
 *
 * - Only a person who edits the plan's documents **and** reads the old project's pairs and decides: nobody decides on
 *   words they cannot see (403 `old_side_hidden`).
 * - `kept` and `changed` need a pair that is still there (409 `parity_no_pair`); a feature is not kept while one of
 *   its rules was changed or dropped (409 `parity_rules_differ`); a drop takes the item's pairs apart.
 * - A drop counts once a second person agreed: an owner or admin of the project, or the person named for it, and never
 *   the one who asked. A personal space has nobody else, so the word of its person is enough there.
 * - Audit entries and events hold ids, codes and counts, never a name, a reason or a rule's words.
 */
import type { OrgTx } from '@nexgile/db'
import { PARITY_LIMITS, type CreateParityPlanBody, type DecideParityBody, type PairParityItemBody, type ParityChanged, type ProveParityItemBody, type SecondParityBody, type UpdateParityPlanBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { arrangeFeatures, liveFeatures, type ArrangedFeature } from '../feature-tree.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { itemsJson, itemsOf, isWaiting, mayAnswer, planJson, targetsOf, viewerOf, type EventData, type FullItem, type Viewer } from './reads.ts'
import { isOld, type Judged, type TargetRow } from './reconcile.ts'
import { digestOf, folderOf, insertEvents, insertTargets, readPlans, syncPlan, type PlanRow } from './sync.ts'

export const PARITY_FLAG = 'specs.parity'

const refused = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

// ---- plans ----

async function featuresOf(tx: OrgTx, projectId: string): Promise<ArrangedFeature[]> {
  return arrangeFeatures(await liveFeatures(tx, projectId))
}

/** The folder with this id among the project's features (null: the whole tree); 400 for one that is not there. */
function folderIn(features: readonly ArrangedFeature[], folderId: string | null | undefined, path: string): { id: string | null; title: string | null; inside: ArrangedFeature[] } {
  const id = folderId?.toLowerCase() ?? null
  const inside = folderOf(features, id)
  if (!inside) throw invalid(path, 'is not a feature document of this project')
  return { id, title: id === null ? null : inside[0]!.title, inside }
}

const overlaps = (a: readonly ArrangedFeature[], b: readonly ArrangedFeature[]) => {
  const ids = new Set(a.map((f) => f.id))
  return b.some((f) => ids.has(f.id))
}
const sidesOverlap = () => refused('parity_sides_overlap', 'Both sides are in this project, so they need folders with no feature in common.')

/** Whether the person may read the documents of a live project: 404 for one they have no role on. */
async function readableProject(tx: OrgTx, actor: SpecsChangeActor, projectId: string): Promise<{ id: string; name: string }> {
  const project = await findLiveProject(tx, projectId)
  const mine = project ? await allowedSpecsActions(tx, { userId: actor.userId }, project) : null
  if (!mine?.allowed.includes('document.read')) throw new ApiError('not_found', 'The project was not found.')
  const [row] = await tx.named('specs.parity.old_project')<{ id: string; name: string }>`select id, name from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return row!
}

export async function createPlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: CreateParityPlanBody): Promise<PlanRow> {
  // one plan after another, so that two requests at once keep the limit
  await tx.named('specs.parity.lock_project')`select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
  if ((await readPlans(tx, projectId)).length >= PARITY_LIMITS.plansPerProject) throw limitReached(ctx, 'parity_plans_per_project', PARITY_LIMITS.plansPerProject)
  const old = await readableProject(tx, actor, body.old.projectId.toLowerCase())
  const newFeatures = await featuresOf(tx, projectId)
  const oldFeatures = old.id === projectId ? newFeatures : await featuresOf(tx, old.id)
  const oldFolder = folderIn(oldFeatures, body.old.folderId, 'old.folderId')
  const newFolder = folderIn(newFeatures, body.new?.folderId, 'new.folderId')
  if (old.id === projectId && (oldFolder.id === null || newFolder.id === null || overlaps(oldFolder.inside, newFolder.inside))) throw sidesOverlap()
  const id = Bun.randomUUIDv7()
  const at = new Date(ctx.now())
  await tx.named('specs.parity.plan_insert')`
    insert into parity_plans (id, org_id, project_id, name, new_feature_id, new_feature_title, old_project_id, old_project_name, old_feature_id, old_feature_title, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${body.name}, ${newFolder.id}, ${newFolder.title}, ${old.id}, ${old.name}, ${oldFolder.id}, ${oldFolder.title}, ${actor.userId}, ${at}, ${at})`
  const plan = (await syncPlan(tx, projectId, id, at, { lock: true }))!
  await record(tx, ctx, actor, plan, 'specs.parity_plan.created', { project_id: projectId, old_project_id: old.id, same_project: old.id === projectId })
  return plan
}

async function record<V extends 'specs.parity_plan.created' | 'specs.parity_plan.updated' | 'specs.parity_plan.deleted' | 'specs.parity.paired' | 'specs.parity.decided' | 'specs.parity.answered' | 'specs.parity.proved' | 'specs.parity.exported'>(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  plan: Pick<PlanRow, 'id' | 'projectId'>,
  verb: V,
  data: Parameters<typeof recordSpecsEvent<V>>[2]['data'],
): Promise<void> {
  await recordSpecsEvent(tx, ctx, { projectId: plan.projectId, verb, objectType: 'parity_plan', objectId: plan.id, ...eventActor(actor), data, meta: actor.meta })
}
export { record as recordParity }

/** The plan, locked for a change and with its items up to date, and what the person may do in it. */
async function open(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string): Promise<{ plan: PlanRow; viewer: Viewer; at: Date }> {
  const at = new Date(ctx.now())
  const plan = await syncPlan(tx, projectId, planId, at, { lock: true })
  if (!plan) throw new ApiError('not_found')
  return { plan, viewer: await viewerOf(tx, plan, { userId: actor.userId }, true), at }
}

const hidden = () => new ApiError('forbidden', "You cannot read the documents of the old project, so you cannot decide on them.", { details: { reason: 'old_side_hidden' } })

export async function updatePlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: UpdateParityPlanBody): Promise<PlanRow> {
  const { plan, viewer, at } = await open(tx, ctx, actor, projectId, planId)
  if (plan.version !== body.version) throw new ApiError('version_conflict', undefined, { details: { version: plan.version } })
  const scope = body.oldFolderId !== undefined || body.newFolderId !== undefined
  let next = { oldId: plan.oldFeatureId, oldTitle: plan.oldFeatureTitle, newId: plan.newFeatureId, newTitle: plan.newFeatureTitle }
  if (scope) {
    if (!viewer.old || !plan.oldProjectId) throw hidden()
    const newFeatures = await featuresOf(tx, projectId)
    const oldFeatures = plan.oldProjectId === projectId ? newFeatures : await featuresOf(tx, plan.oldProjectId)
    // a side that is not named stays as it is, also when its folder is gone
    const oldFolder = body.oldFolderId === undefined ? null : folderIn(oldFeatures, body.oldFolderId, 'oldFolderId')
    const newFolder = body.newFolderId === undefined ? null : folderIn(newFeatures, body.newFolderId, 'newFolderId')
    if (oldFolder) next = { ...next, oldId: oldFolder.id, oldTitle: oldFolder.title }
    if (newFolder) next = { ...next, newId: newFolder.id, newTitle: newFolder.title }
    if (plan.oldProjectId === projectId) {
      const inside = (id: string | null, title: string | null) => (title !== null && id === null ? [] : (folderOf(newFeatures, id) ?? []))
      if (next.oldTitle === null || next.newTitle === null || overlaps(inside(next.oldId, next.oldTitle), inside(next.newId, next.newTitle))) throw sidesOverlap()
    }
  }
  await tx.named('specs.parity.plan_update')`
    update parity_plans set name = ${body.name ?? plan.name}, old_feature_id = ${next.oldId}, old_feature_title = ${next.oldTitle}, new_feature_id = ${next.newId}, new_feature_title = ${next.newTitle},
      synced = ${scope ? null : plan.synced}, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${plan.id}`
  const saved = (await syncPlan(tx, projectId, planId, at, { lock: true, scope }))!
  await record(tx, ctx, actor, saved, 'specs.parity_plan.updated', { project_id: projectId, renamed: body.name !== undefined && body.name !== plan.name, sides: scope })
  return saved
}

export async function deletePlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string): Promise<void> {
  const rows = await tx.named('specs.parity.plan_delete')<{ id: string }>`delete from parity_plans where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${planId} returning id`
  if (rows.length === 0) throw new ApiError('not_found')
  await record(tx, ctx, actor, { id: planId, projectId }, 'specs.parity_plan.deleted', { project_id: projectId })
}

// ---- items ----

type Refs = ReadonlyArray<{ id: string; version: number }>

/** The items a person named, as they saw them: 404 for one that is not in the plan, 409 for one that changed since. */
async function wanted(tx: OrgTx, plan: PlanRow, refs: Refs): Promise<FullItem[]> {
  const versions = new Map(refs.map((r) => [r.id.toLowerCase(), r.version]))
  const rows = await itemsOf(tx, plan, [...versions.keys()])
  if (rows.length !== versions.size) throw new ApiError('not_found', 'The plan has no such item.')
  const changed = rows.filter((r) => r.version !== versions.get(r.id)).map((r) => r.id)
  if (changed.length > 0) throw refused('parity_item_changed', 'It changed since you opened it. Look at it again.', { items: changed })
  return rows
}

const mayDecide = (v: Viewer) => {
  if (!v.edit) throw new ApiError('forbidden')
  if (!v.old) throw hidden()
}

async function answer(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, plan: PlanRow, viewer: Viewer, ids: readonly string[]): Promise<ParityChanged> {
  const synced = (await syncPlan(tx, plan.projectId, plan.id, new Date(ctx.now()), { lock: true, force: true }))!
  return { plan: await planJson(tx, synced, viewer), items: await itemsJson(tx, synced, viewer, await itemsOf(tx, synced, ids)) }
}

const cutTitle = (title: string) => (title.length > 300 ? title.slice(0, 300) : title)

/** The live features or rules of the new side with these ids, as rows of an item's pairs. */
async function newOnes(tx: OrgTx, plan: PlanRow, item: FullItem, ids: readonly string[]): Promise<TargetRow[]> {
  if (ids.length === 0) return []
  const inside = folderOf(await featuresOf(tx, plan.projectId), plan.newFeatureTitle !== null && plan.newFeatureId === null ? '' : plan.newFeatureId) ?? []
  const features = new Map(inside.map((f) => [f.id, f]))
  const row = { itemId: item.id, gone: null, goneAt: null }
  if (item.level === 'feature') {
    return ids.map((id) => {
      const f = features.get(id)
      if (!f) throw invalid('body.with', 'names a feature that is not on the new side')
      // its digest is read with the next comparison, which this change makes
      return { ...row, id: Bun.randomUUIDv7(), featureId: id, ruleId: null, name: cutTitle(f.title), ref: null, text: null, digest: null }
    })
  }
  const rules = await tx.named('specs.parity.new_rules')<{ id: string; documentId: string; ref: string | null; text: string }>`
    select id, document_id as "documentId", ref, text from feature_rules where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and gone_at is null`
  return ids.map((id) => {
    const r = rules.find((x) => x.id === id)
    const f = r && features.get(r.documentId)
    if (!r || !f) throw invalid('body.with', 'names a rule that is not on the new side')
    return { ...row, id: Bun.randomUUIDv7(), featureId: f.id, ruleId: r.id, name: cutTitle(f.title), ref: r.ref, text: r.text, digest: digestOf(r.text) }
  })
}

/** Takes pairs away, and those of a feature's rules that point into a feature it is no longer paired with. */
async function unpair(tx: OrgTx, items: ReadonlyArray<{ item: FullItem; gone: readonly TargetRow[] }>): Promise<void> {
  const ids = items.flatMap((x) => x.gone.map((t) => t.id))
  if (ids.length > 0) await tx.named('specs.parity.unpair')`delete from parity_targets where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  for (const { item, gone } of items) {
    const features = gone.map((t) => t.featureId).filter((id): id is string => id !== null)
    if (item.level !== 'feature' || features.length === 0) continue
    await tx.named('specs.parity.unpair_rules')`
      delete from parity_targets t using parity_items i
      where t.org_id = ${tx.orgId} and t.feature_id = any(${uuidArray(features)}::uuid[]) and i.org_id = t.org_id and i.id = t.item_id and i.parent_id = ${item.id} and i.old_name is not null`
  }
}

const bump = async (tx: OrgTx, ids: readonly string[], at: Date) => {
  if (ids.length > 0) await tx.named('specs.parity.bump')`update parity_items set version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
}

const nameOf = (t: Pick<TargetRow, 'name' | 'ref'>) => cutTitle(t.ref ? `${t.name}: ${t.ref}` : t.name)

export async function pairItem(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, itemId: string, body: PairParityItemBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await open(tx, ctx, actor, projectId, planId)
  mayDecide(viewer)
  const [item] = await wanted(tx, plan, [{ id: itemId, version: body.version }])
  if (!isOld(item!)) throw refused('parity_added', 'It is on the new side only. Pair a feature or rule of the old side with it.')
  const now = (await targetsOf(tx, [item!.id])).get(item!.id) ?? []
  const keyOf = (t: TargetRow) => (item!.level === 'feature' ? t.featureId : t.ruleId)
  const ids = body.with.map((id) => id.toLowerCase())
  const gone = now.filter((t) => !ids.includes(keyOf(t) ?? ''))
  const added = await newOnes(tx, plan, item!, ids.filter((id) => !now.some((t) => keyOf(t) === id)))
  if (gone.length > 0 || added.length > 0) {
    await unpair(tx, [{ item: item!, gone }])
    if (added.length > 0) await insertTargets(tx, plan, added, actor.userId, at)
    const data: EventData = { names: [...now.filter((t) => !gone.includes(t)), ...added].map(nameOf) }
    await insertEvents(tx, plan, [{ itemId: item!.id, kind: 'paired', data: { ...data } }], { batch: Bun.randomUUIDv7(), userId: actor.userId, at })
    await bump(tx, [item!.id], at)
    await record(tx, ctx, actor, plan, 'specs.parity.paired', { project_id: projectId, level: item!.level, pairs: ids.length })
  }
  return answer(tx, ctx, actor, plan, viewer, [item!.id])
}

/** What a decision is made on: both sides as they are now. */
const judgedOf = (item: FullItem, digests: { old: string | null; of: ReadonlyMap<string, string | null> }, targets: readonly TargetRow[]): Judged => ({
  old: { digest: digests.old, gone: item.oldGone !== null, ref: item.oldRef, text: item.oldText },
  new: targets.map((t) => ({ id: t.id, digest: digests.of.get(t.id) ?? null, gone: t.gone !== null, name: t.name, ref: t.ref, text: t.text })),
})

/** The person named to agree to a drop: someone else who may read both projects. */
async function secondPerson(tx: OrgTx, plan: PlanRow, actor: SpecsChangeActor, userId: string): Promise<string> {
  const id = userId.toLowerCase()
  if (id === actor.userId) throw invalid('body.secondId', 'must be somebody else')
  const here = await findLiveProject(tx, plan.projectId)
  const mine = here ? await allowedSpecsActions(tx, { userId: id }, here) : null
  if (!mine?.allowed.includes('document.read') || !(await viewerOf(tx, plan, { userId: id }, true)).old) throw invalid('body.secondId', 'must be a person who can read both projects')
  return id
}

async function isPersonal(tx: OrgTx): Promise<boolean> {
  const [org] = await tx.named('specs.parity.personal')<{ personal: boolean }>`select personal from organizations where id = ${tx.orgId}`
  return org?.personal ?? false
}

export async function decideItems(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: DecideParityBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await open(tx, ctx, actor, projectId, planId)
  mayDecide(viewer)
  const items = await wanted(tx, plan, body.items)
  const ids = items.map((i) => i.id)
  const added = items.filter((i) => !isOld(i))
  if (added.length > 0) throw refused('parity_added', 'What is on the new side only needs no decision.', { items: added.map((i) => i.id) })
  const targets = await targetsOf(tx, ids)
  const state = body.decision
  const reason = body.reason ?? null
  if (state === 'open') {
    const decided = items.filter((i) => i.decision !== null)
    await reopen(tx, plan, decided, 'reopened', { reason }, actor, at)
    if (decided.length > 0) await record(tx, ctx, actor, plan, 'specs.parity.decided', { project_id: projectId, decision: 'open', items: decided.length, waiting: 0 })
    return answer(tx, ctx, actor, plan, viewer, ids)
  }
  let agreed = false
  let secondId: string | null = null
  if (state === 'dropped') {
    secondId = body.secondId ? await secondPerson(tx, plan, actor, body.secondId) : null
    agreed = await isPersonal(tx)
    await unpair(tx, items.map((item) => ({ item, gone: targets.get(item.id) ?? [] })))
    targets.clear()
  } else {
    const alone = items.filter((i) => !(targets.get(i.id) ?? []).some((t) => t.gone === null))
    if (alone.length > 0) throw refused('parity_no_pair', 'Pair it with the new side first.', { items: alone.map((i) => i.id) })
    if (state === 'kept') {
      const features = items.filter((i) => i.level === 'feature').map((i) => i.id)
      const otherwise = features.length === 0 ? [] : await tx.named('specs.parity.otherwise')<{ id: string }>`
        select distinct parent_id as id from parity_items where org_id = ${tx.orgId} and parent_id = any(${uuidArray(features)}::uuid[]) and state in ('changed', 'dropped') and decision is not null`
      if (otherwise.length > 0) throw refused('parity_rules_differ', 'One of its rules was changed or dropped, so the feature is not kept as it was.', { items: otherwise.map((o) => o.id) })
    }
  }
  const digests = await digestsOf(tx, ids)
  const batch = Bun.randomUUIDv7()
  const rows = items.map((i) => ({ id: i.id, judged: judgedOf(i, { old: digests.items.get(i.id) ?? null, of: digests.targets }, targets.get(i.id) ?? []) }))
  await tx.named('specs.parity.decide')`
    update parity_items i set decision = ${state}, reason = ${reason}, decided_by = ${actor.userId}, decided_at = ${at}, second_id = ${secondId}, agreed_by = ${agreed ? actor.userId : null}, agreed_at = ${agreed ? at : null},
      judged = w.judged, look_again = '{}', look_again_at = null, state = 'open', version = i.version + 1, updated_at = ${at}
    from jsonb_to_recordset(${rows}::jsonb) as w(id uuid, judged jsonb) where i.org_id = ${tx.orgId} and i.id = w.id`
  const kind = state === 'dropped' && !agreed ? 'drop_asked' : 'decided'
  await insertEvents(tx, plan, rows.map((r) => ({ itemId: r.id, kind, data: { state, reason, secondId, judged: r.judged } satisfies EventData })), { batch, userId: actor.userId, at })
  await record(tx, ctx, actor, plan, 'specs.parity.decided', { project_id: projectId, decision: state, items: items.length, waiting: kind === 'drop_asked' ? items.length : 0 })
  return answer(tx, ctx, actor, plan, viewer, ids)
}

/** The hashes of what the items and their pairs say now. */
async function digestsOf(tx: OrgTx, ids: readonly string[]): Promise<{ items: Map<string, string | null>; targets: Map<string, string | null> }> {
  const items = await tx.named('specs.parity.item_digests')<{ id: string; digest: string | null }>`select id, old_digest as digest from parity_items where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  const targets = await tx.named('specs.parity.target_digests')<{ id: string; digest: string | null }>`select id, digest from parity_targets where org_id = ${tx.orgId} and item_id = any(${uuidArray(ids)}::uuid[])`
  return { items: new Map(items.map((i) => [i.id, i.digest])), targets: new Map(targets.map((t) => [t.id, t.digest])) }
}

async function reopen(tx: OrgTx, plan: PlanRow, items: readonly FullItem[], kind: 'reopened' | 'drop_refused', data: EventData, actor: SpecsChangeActor, at: Date): Promise<void> {
  if (items.length === 0) return
  await tx.named('specs.parity.reopen')`
    update parity_items set decision = null, reason = null, decided_by = null, decided_at = null, second_id = null, agreed_by = null, agreed_at = null, judged = null, look_again = '{}', look_again_at = null,
      state = 'open', version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = any(${uuidArray(items.map((i) => i.id))}::uuid[])`
  // the decision that is taken back stays in the history with its own entry
  await insertEvents(tx, plan, items.map((i) => ({ itemId: i.id, kind, data: { ...data, state: i.decision ?? undefined } })), { batch: Bun.randomUUIDv7(), userId: actor.userId, at })
}

export async function answerDrops(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: SecondParityBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await open(tx, ctx, actor, projectId, planId)
  if (!viewer.old) throw hidden()
  const items = await wanted(tx, plan, body.items)
  const not = items.filter((i) => !isWaiting(i))
  if (not.length > 0) throw refused('parity_not_waiting', 'It does not wait for a second person.', { items: not.map((i) => i.id) })
  if (items.some((i) => i.decidedBy === actor.userId)) throw new ApiError('forbidden', 'Somebody else has to agree to what you asked to drop.', { details: { reason: 'second_person_needed' } })
  if (items.some((i) => !mayAnswer(i, viewer))) throw new ApiError('forbidden', 'An owner or admin of the project agrees to this, or the person named for it.', { details: { reason: 'not_the_second_person' } })
  if (body.agree) {
    await tx.named('specs.parity.agree')`
      update parity_items set agreed_by = ${actor.userId}, agreed_at = ${at}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(items.map((i) => i.id))}::uuid[])`
    await insertEvents(tx, plan, items.map((i) => ({ itemId: i.id, kind: 'drop_agreed', data: { state: 'dropped', reason: body.reason ?? null } satisfies EventData })), { batch: Bun.randomUUIDv7(), userId: actor.userId, at })
  } else {
    await reopen(tx, plan, items, 'drop_refused', { reason: body.reason ?? null }, actor, at)
  }
  await record(tx, ctx, actor, plan, 'specs.parity.answered', { project_id: projectId, agreed: body.agree, items: items.length })
  return answer(tx, ctx, actor, plan, viewer, items.map((i) => i.id))
}

/** Names the test case of an item and the executions in which it passed, one on each system. */
export async function proveItem(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, itemId: string, body: ProveParityItemBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await open(tx, ctx, actor, projectId, planId)
  mayDecide(viewer)
  const [item] = await wanted(tx, plan, [{ id: itemId, version: body.version }])
  if (!isOld(item!)) throw refused('parity_added', 'What is on the new side only has nothing old to compare with.')
  const caseId = body.testCaseId?.toLowerCase() ?? null
  const executions = { old: body.oldExecutionId?.toLowerCase() ?? null, new: body.newExecutionId?.toLowerCase() ?? null }
  if (caseId) {
    const cases = await tx.named('specs.parity.case')<{ id: string }>`select id from test_cases where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${caseId} and deleted_at is null`
    if (cases.length === 0 || !(await mayOnTests(tx, actor.userId, projectId, 'tests.read'))) throw invalid('body.testCaseId', 'is not a test case of this project')
    const runs = new Set<string>()
    for (const side of ['old', 'new'] as const) {
      const id = executions[side]
      if (!id) continue
      const [found] = await tx.named('specs.parity.execution')<{ runId: string; result: string }>`
        select e.run_id as "runId", e.result from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id and r.deleted_at is null where e.org_id = ${tx.orgId} and e.id = ${id} and e.case_id = ${caseId}`
      if (!found) throw invalid(`body.${side}ExecutionId`, 'is not a result of this test case')
      if (found.result !== 'pass') throw refused('parity_not_passed', 'The test did not pass in this run.', { side })
      if (runs.has(found.runId)) throw refused('parity_same_run', 'One run tests one system: name another run for the other system.')
      runs.add(found.runId)
    }
  }
  if (caseId !== item!.caseId || executions.old !== (item!.oldPassed?.executionId ?? null) || executions.new !== (item!.newPassed?.executionId ?? null)) {
    await tx.named('specs.parity.prove')`
      update parity_items set test_case_id = ${caseId}, old_execution_id = ${executions.old}, new_execution_id = ${executions.new}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${item!.id}`
    await insertEvents(tx, plan, [{ itemId: item!.id, kind: 'proof', data: {} }], { batch: Bun.randomUUIDv7(), userId: actor.userId, at })
    await record(tx, ctx, actor, plan, 'specs.parity.proved', { project_id: projectId, old: executions.old !== null, new: executions.new !== null })
  }
  return answer(tx, ctx, actor, plan, viewer, [item!.id])
}
