/** What came of a judgement: a whole number on the scale of the judge, or that there is none. */
import { rangeOfScale, type JudgeScale, type Severity } from '../schema/index.ts'
import { type JudgePoint, type SeenWork, titleOfCall } from './seen.ts'

/** What a judge points at, with its place in the record of a run: `event` is the number of the line there. */
export interface JudgedPlace extends JudgePoint {
  event?: number
  run?: string
}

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
  /** How bad it is. Null: it is good, or there is no result. Left out: the judge does not say how bad a result is. */
  severity?: Severity | null
  reason: string
  /** How many models were asked. 0: a program judged, or there was nothing to judge. */
  asked: number
  costUsd: string
  /** The call, the message or the sentence that its reason is about. */
  at?: JudgedPlace
}

/** What of a point is really there: a model can name a call that was never made. Null: nothing. */
export function placeOf(point: JudgePoint | undefined, { calls = [], talk = [] }: SeenWork): JudgedPlace | null {
  if (!point) return null
  const { sentence, fields = [] } = point
  const call = point.call === undefined ? undefined : calls[point.call - 1]
  const message = point.message === undefined ? undefined : talk[point.message - 1]
  const there = call ?? message
  if (!call && !message && sentence === undefined && fields.length === 0) return null
  return {
    ...(call && { call: point.call }), ...(message && { message: point.message }), ...(sentence !== undefined && { sentence }), ...(fields.length > 0 && { fields: [...fields] }),
    ...(there?.event !== undefined && { event: there.event }), ...(there?.run !== undefined && { run: there.run }),
  }
}

/** `Call 2, List all invoices: `. Nothing when the reason is about no one place. */
export function sayPlace(place: JudgePoint | null, { calls = [] }: SeenWork = {}): string {
  if (!place) return ''
  const call = place.call === undefined ? undefined : calls[place.call - 1]
  const parts = [
    ...(place.call === undefined ? [] : [`Call ${place.call}${call ? `, ${titleOfCall(call)}` : ''}`]),
    ...(place.message === undefined ? [] : [`Message ${place.message}`]),
    ...(place.sentence === undefined ? [] : [`Sentence ${place.sentence}`]),
    ...(place.fields === undefined ? [] : [place.fields.join(', ')]),
  ]
  return parts.length === 0 ? '' : `${parts[0]}: `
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
