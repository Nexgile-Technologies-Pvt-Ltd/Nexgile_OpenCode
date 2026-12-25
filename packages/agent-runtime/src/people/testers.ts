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

export async function personIn(tx: AreaTx, personId: string): Promise<PersonInArea | null> {
  const person = await getPersonInArea(tx, personId)
  return person && (TESTERS as readonly string[]).includes(personId) ? { ...person, roles: [TESTER_ROLE] } : person
}
