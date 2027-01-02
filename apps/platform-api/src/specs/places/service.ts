/**
 * RPL-7: where each feature of a project is live (docs/specs/places.md): its places, the state of each feature in them, and
 * what a transition step that is over (RPL-3) means for both.
 *
 * - Every change holds the project's row, so two people change one after the other. Setting states is one action, however
 *   many cells it changes, with one entry that can be taken back: a cell that changed again since then stays as it is.
 * - The names of places can be those of customers. They are in no answer for somebody without a role of their own on the
 *   project (`namesShown`), and in no audit entry, activity or log line: those hold ids, codes and counts.
 * - Old features are named as in the parity plans, whose names and states everybody who reads the project may see. The
 *   link to one is only for somebody who may read the old project.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PLACE_LIMITS,
  type AddPlacesBody,
  type ChangePlacesBody,
  type RenamePlaceBody,
  type FeaturePlaces,
  type PlaceChangeKind,
  type PlaceOldFeature,
  type PlaceRefusal,
  type Places,
  type PlaceStep,
  type SetPlaceStatesBody,
} from '@nexgile/platform-client'
import { cellAfterStep, NOT_YET, samePlaceCell, type PlaceCell } from '@nexgile/spec-model/places'
import { featureThrough } from '@nexgile/spec-model/transition'
import { memberMay } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { arrangeFeatures, liveFeatures, type ArrangedFeature } from '../feature-tree.ts'
import { peopleOf } from '../parity/reads.ts'
import { readPlans } from '../parity/sync.ts'
import { asStep } from '../parity/transition/service.ts'
import { readSteps } from '../parity/transition/store.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import {
  answerStepRow,
  deletePlaceRow,
  groupPlaceRows,
  insertChange,
  insertPlaces,
  lockProject,
  markUndone,
  oldSideHere,
  openSteps,
  readChange,
  readChanges,
  readPairs,
  readPlaces,
  readStates,
  readWord,
  renamePlaceRow,
  writeCells,
  writeWord,
  type ChangedCells,
  type FeatureState,
  type PlaceRow,
  type StepRow,
} from './store.ts'

export const PLACES_FLAG = 'specs.places'

const refused = (reason: PlaceRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/**
 * Whether the person sees the names of the project's places: a member of the project, or somebody who looks after
 * all projects of the organisation. Who only reads it because it is open to the whole organisation does not.
 */
export async function namesShown(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.places.names_shown')<{ shown: boolean }>`
    select ${memberMay(tx, 'specs.manage')} or pm.user_id is not null as shown from memberships m
    left join spec_project_members pm on pm.org_id = m.org_id and pm.project_id = ${projectId} and pm.user_id = m.user_id
    where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
  return row?.shown ?? false
}

export interface PlacesViewer {
  enabled: boolean
  mayEdit: boolean
  named: boolean
}

/**
 * The features that can be live in a place, in the order of their tree. Those on the old side of a parity plan of the same
 * project (its old system is a folder of it) are left out: they are what the others are compared with.
 */
export async function placeFeatures(tx: OrgTx, projectId: string): Promise<ArrangedFeature[]> {
  const features = await liveFeatures(tx, projectId)
  const old = new Set(await oldSideHere(tx, projectId))
  return arrangeFeatures(features.filter((f) => !old.has(f.id)))
}

const key = (doc: string, place: string) => `${doc} ${place}`
/** The state of each cell that has one. */
export function cellsOf(states: readonly FeatureState[]): (doc: string, place: string) => PlaceCell {
  const map = new Map(states.flatMap((s) => s.places.map((p) => [key(s.documentId, p), { state: s.state, since: s.since }] as const)))
  return (doc, place) => map.get(key(doc, place)) ?? NOT_YET
}

interface Cell {
  doc: string
  place: string
  before: PlaceCell
  after: PlaceCell
}

