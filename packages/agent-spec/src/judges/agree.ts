/** Whether a judge says what people say (QUA-1): both saw the same answers, and the judge did not see the marks. */
import type { JudgeScale } from '../schema/index.ts'

/** So far apart two results may be: people do not all give the same one either. */
const NEAR = { percent: 25, steps: 1 }

/** Both find the answer good, or both do not, and their results are near to each other. */
export function agreesWithPerson(scale: JudgeScale, goodFrom: number, person: number, judge: number): boolean {
  const apart = scale === 'yes_no' ? 0 : scale === 'percent' ? NEAR.percent : NEAR.steps
  return person >= goodFrom === judge >= goodFrom && Math.abs(person - judge) <= apart
}

/** So many answers have to be marked before the share says something. */
export const ENOUGH_MARKS = 20

export interface Agreement {
  /** Answers with a mark and a result. One without a result counts nowhere: nobody knows what the judge thinks. */
  compared: number
  agreed: number
}

export function agreementOf(scale: JudgeScale, goodFrom: number, pairs: ReadonlyArray<{ person: number; judge: number | null }>): Agreement {
  const both = pairs.filter((pair): pair is { person: number; judge: number } => pair.judge !== null)
  return { compared: both.length, agreed: both.filter(({ person, judge }) => agreesWithPerson(scale, goodFrom, person, judge)).length }
}

/** In whole percent, rounded down: 89.9 is not yet 90. Null when nothing was compared. */
export const percentOf = ({ compared, agreed }: Agreement): number | null => (compared === 0 ? null : Math.floor((agreed / compared) * 100))
