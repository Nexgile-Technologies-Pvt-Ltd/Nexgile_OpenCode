/**
 * Who may decide a request. Pure: the caller reads the person's roles as they are at this moment, inside the transaction that writes the
 * decision, and never takes them from a session.
 */
import type { NotBecause, NotBy, Who } from './types.ts'

export interface Asked {
  by: Who
  standIn: Who | null
  /** Whether the stand-in was asked: at the deadline, or earlier because somebody gave the request to them. */
  standInAsked: boolean
  notBy: ReadonlyArray<NotBy>
  ownAllowed: { reason: string } | null
}

export interface PersonNow {
  id: string
  /** Has an account here and was not turned off. */
  active: boolean
  /** The roles of the area as the package names them, without `role:`. */
  roles: ReadonlyArray<string>
}

export type MayNot =
  | 'not_here' // no account in this Runtime, or turned off
  | 'not_asked' // has not the role, or has it no more
  | 'not_yet' // the stand-in, before the deadline
  | NotBecause

export type MayDecide = { may: true; as: Who; ownReason: string | null } | { may: false; why: MayNot }

/** Whether `who` means this person. */
export function meansPerson(who: Who, person: PersonNow): boolean {
  return who.startsWith('person:') ? who.slice('person:'.length) === person.id : person.roles.includes(who.slice('role:'.length))
}

/**
 * The order matters for the sentence that the person reads: "this is not for you" comes before "you started it", so that nobody learns
 * who started a run by pressing a button.
 */
export function mayDecide(asked: Asked, person: PersonNow): MayDecide {
  if (!person.active) return { may: false, why: 'not_here' }
  const first = meansPerson(asked.by, person)
  const second = asked.standIn !== null && meansPerson(asked.standIn, person)
  if (!first && !second) return { may: false, why: 'not_asked' }
  if (!first && !asked.standInAsked) return { may: false, why: 'not_yet' }
  const as = first ? asked.by : asked.standIn!
  const mine = asked.notBy.filter(n => n.person === person.id)
  // What a person wanted instead is their own request now: no package can allow them to approve it alone
  if (mine.some(n => n.because === 'changed')) return { may: false, why: 'changed' }
  if (mine.length > 0 && asked.ownAllowed === null) return { may: false, why: mine[0]!.because }
  return { may: true, as, ownReason: mine.length > 0 ? asked.ownAllowed!.reason : null }
}

/**
 * Whether enough people can decide at all. `candidates` are those of the role that is asked now. With fewer than needed the operator is
 * told at once, because waiting for the deadline changes nothing.
 */
export function enoughPeople(asked: Asked, candidates: ReadonlyArray<PersonNow>, needed: number): boolean {
  return new Set(candidates.filter(c => mayDecide(asked, c).may).map(c => c.id)).size >= needed
}