/** What each open step means: the cells it changes, nothing for one that changes none. */
async function stepCells(tx: OrgTx, projectId: string, steps: readonly StepRow[], live: ReadonlySet<string>, places: ReadonlySet<string>, cellOf: ReturnType<typeof cellsOf>): Promise<Map<string, Cell[]>> {
  const out = new Map<string, Cell[]>()
  const plans = [...new Set(steps.map((s) => s.planId))]
  const pairs = plans.length > 0 ? await readPairs(tx, plans) : []
  for (const planId of plans) {
    const rows = await readSteps(tx, planId)
    const all = rows.map(asStep)
    const partners = Map.groupBy(pairs.filter((p) => p.planId === planId && live.has(p.documentId)), (p) => p.documentId)
    for (const step of steps.filter((s) => s.planId === planId)) {
      const n = rows.findIndex((r) => r.id === step.id)
      const said = new Set(all.slice(0, n + 1).flatMap((s) => [...s.features.keys()]))
      const cells: Cell[] = []
      for (const [doc, items] of partners) {
        if (!items.some((i) => said.has(i.itemId))) continue
        const uses = items.map((i) => featureThrough(all, i.itemId)[n]!.use)
        for (const place of step.places.filter((p) => places.has(p))) {
          const before = cellOf(doc, place)
          const after = cellAfterStep(uses, step.doneOn, before)
          if (after) cells.push({ doc, place, before, after })
        }
      }
      out.set(step.id, cells)
    }
  }
  return out
}

/** The whole answer: the places, every feature with its states, the open steps and the latest changes. */
export async function placesOf(tx: OrgTx, projectId: string, viewer: PlacesViewer): Promise<Places> {
  const [places, word, features] = [await readPlaces(tx, projectId), await readWord(tx, projectId), await placeFeatures(tx, projectId)]
  const index = new Map(places.map((p, n) => [p.id, n]))
  const states = await readStates(tx, projectId)
  const by = Map.groupBy(states, (s) => s.documentId)
  const open = await openSteps(tx, projectId)
  const cells = open.length > 0 ? await stepCells(tx, projectId, open, new Set(features.map((f) => f.id)), new Set(index.keys()), cellsOf(states)) : new Map<string, Cell[]>()
  const changes = await readChanges(tx, projectId, PLACE_LIMITS.changesListed)
  const person = await peopleOf(tx, changes.flatMap((c) => [c.by, c.undoneBy]))
  return {
    ...viewer,
    word,
    places: places.map((p) => placeJson(p, viewer.named)),
    features: features.slice(0, PLACE_LIMITS.features).map((f) => ({
      id: f.id,
      name: f.name,
      title: f.title,
      level: f.level,
      states: (by.get(f.id) ?? []).map((s) => ({ state: s.state as Exclude<PlaceCell['state'], 'not_yet'>, since: s.since, places: s.places.map((p) => index.get(p)!).sort((a, b) => a - b) })),
    })),
    steps: open.flatMap((s): PlaceStep[] => {
      const changed = cells.get(s.id) ?? []
      if (changed.length === 0) return []
      const count = (state: PlaceCell['state']) => changed.filter((c) => c.after.state === state).length
      return [{ planId: s.planId, stepId: s.id, name: s.name, doneOn: s.doneOn, places: s.places.filter((p) => index.has(p)), features: new Set(changed.map((c) => c.doc)).size, live: count('live'), pilot: count('pilot'), off: count('off') }]
    }),
    changes: changes.map((c) => ({
      id: c.id,
      at: c.at.toISOString(),
      by: person(c.by),
      state: c.state,
      since: c.since,
      features: c.features,
      places: c.places,
      cells: c.cells,
      step: c.stepName,
      undone: c.undoneAt ? { at: c.undoneAt.toISOString(), by: person(c.undoneBy) } : null,
    })),
  }
}

export const placeJson = (p: PlaceRow, named: boolean) => ({ id: p.id, name: named ? p.name : null, group: named ? p.group : null })

