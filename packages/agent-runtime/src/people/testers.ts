/**
 * Who answers when somebody tries a draft (`../tries`): made-up people. What a try asks goes to a role that nobody has, so it stands in no
 * inbox and nobody gets an email. The testers have this role and no other, so they decide nothing else. Two of them, because an action can
 * need the yes of two people.
 */
import { getPersonInArea, type AreaTx, type PersonInArea } from '../store/index.ts'

/** No role of an area has a colon in its name. */
export const TESTER_ROLE = 'try:tester'
/** The id of a person is a UUID, so none of them is a real one. */
export const TESTERS = ['try:1', 'try:2'] as const

/**
 * Whoever talks with an agent of a draft does it as a made-up person who has the roles that they choose (`../tries/talk.ts`). The roles stand in
 * the id and nowhere else, so this person is in no list of people of the area, and what they see is what the area shows to these roles.
 */
const PLAYED = 'try:as:'
export const playedPerson = (roles: readonly string[]): string => `${PLAYED}${[...new Set(roles)].toSorted().join('+')}`
const rolesOf = (personId: string): string[] | null => ((TESTERS as readonly string[]).includes(personId) ? [TESTER_ROLE] : personId.startsWith(PLAYED) ? personId.slice(PLAYED.length).split('+') : null)

/** `getPersonInArea`, also for the made-up people of a try. */
export async function personIn(tx: AreaTx, personId: string): Promise<PersonInArea | null> {
  const person = await getPersonInArea(tx, personId)
  const roles = person && rolesOf(personId)
  return roles ? { ...person!, roles } : person
}
