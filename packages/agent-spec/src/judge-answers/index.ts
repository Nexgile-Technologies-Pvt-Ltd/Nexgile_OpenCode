/** The answers with their marks that come with the ready judges: whoever measures a judge with their own model takes these. No page and no kit needs them. */
import { READY, readyJudge } from '../judges/index.ts'
import { READY_JUDGES, type ReadyJudgeId } from '../schema/index.ts'
import { LETTERS, RESTS_BY_SENTENCE } from './cases.ts'

export interface MarkedAnswer {
  /** `late-sofa-1`. */
  id: string
  input: string
  /** What the agent was told, and what it has read. */
  told: string
  read: string
  /** The answer that is known to be right, for the judge that compares with it. Another one would mark what it was told not to look at. */
  known?: string
  answer: string
  /** On the scale of the judge. */
  mark: number
}

/** All of them, with the marks for one version of a ready judge: of the newest one, when nobody names another. */
export function markedAnswers(judge: ReadyJudgeId, version?: number): MarkedAnswer[] {
  const at = READY_JUDGES.indexOf(judge)
  const { bySentences = false, needsKnown = false } = (version === undefined ? READY.find(({ id }) => id === judge) : readyJudge(judge, version)) ?? {}
  return LETTERS.flatMap(({ id, input, told, read, known, answers }) =>
    answers.map(([answer, ...marks], index) => ({ id: `${id}-${index + 1}`, input, told, read, ...(needsKnown && { known }), answer, mark: bySentences ? RESTS_BY_SENTENCE[id]![index]! : marks[at]! })))
}