/** The old features that each of `documentIds` stands for, in the plans of the project; the first of each. */
export async function oldFeatures(tx: OrgTx, projectId: string, actor: { userId: string; scopes?: readonly string[] }, documentIds: readonly string[]): Promise<Map<string, Array<PlaceOldFeature & { documentId: string | null; mayRead: boolean }>>> {
  const plans = await readPlans(tx, projectId)
  if (plans.length === 0 || documentIds.length === 0) return new Map()
  const readable = new Set<string>()
  for (const id of new Set(plans.flatMap((p) => p.oldProjectId ?? []))) {
    const project = await findLiveProject(tx, id)
    if (project && (await allowedSpecsActions(tx, actor, project)).allowed.includes('document.read')) readable.add(id)
  }
  const rows = await tx.named('specs.places.old')<{ of: string; planId: string; itemId: string; name: string; system: string; state: PlaceOldFeature['state']; projectId: string | null; projectKey: string | null; documentId: string | null; documentName: string | null }>`
    select distinct on (i.position, t.feature_id, i.id) t.feature_id as "of", t.plan_id as "planId", i.id as "itemId", i.old_name as name, p.old_project_name as system, i.state, p.old_project_id as "projectId",
      o.key as "projectKey", d.id as "documentId", d.name as "documentName"
    from parity_targets t
    join parity_items i on i.org_id = t.org_id and i.id = t.item_id
    join parity_plans p on p.org_id = t.org_id and p.id = t.plan_id
    left join spec_projects o on o.org_id = p.org_id and o.id = p.old_project_id and o.archived_at is null
    left join spec_documents d on d.org_id = i.org_id and d.id = i.old_feature_id and d.deleted_at is null
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.feature_id = any(${uuidArray(documentIds)}::uuid[]) and t.rule_id is null and t.gone is null
      and i.level = 'feature' and i.old_name is not null and i.state <> 'dropped'
    order by i.position, t.feature_id, i.id`
  const of = new Map<string, Array<PlaceOldFeature & { documentId: string | null; mayRead: boolean }>>()
  for (const r of rows) {
    const list = of.get(r.of) ?? []
    if (list.length >= PLACE_LIMITS.old) continue
    const mayRead = r.projectId !== null && readable.has(r.projectId)
    const link = mayRead && r.projectKey && r.documentName ? { projectKey: r.projectKey, name: r.documentName } : null
    of.set(r.of, [...list, { planId: r.planId, itemId: r.itemId, name: r.name, system: r.system, state: r.state, link, documentId: mayRead ? r.documentId : null, mayRead }])
  }
  return of
}

