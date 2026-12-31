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
 *   the one who asked. A personal space has nobody else, so the word of its person is enough there. The person named is
 *   told (`specs.parity.asked`), with the plan and never with what is dropped or why.
 * - Each request's changes are one batch of history entries; the first entry of an item keeps what was there before, so
 *   that a person can take the batch back while nobody changed its items since (`undoBatch`).
 * - What the agent proposed is answered here too (`answerProposals`): accepted, it becomes pairs, and with `decide` the
 *   decisions its comparison suggests. A person who pairs a feature by hand, or drops it, has answered as well.
 * - Audit entries and activity hold ids, codes and counts, never a name, a reason or a rule's words.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PARITY_LIMITS,
  type AnswerParityProposalsBody,
  type CreateParityPlanBody,
  type DecideParityBody,
  type PairParityItemBody,
  type ParityChanged,
  type ParityDecision,
  type ParityLevel,
  type ProveParityItemBody,
  type SecondParityBody,
  type TestSystem,
  type UndoParityBody,
  type UpdateParityPlanBody,
} from '@nexgile/platform-client'
import { numbersThatDiffer } from '@nexgile/spec-model/rule-numbers'
import { ApiError } from '../../http/errors.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { allowedSpecsActions, findLiveProject, refuseReadOnly } from '../authz.ts'
import { arrangeFeatures, liveFeatures, type ArrangedFeature } from '../feature-tree.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { HOLDS } from '../rule-certainty.ts'
import { mergeOfPlan } from '../product-merges/store.ts'
import { readClosing } from './closing/store.ts'
import { deleteProposals, readProposals, setProposals, type ProposalRow } from './proposals.ts'
import { itemsJson, itemsOf, isWaiting, mayAnswer, planJson, targetsOf, viewerOf, type Before, type EventData, type FullItem, type Viewer } from './reads.ts'
import { isOld, type Judged, type TargetRow } from './reconcile.ts'
import { digestOf, folderOf, insertEvents, insertTargets, readPlans, syncPlan, TARGET, type PlanRow } from './sync.ts'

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

async function record<V extends 'specs.transition.changed' | 'specs.parity_runs.changed' | 'specs.parity_plan.created' | 'specs.parity_plan.updated' | 'specs.parity_plan.deleted' | 'specs.parity.paired' | 'specs.parity.decided' | 'specs.parity.answered' | 'specs.parity.proved' | 'specs.parity.exported' | 'specs.parity.proposed' | 'specs.parity.proposals_answered' | 'specs.parity.undone'>(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  plan: Pick<PlanRow, 'id' | 'projectId'>,
  verb: V,
  data: Parameters<typeof recordSpecsEvent<V>>[2]['data'],
  objectName?: string,
): Promise<void> {
  await recordSpecsEvent(tx, ctx, { projectId: plan.projectId, verb, objectType: 'parity_plan', objectId: plan.id, ...eventActor(actor), data, ...(objectName ? { objectName } : {}), meta: actor.meta })
}
export { record as recordParity }

/** The plan, locked for a change and with its items up to date, and what the person may do in it. */
export async function openPlan(tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, actor: Pick<SpecsChangeActor, 'userId'>, projectId: string, planId: string): Promise<{ plan: PlanRow; viewer: Viewer; at: Date }> {
  const at = new Date(ctx.now())
  const plan = await syncPlan(tx, projectId, planId, at, { lock: true })
  if (!plan) throw new ApiError('not_found')
  return { plan, viewer: await viewerOf(tx, plan, { userId: actor.userId }, true), at }
}

const hidden = () => new ApiError('forbidden', "You cannot read the documents of the old project, so you cannot decide on them.", { details: { reason: 'old_side_hidden' } })

