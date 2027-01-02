/**
 * DOC-2.1: the feature tree. A feature document (DOC-1) sits under another feature of its project
 * (`spec_documents.parent_id`, migration 0125) at an order key among its siblings (`position`, the fractional keys of
 * `@nexgile/spec-model/order-key` that work items use). The Features page and the editor's navigator show it
 * (DOC-2.2).
 *
 * - The tree (`featureTree`, `GET …/spec-projects/:projectId/features/tree`): every live feature of the project, depth
 *   first and siblings by position (a feature without one last, by title), each with its level, the person's unread
 *   comment threads on it, and the live specs linked to it, open ones first. A feature whose stored parent is not live
 *   (only a fault leaves one) is shown at the top.
 * - A move (`moveFeature`, `PATCH …/documents/:documentId/position`) names the new parent (null: the top) and the
 *   sibling to go before or after (neither: last). Under the project's row lock, so two moves at once cannot make a
 *   cycle between them: 404 for a parent that is not a live feature of the project; 409 `tree_invalid` with
 *   `details.reason` `cycle` (under itself or one of its own sub-features), `too_deep` (the feature and its
 *   sub-features would pass {@link FEATURE_TREE_MAX_DEPTH} levels) or `not_sibling` (`before`/`after` is not one of
 *   the parent's other features). The new key lies between its neighbours' (`keyBetween`); when they have none, are
 *   out of order or the key grows past {@link SPREAD_AFTER_CHARS} characters, the siblings' keys are spread again
 *   (`spreadKeys`). A move to where the feature already is changes nothing. It changes neither the text nor
 *   `updated_at` (the Recently edited view is about edits), and records `specs.project_document.moved` (ids, the level
 *   and whether keys were spread), which the project's event stream passes to every open page.
 * - A new feature goes last at the top (`lastPlace`); a deleted feature's sub-features move up to where it was, under
 *   its parent and in their order (`liftChildren`, project-docs.ts), so no live feature is left under a deleted one.
 * - Unread threads: open comment threads of the document where someone else wrote a comment (not deleted) since the
 *   person last opened the thread (`spec_comment_reads`), as the comments panel counts them; a spec's are those of its
 *   documents.
 */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_TREE_MAX_DEPTH, FEATURE_TREE_SPECS_MAX, type FeaturePlace, type FeatureTreeInvalidReason, type FeatureTreeNode, type FeatureTreeSpec, type MoveFeatureBody } from '@nexgile/platform-client'
