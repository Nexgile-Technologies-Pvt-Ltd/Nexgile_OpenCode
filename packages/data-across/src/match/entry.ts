/**
 * A match as an entry of the company map: which two lists, by which fields, from where on a pair is sure. Somebody approves it, and from then on a question may go from the one list to
 * the other. What a run found, and whether its pairs are kept, stands beside the entry and not in it, so a new client does not make a new entry.
 *
 * Its format is the one of a package (`ontology/matches/<id>.yaml`), because an agent in a Runtime matches the same two lists (#2511).
 */
import { bordersOfMatch, type MatchField } from '@nexgile/agent-spec/schema'
import type { Borders } from './decide.ts'
import type { Field } from './fields.ts'

export { MatchSchema as MatchEntrySchema, type Match as MatchEntry } from '@nexgile/agent-spec/schema'

/** What a list is compared by is the same here and in the format. Another one on either side is an error of types. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
const IS_SAME: Same<Field, MatchField> = true
void IS_SAME

export const bordersOf: (entry: { sure?: string; look?: string }) => Borders = bordersOfMatch
