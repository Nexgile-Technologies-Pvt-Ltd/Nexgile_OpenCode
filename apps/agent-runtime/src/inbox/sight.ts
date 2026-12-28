/**
 * Who may open an approval or a question, and whether they see its values (`people/sight.ts` of the library). What somebody may not see leaves
 * the server empty, with the reason, so that no page has to hide anything.
 */
import type { PersonInArea } from '@nexgile/agent-runtime/store'
import { z } from 'zod'

export { mayAnswerNow, mayDecideNow, sightOfApproval, sightOfQuestion } from '@nexgile/agent-runtime/people'

/**
 * - `not_yet`: the person stands in, and is not asked before the deadline
 * - `no_right`: the person started it or decided about it once, and has not the role that it waits for
 * - `deleted`: the personal data of the case was deleted
 */
export const Sight = z.enum(['shown', 'not_yet', 'no_right', 'deleted'])
export type Sight = z.output<typeof Sight>

/** Who looks after the runs of an area: a new link for somebody outside, or no link any more. */
export const mayCare = (person: PersonInArea): boolean => person.active && person.roles.includes('operator')
