/**
 * Who may open an approval or a question, and whether they see its values. What somebody may not see leaves the server empty, with the
 * reason, so that no page has to hide anything.
 */
import { mayDecide, type MayDecide } from '@nexgile/agent-runtime/people'
import type { ApprovalRow, PersonInArea, Role } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { VALUES_FOR } from '../runs/may-see.ts'

/**
 * - `not_yet`: the person stands in, and is not asked before the deadline
 * - `no_right`: the person started it or decided about it once, and has not the role that it waits for
 * - `deleted`: the personal data of the case was deleted
 */
export const Sight = z.enum(['shown', 'not_yet', 'no_right', 'deleted'])
export type Sight = z.output<typeof Sight>

export const seesAll = (person: PersonInArea): boolean => person.active && VALUES_FOR.some((role: Role) => person.roles.includes(role))

/** Who looks after the runs of an area: a new link for somebody outside, or no link any more. */
export const mayCare = (person: PersonInArea): boolean => person.active && person.roles.includes('operator')

export function mayDecideNow(row: Pick<ApprovalRow, 'role' | 'standIn' | 'standInAskedAt' | 'notBy' | 'ownAllowed' | 'wantedBy'>, person: PersonInArea): MayDecide {
  return mayDecide({ role: row.role, standInRole: row.standIn, standInAsked: row.standInAskedAt !== null, excluded: row.notBy, ownAllowed: row.ownAllowed, wantedBy: row.wantedBy }, person)
}

/** Null: the person has nothing to do with it, and is not told that it exists. */
export function sightOf(may: MayDecide, person: PersonInArea, knowsIt: boolean): Sight | null {
  if (seesAll(person) || may.may || may.why === 'own' || may.why === 'wanted') return 'shown'
  if (may.why === 'not_yet') return 'not_yet'
  return knowsIt ? 'no_right' : null
}
