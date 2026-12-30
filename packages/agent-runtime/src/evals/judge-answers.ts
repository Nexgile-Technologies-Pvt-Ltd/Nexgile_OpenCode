/**
 * One judge and many answers that are there already (QUA-1): for "Does it judge as people do?" in Studio and on the command line. No workflow
 * runs, and whoever orders it keeps the marks of people to themselves. What the area hides, refuses or stops holds here as in a run.
 */
import { type AnyJudge, OF_WORK_SEEN, runCheck, sayPlace, type SeenOfWork, seenText } from '@nexgile/agent-spec/judges'
import type { ContentChecks, Decimal, JsonObject } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'
import { whyNotToModel } from './not-to-model.ts'
import { personalIn } from './personal.ts'
import type { Judge } from './types.ts'

export interface AnswerToJudge {
  id: string
  answer: string
  input?: string | undefined
  /** What the agent was told, and what it has read. */
  told?: string | undefined
  read?: string | undefined
  /** The answer that is known to be right. */
  known?: string | undefined
  /** What a judge sees of the work beside the answer, as text: the calls of tools, what the searches found, the conversation, what is known of the case. */
  seen?: SeenTexts | undefined
}
export type SeenTexts = Partial<Record<SeenOfWork, string>>

/** What a judge said to one answer at one time. `result` null: there is none, and the reason says why. */
export interface Said {
  result: number | null
  reason: string
}
export interface AnswersJudged {
  /** In the order in which they were given. */
  answers: Array<{ id: string; said: Said[] }>
  costUsd: Decimal
}

export interface JudgeAnswersOptions {
  areaId: string
  /** Each answer is judged so many times. */
  times: number
  judge: Pick<Judge, 'rate'>
  /** The rules of the area for what goes to a model. */
  content: Pick<ContentChecks, 'check'>
  /** After each judgement. */
  onSaid?(done: number, of: number): void
}

/** So many are judged at the same time. A vendor that is asked for more says 429, and then everything waits. */
const AT_ONCE = 8

/** Rejects only with the reason of `signal`: whatever else goes wrong with one answer is said there. */
export async function judgeAnswers(judge: AnyJudge, answers: readonly AnswerToJudge[], { areaId, times, judge: models, content, onSaid }: JudgeAnswersOptions, signal: AbortSignal): Promise<AnswersJudged> {
  const costs: Decimal[] = []
  const said = answers.map(({ id }) => ({ id, said: [] as Said[] }))
  const work = answers.flatMap((answer, index) => Array.from({ length: times }, (_, time) => ({ answer, index, time })))
  let next = 0
  let done = 0

  /** What may go to the model, or why nothing may. */
  const allowed = async (answer: AnswerToJudge): Promise<AnswerToJudge | string> => {
    const { id, ...texts } = answer
    const value = Object.fromEntries(Object.entries(texts).filter(([, text]) => text !== undefined)) as JsonObject
    const checked = await content.check({ areaId, caseId: id, place: 'to_model', value }, signal)
    if (checked.verdict === 'pass') return { id, ...(checked.value as object) } as AnswerToJudge
    return whyNotToModel(checked)
  }

  const once = async (answer: AnswerToJudge): Promise<Said> => {
    if (judge.kind === 'program') {
      const { good, reason } = runCheck(judge.check, answer.answer, [], answer.answer, { personalIn })
      return { result: good === null ? null : good ? 1 : 0, reason }
    }
    if (judge.needsKnown && answer.known === undefined) return { result: null, reason: 'It compares with the answer that is known to be right, and there is none.' }
    const given = await allowed(answer)
    if (typeof given === 'string') return { result: null, reason: given }
    const seen = OF_WORK_SEEN.flatMap((what) => {
      const text = judge.sees.includes(what) ? given.seen?.[what] : undefined
      return text === undefined ? [] : [seenText(what, text)]
    })
    // without them it would judge something that it does not see
    if (seen.length === 0 && judge.sees.length > 0 && judge.names && OF_WORK_SEEN.some((what) => what !== 'facts' && judge.sees.includes(what))) return { result: null, reason: 'It looks at the calls of tools, at what a search found or at the whole conversation, and none of it is there.' }
    const rated = await models.rate(
      {
        judge, answer: given.answer, input: given.input ?? null, known: given.known ?? null, writers: new Set(),
        told: judge.sees.includes('instructions') ? (given.told ?? null) : null,
        read: judge.sees.includes('sources') && given.read !== undefined ? [{ source: 'what the program has read', text: given.read }] : null,
        ...(seen.length > 0 && { seen }),
      },
      signal,
    )
    costs.push(rated.costUsd)
    return rated.kind === 'rated' ? { result: rated.result, reason: `${sayPlace(rated.at ?? null)}${rated.reason}` } : { result: null, reason: rated.message }
  }

  const worker = async (): Promise<void> => {
    for (let one = work[next++]; one; one = work[next++]) {
      signal.throwIfAborted()
      const { answer, index, time } = one
      said[index]!.said[time] = await once(answer).catch((error: unknown) => {
        signal.throwIfAborted()
        // the signs of hidden values could not be kept, or a check of others broke: then nothing went to a model
        return { result: null, reason: `It was not judged: ${error instanceof Error ? error.message : 'nobody knows why'}` }
      })
      onSaid?.(++done, work.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, work.length) }, worker))
  return { answers: said, costUsd: sum(costs) }
}
