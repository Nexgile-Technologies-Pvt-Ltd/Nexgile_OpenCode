/**
 * Who answers when somebody tries a draft (`../tries`): made-up people. What a try asks goes to a role that nobody has, so it stands in no
 * inbox and nobody gets an email. The testers have this role and no other, so they decide nothing else. Two of them, because an action can
 * need the yes of two people.
 */
import { sha256 } from '../store/objects.ts'
import { getPersonInArea, isPublicOpen, publicIdOf, type AreaTx, type PersonInArea } from '../store/index.ts'

/** No role of an area has a colon in its name. */
export const TESTER_ROLE = 'try:tester'
/** The id of a person is a UUID, so none of them is a real one. */
export const TESTERS = ['try:1', 'try:2'] as const

/**
 * Whoever talks with an agent of a draft does it as a made-up person who has the roles that they choose (`../tries/talk.ts`). The roles stand in
 * the id and nowhere else, so this person is in no list of people of the area, and what they see is what the area shows to these roles. One with a
 * name or an address of their own is somebody else than one without: a digest of both stands behind the roles.
 */
const PLAYED = 'try:as:'
/** The people with something in it that somebody typed, for `forgetPlayedPeople`. */
export const PLAYED_WITH_NAME = `${PLAYED}%:%`
export interface PlayedPerson {
  id: string
  name: string
  email: string
}
export function playedPerson(roles: readonly string[], { name, email }: { name?: string | undefined; email?: string | undefined } = {}): PlayedPerson {
  const own = name === undefined && email === undefined ? '' : `:${sha256(JSON.stringify([name ?? null, email ?? null])).slice(0, 16)}`
  return {
    id: `${PLAYED}${[...new Set(roles)].toSorted().join('+')}${own}`,
    name: name ?? `Somebody with the role ${roles.join(', ')}`,
    email: email ?? 'somebody@example.test',
  }
}
const rolesPlayed = (told: string): string[] => told.split(':')[0]!.split('+')
const rolesOf = (personId: string): string[] | null => ((TESTERS as readonly string[]).includes(personId) ? [TESTER_ROLE] : personId.startsWith(PLAYED) ? rolesPlayed(personId.slice(PLAYED.length)) : null)
/** The role of the made-up person who is asked by their id, as a package names it. Null: nobody is asked by their id, or it is a real one. */
export const roleOfPlayed = (personId: string): string | null => (personId.startsWith(PLAYED) ? (rolesPlayed(personId.slice(PLAYED.length))[0] ?? null) : null)

/** What the visitors of an agent for people without an account may do (#2177), as long as it is open. No list of people has them. */
export const VISITORS_ROLE = 'visitor'

/** `getPersonInArea`, also for the made-up people of a try and for the visitors of an open agent. */
export async function personIn(tx: AreaTx, personId: string, now: Date | null = null): Promise<PersonInArea | null> {
  const person = await getPersonInArea(tx, personId, now)
  const publicId = publicIdOf(personId)
  if (publicId !== null) return person && { ...person, roles: (await isPublicOpen(tx, publicId)) ? [VISITORS_ROLE] : [] }
  const roles = person && rolesOf(personId)
  return roles ? { ...person!, roles } : person
}
