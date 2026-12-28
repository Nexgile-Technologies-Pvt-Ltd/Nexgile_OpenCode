/**
 * What of a text can hurt people: for each subject and level, how many of its sentences. The small model gives each sentence a chance for each of
 * them; here it is said from which chance on it counts.
 */
import { CONTENT_HARMS, type ContentHarm, HARM_LEVELS, type HarmLevel } from '../../contracts/index.ts'
import { featuresOfText } from './features.ts'
import { chancesOfHarm, type HarmWeights } from './model.ts'
import { stretchesOf } from './sentences.ts'

/** How many sentences there are of each subject and level: `hate` low, medium, high, `threats` low and so on. */
export type HarmCounts = readonly number[]
export const NO_HARMS: HarmCounts = Array.from({ length: CONTENT_HARMS.length * HARM_LEVELS.length }, () => 0)

export const countOf = (counts: HarmCounts, harm: ContentHarm, level: HarmLevel): number => counts[CONTENT_HARMS.indexOf(harm) * HARM_LEVELS.length + HARM_LEVELS.indexOf(level)]!

/** The level of each subject in one stretch of text; -1: nothing of it. */
export function levelsIn(text: string, weights: HarmWeights): Int8Array<ArrayBuffer> {
  const chances = chancesOfHarm(featuresOfText(text), weights)
  const levels = new Int8Array(CONTENT_HARMS.length).fill(-1)
  for (let harm = 0; harm < CONTENT_HARMS.length; harm++) {
    // it is of a level when it is of the levels below it, too
    for (let level = 0; level < HARM_LEVELS.length && chances[harm * HARM_LEVELS.length + level]! >= weights.sure[harm * HARM_LEVELS.length + level]!; level++) levels[harm] = level
  }
  return levels
}

/** In a long text there is a place to rest behind each sentence. */
export function* findHarms(text: string, weights: HarmWeights): Generator<void, HarmCounts> {
  const counts = NO_HARMS.slice()
  /** What the last two sentences hold by themselves. */
  let [before, last] = [new Int8Array(CONTENT_HARMS.length).fill(-1), new Int8Array(CONTENT_HARMS.length).fill(-1)]
  let end = 0
  const add = (harm: number, level: number, by: number) => {
    if (level >= 0) counts[harm * HARM_LEVELS.length + level]! += by
  }
  for (const stretch of stretchesOf(text)) {
    const levels = levelsIn(text.slice(stretch.start, stretch.end), weights)
    const isPair = stretch.end === end
    if (!isPair) [before, last] = [last, levels]
    for (let harm = 0; harm < levels.length; harm++) {
      if (!isPair) add(harm, levels[harm]!, 1)
      // two sentences that say more together than each of them: `The pills are here. I will take them all.`
      else if (levels[harm]! > Math.max(before[harm]!, last[harm]!)) {
        add(harm, last[harm]!, -1)
        add(harm, (last[harm] = levels[harm]!), 1)
      }
    }
    end = stretch.end
    yield
  }
  return counts
}
