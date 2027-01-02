/**
 * Who may decide a request. Pure: the caller reads the person's roles as they are at this moment, inside the transaction that writes the
 * decision, and never takes them from a session.
 *
 * A package names whom it asks as `role:finance-lead` or `person:mia@acme.test`. Inside, a role is its bare name and a person keeps the
 * prefix (`whoOf`), so that no role can have the name of a person.
 */

/** `role:finance-lead` and `finance-lead` are the same; a person is known by an id or an email address, and addresses do not differ by case. */
export const whoOf = (named: string): string => (named.startsWith('role:') ? named.slice('role:'.length) : named.startsWith('person:') ? named.toLowerCase() : named)

/** The id or the address when somebody is asked by name, and null for a role. */
export const personIn = (named: string | null): string | null => (named?.startsWith('person:') ? named.slice('person:'.length) : null)

/** The names of a person beside their roles, the same in every area. */
export const ownNamesOf = ({ id, email }: Pick<PersonNow, 'id' | 'email'>): string[] => [`person:${id}`.toLowerCase(), ...(email === null ? [] : [`person:${email}`.toLowerCase()])]

/** Every name under which a person can be asked in this area. Without any role here a person is nobody here, also when a package names them. */
export function namesOf(person: PersonNow): string[] {
  if (person.roles.length === 0) return []
  return [...person.roles, ...ownNamesOf(person)]
}

export interface Asked {
  /** As `whoOf` gives it. */
  role: string
  standInRole: string | null
  /** Whether the stand-in was asked: at the deadline, or earlier because somebody gave the request to them. */
  standInAsked: boolean
  /** Who started it or in whose name it happens. */
  excluded: ReadonlyArray<string>
  /** The reason with which the package lets them approve it all the same, or null. */
  ownAllowed: string | null
  /** Who wanted this instead of an earlier request. */
  wantedBy: ReadonlyArray<string>
}

export interface PersonNow {
  id: string
  /** Has an account here and was not turned off. */
  active: boolean
  email: string | null
  /** The roles that the person has in the area now. */
  roles: ReadonlyArray<string>
}

export type MayNot =
  | 'not_here' // no account in this Runtime, or turned off
  | 'not_asked' // has not the role, or has it no more
  | 'not_yet' // the stand-in, before the deadline
  | 'own' // started it, or it happens in their name
  | 'wanted' // wanted this instead of an earlier request

export type MayDecide = { may: true; role: string; ownReason: string | null } | { may: false; why: MayNot }

/**
 * The order matters for the sentence that the person reads: "this is not for you" comes before "you started it", so that nobody learns
 * who started a run by pressing a button.
 */
export function mayDecide(asked: Asked, person: PersonNow): MayDecide {
  if (!person.active) return { may: false, why: 'not_here' }
  const names = namesOf(person)
  const first = names.includes(asked.role)
  const second = asked.standInRole !== null && names.includes(asked.standInRole)
  if (!first && !second) return { may: false, why: 'not_asked' }
  if (!first && !asked.standInAsked) return { may: false, why: 'not_yet' }
  // What a person wanted instead is their own request now: no package can allow them to approve it
  if (asked.wantedBy.includes(person.id)) return { may: false, why: 'wanted' }
  const own = asked.excluded.includes(person.id)
  if (own && asked.ownAllowed === null) return { may: false, why: 'own' }
  return { may: true, role: first ? asked.role : asked.standInRole!, ownReason: own ? asked.ownAllowed : null }
}
