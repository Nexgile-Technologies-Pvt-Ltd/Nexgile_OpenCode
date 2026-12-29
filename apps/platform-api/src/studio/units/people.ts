/**
 * Who may do what in a unit (ORG-3, docs/agents/units.md). A place in a unit holds for all units below it, and never gives more than the role in
 * the organisation does.
 *
 * - Whoever looks after the people of a unit gives and takes places in it and below. Only whoever manages the unit gives and takes `manage`.
 * - Nobody gives themselves more than they have, in no unit and through no group: when a change would do that, it is refused as a whole.
 * - A unit can be without an administrator. Then those of the unit above look after it, and at the top Owners and Admins. When the last one
 *   goes or gives it up, they hear so (alone.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_UNIT_LIMITS as L, type StudioUnitAdd, type StudioUnitChange, type StudioUnitEntry, type StudioUnitFound, type StudioUnitPeople, type StudioUnitRight } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { why } from '../access/service.ts'
import { isThere } from '../access/store.ts'
import { tellGivenUp } from './alone.ts'
import { changePlace, countPlaces, deletePlace, findForUnit, findPlace, insertPlace, listPeople, placeFor, reachOf, readEntry } from './people-store.ts'
import { noUnitRight } from './rights.ts'
import { conflict, meanwhile, openToRun, openUnit, record, type UnitsActor, type UnitsEnv } from './service.ts'
import { holdTree, type UnitRow } from './store.ts'

export async function viewPeople(tx: OrgTx, by: UnitsActor, unitId: string, query: { which: 'administrators' | 'others'; q: string; offset: number }): Promise<StudioUnitPeople> {
  return listPeople(tx, await openUnit(tx, by, unitId), query)
}

export async function find(tx: OrgTx, by: UnitsActor, unitId: string, q: string): Promise<StudioUnitFound> {
  await openToRun(tx, by, unitId, 'people')
  const found = await findForUnit(tx, unitId, q)
  return { found: found.slice(0, L.found), more: found.length > L.found }
}

/** Holds the tree and the people of all units, one after the other: what the person may is asked after everything that came before this. */
async function openToGive(tx: OrgTx, by: UnitsActor, unitId: string): Promise<UnitRow> {
  await holdTree(tx, 'change')
  return openToRun(tx, by, unitId, 'people')
}
/** To give `manage`, or to take it from somebody, is for whoever has it. */
function requireAbove(unit: UnitRow, ...rights: StudioUnitRight[]): void {
  if (rights.includes('manage') && unit.runs < 2) throw noUnitRight('studio.unit.manage', unit.id, 'needs_manage', 'Only somebody who manages all of this unit can do that.')
}

/** Does it, and refuses it when the person has more in any unit afterwards than before. */
async function withoutMore(tx: OrgTx, by: UnitsActor, unitId: string, work: () => Promise<void>): Promise<void> {
  const before = await reachOf(tx, by.userId)
  await work()
  for (const [id, now] of await reachOf(tx, by.userId)) {
    const was = before.get(id)
    if (!was || now.may > was.may || now.runs > was.runs) throw noUnitRight('studio.unit.manage', unitId, 'own_right', 'Nobody can give themselves more than they have. Somebody who manages the unit can do that for you.')
  }
}

export async function addPerson(env: UnitsEnv, tx: OrgTx, by: UnitsActor, unitId: string, { kind, id: whoId, may, reason }: StudioUnitAdd): Promise<StudioUnitEntry> {
  const unit = await openToGive(tx, by, unitId)
  requireAbove(unit, may)
  const there = await placeFor(tx, unitId, { kind, id: whoId })
  if (there?.may === may) return readEntry(tx, there.id)
  if (there) throw conflict('already_there', 'This person or group has a place in the unit already, with another right.', { may: there.may })
  if (!(await isThere(tx, { kind, id: whoId }))) throw new ApiError('not_found', kind === 'person' ? 'There is no such person in the organisation.' : 'There is no such group in the organisation.', { details: { reason: 'who_not_found' } })
  if ((await countPlaces(tx, unitId)) >= L.entries) throw new ApiError('limit_reached', `A unit can name at most ${L.entries} people and groups. Make a group of some of them.`, { details: { limit: 'org_unit_people', max: L.entries } })
  const id = Bun.randomUUIDv7()
  await withoutMore(tx, by, unitId, () => insertPlace(tx, { id, unitId, who: { kind, id: whoId }, may, by: by.userId, at: new Date(env.now()) }))
  await record(env, tx, by, 'studio.unit.given', { type: 'org_unit', id: unitId }, { kind, whoId, may, was: null, ...why(reason) })
  return readEntry(tx, id)
}

export async function changePerson(env: UnitsEnv, tx: OrgTx, by: UnitsActor, unitId: string, entryId: string, { may, was, reason }: StudioUnitChange): Promise<StudioUnitEntry> {
  const unit = await openToGive(tx, by, unitId)
  const entry = await findPlace(tx, unitId, entryId)
  if (!entry) throw meanwhile()
  if (entry.may !== may) {
    if (entry.may !== was) throw meanwhile()
    requireAbove(unit, may, entry.may)
    await withoutMore(tx, by, unitId, () => changePlace(tx, entryId, may))
    await tellGivenUp(tx, env, by, unit)
    await record(env, tx, by, 'studio.unit.given', { type: 'org_unit', id: unitId }, { kind: entry.kind, whoId: entry.whoId, may, was, ...why(reason) })
  }
  return readEntry(tx, entryId)
}

export async function removePerson(env: UnitsEnv, tx: OrgTx, by: UnitsActor, unitId: string, entryId: string, reason?: string): Promise<void> {
  const unit = await openToGive(tx, by, unitId)
  const entry = await findPlace(tx, unitId, entryId)
  if (!entry) throw new ApiError('not_found', 'This person or group has no place in the unit any more.', { details: { reason: 'entry_gone' } })
  requireAbove(unit, entry.may)
  await deletePlace(tx, entryId)
  await tellGivenUp(tx, env, by, unit)
  await record(env, tx, by, 'studio.unit.taken_away', { type: 'org_unit', id: unitId }, { kind: entry.kind, whoId: entry.whoId, was: entry.may, ...why(reason) })
}