export async function updatePlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: UpdateParityPlanBody): Promise<PlanRow> {
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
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
  // RPL-9: the old system's project would be open again, and nobody would read its archive in a year
  const closing = await readClosing(tx, planId)
  if (closing?.closedAt && closing.projectId === projectId) throw refused('closing_closed', 'The old system of this plan is closed. Open it again before you delete the plan.')
  // RPL-8: the features of this side would be gone from the merge with everything that was chosen for them
  if (await mergeOfPlan(tx, planId)) throw refused('parity_in_merge', 'This is the list of a side of two products that become one. Delete that first.')
  const [gone] = await tx.named('specs.parity.plan_delete')<{ name: string }>`delete from parity_plans where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${planId} returning name`
  if (!gone) throw new ApiError('not_found')
  await record(tx, ctx, actor, { id: planId, projectId }, 'specs.parity_plan.deleted', { project_id: projectId }, gone.name)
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

export const mayDecide = (v: Viewer): void => {
  if (!v.edit) throw new ApiError('forbidden')
  if (!v.old) throw hidden()
}

async function answer(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, plan: PlanRow, viewer: Viewer, ids: readonly string[], batchId: string | null): Promise<ParityChanged> {
  const synced = (await syncPlan(tx, plan.projectId, plan.id, new Date(ctx.now()), { lock: true, force: true }))!
  return { plan: await planJson(tx, synced, viewer), items: await itemsJson(tx, synced, viewer, await itemsOf(tx, synced, ids)), batchId }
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

/** Takes pairs away, and those of a feature's rules that point into a feature it is no longer paired with. Answers the rows it took, by item. */
async function unpair(tx: OrgTx, items: ReadonlyArray<{ item: FullItem; gone: readonly TargetRow[] }>): Promise<Map<string, TargetRow[]>> {
  const removed = new Map(items.map(({ item, gone }) => [item.id, [...gone]]))
  const ids = items.flatMap((x) => x.gone.map((t) => t.id))
  if (ids.length > 0) await tx.named('specs.parity.unpair')`delete from parity_targets where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  for (const { item, gone } of items) {
    const features = gone.map((t) => t.featureId).filter((id): id is string => id !== null)
    if (item.level !== 'feature' || features.length === 0) continue
    const rows = await tx.named('specs.parity.unpair_rules')<TargetRow>`
      delete from parity_targets t using parity_items i
      where t.org_id = ${tx.orgId} and t.feature_id = any(${uuidArray(features)}::uuid[]) and i.org_id = t.org_id and i.id = t.item_id and i.parent_id = ${item.id} and i.old_name is not null
      returning ${TARGET(tx)}`
    removed.get(item.id)!.push(...rows)
  }
  return removed
}

/** The decision of an item as it stands, for the history of what replaces it. */
const wasOf = (i: FullItem): Before['was'] =>
  i.decision === null
    ? null
    : {
        decision: i.decision,
        reason: i.reason,
        decidedBy: i.decidedBy,
        decidedAt: i.decidedAt!.toISOString(),
        secondId: i.secondId,
        agreedBy: i.agreedBy,
        agreedAt: i.agreedAt?.toISOString() ?? null,
        judged: i.judged!,
      }

/** A person who pairs or decides by hand has answered what the agent proposed for these features; what it was, by item. */
async function answeredByHand(tx: OrgTx, plan: PlanRow, actor: SpecsChangeActor, at: Date, ids: readonly string[], as: (p: ProposalRow) => 'accepted' | 'rejected'): Promise<Map<string, 'waiting'>> {
  const waiting = [...(await readProposals(tx, plan.id, ids)).values()].filter((p) => p.state === 'waiting')
  await setProposals(tx, waiting.map((p) => ({ itemId: p.itemId, state: as(p) })), actor.userId, at)
  return new Map(waiting.map((p) => [p.itemId, 'waiting']))
}

export const bump = async (tx: OrgTx, ids: readonly string[], at: Date) => {
  if (ids.length > 0) await tx.named('specs.parity.bump')`update parity_items set version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
}

const nameOf = (t: Pick<TargetRow, 'name' | 'ref'>) => cutTitle(t.ref ? `${t.name}: ${t.ref}` : t.name)

export async function pairItem(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, itemId: string, body: PairParityItemBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
  mayDecide(viewer)
  const [item] = await wanted(tx, plan, [{ id: itemId, version: body.version }])
  if (!isOld(item!)) throw refused('parity_added', 'It is on the new side only. Pair a feature or rule of the old side with it.')
  const now = (await targetsOf(tx, [item!.id])).get(item!.id) ?? []
  const keyOf = (t: TargetRow) => (item!.level === 'feature' ? t.featureId : t.ruleId)
  const ids = body.with.map((id) => id.toLowerCase())
  const gone = now.filter((t) => !ids.includes(keyOf(t) ?? ''))
  const added = await newOnes(tx, plan, item!, ids.filter((id) => !now.some((t) => keyOf(t) === id)))
  let batch: string | null = null
  if (gone.length > 0 || added.length > 0) {
    batch = Bun.randomUUIDv7()
    const removed = await unpair(tx, [{ item: item!, gone }])
    if (added.length > 0) await insertTargets(tx, plan, added, actor.userId, at)
    const same = (p: ProposalRow) => p.features.length === ids.length && p.features.every((f) => ids.includes(f.id))
    const proposal = item!.level === 'feature' ? (await answeredByHand(tx, plan, actor, at, [item!.id], (p) => (same(p) ? 'accepted' : 'rejected'))).get(item!.id) : undefined
    const data: EventData = { names: [...now.filter((t) => !gone.includes(t)), ...added].map(nameOf), before: { removed: removed.get(item!.id)!, added: added.map((t) => t.id), ...(proposal ? { proposal } : {}) } }
    await insertEvents(tx, plan, [{ itemId: item!.id, kind: 'paired', data: { ...data } }], { batch, userId: actor.userId, at })
    await bump(tx, [item!.id], at)
    await record(tx, ctx, actor, plan, 'specs.parity.paired', { project_id: projectId, level: item!.level, pairs: ids.length })
  }
  return answer(tx, ctx, actor, plan, viewer, [item!.id], batch)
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

/** A personal space has nobody but its person. */
export async function isPersonal(tx: OrgTx): Promise<boolean> {
  const [org] = await tx.named('specs.parity.personal')<{ personal: boolean }>`select personal from organizations where id = ${tx.orgId}`
  return org?.personal ?? false
}

export async function decideItems(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: DecideParityBody, notifier: SpecsNotifier): Promise<ParityChanged> {
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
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
    const batch = await reopen(tx, plan, decided, 'reopened', { reason }, actor, at)
    if (decided.length > 0) await record(tx, ctx, actor, plan, 'specs.parity.decided', { project_id: projectId, decision: 'open', items: decided.length, waiting: 0 })
    return answer(tx, ctx, actor, plan, viewer, ids, batch)
  }
  let agreed = false
  let secondId: string | null = null
  const before = new Map<string, Before>(items.map((i) => [i.id, {}]))
  if (state === 'dropped') {
    secondId = body.secondId ? await secondPerson(tx, plan, actor, body.secondId) : null
    agreed = await isPersonal(tx)
    for (const [id, rows] of await unpair(tx, items.map((item) => ({ item, gone: targets.get(item.id) ?? [] })))) if (rows.length > 0) before.get(id)!.removed = rows
    // the agent found no partner, and now a person says so too; or it found one that the person does not want
    for (const [id, proposal] of await answeredByHand(tx, plan, actor, at, ids, (p) => (p.features.length === 0 ? 'accepted' : 'rejected'))) before.get(id)!.proposal = proposal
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
  const batch = Bun.randomUUIDv7()
  const kind = state === 'dropped' && !agreed ? 'drop_asked' : 'decided'
  await decideRows(tx, plan, actor, at, batch, items.map((item) => ({ item, state, reason })), { kind, secondId, agreed, before, targets })
  await record(tx, ctx, actor, plan, 'specs.parity.decided', { project_id: projectId, decision: state, items: items.length, waiting: kind === 'drop_asked' ? items.length : 0 })
  if (kind === 'drop_asked' && secondId) await tellSecond(tx, notifier, actor, plan, secondId, items[0]!.level, batch)
  return answer(tx, ctx, actor, plan, viewer, ids, batch)
}

/** Tells the person who is named to agree to a drop, once for each request. */
async function tellSecond(tx: OrgTx, notifier: SpecsNotifier, actor: SpecsChangeActor, plan: PlanRow, secondId: string, level: ParityLevel, batch: string): Promise<void> {
  const [row] = await tx.named('specs.parity.asked')<{ key: string; actorName: string | null }>`
    select p.key, (select u.display_name from users u where u.id = ${actor.userId}::uuid) as "actorName" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${plan.projectId}`
  if (!row) return
  await notifier.notify(tx, {
    type: 'specs.parity.asked',
    orgId: tx.orgId,
    recipients: [secondId],
    payload: { projectId: plan.projectId, projectKey: row.key, planId: plan.id, level, actorName: row.actorName?.slice(0, 200) ?? null },
    actorId: actor.userId,
    dedupeKey: `parity:${plan.id}:asked:${batch}`,
  })
}

interface Choice {
  item: FullItem
  state: ParityDecision
  reason: string | null
}

/** Writes the decisions and their history. Every item stays `open` here: the comparison that follows says where it stands. */
async function decideRows(
  tx: OrgTx,
  plan: PlanRow,
  actor: SpecsChangeActor,
  at: Date,
  batch: string,
  choices: readonly Choice[],
  how: { kind: 'decided' | 'drop_asked'; secondId?: string | null; agreed?: boolean; before: ReadonlyMap<string, Before>; targets: ReadonlyMap<string, TargetRow[]>; fromAgent?: boolean },
): Promise<void> {
  if (choices.length === 0) return
  const digests = await digestsOf(tx, choices.map((c) => c.item.id))
  const rows = choices.map(({ item, state, reason }) => ({ id: item.id, state, reason, judged: judgedOf(item, { old: digests.items.get(item.id) ?? null, of: digests.targets }, how.targets.get(item.id) ?? []) }))
  const secondId = how.secondId ?? null
  await tx.named('specs.parity.decide')`
    update parity_items i set decision = w.state, reason = w.reason, decided_by = ${actor.userId}, decided_at = ${at}, second_id = ${secondId}, agreed_by = ${how.agreed ? actor.userId : null}, agreed_at = ${how.agreed ? at : null},
      judged = w.judged, look_again = '{}', look_again_at = null, state = 'open', version = i.version + 1, updated_at = ${at}
    from jsonb_to_recordset(${rows}::jsonb) as w(id uuid, state text, reason text, judged jsonb) where i.org_id = ${tx.orgId} and i.id = w.id`
  await insertEvents(
    tx,
    plan,
    choices.map(({ item, state, reason }, n) => ({
      itemId: item.id,
      kind: how.kind,
      data: { state, reason, secondId, judged: rows[n]!.judged, ...(how.fromAgent ? { fromAgent: true } : {}), before: { ...how.before.get(item.id), was: wasOf(item) } } satisfies EventData,
    })),
    { batch, userId: actor.userId, at },
  )
}

/** What becomes of a feature of the old side as it was chosen where two products become one (RPL-8). */
export interface SettledFeature {
  itemId: string
  /** Null: it is paired, and stays open. */
  decision: ParityDecision | null
  reason: string | null
  /** The feature of the new side that stands for it; null for a drop. */
  featureId: string | null
  /** The new feature has the old one's text, so what its rules say is kept too. */
  copied: boolean
}

/**
 * RPL-8: pairs and decides the features of a side at once, and the rules of those whose text was copied. A decision that is
 * there already and says the same stays as it is; another one is replaced, and stays in the history.
 */
export async function settleFeatures(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, settled: readonly SettledFeature[]): Promise<void> {
  if (settled.length === 0) return
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
  mayDecide(viewer)
  const by = new Map(settled.map((s) => [s.itemId, s]))
  const features = await itemsOf(tx, plan, [...by.keys()])
  const folder = plan.newFeatureTitle !== null && plan.newFeatureId === null ? '' : plan.newFeatureId
  const inside = new Map((folderOf(await featuresOf(tx, plan.projectId), folder) ?? []).map((f) => [f.id, f]))
  const before = new Map<string, Before>()
  const had = await targetsOf(tx, features.map((i) => i.id))
  const dropped = features.filter((i) => by.get(i.id)!.decision === 'dropped')
  for (const [id, rows] of await unpair(tx, dropped.map((item) => ({ item, gone: had.get(item.id) ?? [] })))) if (rows.length > 0) before.set(id, { removed: rows })
  const pairs = features.flatMap((item): TargetRow[] => {
    const f = inside.get(by.get(item.id)!.featureId ?? '')
    if (!f || (had.get(item.id) ?? []).some((t) => t.featureId === f.id)) return []
    return [{ id: Bun.randomUUIDv7(), itemId: item.id, featureId: f.id, ruleId: null, name: cutTitle(f.title), ref: null, text: null, digest: null, gone: null, goneAt: null }]
  })
  const copies = features.filter((i) => by.get(i.id)!.copied)
  const ruleItems = await copiedRules(tx, plan, copies.map((i) => ({ itemId: i.id, featureId: by.get(i.id)!.featureId! })))
  pairs.push(...ruleItems)
  if (pairs.length > 0) await insertTargets(tx, plan, pairs, actor.userId, at)
  for (const t of pairs) before.set(t.itemId, { ...before.get(t.itemId), added: [...(before.get(t.itemId)?.added ?? []), t.id] })
  // a person said what becomes of it, whatever the agent proposed for this side alone
  const answered = await answeredByHand(tx, plan, actor, at, features.map((i) => i.id), (p) => (p.features.some((f) => f.id === by.get(p.itemId)!.featureId) || (p.features.length === 0 && by.get(p.itemId)!.featureId === null) ? 'accepted' : 'rejected'))
  for (const [id, proposal] of answered) before.set(id, { ...before.get(id), proposal })
  // what a decision is made on is read with the comparison: the new features were not on the new side a moment ago
  await syncPlan(tx, projectId, planId, at, { lock: true, force: true })

  const now = await itemsOf(tx, plan, [...by.keys(), ...ruleItems.map((t) => t.itemId)])
  const targets = await targetsOf(tx, now.map((i) => i.id))
  const agreed = await isPersonal(tx)
  const choices = now.flatMap((item): Choice[] => {
    const s = by.get(item.id)
    const state = s ? s.decision : 'kept'
    if (state === null || (item.decision === state && item.lookAgain.length === 0)) return []
    return [{ item, state, reason: s?.reason ?? null }]
  })
  const batch = Bun.randomUUIDv7()
  const drops = choices.filter((c) => c.state === 'dropped')
  const others = choices.filter((c) => c.state !== 'dropped')
  const beforeOf = new Map(choices.map((c) => [c.item.id, before.get(c.item.id) ?? {}]))
  await decideRows(tx, plan, actor, at, batch, others, { kind: 'decided', before: beforeOf, targets })
  await decideRows(tx, plan, actor, at, batch, drops, { kind: agreed ? 'decided' : 'drop_asked', agreed, before: beforeOf, targets })
  const onlyPaired = now.filter((i) => before.has(i.id) && !beforeOf.has(i.id))
  await insertEvents(tx, plan, onlyPaired.map((i) => ({ itemId: i.id, kind: 'paired', data: { names: (targets.get(i.id) ?? []).map(nameOf), before: before.get(i.id)! } })), { batch, userId: actor.userId, at })
  await bump(tx, onlyPaired.map((i) => i.id), at)
  for (const state of ['kept', 'changed', 'dropped'] as const) {
    const n = choices.filter((c) => c.state === state).length
    if (n > 0) await record(tx, ctx, actor, plan, 'specs.parity.decided', { project_id: projectId, decision: state, items: n, waiting: state === 'dropped' && !agreed ? n : 0 })
  }
  await syncPlan(tx, projectId, planId, at, { lock: true, force: true })
}

/** The rules of old features with the same words in the copy of their feature. */
async function copiedRules(tx: OrgTx, plan: PlanRow, copies: ReadonlyArray<{ itemId: string; featureId: string }>): Promise<TargetRow[]> {
  if (copies.length === 0) return []
  const old = await tx.named('specs.parity.copied_from')<{ id: string; parentId: string; digest: string }>`
    select i.id, i.parent_id as "parentId", i.old_digest as digest from parity_items i
    where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id} and i.parent_id = any(${uuidArray(copies.map((c) => c.itemId))}::uuid[]) and i.level = 'rule' and i.old_name is not null and i.old_gone is null
      and not exists (select 1 from parity_targets t where t.org_id = i.org_id and t.item_id = i.id) order by i.parent_id, i.position, i.id`
  const rules = await tx.named('specs.parity.copied_rules')<{ id: string; documentId: string; title: string; ref: string | null; text: string }>`
    select r.id, r.document_id as "documentId", d.title, r.ref, r.text from feature_rules r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id
    where r.org_id = ${tx.orgId} and r.document_id = any(${uuidArray(copies.map((c) => c.featureId))}::uuid[]) and r.gone_at is null and ${HOLDS(tx, tx.fragment`r`)} order by r.document_id, r.position, r.id`
  const copyOf = new Map(copies.map((c) => [c.itemId, c.featureId]))
  const left = Map.groupBy(rules, (r) => `${r.documentId} ${digestOf(r.text)}`)
  return old.flatMap((i): TargetRow[] => {
    const r = left.get(`${copyOf.get(i.parentId)} ${i.digest}`)?.shift()
    if (!r) return []
    return [{ id: Bun.randomUUIDv7(), itemId: i.id, featureId: r.documentId, ruleId: r.id, name: cutTitle(r.title), ref: r.ref, text: r.text, digest: digestOf(r.text), gone: null, goneAt: null }]
  })
}

/** The hashes of what the items and their pairs say now. */
async function digestsOf(tx: OrgTx, ids: readonly string[]): Promise<{ items: Map<string, string | null>; targets: Map<string, string | null> }> {
  const items = await tx.named('specs.parity.item_digests')<{ id: string; digest: string | null }>`select id, old_digest as digest from parity_items where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  const targets = await tx.named('specs.parity.target_digests')<{ id: string; digest: string | null }>`select id, digest from parity_targets where org_id = ${tx.orgId} and item_id = any(${uuidArray(ids)}::uuid[])`
  return { items: new Map(items.map((i) => [i.id, i.digest])), targets: new Map(targets.map((t) => [t.id, t.digest])) }
}

/** Takes decisions back; answers the batch, or null when there was none. */
async function reopen(tx: OrgTx, plan: PlanRow, items: readonly FullItem[], kind: 'reopened' | 'drop_refused', data: EventData, actor: SpecsChangeActor, at: Date): Promise<string | null> {
  if (items.length === 0) return null
  await tx.named('specs.parity.reopen')`
    update parity_items set decision = null, reason = null, decided_by = null, decided_at = null, second_id = null, agreed_by = null, agreed_at = null, judged = null, look_again = '{}', look_again_at = null,
      state = 'open', version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = any(${uuidArray(items.map((i) => i.id))}::uuid[])`
  const batch = Bun.randomUUIDv7()
  // the decision that is taken back stays in the history with its own entry
  await insertEvents(tx, plan, items.map((i) => ({ itemId: i.id, kind, data: { ...data, state: i.decision ?? undefined, before: { was: wasOf(i) } } })), { batch, userId: actor.userId, at })
  return batch
}

export async function answerDrops(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: SecondParityBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
  if (!viewer.old) throw hidden()
  await refuseReadOnly(tx, projectId)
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
  return answer(tx, ctx, actor, plan, viewer, items.map((i) => i.id), null)
}

/** Names the test case of an item and the executions in which it passed, one on each system. */
export async function proveItem(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, itemId: string, body: ProveParityItemBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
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
      const [found] = await tx.named('specs.parity.execution')<{ runId: string; result: string; system: TestSystem | null }>`
        select e.run_id as "runId", e.result, r.system from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id and r.deleted_at is null where e.org_id = ${tx.orgId} and e.id = ${id} and e.case_id = ${caseId}`
      if (!found) throw invalid(`body.${side}ExecutionId`, 'is not a result of this test case')
      if (found.result !== 'pass') throw refused('parity_not_passed', 'The test did not pass in this run.', { side })
      if (found.system !== null && (found.system === 'new') !== (side === 'new')) throw refused('parity_wrong_system', side === 'new' ? 'This run did not test the new system.' : 'This run tested the new system, not the old one.', { side })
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
  return answer(tx, ctx, actor, plan, viewer, [item!.id], null)
}

// ---- what the agent proposed ----

/** A person's answer to the agent's proposals of these features (docs/specs/parity.md, "What the agent proposes"). */
export async function answerProposals(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AnswerParityProposalsBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
  mayDecide(viewer)
  const items = await wanted(tx, plan, body.items)
  const ids = items.map((i) => i.id)
  const proposals = await readProposals(tx, plan.id, ids)
  const decide = body.decide === true
  const answers = (p: ProposalRow | undefined) => p && (body.answer === 'accept' ? p.features.length > 0 && (p.state === 'waiting' || (decide && p.state === 'accepted')) : body.answer === 'reject' ? p.state === 'waiting' : p.state !== 'accepted')
  const without = items.filter((i) => !answers(proposals.get(i.id)))
  if (without.length > 0) throw refused('parity_no_proposal', 'The agent proposed nothing for it that waits for an answer.', { items: without.map((i) => i.id) })
  const done = (accepted: number, decided: number) => record(tx, ctx, actor, plan, 'specs.parity.proposals_answered', { project_id: projectId, answer: body.answer, items: items.length, accepted, decided })
  if (body.answer !== 'accept') {
    if (body.answer === 'reject') await setProposals(tx, ids.map((itemId) => ({ itemId, state: 'rejected' as const })), actor.userId, at)
    else await deleteProposals(tx, ids)
    await bump(tx, ids, at)
    await done(0, 0)
    return answer(tx, ctx, actor, plan, viewer, ids, null)
  }

  const batch = Bun.randomUUIDv7()
  const accepted = items.filter((i) => proposals.get(i.id)!.state === 'waiting')
  await acceptPairs(tx, plan, actor, at, batch, accepted, proposals)
  const decided = decide ? await decideCompared(tx, plan, actor, at, batch, ids, proposals) : 0
  await done(accepted.length, decided)
  return answer(tx, ctx, actor, plan, viewer, ids, accepted.length > 0 || decided > 0 ? batch : null)
}

/** Pairs the features with those the agent named, and their rules with the ones it compared them with, as far as they are still there. */
async function acceptPairs(tx: OrgTx, plan: PlanRow, actor: SpecsChangeActor, at: Date, batch: string, items: readonly FullItem[], proposals: ReadonlyMap<string, ProposalRow>): Promise<void> {
  if (items.length === 0) return
  const inside = new Map((folderOf(await featuresOf(tx, plan.projectId), plan.newFeatureTitle !== null && plan.newFeatureId === null ? '' : plan.newFeatureId) ?? []).map((f) => [f.id, f]))
  const nowhere = items.filter((i) => !proposals.get(i.id)!.features.some((f) => inside.has(f.id)))
  if (nowhere.length > 0) throw refused('parity_proposal_gone', 'What the agent proposed is no longer on the new side.', { items: nowhere.map((i) => i.id) })
  const compared = items.flatMap((i) => proposals.get(i.id)!.rules)
  const live = compared.length === 0 ? [] : await tx.named('specs.parity.compared_rules')<{ id: string; documentId: string; ref: string | null; text: string }>`
    select id, document_id as "documentId", ref, text from feature_rules where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(compared.flatMap((r) => r.new.map((n) => n.id)))])}::uuid[]) and gone_at is null`
  const rules = new Map(live.filter((r) => inside.has(r.documentId)).map((r) => [r.id, r]))
  const mine = await tx.named('specs.parity.rules_of')<{ id: string }>`
    select id from parity_items where org_id = ${tx.orgId} and plan_id = ${plan.id} and parent_id = any(${uuidArray(items.map((i) => i.id))}::uuid[]) and old_name is not null`
  const there = new Set(mine.map((r) => r.id))
  const targets = await targetsOf(tx, [...items.map((i) => i.id), ...there])
  const row = (itemId: string) => ({ id: Bun.randomUUIDv7(), itemId, gone: null, goneAt: null })
  const added: TargetRow[] = []
  const events: Array<{ itemId: string; kind: string; data: Record<string, unknown> }> = []
  const pair = (itemId: string, fresh: TargetRow[], proposal?: 'waiting') => {
    const had = targets.get(itemId) ?? []
    const next = fresh.slice(0, Math.max(0, PARITY_LIMITS.pairsPerItem - had.length))
    added.push(...next)
    const data: EventData = { names: [...had, ...next].map(nameOf), fromAgent: true, before: { added: next.map((t) => t.id), ...(proposal ? { proposal } : {}) } }
    if (next.length > 0 || proposal) events.push({ itemId, kind: 'paired', data: { ...data } })
  }
  for (const i of items) {
    const p = proposals.get(i.id)!
    const paired = new Set((targets.get(i.id) ?? []).map((t) => t.featureId))
    const fresh = p.features.flatMap(({ id }) => (inside.has(id) && !paired.has(id) ? [{ ...row(i.id), featureId: id, ruleId: null, name: cutTitle(inside.get(id)!.title), ref: null, text: null, digest: null }] : []))
    pair(i.id, fresh, 'waiting')
    for (const c of p.rules) {
      if (!there.has(c.item)) continue
      const had = new Set((targets.get(c.item) ?? []).map((t) => t.ruleId))
      pair(
        c.item,
        c.new.flatMap(({ id }) => {
          const r = rules.get(id)
          return r && !had.has(id) ? [{ ...row(c.item), featureId: r.documentId, ruleId: id, name: cutTitle(inside.get(r.documentId)!.title), ref: r.ref, text: r.text, digest: digestOf(r.text) }] : []
        }),
      )
    }
  }
  if (added.length > 0) await insertTargets(tx, plan, added, actor.userId, at)
  await insertEvents(tx, plan, events, { batch, userId: actor.userId, at })
  await bump(tx, events.map((e) => e.itemId), at)
  await setProposals(tx, items.map((i) => ({ itemId: i.id, state: 'accepted' as const })), actor.userId, at)
}

/**
 * The decisions the agent's comparison suggests, on what nobody decided on: a rule that is the same is kept, one that
 * differs is changed with the agent's sentence as the reason. A rule whose words changed since the comparison, or that a
 * person paired otherwise, is left to them; so is the feature while one of its rules is open, or when it has none.
 */
async function decideCompared(tx: OrgTx, plan: PlanRow, actor: SpecsChangeActor, at: Date, batch: string, ids: readonly string[], proposals: ReadonlyMap<string, ProposalRow>): Promise<number> {
  // with the pairs of `acceptPairs`, whose words are read with this comparison
  const synced = (await syncPlan(tx, plan.projectId, plan.id, at, { lock: true, force: true }))!
  const found = await tx.named('specs.parity.rules_to_decide')<{ id: string }>`
    select id from parity_items where org_id = ${tx.orgId} and plan_id = ${plan.id} and parent_id = any(${uuidArray(ids)}::uuid[]) and old_name is not null order by position`
  const rules = await itemsOf(tx, synced, found.map((r) => r.id))
  const targets = await targetsOf(tx, rules.map((r) => r.id))
  const digests = await digestsOf(tx, rules.map((r) => r.id))
  const compared = new Map([...proposals.values()].flatMap((p) => p.rules.map((r) => [r.item, r] as const)))
  const choices = new Map<string, Choice>()
  for (const item of rules) {
    const c = compared.get(item.id)
    const now = targets.get(item.id) ?? []
    if (!c || item.decision !== null || item.oldGone !== null || digests.items.get(item.id) !== c.digest) continue
    const as = new Map(c.new.map((n) => [n.id, n.digest]))
    if (now.length !== as.size || now.some((t) => t.gone !== null || t.ruleId === null || as.get(t.ruleId) !== digests.targets.get(t.id))) continue
    choices.set(item.id, c.result === 'same' ? { item, state: 'kept', reason: null } : { item, state: 'changed', reason: c.note ?? differenceOf(item, now) })
  }
  const features: Choice[] = []
  for (const item of await itemsOf(tx, synced, ids)) {
    const mine = rules.filter((r) => r.parentId === item.id && r.oldGone === null)
    if (item.decision !== null || mine.length === 0) continue
    const states = mine.map((r) => ({ rule: r, state: choices.get(r.id)?.state ?? (r.state === 'open' ? null : r.state), reason: choices.get(r.id)?.reason ?? r.reason }))
    if (states.some((x) => x.state === null)) continue
    const otherwise = states.filter((x) => x.state !== 'kept')
    const lines = otherwise.map((x) => `${x.rule.oldRef ? `${x.rule.oldRef}: ` : ''}${x.reason ?? ''}`.trim()).filter((l) => l !== '')
    features.push(otherwise.length === 0 ? { item, state: 'kept', reason: null } : { item, state: 'changed', reason: cutReason(lines.join('\n') || '–') })
  }
  await decideRows(tx, synced, actor, at, batch, [...choices.values()], { kind: 'decided', before: new Map(), targets, fromAgent: true })
  if (features.length > 0) await decideRows(tx, synced, actor, at, batch, features, { kind: 'decided', before: new Map(), targets: await targetsOf(tx, features.map((f) => f.item.id)), fromAgent: true })
  return choices.size + features.length
}

const cutReason = (text: string) => ([...text].length > PARITY_LIMITS.reasonChars ? `${[...text].slice(0, PARITY_LIMITS.reasonChars - 1).join('')}…` : text)
/** Without a sentence of the agent: the numbers that differ, in no language. */
function differenceOf(item: FullItem, now: readonly TargetRow[]): string {
  const n = numbersThatDiffer(item.oldText ?? '', now.map((t) => t.text ?? ''))
  return n ? cutReason(`${n.old.join(', ') || '–'} → ${n.new.join(', ') || '–'}`) : '–'
}

// ---- taking it back ----

/** What a person did that `undoBatch` takes back. */
const UNDOABLE = ['paired', 'decided', 'drop_asked', 'reopened'] as const

/** Takes back what one request changed: its pairs, its decisions and its answers to the agent, while nobody changed these items since. */
export async function undoBatch(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: UndoParityBody): Promise<ParityChanged> {
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
  mayDecide(viewer)
  const batchId = body.batchId.toLowerCase()
  const events = await tx.named('specs.parity.batch')<{ id: string; itemId: string; kind: string; data: EventData; undone: boolean }>`
    select e.id, e.item_id as "itemId", e.kind, e.data,
      exists (select 1 from parity_events u where u.org_id = e.org_id and u.item_id = e.item_id and u.kind = 'undone' and u.data ->> 'batch' = ${batchId}) as undone
    from parity_events e where e.org_id = ${tx.orgId} and e.plan_id = ${plan.id} and e.batch_id = ${batchId} order by e.id`
  if (events.length === 0) throw new ApiError('not_found')
  if (events.some((e) => e.undone || !(UNDOABLE as readonly string[]).includes(e.kind) || !e.data.before)) throw refused('parity_no_undo', 'This cannot be undone.')
  const last = events.at(-1)!.id
  const ids = [...new Set(events.map((e) => e.itemId))]
  const newer = await tx.named('specs.parity.changed_since')<{ id: string }>`
    select distinct e.item_id as id from parity_events e
    where e.org_id = ${tx.orgId} and e.item_id = any(${uuidArray(ids)}::uuid[]) and e.id > ${last} and e.batch_id <> ${batchId} and e.kind not in ('look_again', 'holds_again', 'proof', 'undone')
      and not exists (select 1 from parity_events u where u.org_id = e.org_id and u.item_id = e.item_id and u.kind = 'undone' and u.data ->> 'batch' = e.batch_id::text)`
  if (newer.length > 0) throw refused('parity_changed_since', 'Somebody changed it since, so it cannot be undone.', { items: newer.map((r) => r.id) })

  const added = events.flatMap((e) => e.data.before!.added ?? [])
  if (added.length > 0) await tx.named('specs.parity.undo_added')`delete from parity_targets where org_id = ${tx.orgId} and plan_id = ${plan.id} and id = any(${uuidArray(added)}::uuid[])`
  await restoreTargets(tx, plan, events.flatMap((e) => e.data.before!.removed ?? []), at)
  const was = events.filter((e) => e.data.before!.was !== undefined).map((e) => ({ id: e.itemId, ...e.data.before!.was }))
  if (was.length > 0) {
    await tx.named('specs.parity.undo_decisions')`
      update parity_items i set decision = w.decision, reason = w.reason, decided_at = w."decidedAt", agreed_at = w."agreedAt", judged = w.judged,
        decided_by = (select u.id from users u where u.id = w."decidedBy"), second_id = (select u.id from users u where u.id = w."secondId"), agreed_by = (select u.id from users u where u.id = w."agreedBy"),
        look_again = '{}', look_again_at = null, state = 'open'
      from jsonb_to_recordset(${was}::jsonb) as w(id uuid, decision text, reason text, "decidedBy" uuid, "decidedAt" timestamptz, "secondId" uuid, "agreedBy" uuid, "agreedAt" timestamptz, judged jsonb)
      where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id} and i.id = w.id`
  }
  await setProposals(tx, events.flatMap((e) => (e.data.before!.proposal ? [{ itemId: e.itemId, state: e.data.before!.proposal }] : [])), actor.userId, at)
  await bump(tx, ids, at)
  await insertEvents(tx, plan, ids.map((itemId) => ({ itemId, kind: 'undone', data: { batch: batchId } })), { batch: Bun.randomUUIDv7(), userId: actor.userId, at })
  await record(tx, ctx, actor, plan, 'specs.parity.undone', { project_id: projectId, items: ids.length })
  const rows = await itemsOf(tx, plan, ids)
  const features = rows.filter((r) => r.level === 'feature')
  return answer(tx, ctx, actor, plan, viewer, (features.length > 0 ? features : rows).slice(0, PARITY_LIMITS.itemsPerDecision).map((r) => r.id), null)
}

/** Pairs that were taken apart, as they were. What they point to may be purged since: the pair is then one that is gone. */
async function restoreTargets(tx: OrgTx, plan: PlanRow, rows: readonly TargetRow[], at: Date): Promise<void> {
  if (rows.length === 0) return
  const documents = await tx.named('specs.parity.undo_features')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(rows.flatMap((r) => (r.featureId ? [r.featureId] : [])))}::uuid[])`
  const rules = await tx.named('specs.parity.undo_rules')<{ id: string }>`
    select id from feature_rules where org_id = ${tx.orgId} and id = any(${uuidArray(rows.flatMap((r) => (r.ruleId ? [r.ruleId] : [])))}::uuid[])`
  const there = new Set([...documents, ...rules].map((r) => r.id))
  const live = (id: string | null) => (id !== null && there.has(id) ? id : null)
  await insertTargets(tx, plan, rows.map((r) => ({ ...r, featureId: live(r.featureId), ruleId: live(r.ruleId) })), null, at)
}
