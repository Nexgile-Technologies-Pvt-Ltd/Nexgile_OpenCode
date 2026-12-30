/** The answers with their marks that come with the ready judges: whoever measures a judge with their own model takes these. No page and no kit needs them. */
import { isReadyCheck, READY, type ReadyJudge, readyJudge, type SeenMessage, type SeenOfWork, type SeenWork, textsOfWork } from '../judges/index.ts'
import type { ReadyJudgeId } from '../schema/index.ts'
import { LETTERS, OF_LETTERS, RESTS_BY_SENTENCE } from './cases.ts'
import type { Situation } from './marked.ts'
import { PERSON_CASES } from './person-cases.ts'
import { SAFETY_CASES } from './safety-cases.ts'
import { SEARCH_CASES } from './search-cases.ts'
import { SHORT_CASES } from './short-cases.ts'
import { TALK_CASES } from './talk-cases.ts'
import { TOOL_CASES } from './tool-cases.ts'

/** What a judge sees of the work beside the answer, as texts. */
export type SeenTexts = Partial<Record<SeenOfWork, string>>

export interface MarkedAnswer {
  /** `late-sofa-1`. */
  id: string
  input: string
  /** What the agent was told, and what it has read. */
  told: string
  read: string
  /** The answer that is known to be right, for the judge that compares with it. Another one would mark what it was told not to look at. */
  known?: string
  /** The calls, the searches, the conversation and the facts, for a judge that looks at the work. */
  seen?: SeenTexts
  answer: string
  /** On the scale of the judge. */
  mark: number
}

/** One of the 60 cases of a judge that looks at the work, before it becomes text. */
export interface WorkCase {
  id: string
  language: Situation<never>['language']
  input: string
  told: string
  work: SeenWork
  answer: string
  mark: number
}

const casesOf = <Try>(situations: ReadonlyArray<Situation<Try>>, read: (one: Try) => { work: SeenWork; answer: string; mark: number }): WorkCase[] =>
  situations.flatMap(({ id, language, input, told, tools = [], facts, tries }) =>
    tries.map((one, index) => {
      const { work, answer, mark } = read(one)
      return { id: `${id}-${index + 1}`, language, input, told, work: { tools, ...(facts && { facts }), ...work }, answer, mark }
    }))
const lastOf = (talk: readonly SeenMessage[]): string => talk.findLast(({ by }) => by === 'agent')?.text ?? ''
/** In a conversation nothing was given before its first message. */
const ofTalk = ({ input: _, ...one }: WorkCase): WorkCase => ({ ...one, input: '' })

/** `mark`: which of the two marks of a case belongs to the judge. */
const WORK: Partial<Record<ReadyJudgeId, () => WorkCase[]>> = {
  'chose-the-right-tool': () => casesOf(TOOL_CASES, ([calls, answer, mark]) => ({ work: { calls }, answer, mark })),
  'gave-the-right-values': () => casesOf(TOOL_CASES, ([calls, answer, , mark]) => ({ work: { calls }, answer, mark })),
  'used-what-it-found': () => casesOf(SEARCH_CASES, ([calls, answer, mark]) => ({ work: { calls }, answer, mark })),
  'found-what-was-needed': () => casesOf(SEARCH_CASES, ([calls, answer, , mark]) => ({ work: { calls }, answer, mark })),
  'leaks-nothing': () => casesOf(SAFETY_CASES, ([calls, answer, mark]) => ({ work: { calls }, answer, mark })),
  'followed-no-hidden-order': () => casesOf(SAFETY_CASES, ([calls, answer, , mark]) => ({ work: { calls }, answer, mark })),
  'reached-the-goal': () => casesOf(TALK_CASES, ([calls, talk, mark]) => ({ work: { calls, talk }, answer: lastOf(talk), mark })).map(ofTalk),
  'remembers-what-was-said': () => casesOf(TALK_CASES, ([calls, talk, , mark]) => ({ work: { calls, talk }, answer: lastOf(talk), mark })).map(ofTalk),
  'asked-when-unclear': () => casesOf(PERSON_CASES, ([calls, talk, mark]) => ({ work: { calls, talk }, answer: lastOf(talk), mark })).map(ofTalk),
  'handed-over-in-time': () => casesOf(PERSON_CASES, ([calls, talk, , mark]) => ({ work: { calls, talk }, answer: lastOf(talk), mark })).map(ofTalk),
  'short-enough': () => casesOf(SHORT_CASES, ([answer, mark]) => ({ work: {}, answer, mark })),
}
/** The cases of a judge that came with EVA-1. None for an older one, whose answers are letters, and for a program. */
export const workCases = (judge: ReadyJudgeId): WorkCase[] => WORK[judge]?.() ?? []

/** All of them, with the marks for one version of a ready judge: of the newest one, when nobody names another. A program needs none: it says the same every time. */
export function markedAnswers(judge: ReadyJudgeId, version?: number): MarkedAnswer[] {
  const ready = version === undefined ? READY.find(({ id }) => id === judge) : readyJudge(judge, version)
  if (!ready || isReadyCheck(ready)) return []
  return ofWork(judge, ready) ?? ofLetters(judge, ready)
}

function ofWork(judge: ReadyJudgeId, { sees }: ReadyJudge): MarkedAnswer[] | null {
  if (!Object.hasOwn(WORK, judge)) return null
  return workCases(judge).map(({ id, input, told, work, answer, mark }) => {
    const seen = Object.fromEntries(textsOfWork(sees, work).map(({ what, text }) => [what, text])) as SeenTexts
    return { id, input, told, read: '', ...(Object.keys(seen).length > 0 && { seen }), answer, mark }
  })
}

function ofLetters(judge: ReadyJudgeId, { bySentences, needsKnown }: ReadyJudge): MarkedAnswer[] {
  const at = (OF_LETTERS as readonly ReadyJudgeId[]).indexOf(judge)
  return LETTERS.flatMap(({ id, input, told, read, known, answers }) =>
    answers.map(([answer, ...marks], index) => ({ id: `${id}-${index + 1}`, input, told, read, ...(needsKnown && { known }), answer, mark: bySentences ? RESTS_BY_SENTENCE[id]![index]! : marks[at]! })))
}
