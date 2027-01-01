/** What of a text may leave when nobody can be asked about it: a question of a search, or an entry that is carried to another service. */
import type { ContentChecks, ContentPlace, Json } from '../contracts/index.ts'
import { CheckAway } from './check-away.ts'
import { heldHarms } from './harm/held.ts'
import { asksPerson } from './note.ts'

/**
 * Null: nothing of it. What a person would have to allow stays here, as one value or, where it is a whole sentence, all of it. Rejects with `CheckAway`
 * or `MeaningsAway` when somebody who has to look first does not answer.
 */
export async function mayLeave<T extends Json>(checks: Pick<ContentChecks, 'check'>, { value: whole, ...asked }: { areaId: string; caseId: string; place: ContentPlace; value: T; release?: string }): Promise<T | null> {
  const { verdict, value, ...note } = await checks.check({ ...asked, value: whole })
  const away = note.checks?.filter(({ isAway, isForGood }) => isAway && !isForGood).map(({ check }) => check) ?? []
  if (away.length > 0) throw new CheckAway(away)
  return verdict === 'refuse' || heldHarms(note).length > 0 || asksPerson(note) ? null : (value as Json as T)
}
