/** What the visitors of an agent may cost in a day (#2177), as a budget of the area among the others: every start asks it, and what runs at work may use at most is set aside. */
import { type Budgets, OF_PUBLIC } from '../budgets/index.ts'
import type { PublicAgentRow } from '../store/index.ts'

/** The answer that uses up the rest comes to its end, so a day costs what the administrator has said and one answer at most. */
export const budgetsOfPublic = (rows: ReadonlyArray<Pick<PublicAgentRow, 'name' | 'personId' | 'dayUsd' | 'state'>>): Budgets =>
  Object.fromEntries(rows.filter(({ state }) => state === 'open').map(({ name, personId, dayUsd }) => [`${OF_PUBLIC}${name}`, { for: 'person', person: personId, per: 'day', money: dayUsd, atEnd: 'refuse' }]))