/** One feature in every place, with what the old system has in its stead. */
export async function featurePlaces(tx: OrgTx, documentId: string, actor: { userId: string }, viewerFor: (projectId: string) => Promise<PlacesViewer>): Promise<FeaturePlaces> {
  const [doc] = await tx.named('specs.places.document')<{ projectId: string; feature: boolean }>`
    select project_id as "projectId", (kind = 'feature' and spec_id is null) as feature from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!doc) throw new ApiError('not_found')
  if (!doc.feature) throw new ApiError('conflict', 'Only a feature is live in places.', { details: { reason: 'not_feature' } })
  const id = documentId.toLowerCase()
  const viewer = await viewerFor(doc.projectId)
  // a feature of the old system, in a project that holds both, is in no place
  const places = (await oldSideHere(tx, doc.projectId)).includes(id) ? [] : await readPlaces(tx, doc.projectId)
  const cellOf = cellsOf(places.length > 0 ? await readStates(tx, doc.projectId, [id]) : [])
  const old = places.length > 0 ? ((await oldFeatures(tx, doc.projectId, actor, [id])).get(id) ?? []) : []
  return {
    ...viewer,
    word: await readWord(tx, doc.projectId),
    places: places.map((p) => ({ ...placeJson(p, viewer.named), ...cellOf(id, p.id) })),
    old: old.map(({ documentId: _d, mayRead: _m, ...o }) => o),
  }
}

// ---- changes ----

const said = async (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, change: PlaceChangeKind, counts: { places?: number; features?: number; cells?: number } = {}) =>
  recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.places.changed',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { project_id: projectId, change, ...counts },
    meta: actor.meta,
  })

const same = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

export async function addPlaces(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: AddPlacesBody): Promise<void> {
  await lockProject(tx, projectId)
  const there = await readPlaces(tx, projectId)
  if (there.length + body.names.length > PLACE_LIMITS.places) throw limitReached(ctx, 'places', PLACE_LIMITS.places)
  const seen = new Set(there.map((p) => p.name.normalize('NFC').toLowerCase()))
  const again = body.names.flatMap((name, n) => {
    const k = name.normalize('NFC').toLowerCase()
    if (seen.has(k)) return [n]
    seen.add(k)
    return []
  })
  if (again.length > 0) throw refused('place_exists', 'The project has a place with this name.', { at: again })
  await insertPlaces(tx, projectId, body.names.map((name) => ({ id: Bun.randomUUIDv7(), name, group: body.group ?? null })), actor.userId, new Date(ctx.now()))
  if (body.word !== undefined) await writeWord(tx, projectId, body.word)
  await said(tx, ctx, actor, projectId, 'added', { places: body.names.length })
}

export async function changePlaces(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: ChangePlacesBody): Promise<void> {
  await lockProject(tx, projectId)
  if (body.word !== undefined) {
    if (body.was) refuseOverwriting({ word: await readWord(tx, projectId) }, { word: body.word }, body.was)
    await writeWord(tx, projectId, body.word)
  }
  if (body.group) {
    const wanted = known(body.group.places, new Set((await readPlaces(tx, projectId)).map((p) => p.id)), 'body.group.places', 'names a place that the project does not have')
    await groupPlaceRows(tx, wanted, body.group.name, new Date(ctx.now()))
  }
  if (body.word !== undefined) await said(tx, ctx, actor, projectId, 'called')
  if (body.group) await said(tx, ctx, actor, projectId, 'grouped', { places: body.group.places.length })
}

/** The ids in lower case; 400 for one that is not there. */
function known(ids: readonly string[], there: ReadonlySet<string>, path: string, message: string): string[] {
  const wanted = ids.map((i) => i.toLowerCase())
  if (wanted.some((i) => !there.has(i))) throw invalid(path, message)
  return wanted
}

async function placeIn(tx: OrgTx, projectId: string, id: string): Promise<{ place: PlaceRow; others: PlaceRow[] }> {
  const places = await readPlaces(tx, projectId)
  const place = places.find((p) => p.id === id.toLowerCase())
  if (!place) throw new ApiError('not_found', 'The project has no such place.')
  return { place, others: places.filter((p) => p !== place) }
}

export async function renamePlace(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, placeId: string, { name, was }: RenamePlaceBody): Promise<void> {
  await lockProject(tx, projectId)
  const { place, others } = await placeIn(tx, projectId, placeId)
  refuseOverwriting({ name: place.name }, { name }, was)
  if (others.some((p) => same(p.name, name))) throw refused('place_exists', 'The project has a place with this name.', { at: [0] })
  if (place.name === name) return
  await renamePlaceRow(tx, place.id, name, new Date(ctx.now()))
  await said(tx, ctx, actor, projectId, 'renamed', { places: 1 })
}

export async function deletePlace(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, placeId: string): Promise<void> {
  await lockProject(tx, projectId)
  const { place } = await placeIn(tx, projectId, placeId)
  await deletePlaceRow(tx, projectId, place.id, new Date(ctx.now()))
  await said(tx, ctx, actor, projectId, 'deleted', { places: 1 })
}

/** The cells as they are kept with the change: the ids once, and the pairs by what they were and are. */
export function asChanged(cells: readonly Cell[]): ChangedCells {
  const docs = [...new Set(cells.map((c) => c.doc))]
  const places = [...new Set(cells.map((c) => c.place))]
  const [d, p] = [new Map(docs.map((id, n) => [id, n])), new Map(places.map((id, n) => [id, n]))]
  const sets = [...Map.groupBy(cells, (c) => `${c.before.state} ${c.before.since} ${c.after.state} ${c.after.since}`).values()].map((list) => ({
    before: list[0]!.before,
    after: list[0]!.after,
    d: list.map((c) => d.get(c.doc)!),
    p: list.map((c) => p.get(c.place)!),
  }))
  return { docs, places, sets }
}

async function applyCells(tx: OrgTx, actor: SpecsChangeActor, projectId: string, cells: readonly Cell[], from: { state: PlaceCell['state']; since: string | null } | { step: StepRow }, at: Date): Promise<void> {
  const changed = asChanged(cells)
  for (const s of changed.sets) await writeCells(tx, projectId, changed, s.d, s.p, s.after, at)
  const source = 'step' in from ? { state: null, since: null, stepId: from.step.id, stepName: from.step.name } : { ...from, stepId: null, stepName: null }
  await insertChange(tx, projectId, { id: Bun.randomUUIDv7(), ...source, cells: cells.length }, changed, actor.userId, at, PLACE_LIMITS.changes)
}

/** A day later than today in every time zone has not come yet. */
const notCome = (day: string, now: number) => day > new Date(now + 86_400_000).toISOString().slice(0, 10)

export async function setStates(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: SetPlaceStatesBody): Promise<void> {
  if (body.since && notCome(body.since, ctx.now())) throw invalid('body.since', 'has not come yet')
  await lockProject(tx, projectId)
  const docs = known(body.features, new Set((await liveFeatures(tx, projectId)).map((f) => f.id)), 'body.features', 'names a feature that the project does not have')
  const places = known(body.places, new Set((await readPlaces(tx, projectId)).map((p) => p.id)), 'body.places', 'names a place that the project does not have')
  const cellOf = cellsOf(await readStates(tx, projectId, docs))
  const after: PlaceCell = { state: body.state, since: body.since ?? null }
  const cells = docs.flatMap((doc) => places.map((place) => ({ doc, place, before: cellOf(doc, place), after }))).filter((c) => !samePlaceCell(c.before, c.after))
  if (cells.length === 0) return
  await applyCells(tx, actor, projectId, cells, after, new Date(ctx.now()))
  await said(tx, ctx, actor, projectId, 'set', { features: new Set(cells.map((c) => c.doc)).size, places: new Set(cells.map((c) => c.place)).size, cells: cells.length })
}

/** Takes a change back: each cell that still is as the change left it is as it was before. */
export async function undoChange(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, changeId: string): Promise<{ undone: number; kept: number }> {
  await lockProject(tx, projectId)
  const change = await readChange(tx, projectId, changeId)
  if (!change) throw new ApiError('not_found', 'The change is not kept any more.')
  if (change.undoneAt) throw refused('places_undone', 'It was taken back already.')
  const at = new Date(ctx.now())
  const { docs, places, sets } = change.cells
  const live = new Set((await liveFeatures(tx, projectId)).map((f) => f.id))
  const there = new Set((await readPlaces(tx, projectId)).map((p) => p.id))
  const cellOf = cellsOf(await readStates(tx, projectId, docs))
  let [undone, all] = [0, 0]
  for (const s of sets) {
    const back = s.d.flatMap((d, n) => {
      const [doc, place] = [docs[d]!, places[s.p[n]!]!]
      return live.has(doc) && there.has(place) && samePlaceCell(cellOf(doc, place), s.after) ? [n] : []
    })
    all += s.d.length
    undone += back.length
    await writeCells(tx, projectId, change.cells, back.map((n) => s.d[n]!), back.map((n) => s.p[n]!), s.before, at)
  }
  await markUndone(tx, change.id, actor.userId, at)
  // what the step means is open again
  if (change.stepId) await answerStepRow(tx, change.stepId, null, at)
  await said(tx, ctx, actor, projectId, 'undone', { cells: undone })
  return { undone, kept: all - undone }
}

/** Sets what a transition step that is over means for its places, or leaves everything as it is. */
export async function answerStep(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, stepId: string, answer: 'set' | 'leave'): Promise<void> {
  await lockProject(tx, projectId)
  const step = (await openSteps(tx, projectId)).find((s) => s.id === stepId.toLowerCase())
  if (!step) throw refused('places_step_answered', 'Nothing is open for this step.')
  const at = new Date(ctx.now())
  if (answer === 'set') {
    const states = await readStates(tx, projectId)
    const cells = (await stepCells(tx, projectId, [step], new Set((await liveFeatures(tx, projectId)).map((f) => f.id)), new Set((await readPlaces(tx, projectId)).map((p) => p.id)), cellsOf(states))).get(step.id) ?? []
    if (cells.length === 0) throw refused('places_step_answered', 'Nothing is open for this step.')
    await applyCells(tx, actor, projectId, cells, { step }, at)
    await answerStepRow(tx, step.id, 'set', at)
    await said(tx, ctx, actor, projectId, 'step_set', { features: new Set(cells.map((c) => c.doc)).size, places: new Set(cells.map((c) => c.place)).size, cells: cells.length })
    return
  }
  await answerStepRow(tx, step.id, 'left', at)
  await said(tx, ctx, actor, projectId, 'step_left')
}