import { specFinished, type FinishItemStatus } from '@nexgile/spec-model/features'
import { isOrderKey, keyBetween, keysBetween, SPREAD_AFTER_CHARS, spreadKeys } from '@nexgile/spec-model/order-key'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { pendingSuggestions } from './pending-suggestions.ts'
import { retiringFeatures } from './retirement/store.ts'
import { getProject, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'
import { uuidArray } from './work-items/rules.ts'
import { ofToday } from './past-work/today.ts'
import { compareNames } from '../text-search/name-order.ts'

export { keysBetween, SPREAD_AFTER_CHARS }

export interface TreeFeatureRow {
  id: string
  name: string
  title: string
  parentId: string | null
  position: string | null
  updatedAt: Date
}

export interface ArrangedFeature extends TreeFeatureRow {
  /** The parent as the tree shows it: null when the stored one is not a live feature. */
  treeParentId: string | null
  level: number
}

/**
 * GRN-5.1: `rows` with the feature documents among them (kind `feature`) in the feature tree's order (`arrangeFeatures`,
 * as the Features page shows them: depth first, siblings by position), each with the parent the tree shows
 * (`treeParentId`: null at the top, also for a stored parent that is not among the rows). The features take the place
 * of the first of them; the other rows keep their order. The Ask the agent prompt lists a project's documents so
 * (agent-chat/turns.ts `promptDocuments`). Pure.
 */
export function inTreeOrder<T extends TreeFeatureRow & { kind: string }>(rows: readonly T[]): Array<T & { treeParentId: string | null }> {
  const first = rows.findIndex((r) => r.kind === 'feature')
  const others = rows.filter((r) => r.kind !== 'feature').map((r) => ({ ...r, treeParentId: null }))
  if (first < 0) return others
  const features = new Map(rows.filter((r) => r.kind === 'feature').map((f) => [f.id, f]))
  const arranged = arrangeFeatures([...features.values()]).map((a) => ({ ...features.get(a.id)!, treeParentId: a.treeParentId }))
  // the rows before the first feature are none of them
  return [...others.slice(0, first), ...arranged, ...others.slice(first)]
}

/** Siblings in their order: by key (none last), then title, name and id. */
export function compareSiblings(a: Pick<TreeFeatureRow, 'position' | 'title' | 'name' | 'id'>, b: Pick<TreeFeatureRow, 'position' | 'title' | 'name' | 'id'>): number {
  if (a.position !== b.position) {
    if (a.position === null) return 1
    if (b.position === null) return -1
    return a.position < b.position ? -1 : 1
  }
  const byTitle = compareNames(a.title, b.title)
  if (byTitle !== 0) return byTitle
  if (a.name !== b.name) return a.name < b.name ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * The live features in tree order (depth first, siblings by `compareSiblings`) with their level. Pure. A stored parent
 * that is not among them counts as none; rows caught in a cycle (which the move refuses, so only a fault makes one)
 * are put at the top rather than left out.
 */
export function arrangeFeatures(rows: readonly TreeFeatureRow[]): ArrangedFeature[] {
  const ids = new Set(rows.map((r) => r.id))
  const parentOf = (r: TreeFeatureRow) => (r.parentId !== null && r.parentId !== r.id && ids.has(r.parentId) ? r.parentId : null)
  const children = new Map<string | null, TreeFeatureRow[]>()
  for (const r of rows) {
    const p = parentOf(r)
    const there = children.get(p)
    if (there) there.push(r)
    else children.set(p, [r])
  }
  for (const list of children.values()) list.sort(compareSiblings)
  const out: ArrangedFeature[] = []
  const seen = new Set<string>()
  const walk = (r: TreeFeatureRow, treeParentId: string | null, level: number) => {
    if (seen.has(r.id)) return
    seen.add(r.id)
    out.push({ ...r, treeParentId, level: Math.min(level, FEATURE_TREE_MAX_DEPTH) })
    for (const c of children.get(r.id) ?? []) walk(c, r.id, level + 1)
  }
  for (const r of children.get(null) ?? []) walk(r, null, 1)
  if (seen.size < ids.size) for (const r of [...rows].sort(compareSiblings)) if (!seen.has(r.id)) walk(r, null, 1)
  return out
}

/** The project's live feature documents, in no order. */
export async function liveFeatures(tx: OrgTx, projectId: string): Promise<TreeFeatureRow[]> {
  return tx.named('specs.feature_tree.features')<TreeFeatureRow>`
    select id, name, title, parent_id as "parentId", position, updated_at as "updatedAt"
    from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null`
}

interface UnreadRow {
  documentId: string
  specId: string | null
  threads: number
}

/** Per document of the project: the open threads with a comment someone else wrote since the person last opened it. */
async function unreadThreads(tx: OrgTx, projectId: string, userId: string): Promise<UnreadRow[]> {
  return tx.named('specs.feature_tree.unread')<UnreadRow>`
    select t.document_id as "documentId", d.spec_id as "specId", count(distinct t.id)::int as threads
    from spec_comment_threads t
    join spec_documents d on d.org_id = t.org_id and d.id = t.document_id and d.deleted_at is null
    join spec_comments c on c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null and c.author_user_id is distinct from ${userId}::uuid
    left join spec_comment_reads r on r.org_id = t.org_id and r.thread_id = t.id and r.user_id = ${userId}::uuid
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'open'
      and c.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
    group by t.document_id, d.spec_id`
}

export interface LinkedSpecRow {
  documentId: string
  id: string
  slug: string
  title: string
  type: FeatureTreeSpec['type']
  workflow: Parameters<typeof specFinished>[0]
  finishedAt: Date | null
  updatedAt: Date
  statuses: FinishItemStatus[]
}

/** Each live spec of the project under each feature that it changes. */
export async function linkedSpecs(tx: OrgTx, projectId: string): Promise<LinkedSpecRow[]> {
  return tx.named('specs.feature_tree.specs')<LinkedSpecRow>`
    select l.document_id as "documentId", s.id, s.slug, s.title, s.type, s.workflow, s.finished_at as "finishedAt", s.updated_at as "updatedAt",
           coalesce(w.statuses, '{}') as statuses
    from spec_feature_links l
    join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null
    left join lateral (select array_agg(distinct i.status) as statuses from work_items i where i.org_id = s.org_id and i.spec_id = s.id and ${ofToday(tx, 'i')}) w on true
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId}`
}

/** The project's feature tree for `userId` (the route checked that they may read the project's documents). */
export async function featureTree(tx: OrgTx, projectId: string, userId: string): Promise<FeatureTreeNode[]> {
  const arranged = arrangeFeatures(await liveFeatures(tx, projectId))
  if (arranged.length === 0) return []
  const unread = await unreadThreads(tx, projectId, userId)
  const suggested = await pendingSuggestions(tx, projectId)
  const unreadOfDoc = new Map<string, number>()
  const unreadOfSpec = new Map<string, number>()
  for (const u of unread) {
    unreadOfDoc.set(u.documentId, u.threads)
    if (u.specId) unreadOfSpec.set(u.specId, (unreadOfSpec.get(u.specId) ?? 0) + u.threads)
  }
  const specsOf = new Map<string, FeatureTreeSpec[]>()
  for (const s of await linkedSpecs(tx, projectId)) {
    const spec: FeatureTreeSpec = {
      id: s.id,
      slug: s.slug,
      title: s.title,
      type: s.type,
      state: specFinished(s.workflow, s.statuses.map((status) => ({ status }))) ? 'finished' : 'open',
      finishedAt: s.finishedAt ? s.finishedAt.toISOString() : null,
      updatedAt: s.updatedAt.toISOString(),
      unreadThreads: unreadOfSpec.get(s.id) ?? 0,
    }
    const there = specsOf.get(s.documentId)
    if (there) there.push(spec)
    else specsOf.set(s.documentId, [spec])
  }
  const specOrder = (a: FeatureTreeSpec, b: FeatureTreeSpec) => {
    if (a.state !== b.state) return a.state === 'open' ? -1 : 1
    const ta = a.title.toLowerCase()
    const tb = b.title.toLowerCase()
    if (ta !== tb) return ta < tb ? -1 : 1
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0
  }
  const ending = await retiringFeatures(tx, projectId)
  return arranged.map((f) => {
    const retireOn = ending.get(f.id)
    const specs = [...(specsOf.get(f.id) ?? [])].sort(specOrder)
    return {
      id: f.id,
      name: f.name,
      title: f.title,
      parentId: f.treeParentId,
      position: f.position ?? '',
      level: f.level,
      updatedAt: f.updatedAt.toISOString(),
      unreadThreads: unreadOfDoc.get(f.id) ?? 0,
      suggestions: suggested.get(f.id) ?? 0,
      specs: specs.slice(0, FEATURE_TREE_SPECS_MAX),
      specCount: specs.length,
      ...(retireOn ? { retireOn } : {}),
    }
  })
}

const treeInvalid = (reason: FeatureTreeInvalidReason, message: string, details: Record<string, unknown> = {}) => new ApiError('tree_invalid', message, { details: { reason, ...details } })

/** How many levels a feature and its sub-features take (1 for one without sub-features). */
function heightOf(id: string, arranged: readonly ArrangedFeature[]): number {
  // depth first: what follows a feature at a deeper level is below it, up to the next one that is not
  const at = arranged.findIndex((f) => f.id === id)
  if (at < 0) return 1
  const level = arranged[at]!.level
  let height = 1
  for (let i = at + 1; i < arranged.length && arranged[i]!.level > level; i++) height = Math.max(height, arranged[i]!.level - level + 1)
  return height
}

/** Gives features of the project their order keys, in one statement however many there are. */
async function writeKeys(tx: OrgTx, projectId: string, keys: ReadonlyMap<string, string>): Promise<void> {
  if (keys.size === 0) return
  await tx.named('specs.feature_tree.keys')`
    update spec_documents d set position = v.k
    from unnest(${uuidArray([...keys.keys()])}::uuid[], ${`{${[...keys.values()].join(',')}}`}::text[]) as v(id, k)
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = v.id and d.position is distinct from v.k`
}

/** True when `candidate` is `id` or one of its sub-features. */
function isWithin(candidate: string, id: string, arranged: readonly ArrangedFeature[]): boolean {
  const byId = new Map(arranged.map((f) => [f.id, f]))
  for (let at: string | null = candidate, steps = 0; at !== null && steps <= arranged.length; steps++) {
    if (at === id) return true
    at = byId.get(at)?.treeParentId ?? null
  }
  return false
}

/** The keys `order` gets: only the moved feature's when there is room between its neighbours, else all of them spread again. */
export function placeIn(order: readonly Pick<TreeFeatureRow, 'id' | 'position'>[], movedId: string): { keys: Map<string, string>; spread: boolean } {
  const at = order.findIndex((f) => f.id === movedId)
  const prev = at > 0 ? order[at - 1]!.position : null
  const next = at < order.length - 1 ? order[at + 1]!.position : null
  const known = (key: string | null) => key === null || isOrderKey(key)
  const roomy = (at === 0 || prev !== null) && (at === order.length - 1 || next !== null) && known(prev) && known(next) && (prev === null || next === null || prev < next)
  if (roomy) {
    const key = keyBetween(prev, next)
    if (key.length <= SPREAD_AFTER_CHARS) return { keys: new Map([[movedId, key]]), spread: false }
  }
  const spread = spreadKeys(order.length)
  return { keys: new Map(order.map((f, i) => [f.id, spread[i]!])), spread: true }
}

interface PlannedMove {
  projectId: string
  me: ArrangedFeature
  parentId: string | null
  level: number
  /** The new siblings in order, the feature among them. */
  order: ArrangedFeature[]
  /** True when the feature is there already. */
  unchanged: boolean
}

/**
 * Where a move puts a live feature, checked against the project's tree as it is (404, 409 `conflict` `not_feature`, 409
 * `tree_invalid`: see the file's comment). With `lock`, under the project's row lock (the move itself); without, a
 * check that the move holds now (AGT-2's `propose_move`, which the move checks again when it is applied).
 */
export async function planFeatureMove(tx: OrgTx, documentId: string, body: MoveFeatureBody, opts: { lock: boolean }): Promise<PlannedMove> {
  const [doc] = await tx.named('specs.feature_tree.document')<{ projectId: string; kind: string; specId: string | null }>`
    select project_id as "projectId", kind, spec_id as "specId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!doc) throw new ApiError('not_found')
  if (doc.kind !== 'feature' || doc.specId !== null) throw new ApiError('conflict', 'Only a feature document has a place in the feature tree.', { details: { reason: 'not_feature' } })
  if (opts.lock && !(await getProject(tx, doc.projectId, { forUpdate: true }))) throw new ApiError('not_found')
  const arranged = arrangeFeatures(await liveFeatures(tx, doc.projectId))
  const me = arranged.find((f) => f.id === documentId)
  if (!me) throw new ApiError('not_found')
  const parentId = body.parentId === null ? null : body.parentId.toLowerCase()
  let parentLevel = 0
  if (parentId !== null) {
    const parent = arranged.find((f) => f.id === parentId)
    if (!parent) throw new ApiError('not_found', 'The feature to put it under was not found in this project.')
    if (isWithin(parentId, documentId, arranged)) throw treeInvalid('cycle', 'A feature cannot go under itself or one of its own sub-features.')
    parentLevel = parent.level
  }
  const height = heightOf(documentId, arranged)
  if (parentLevel + height > FEATURE_TREE_MAX_DEPTH) {
    throw treeInvalid('too_deep', `Features go at most ${FEATURE_TREE_MAX_DEPTH} levels deep; there it would reach ${parentLevel + height}.`, { max: FEATURE_TREE_MAX_DEPTH })
  }
  const siblings = arranged.filter((f) => f.treeParentId === parentId && f.id !== documentId).sort(compareSiblings)
  const anchor = body.before ?? body.after
  let at = siblings.length
  if (anchor !== undefined) {
    const i = siblings.findIndex((f) => f.id === anchor.toLowerCase())
    if (i < 0) throw treeInvalid('not_sibling', `${body.before !== undefined ? 'before' : 'after'} must be another feature under the same parent.`)
    at = body.before !== undefined ? i : i + 1
  }
  const order = [...siblings.slice(0, at), me, ...siblings.slice(at)]
  let unchanged = false
  if (me.treeParentId === parentId && me.parentId === parentId && me.position !== null) {
    const now = arranged.filter((f) => f.treeParentId === parentId).sort(compareSiblings).map((f) => f.id)
    unchanged = now.join() === order.map((f) => f.id).join()
  }
  return { projectId: doc.projectId, me, parentId, level: parentLevel + 1, order, unchanged }
}

/**
 * Moves a live feature (see the file's comment): under `parentId` (null: the top), before or after one of its new
 * siblings, else last. Answers its place.
 */
export async function moveFeature(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, body: MoveFeatureBody): Promise<{ projectId: string; place: FeaturePlace }> {
  const { projectId, me, parentId, level, order, unchanged } = await planFeatureMove(tx, documentId, body, { lock: true })
  // where it already is: nothing changes
  if (unchanged) return { projectId, place: { id: documentId, parentId, position: me.position!, level } }
  const { keys, spread } = placeIn(order, documentId)
  await tx.named('specs.feature_tree.move')`
    update spec_documents set parent_id = ${parentId}, position = ${keys.get(documentId)!} where org_id = ${tx.orgId} and id = ${documentId}`
  if (spread) await writeKeys(tx, projectId, keys)
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.project_document.moved',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: { project_id: projectId, kind: 'feature', level, top: parentId === null, spread },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, new Date(ctx.now()))
  // SGN-7: another parent, another part of the project, and perhaps other people who see it
  if (me.parentId !== parentId) await notifyRightsChanged(tx, projectId)
  return { projectId, place: { id: documentId, parentId, position: keys.get(documentId)!, level } }
}

/**
 * The key of a feature that goes last at the top, after every other feature there. When the last key grew too long (about 240 features
 * added one after the other), the keys at the top are spread again. The caller holds the project's lock.
 */
export async function lastPlace(tx: OrgTx, projectId: string, documentId: string): Promise<string> {
  const [last] = await tx.named('specs.feature_tree.last')<{ position: string | null }>`
    select max(position) as position from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and id <> ${documentId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null and parent_id is null`
  const key = keyBetween(last?.position ?? null, null)
  if (key.length <= SPREAD_AFTER_CHARS) return key
  const there = arrangeFeatures(await liveFeatures(tx, projectId)).filter((f) => f.treeParentId === null && f.id !== documentId)
  const keys = spreadKeys(there.length + 1)
  await writeKeys(tx, projectId, new Map(there.map((f, i) => [f.id, keys[i]!])))
  return keys.at(-1)!
}

/**
 * RPL-8: puts features that were just made below `parentId` (null: the top), after the ones that are there, in this order.
 * The caller holds the project's lock and checked the levels; making a feature was recorded, and this is part of it.
 */
export async function placeNew(tx: OrgTx, projectId: string, parentId: string | null, ids: readonly string[]): Promise<void> {
  const there = arrangeFeatures(await liveFeatures(tx, projectId)).filter((f) => f.treeParentId === parentId && !ids.includes(f.id))
  const last = there.at(-1)?.position ?? null
  const fitted = there.length === 0 || last !== null ? keysBetween(last, null, ids.length) : null
  const spread = fitted ? null : spreadKeys(there.length + ids.length)
  const keys = new Map(fitted ? ids.map((id, i) => [id, fitted[i]!]) : [...there.map((f) => f.id), ...ids].map((id, i) => [id, spread![i]!]))
  await tx.named('specs.feature_tree.place_new')`
    update spec_documents set parent_id = ${parentId} where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(ids)}::uuid[])`
  await writeKeys(tx, projectId, keys)
}

/**
 * A deleted feature's sub-features move up to where it was: under its parent (null: the top), in their order, between
 * the deleted feature's key and the next sibling's (the siblings' keys are spread again when there is no room). Its
 * deleted sub-features move up too, keeping their keys. With `remember`, each keeps where it moved up from, for
 * {@link putBack}. The caller holds the project's lock (`requireProjectDoc`).
 */
export async function liftChildren(tx: OrgTx, documentId: string, opts: { remember?: boolean } = {}): Promise<number> {
  const [doc] = await tx.named('specs.feature_tree.lifted')<Pick<TreeFeatureRow, 'id' | 'name' | 'title' | 'parentId' | 'position'> & { projectId: string }>`
    select id, name, title, parent_id as "parentId", position, project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  if (!doc) return 0
  const children = await tx.named('specs.feature_tree.children')<Pick<TreeFeatureRow, 'id' | 'name' | 'title' | 'position'> & { live: boolean }>`
    select id, name, title, position, (deleted_at is null and retired_at is null) as live from spec_documents where org_id = ${tx.orgId} and parent_id = ${documentId}`
  if (children.length === 0) return 0
  await tx.named('specs.feature_tree.lift')`update spec_documents set parent_id = ${doc.parentId} ${opts.remember ? tx.fragment`, lifted_from = ${documentId}` : tx.fragment``} where org_id = ${tx.orgId} and parent_id = ${documentId}`
  const live = children.filter((c) => c.live).sort(compareSiblings)
  if (live.length === 0) return children.length
  const siblings = (await liveFeatures(tx, doc.projectId)).filter((f) => f.parentId === doc.parentId && f.id !== documentId && !live.some((c) => c.id === f.id)).sort(compareSiblings)
  const at = siblings.findIndex((f) => compareSiblings(f, doc) > 0)
  const next = at < 0 ? siblings.length : at
  const prevKey = next > 0 ? siblings[next - 1]!.position : null
  const nextKey = next < siblings.length ? siblings[next]!.position : null
  const roomy = (next === 0 || prevKey !== null) && (next === siblings.length || nextKey !== null)
  const fitted = roomy ? keysBetween(prevKey, nextKey, live.length) : null
  const order = [...siblings.slice(0, next), ...live, ...siblings.slice(next)]
  const spread = fitted ? null : spreadKeys(order.length)
  const keys = fitted ? new Map(live.map((c, i) => [c.id, fitted[i]!])) : new Map(order.map((f, i) => [f.id, spread![i]!]))
  await writeKeys(tx, doc.projectId, keys)
  return children.length
}

/**
 * A deleted feature is live again: it stands where it was, under its parent while that is there and has room below it,
 * else last at the top. The sub-features that moved up from it come back below it, but not one that somebody put elsewhere since, nor one
 * that would go too deep now. The caller holds the project's lock and made the feature live. Answers how many live ones came back.
 */
export async function putBack(tx: OrgTx, projectId: string, documentId: string): Promise<number> {
  const [doc] = await tx.named('specs.feature_tree.put_back')<{ parentId: string | null }>`select parent_id as "parentId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  if (!doc) return 0
  const arranged = arrangeFeatures(await liveFeatures(tx, projectId))
  const parent = doc.parentId === null ? undefined : arranged.find((f) => f.id === doc.parentId)
  const isBelow = parent !== undefined && parent.level < FEATURE_TREE_MAX_DEPTH
  if (doc.parentId !== null && !isBelow) {
    await tx.named('specs.feature_tree.put_at_top')`update spec_documents set parent_id = null, position = ${await lastPlace(tx, projectId, documentId)} where org_id = ${tx.orgId} and id = ${documentId}`
  }
  const room = FEATURE_TREE_MAX_DEPTH - (isBelow ? parent.level + 1 : 1)
  const lifted = await tx.named('specs.feature_tree.lifted_from')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and lifted_from = ${documentId} and parent_id is not distinct from ${doc.parentId}::uuid and id <> ${documentId}`
  const live = new Set(arranged.map((f) => f.id))
  const back = lifted.filter((f) => !live.has(f.id) || heightOf(f.id, arranged) <= room).map((f) => f.id)
  if (back.length > 0) await tx.named('specs.feature_tree.back_below')`update spec_documents set parent_id = ${documentId}, lifted_from = null where org_id = ${tx.orgId} and id = any(${`{${back.join(',')}}`}::uuid[])`
  return back.filter((id) => live.has(id)).length
}
