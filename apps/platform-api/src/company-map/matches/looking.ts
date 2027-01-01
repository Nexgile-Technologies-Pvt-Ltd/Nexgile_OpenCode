/**
 * ONE-4 (#2444): the next doubtful pairs with their records, as the two sources have them at this moment (docs/agents/matching.md). Both are asked with the rights of the person who looks,
 * as if they had typed the question, and their fields go into this one answer and nowhere else. Is one of the sources away, nothing is shown, because nothing of a record was ever kept.
 */
import { beside, type Field, outcomesOf } from '@nexgile/data-across/match'
import type { MapMatchAnswer, MapMatchLook, MapMatchLooked } from '@nexgile/platform-client'
import type { AnswerOfPair, AnswerRow } from './answers.ts'
import { type Kept, type NextPair, nextPairs } from './deciding.ts'
import { keyOf, openList, partsOfKey, readRecords } from './lists.ts'
import type { MatchOf } from './run.ts'
import { type Viewer } from './view.ts'
import type { MatchEnv } from './work.ts'
import { NoMatch } from './why.ts'

export const keysOf = ({ match }: Pick<Kept, 'match'>, { left, right }: { left: string; right: string }) => ({ from: partsOfKey(left, match.from.key.length), to: partsOfKey(right, match.to.key.length) })
export const answerView = (kept: Pick<Kept, 'match'>, answer: AnswerRow & Pick<AnswerOfPair, 'left' | 'right'>): MapMatchAnswer => ({
  id: answer.id, ...keysOf(kept, answer), said: answer.said, person: answer.person.id === null ? null : { id: answer.person.id, name: answer.person.name }, at: new Date(answer.at).toISOString(), asksAgain: answer.asks !== null,
})
/** As a pair is written down: `keyOf` of each side. Null: this is no key of these lists. */
export function placeIn({ from, to }: MatchOf, pair: { from: readonly string[]; to: readonly string[] }): { left: string; right: string } | null {
  return pair.from.length === from.key.length && pair.to.length === to.key.length ? { left: keyOf(pair.from), right: keyOf(pair.to) } : null
}

/** `kept` was looked up for this person just now. The sources are asked outside of any transaction. */
export async function lookAt(env: MatchEnv, viewer: Viewer, kept: Kept, next: Awaited<ReturnType<typeof nextPairs>>, signal: AbortSignal): Promise<MapMatchLook> {
  const { match } = kept
  const { pairs, left, later } = next
  if (pairs.length === 0) return { pairs: [], left, later, why: null }
  const read = async (side: 'from' | 'to', keys: string[]) => readRecords(env, viewer.reader, await openList(env, viewer.reader, match[side]), keys, signal)
  const both = await Promise.allSettled([read('from', pairs.map((pair) => pair.left)), read('to', pairs.map((pair) => pair.right))])
  const failed = both.flatMap((one) => (one.status === 'rejected' ? [one.reason as unknown] : []))
  if (failed.length > 0) {
    const why = failed.find((one) => one instanceof NoMatch)
    if (!why) throw failed[0]
    return { pairs: [], left, later, why: { reason: why.reason, details: { ...why.details } } }
  }
  const [froms, tos] = both.map((one) => (one as PromiseFulfilledResult<Awaited<ReturnType<typeof read>>>).value) as [Awaited<ReturnType<typeof read>>, Awaited<ReturnType<typeof read>>]
  const compared = new Set<Field>(match.from.fields.map(({ as }) => as))
  const looked = (pair: NextPair): MapMatchLooked => {
    const [from, to] = [froms.get(pair.left), tos.get(pair.right)]
    return {
      ...keysOf(kept, pair), result: pair.result, sure: pair.sure, isOneOfSeveral: pair.others > 0, outcomes: outcomesOf(pair.pattern), later: pair.later,
      before: pair.before && answerView(kept, { ...pair.before, left: pair.left, right: pair.right }),
      gone: from && to ? null : from ? 'to' : to ? 'from' : 'both', fields: from && to ? beside(from, to, compared) : [],
    }
  }
  return { pairs: pairs.map(looked), left, later, why: null }
}
