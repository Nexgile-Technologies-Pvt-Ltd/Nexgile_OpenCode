/**
 * What a person needs to put something into a unit (ORG-3, docs/agents/units.md): for the units themselves, and for each kind of thing that can
 * belong to one.
 */
import type { OrgTx } from '@nexgile/db'
import { studioRightHolds, type StudioProjectRight } from '@nexgile/platform-client'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { findUnit, holdTree, mayOf, workplacesOf, type UnitId, type UnitRow } from './store.ts'

export const noUnit = (): ApiError => new ApiError('not_found', 'There is no such unit.')
export const noUnitRight = (action: string, unitId: UnitId, reason = 'unit_right', message = 'You may not do this in this unit. Whoever manages the unit can.'): AuthzRefusal =>
  new AuthzRefusal(action, reason, 'forbidden', { message, details: { reason }, ...(unitId && { target: { unit_id: unitId } }) })

/** The unit when the person has this right on what belongs to it. Null: the whole organisation, where the role alone counts. */
export async function requireIn(tx: OrgTx, by: { userId: string }, id: UnitId, needs: StudioProjectRight, action: string): Promise<UnitRow | null> {
  if (id === null) return null
  const unit = await findUnit(tx, by.userId, id)
  if (!unit) throw noUnit()
  if (!studioRightHolds(mayOf(unit), needs)) throw noUnitRight(action, id)
  return unit
}

/**
 * The unit of something new, with the tree held, so ask for it before anything else is held. What the person said, when they may change things
 * there. Without a word: where that is from which it is made (`from`), else the only unit in which they work. With several the answer is a
 * question, and also when something of a unit would come to the whole organisation: what is meant for one unit must not be seen by another.
 */
export async function unitForNew(tx: OrgTx, { userId }: { userId: string | null }, said: UnitId | undefined, action: string, from: UnitId = null): Promise<UnitId> {
  // a program that acts for nobody works for the whole organisation, and sees no unit
  if (userId === null) {
    if (said) throw noUnit()
    return null
  }
  const by = { userId }
  await holdTree(tx, 'use')
  if (said !== undefined) return (await requireIn(tx, by, said, 'change', action))?.id ?? null
  const there = from === null ? null : await findUnit(tx, by.userId, from)
  if (there && studioRightHolds(mayOf(there), 'change')) return there.id
  const works = await workplacesOf(tx, by.userId)
  if (works.length === 1) return works[0]!.id
  if (works.length === 0) {
    if (from === null) return null
    throw new ApiError('validation_failed', 'This comes from a unit. Say to which unit the new one belongs, or that it is for the whole organisation.', { details: { reason: 'which_unit', field: 'unitId', units: [] } })
  }
  throw new ApiError('validation_failed', 'You work in several units. Say to which one this belongs.', { details: { reason: 'which_unit', field: 'unitId', units: works } })
}
