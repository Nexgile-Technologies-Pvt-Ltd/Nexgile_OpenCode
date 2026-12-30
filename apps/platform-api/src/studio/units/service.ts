/**
 * Units inside an organisation (ORG-3, docs/agents/units.md): the tree, and what belongs to each unit.
 *
 * - Whoever manages a unit names it, makes units below it, and moves and closes those. For the unit itself that is done one level higher, and
 *   at the top by Owners and Admins of the organisation. So nobody takes a unit away from those above it.
 * - A change of the tree holds the tree, and then asks again what the person may: two changes at the same moment come one after the other, and
 *   the second one sees what the first one did. What moves, moves wholly or not at all.
 * - A change names what the person saw. When it is not so any more they are told, and nothing changes.
 * - What somebody does not see goes with its unit all the same, and is only counted.
 * - Every change has its row in the audit log, with ids alone.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import {
  roleAllows, STUDIO_UNIT_COMPANY, STUDIO_UNIT_LIMITS as L, studioUnitRuns, type OrgRole, type StudioUnitClose, type StudioUnitCloseLook, type StudioUnitDetail, type StudioUnitList, type StudioUnitMove,
  type StudioUnitMoveLook, type StudioUnitNew, type StudioUnitPlace, type StudioUnitPlaced, type StudioUnitRename, type StudioUnitRuns, type StudioUnitSight,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import type { Standing } from '../../authz/policy.ts'
import { allowsInProject, studioProjectGrant } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { locksNow } from '../locks/check.ts'
import type { StudioActor, StudioEnv } from '../projects/service.ts'
import { deleteProject } from '../projects/service.ts'
import { isInUse } from '../projects/store.ts'
import { noProjectRight } from '../rights.ts'
import { ofHosted, ofTrial } from '../runtimes/service.ts'
import { findRuntime } from '../runtimes/store.ts'
import {
  costOf, countProjectsIn, countUnits, deleteUnit, findUnit, holdThing, holdTree, insertUnit, levelsBelow, listUnits, moveUnit, namesOf, placeAll, placeThing, projectsIn, renameUnit, runsOf, seenAt, sightOf, unitJson, unitsUnder, whatIn,
  type Place, type Thing, type UnitId, type UnitRow,
} from './store.ts'
import { countPeopleIn } from './people-store.ts'
import { noUnit, noUnitRight, requireIn } from './rights.ts'

export interface UnitsEnv extends StudioEnv {
  notifier: Notifier
}
export type UnitsActor = StudioActor & Standing & { userId: string; role: OrgRole }

export const conflict = (reason: string, message: string, more: Record<string, unknown> = {}): ApiError => new ApiError('conflict', message, { details: { reason, ...more } })
export const meanwhile = (): ApiError => conflict('changed_meanwhile', 'Somebody else changed this meanwhile. Look at it again.')
const nameTaken = (more: Record<string, unknown> = {}): ApiError => conflict('name_taken', 'There is a unit with this name beside it already.', more)

export function record<A extends AuditAction>(env: Pick<StudioEnv, 'audit'>, tx: OrgTx, by: StudioActor, action: A, target: { type: 'org_unit' | 'studio_project' | 'studio_runtime' | 'studio_text' | 'studio_store_entry'; id: string }, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target, outcome: 'success', ...by.meta, details }, tx)
}

/** Whether the person runs the organisation: all of its units, and what belongs to the whole of it. */
export const runsAll = (by: UnitsActor): boolean => roleAllows(by.role, 'studio.people.manage')

/** The unit when the person sees it: 404 else. */
export async function openUnit(tx: OrgTx, by: UnitsActor, id: string): Promise<UnitRow> {
  const unit = await findUnit(tx, by.userId, id)
  if (!unit) throw noUnit()
  return unit
}
/** The unit when the person looks after so much of it: 403 else. */
export async function openToRun(tx: OrgTx, by: UnitsActor, id: string, needs: StudioUnitRuns): Promise<UnitRow> {
  const unit = await openUnit(tx, by, id)
  if (!studioUnitRuns(runsOf(unit), needs)) throw noUnitRight('studio.unit.manage', id)
  return unit
}
/** The place under which a unit stands or shall stand, for whoever manages it. Null: the top, which is for whoever runs the organisation. */
async function openPlace(tx: OrgTx, by: UnitsActor, id: UnitId): Promise<UnitRow | null> {
  if (id !== null) return openToRun(tx, by, id, 'all')
  if (!runsAll(by)) throw noUnitRight('studio.unit.manage', null, 'unit_right', 'Only Owners and Admins of the organisation decide about its units at the top.')
  return null
}

// ── the tree ─────────────────────────────────────────────────────────────────

export const listAll = async (tx: OrgTx, by: UnitsActor): Promise<StudioUnitList> => ({ units: (await listUnits(tx, by.userId)).map(unitJson), runsAll: runsAll(by), limit: L.units })

