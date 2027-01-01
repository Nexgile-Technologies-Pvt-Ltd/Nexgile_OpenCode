/**
 * DRF-5 (#2450): what a change would make of the questions whose answer somebody knows (PRV-2). Most changes say how something is counted: then each question that goes over the changed entry is counted
 * as the last time, with the changed map, and no model is needed. A change of words is another matter: nothing is counted otherwise, and only whoever reads the words can ask another question. Of
 * these the likeliest ones are asked anew with the model.
 *
 * It is the first look and not the last one: what is approved is asked with all questions before it counts (quality/gate.ts).
 */
import type { Change } from '@nexgile/agent-ontology/repairs'
import { fold } from '@nexgile/agent-spec/asked'
import { ApiError } from '../../http/errors.ts'
import type { OpenSources } from '../access.ts'
import { nameOf } from '../needs.ts'
import { type Judged, judge } from '../quality/judge.ts'
import { type Asker, Away, knownOfPage } from '../quality/known.ts'
import { type CountedQuestion, countedQuestions } from '../quality/store.ts'
import type { TriedMap } from '../tried.ts'
import { askAnew, countWith, type MapHere, restsOf } from './count.ts'
import type { WrongEnv } from './env.ts'

/** So many are counted again for one change, and so many are asked anew with the model. */
const MOST_COUNTED = 60
const MOST_ASKED = 6
const AT_ONCE = 3

export interface OnKnown { better: string[]; worse: string[]; /** What the questions to the model cost. Null: nobody knows its price. */ usd: number | null }
export interface KnownTry {
  env: WrongEnv
  asker: Asker
  here: MapHere
  tried: TriedMap
  /** The entries as they can be asked with the change. */
  after: MapHere['open']
  changes: readonly Change[]
  isOfWords: boolean
  timeZone: string
  mayGoOn: () => Promise<boolean>
  signal: AbortSignal
}

const wordsOf = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]{3,}/gu) ?? []
/** The words that come to an entry or leave it. */
function wordsIn(changes: readonly Change[], here: MapHere): Set<string> {
  const all = changes.flatMap(({ kind, id, set }) => Object.entries(set).flatMap(([path, value]) => [JSON.stringify(value) ?? '', JSON.stringify(here.entries.get(nameOf({ kind, id }))?.content[path.split('.')[0]!]) ?? '']))
  return new Set(all.flatMap(wordsOf))
}

export async function onKnown({ env, asker, here, tried, after, changes, isOfWords, timeZone, mayGoOn, signal }: KnownTry, open: OpenSources): Promise<OnKnown> {
  const found: OnKnown = { better: [], worse: [], usd: 0 }
  const all = await env.db.withOrg(asker.orgId, (tx) => countedQuestions(tx, open, 1_000), { name: 'map_wrong.known' })
  const changed = new Set(changes.map(nameOf))
  const goesOver = ({ connectionId, plan }: CountedQuestion): boolean => connectionId === null && [here.open, after].some((map) => restsOf(plan.statement, map, env.now())?.rests.some((key) => changed.has(nameOf(key))) === true)
  const words = isOfWords ? wordsIn(changes, here) : new Set<string>()
  const likely = ({ question }: CountedQuestion): number => wordsOf(question).filter((word) => words.has(word)).length
  const those = isOfWords
    ? all.map((one) => ({ one, n: likely(one) + (goesOver(one) ? 1 : 0) })).filter(({ n }) => n > 0).toSorted((a, b) => b.n - a.n).slice(0, MOST_ASKED).map(({ one }) => one)
    : all.filter(goesOver).slice(0, MOST_COUNTED)

  const verdictOf = async (one: CountedQuestion, mapAt: TriedMap | undefined): Promise<Judged['verdict'] | null> => {
    const known = one.known.kind === 'page' ? (one.pageId === null ? null : await knownOfPage(env, asker, one.pageId, signal)) : one.known
    if (known === null) return null
    if (isOfWords) {
      const { answer, usd } = await askAnew(env, asker, { question: one.question, timeZone, mapAt }, { mayGoOn, signal })
      found.usd = found.usd === null || usd === null ? null : found.usd + usd
      return answer && judge(answer, known).verdict
    }
    const counted = await countWith(env, asker, { query: one.plan.statement, plan: one.plan, mapAt }, signal)
    return judge(counted.card ? { result: 'card', card: counted.card } : { result: 'no', card: null, no: counted.no }, known).verdict
  }
  const isWorse = (verdict: Judged['verdict'] | null): boolean => verdict !== null && verdict !== 'right' && verdict !== 'failed'
  const isFault = async (one: CountedQuestion): Promise<boolean> => (await verdictOf(one, undefined)) === 'right'
  const left = [...those]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let one = left.shift(); one; one = left.shift()) {
      signal.throwIfAborted()
      try {
        const verdict = await verdictOf(one, tried)
        // nor is it its merit, when a model says what is right without it too by now
        if (verdict === 'right' && one.verdict !== 'right') { if (!isOfWords || isWorse(await verdictOf(one, undefined))) found.better.push(one.id) }
        // the rows can have changed since it was measured, and a model says something else another time: that is not the fault of the change. So a model has to be wrong with it and right without it, twice
        else if (isWorse(verdict) && one.verdict === 'right' && (await isFault(one)) && (!isOfWords || (isWorse(await verdictOf(one, tried)) && (await isFault(one))))) found.worse.push(one.id)
      } catch (error) {
        // one question alone that cannot be asked now says nothing about the change
        if (!(error instanceof Away) && !(error instanceof ApiError)) throw error
      }
    }
  }))
  return found
}
