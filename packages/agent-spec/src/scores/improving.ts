/** When a step `improve` has an answer that is good enough, and when it stops without one (FLW-6). */
import { rangeOfScale } from '../schema/judges.ts'
import { compareDecimals } from '../schema/data.ts'
import type { ImproveStep } from '../schema/workflows.ts'
import { USUAL_WITHOUT_GAIN } from '../schema/workflows.ts'
import type { AnyJudge } from '../judges/resolve.ts'

/** The scale on which the answers of a step are scored. */
export interface ScoreScale {
  least: number
  most: number
  /** The judges count in different ways, so each result is counted in percent of its own scale. */
  isPercent: boolean
}

/** A check that comes with the program says yes or no. */
const rangeOf = (judge: AnyJudge): { least: number; most: number } => (judge.kind === 'program' ? { least: 0, most: 1 } : rangeOfScale(judge.scale))

export function scaleOfJudges(judges: readonly AnyJudge[]): ScoreScale {
  const [first, ...others] = judges.map(rangeOf)
  const isSame = others.every(({ least, most }) => least === first!.least && most === first!.most)
  return isSame ? { ...first!, isPercent: false } : { least: 0, most: 100, isPercent: true }
}

/** The mean of what the judges say, with two digits after the point at most and rounded down: "4.66". `results` stand in the order of `judges`. */
export function meanOfJudges(judges: readonly AnyJudge[], results: readonly number[]): string {
  const { isPercent } = scaleOfJudges(judges)
  const each = results.map((result, index) => {
    const { least, most } = rangeOf(judges[index]!)
    return isPercent ? ((result - least) / (most - least)) * 100 : result
  })
  const hundredths = Math.floor((each.reduce((total, one) => total + one, 0) / each.length) * 100 + 1e-6)
  return `${Math.floor(hundredths / 100)}${hundredths % 100 === 0 ? '' : `.${String(hundredths % 100).padStart(2, '0').replace(/0$/, '')}`}`
}

/** Why no other round follows. `budget`: an answer or its score would have cost more than is left. */
export const STOPS_OF_IMPROVE = ['good', 'most', 'no_gain', 'budget'] as const
export type StopOfImprove = (typeof STOPS_OF_IMPROVE)[number]

/** What has happened so far. */
export interface Rounds {
  /** The answers that were asked for, also those that failed. */
  made: number
  /** The best score so far, or null. */
  best: string | null
  /** The rounds in a row that brought no better answer. */
  withoutGain: number
  /** The budget has stopped an answer or a score. */
  isSpent: boolean
}

export const NO_ROUNDS: Rounds = { made: 0, best: null, withoutGain: 0, isSpent: false }

/** `scores`: of the answers of this round. Null: it failed, or nobody could score it. */
export function afterRound(before: Rounds, scores: ReadonlyArray<string | null>, isSpent: boolean): Rounds {
  const best = scores.reduce((highest, one) => (one !== null && (highest === null || compareDecimals(one, highest) > 0) ? one : highest), before.best)
  return { made: before.made + scores.length, best, withoutGain: best === before.best ? before.withoutGain + 1 : 0, isSpent: before.isSpent || isSpent }
}

/** Null: another round follows. */
export function whyStop({ made, best, withoutGain, isSpent }: Rounds, { good_from: goodFrom, max, without_gain: most = USUAL_WITHOUT_GAIN }: Pick<ImproveStep, 'good_from' | 'max' | 'without_gain'>): StopOfImprove | null {
  if (best !== null && compareDecimals(best, goodFrom) >= 0) return 'good'
  if (isSpent) return 'budget'
  if (made >= max) return 'most'
  return withoutGain >= most ? 'no_gain' : null
}
/** How many answers the next round makes. */
export const sizeOfRound = ({ made }: Rounds, { at_once: atOnce, max }: Pick<ImproveStep, 'at_once' | 'max'>): number => Math.min(atOnce, max - made)
