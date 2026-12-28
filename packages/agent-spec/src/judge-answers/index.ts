/** The answers with their marks that come with the ready judges: whoever measures a judge with their own model takes these. No page and no kit needs them. */
import { READY_JUDGES, type ReadyJudgeId } from '../schema/index.ts'
import { LETTERS } from './cases.ts'

export interface MarkedAnswer {
  /** `late-sofa-1`. */
  id: string
  input: string
  /** What the agent was told, and what it has read. */
  told: string
  read: string
  /** The answer that is known to be right. */
  known: string
  answer: string
  /** On the scale of the judge. */
  mark: number
}

/** All of them, with the marks for one ready judge. They hold for every version of it that asks the same thing. */
export function markedAnswers(judge: ReadyJudgeId): MarkedAnswer[] {
  const at = READY_JUDGES.indexOf(judge)
  return LETTERS.flatMap(({ id, input, told, read, known, answers }) => answers.map(([answer, ...marks], index) => ({ id: `${id}-${index + 1}`, input, told, read, known, answer, mark: marks[at]! })))
}