async function detail(env: UnitsEnv, tx: OrgTx, unit: UnitRow): Promise<StudioUnitDetail> {
  return {
    unit: unitJson(unit), above: await namesOf(tx, unit.path.slice(0, -1)), people: await countPeopleIn(tx, unit.id), has: await whatIn(tx, unit.id, true),
    ...(await costOf(tx, unit.id, `${new Date(env.now()).toISOString().slice(0, 8)}01`)), createdAt: unit.createdAt.toISOString(),
  }
}
export const viewUnit = async (env: UnitsEnv, tx: OrgTx, by: UnitsActor, id: string): Promise<StudioUnitDetail> => detail(env, tx, await openUnit(tx, by, id))

const tooDeep = (): ApiError => new ApiError('limit_reached', `Units can stand at most ${L.levels} levels deep.`, { details: { limit: 'org_unit_levels', max: L.levels } })

export async function createUnit(env: UnitsEnv, tx: OrgTx, by: UnitsActor, { name, parentId }: StudioUnitNew): Promise<StudioUnitDetail> {
  await holdTree(tx, 'change')
  const above = await openPlace(tx, by, parentId)
  if ((above?.path.length ?? 0) >= L.levels) throw tooDeep()
  if ((await forNobody(tx, () => countUnits(tx))) >= L.units) throw new ApiError('limit_reached', `An organisation can have at most ${L.units} units. Close one that nobody needs.`, { details: { limit: 'org_units', max: L.units } })
  const id = Bun.randomUUIDv7()
  if (!(await insertUnit(tx, { id, name, above, userId: by.userId, at: new Date(env.now()) }))) throw nameTaken()
  await record(env, tx, by, 'studio.unit.created', { type: 'org_unit', id }, { parentId })
  return viewUnit(env, tx, by, id)
}

export async function rename(env: UnitsEnv, tx: OrgTx, by: UnitsActor, id: string, { name, was }: StudioUnitRename): Promise<StudioUnitDetail> {
  await holdTree(tx, 'change')
  const unit = await openToRun(tx, by, id, 'all')
  if (unit.name !== name) {
    if (unit.name !== was) throw meanwhile()
    if (!(await renameUnit(tx, id, name, new Date(env.now())))) throw nameTaken()
    await record(env, tx, by, 'studio.unit.renamed', { type: 'org_unit', id }, {})
  }
  return viewUnit(env, tx, by, id)
}

/** What a move of the unit needs: who asks decides about it where it is and where it goes, and it has room there. */
async function openMove(tx: OrgTx, by: UnitsActor, id: string, to: UnitId): Promise<{ unit: UnitRow; target: UnitRow | null }> {
  const unit = await openToRun(tx, by, id, 'all')
  await openPlace(tx, by, unit.parentId)
  const target = await openPlace(tx, by, to)
  if (target?.path.includes(id)) throw conflict('under_itself', 'A unit cannot stand under itself, or under a unit that is below it.')
  if ((target?.path.length ?? 0) + 1 + (await levelsBelow(tx, unit)) > L.levels) throw tooDeep()
  return { unit, target }
}

export async function lookAtMove(tx: OrgTx, by: UnitsActor, id: string, to: string): Promise<StudioUnitMoveLook> {
  const { unit, target } = await openMove(tx, by, id, placeOf(to))
  const has = await whatIn(tx, id, true)
  return {
    has, unseen: (await countProjectsIn(tx, id, true)) - has.projects,
    // the same people of its own see it, and others above it
    sight: await sightOf(tx, { line: unit.path, below: id }, { line: [...(target?.path ?? []), id], below: id }),
  }
}

export async function move(env: UnitsEnv, tx: OrgTx, by: UnitsActor, id: string, { to, was }: StudioUnitMove): Promise<StudioUnitDetail> {
  await holdTree(tx, 'change')
  const { unit, target } = await openMove(tx, by, id, to)
  if (unit.parentId !== to) {
    if (unit.parentId !== was) throw meanwhile()
    // also what is below it and shut to whoever moves it
    await forNobody(tx, async () => {
      if (!(await moveUnit(tx, unit, target, new Date(env.now())))) throw nameTaken()
    })
    await record(env, tx, by, 'studio.unit.moved', { type: 'org_unit', id }, { from: unit.parentId, to })
  }
  return viewUnit(env, tx, by, id)
}

// ── closing ──────────────────────────────────────────────────────────────────

/** The projects of a unit that the person can delete, and those that stay: a release is published, somebody locked something, or it is not theirs to delete. */
async function toDelete(env: UnitsEnv, tx: OrgTx, by: UnitsActor, id: string): Promise<{ go: string[]; stay: string[] }> {
  const [go, stay]: [string[], string[]] = [[], []]
  for (const { id: projectId, title } of await projectsIn(tx, id)) {
    const studioProject = await studioProjectGrant(tx, projectId, by.userId, by.role)
    const may = allowsInProject({ role: by.role, studioProject }, 'studio.project.create')
    if (may && !(await isInUse(tx, projectId)) && (await locksNow(env, tx, projectId)).length === 0) go.push(projectId)
    else stay.push(title)
  }
  return { go, stay }
}

