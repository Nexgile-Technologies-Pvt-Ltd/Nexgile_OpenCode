/** Which of the parts that a search has found are in its answer, and in which order, as the settings of a knowledge base say it (KBS-4). The numbers are made in order.ts. */
import type { Aged, HowAge, Weighed } from './age.ts'
import type { Joined } from './join.ts'
import { byAge, notTwice, samenessOf, type Scale, scoreOf, UNKNOWN_SCALE, withSecondOrder } from './order.ts'
import type { NotSorted, ReadAgain } from './second-reader.ts'

/** The part of the settings of a base that says in which order what was found comes, and what of it. */
export interface HowToOrder {
  /** What the meaning counts beside the words, from 0 to 1. Only for `both`. */
  meaning: number
  /** A part with a lower score is not in the answer, and is named in `under`. */
  least: number
  /** What says the same as a better part comes behind what says something else. */
  once: boolean
  /** A second model reads the best ones again. */
  sort: boolean
  /** Newer documents count more. Null or left out: the age of a document does not count. */
  age?: HowAge | null
}

/** One part of the two lists. `aged`: when the age counted. */
export type Found<Hit> = Joined<Hit> & { likeness: number | null; aged?: Aged }
export interface Best<Hit> {
  shown: Found<Hit>[]
  /** They made room for others, because a better part says the same. */
  alike: Found<Hit>[]
  /** Those with less than the lowest score, the best first. */
  under: Found<Hit>[]
  /** More parts have enough. */
  more: boolean
  sortedBy: string | null
  notSorted: NotSorted | null
}

export interface HowBest<Hit> extends Omit<HowToOrder, 'meaning' | 'age'> {
  /** 0: only the words count. 1: only the meaning. */
  weight: number
  limit: number
  /** Of the model whose vectors were compared. Null: nobody has measured it. */
  scale: Scale | null
  /** It has a code of the question, and comes before all others. */
  isFirst(hit: Hit): boolean
  /** Null: there is none here. */
  vectorOf(hit: Hit): Float32Array | null
  again(hits: Hit[]): Promise<ReadAgain>
  /** Null: the age of a document does not count. */
  weighs?: ((hit: Hit) => Weighed) | null
}

/** What the words count when the meaning counts `weight`, and the other way round. */
export const weightsOf = (weight: number): { words: number; meaning: number } => ({ words: Math.min(1, 2 * (1 - weight)), meaning: Math.min(1, 2 * weight) })

export async function bestOf<Hit extends { text: string; weighed: number }>(joined: readonly Found<Hit>[], { weight, limit, scale: measured, least, once, sort, vectorOf, again, weighs = null, ...how }: HowBest<Hit>): Promise<Best<Hit>> {
  const scale = measured ?? UNKNOWN_SCALE
  const scored = joined.map((one) => ({ ...one, isFirst: weight < 1 && how.isFirst(one.hit), score: scoreOf({ share: one.hit.weighed, likeness: one.likeness }, weight, scale) }))
  // the numbers of a model that nobody has measured say less than the places in its list, and those of the words less than their order
  if (weight > 0 && measured) scored.sort((a, b) => Number(b.isFirst) - Number(a.isFirst) || b.score - a.score)
  let enough = scored.filter(({ score }) => score >= least)
  const under = scored.filter(({ score }) => score < least).sort((a, b) => b.score - a.score)

  let [sortedBy, notSorted]: [string | null, NotSorted | null] = [null, null]
  // of one part, there is nothing to put in order
  if (sort && enough.length > 1) {
    const read = await again(enough.map(({ hit }) => hit))
    if ('why' in read) notSorted = read.why
    else {
      sortedBy = read.model
      enough = withSecondOrder(enough, read.scores).sort((a, b) => Number(b.isFirst) - Number(a.isFirst))
    }
  }
  // after the words, the meaning and the second model, and with the lowest weight: a very good old part still stands before a bad new one
  if (weighs) enough = byAge(enough, ({ hit }) => weighs(hit))
  let shown = enough.slice(0, limit)
  let alike: typeof shown = []
  if (once && enough.length > 1) {
    // the place in the order says how well a part fits, also after somebody else has made it: the first place is worth the highest score
    const fits = enough.map(({ score }) => score).sort((a, b) => b - a)
    const places = notTwice(fits, samenessOf(enough.map(({ hit }) => ({ text: hit.text, vector: vectorOf(hit) })), scale.alike), limit)
    const chosen = new Set(places)
    alike = shown.filter((_, at) => !chosen.has(at))
    shown = places.map((at) => enough[at]!)
  }
  return { shown, alike, under, more: enough.length > limit, sortedBy, notSorted }
}
