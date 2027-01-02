/**
 * What one person may do with an approval or a question at this moment, and whether they see its values. The pages of the inbox and the
 * conversations ask here, so that both say the same. When the answer comes, the same is asked once more inside its transaction.
 */
import type { ApprovalRow, PersonInArea, QuestionRow } from '../store/index.ts'
import { mayDecide, type MayDecide, type MayNot, SEES_VALUES, whoOf } from './who.ts'

export { SEES_VALUES }

export const seesAll = (person: PersonInArea): boolean => person.active && SEES_VALUES.some((role) => person.roles.includes(role))

/**
 * - `not_yet`: the person stands in, and is not asked before the deadline
 * - `no_right`: the person started it or decided about it once, and has not the role that it waits for
 */
export type Seen = 'shown' | 'not_yet' | 'no_right'

export const mayDecideNow = (row: Pick<ApprovalRow, 'role' | 'standIn' | 'standInAskedAt' | 'notBy' | 'ownAllowed' | 'wantedBy' | 'neverBy'>, person: PersonInArea): MayDecide =>
  mayDecide({ role: row.role, standInRole: row.standIn, standInAsked: row.standInAskedAt !== null, excluded: row.notBy, ownAllowed: row.ownAllowed, wantedBy: row.wantedBy, neverBy: row.neverBy }, person)

/** Null: the person has nothing to do with it, and is not told that it exists. */
export function sightOfApproval(may: MayDecide, person: PersonInArea, knowsIt: boolean): Seen | null {
  if (seesAll(person) || may.may || may.why === 'own' || may.why === 'wanted') return 'shown'
  if (may.why === 'not_yet') return 'not_yet'
  return knowsIt ? 'no_right' : null
}

type WhoIsAsked = Pick<QuestionRow, 'role' | 'toPeople' | 'standIn' | 'standInAskedAt' | 'neverBy'>
export type MayAnswer = { may: true; role: string; asStandIn: boolean } | { may: false; why: Extract<MayNot, 'not_here' | 'not_asked' | 'not_yet' | 'kept_out'> }

export function mayAnswerNow(row: WhoIsAsked, person: PersonInArea): MayAnswer {
  if (!person.active) return { may: false, why: 'not_here' }
  if (row.toPeople?.includes(person.id) && person.roles.length > 0) return { may: true, role: `person:${person.id}`, asStandIn: false }
  const may = mayDecide({ role: whoOf(row.role ?? ''), standInRole: row.standIn, standInAsked: row.standInAskedAt !== null, excluded: [], ownAllowed: null, wantedBy: [], neverBy: row.neverBy }, person)
  if (may.may) return { may: true, role: may.role, asStandIn: row.role !== null && may.role !== row.role }
  return { may: false, why: may.why === 'own' || may.why === 'wanted' ? 'not_asked' : may.why }
}

/** As `sightOfApproval`. `askedBy`: of a question that an approver has asked back. */
export function sightOfQuestion(may: MayAnswer, person: PersonInArea, row: { askedBy: string | null; answeredBy: string | null }): Seen | null {
  if (seesAll(person) || may.may) return 'shown'
  if (may.why === 'not_yet') return 'not_yet'
  return row.askedBy === person.id ? 'shown' : row.answeredBy === person.id ? 'no_right' : null
}
