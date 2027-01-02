/**
 * USE-3 (#2467): a source can keep only its last rows, such as those of 90 days. What a page over the company map had counted before stands on it then with the numbers of that time, and the card says
 * so (`withOlder`). Whether rows are gone, or are only counted in another way now, no number says. So the sources are asked for the first day of which they have rows, by the question of a person like
 * any other, and only where something can be lost.
 */
import type { DataAnswerCard } from '@nexgile/platform-client'
import type { DataEnv } from '../../data-connections/env.ts'
import type { KeptCard } from '../../data-connections/pages.ts'
import { mayHaveLost, withOlder } from '@nexgile/shared/databases/answer-words'
import { daysOfFacts, firstDayOfAll } from '../ask/since.ts'
import { type AskingMap, lookInMap } from '../ask/with-map.ts'

/** `kept`: numbers of then that this person may see. What cannot be looked at stays as it was counted now. */
export async function withThoseOfThen(env: DataEnv, asking: AskingMap, { title, question, numbers, days }: { title: string; question: string; numbers: readonly string[]; days: string }, card: DataAnswerCard, kept: KeptCard, signal: AbortSignal): Promise<DataAnswerCard> {
  const asked = daysOfFacts(days)
  if (!mayHaveLost(card, kept, asked)) return card
  // a time is whole only when all of them have it
  const since = await firstDayOfAll(env, asking, { question, numbers, days }, (query) => lookInMap(env, asking, { title: `${title} (since when there are rows)`, query }, signal))
  return since === null ? card : withOlder(card, kept, asked, since)
}