async function openClose(tx: OrgTx, by: UnitsActor, id: string): Promise<{ unit: UnitRow; above: UnitRow | null }> {
  const unit = await openToRun(tx, by, id, 'all')
  return { unit, above: await openPlace(tx, by, unit.parentId) }
}

export async function lookAtClose(env: UnitsEnv, tx: OrgTx, by: UnitsActor, id: string): Promise<StudioUnitCloseLook> {
  const { unit, above } = await openClose(tx, by, id)
  const has = await whatIn(tx, id, false)
  const { stay } = await toDelete(env, tx, by, id)
  return {
    has, unseen: (await countProjectsIn(tx, id, false)) - has.projects, stay: { total: stay.length, names: stay.slice(0, L.names) },
    sight: await sightOf(tx, seenAt(unit), above && { line: above.path, below: above.id, without: id }),
  }
}

/**
 * Takes a unit away. What belongs to it, and the units below it, stand one level higher from then on. `delete`: its projects are deleted, as
 * somebody deletes one, and can be brought back for as long; what cannot be deleted goes up too. The places of its people end.
 */
export async function close(env: UnitsEnv, tx: OrgTx, by: UnitsActor, id: string, { projects, saw }: StudioUnitClose): Promise<void> {
  await holdTree(tx, 'change')
  const { unit, above } = await openClose(tx, by, id)
  if ((await countProjectsIn(tx, id, false)) !== saw) throw meanwhile()
  const deleted = projects === 'delete' ? (await toDelete(env, tx, by, id)).go : []
  for (const projectId of deleted) await deleteProject(env, tx, by, projectId)
  const at = new Date(env.now())
  await forNobody(tx, async () => {
    for (const under of await unitsUnder(tx, id)) if (!(await moveUnit(tx, under, above, at))) throw nameTaken({ name: under.name })
    const moved = { projects: await placeAll(tx, 'project', id, unit.parentId), runtimes: await placeAll(tx, 'runtime', id, unit.parentId), texts: await placeAll(tx, 'text', id, unit.parentId), storeEntries: await placeAll(tx, 'store', id, unit.parentId) }
    await deleteUnit(tx, id)
    // a deleted project moves too, for whoever brings it back
    await record(env, tx, by, 'studio.unit.closed', { type: 'org_unit', id }, { to: unit.parentId, ...moved, projects: moved.projects - deleted.length, deleted: deleted.length })
  })
}

// ── what belongs to a unit ───────────────────────────────────────────────────

const placeOf = (place: string): UnitId => (place === STUDIO_UNIT_COMPANY ? null : place)

/** Who sees something here, and who sees it there. The person sees both places. */
export async function sight(tx: OrgTx, by: UnitsActor, { from, to }: { from: string; to: string }): Promise<StudioUnitSight> {
  const open = async (place: string): Promise<Place> => (placeOf(place) === null ? null : openUnit(tx, by, place))
  return sightOf(tx, seenAt(await open(from)), seenAt(await open(to)))
}

const PLACED = {
  project: { action: 'studio.project.placed', type: 'studio_project' }, runtime: { action: 'studio.runtime.placed', type: 'studio_runtime' },
  text: { action: 'studio.text.placed', type: 'studio_text' }, store: { action: 'studio.store.placed', type: 'studio_store_entry' },
} as const
const ACTIONS = { project: 'studio.project.share', runtime: 'studio.runtime.manage', text: 'studio.package.edit', store: 'studio.store.approve' } as const
/** The right on the things of a unit that somebody needs to take one of them out of it. */
const TO_TAKE = { runtime: 'manage', text: 'change', store: 'release' } as const

/**
 * Puts something into another unit, or gives it to the whole organisation. A project: for whoever manages it. The rest: for whoever may change
 * such things where it is. And always for whoever may change things in the unit into which it comes.
 */
export async function place(env: UnitsEnv, tx: OrgTx, by: UnitsActor, thing: Thing, id: string, { unitId, was }: StudioUnitPlace): Promise<StudioUnitPlaced> {
  await holdTree(tx, 'use')
  const now = await holdThing(tx, thing, id)
  if (now === undefined) throw new ApiError('not_found')
  if (thing === 'runtime') {
    const runtime = await findRuntime(tx, id)
    if (runtime?.isTrial) throw ofTrial()
    if (runtime?.isHosted) throw ofHosted()
  }
  const action = ACTIONS[thing]
  // somebody may have taken the right away while this waited
  if (thing === 'project') {
    const studioProject = await studioProjectGrant(tx, id, by.userId, by.role)
    if (!studioProject) throw new ApiError('not_found')
    if (!allowsInProject({ role: by.role, studioProject }, action)) throw noProjectRight(action, id)
  } else await requireIn(tx, by, now, TO_TAKE[thing], action)
  const to = await requireIn(tx, by, unitId, 'change', action)
  if (now !== unitId) {
    if (now !== was) throw meanwhile()
    await placeThing(tx, thing, id, unitId)
    await record(env, tx, by, PLACED[thing].action, { type: PLACED[thing].type, id }, { from: now, to: unitId })
  }
  return { unit: to && { id: to.id, name: to.name } }
}
