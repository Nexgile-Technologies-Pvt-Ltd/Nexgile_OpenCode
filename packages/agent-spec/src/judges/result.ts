/** What came of a judgement: a whole number on the scale of the judge, or that there is none. */
import { rangeOfScale, type JudgeScale } from '../schema/index.ts'

export interface JudgeResult {
  /** The file of the judge, or null for a check that stands in the test. */
  judge: string | null
  title: string
  version: number | null
  /** Null: there is no result. It is never the least one instead. */
  result: number | null
  least: number
  most: number
  goodFrom: number
  good: boolean | null
  reason: string
  /** How many models were asked. 0: a program judged, or there was nothing to judge. */
  asked: number
  costUsd: string
}

/** Two results in percent count as the same when they are so near to each other. */
const NEAR_PERCENT = 10

/** Whether two judges say the same. For percent, both also have to be on the same side of what is good. */
export function judgedAlike(scale: JudgeScale, goodFrom: number, a: number, b: number): boolean {
  if (scale !== 'percent') return a === b
  return Math.abs(a - b) <= NEAR_PERCENT && a >= goodFrom === b >= goodFrom
}

/** The one in the middle. Of two that say nearly the same, the lower one. */
export const middleOf = (results: readonly number[]): number => [...results].sort((a, b) => a - b)[Math.floor((results.length - 1) / 2)]!

/** `4 of 5`, `92 %`, `yes`. */
export function sayResult(scale: JudgeScale, result: number): string {
  if (scale === 'yes_no') return result === 1 ? 'yes' : 'no'
  return scale === 'percent' ? `${result} %` : `${result} of ${rangeOfScale(scale).most}`
}

/** What a scale means, in words for the model and for a page. */
export function judgeText(scale: JudgeScale): string[] {
  if (scale === 'yes_no') return ['yes', 'no']
  if (scale === 'percent') return ['0 to 100 percent']
  return 'points' in scale ? [...scale.points] : scale.levels.map((level, index) => `${index + 1}: ${level}`)
}
