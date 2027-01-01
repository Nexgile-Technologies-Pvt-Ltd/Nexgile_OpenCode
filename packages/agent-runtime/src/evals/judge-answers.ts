/**
 * One judge and many answers that are there already (QUA-1): for "Does it judge as people do?" in Studio and on the command line. No workflow
 * runs, and whoever orders it keeps the marks of people to themselves. What the area hides, refuses or stops holds here as in a run.
 */
import { type AnyJudge, type CodeJudge, OF_WORK_SEEN, runCheck, sayPlace, SEEN_CALL, seenByProgram, type SeenOfWork, seenText } from '@nexgile/agent-spec/judges'
import type { JudgedByProgram, ProgramToJudge } from '../code/index.ts'
import type { ContentChecks, Decimal, Json, JsonObject } from '../contracts/index.ts'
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
  /** What a judge that is a program gets, as data. Without it, it gets the texts above. */
  data?: JsonObject | undefined
}
export type SeenTexts = Partial<Record<SeenOfWork, string>>

/** What a judge said to one answer at one time. `result` null: there is none, and the reason says why. */
export interface Said {
  result: number | null
  reason: string
  /** Of a program: the line of its file where it failed, what it printed, and its time, by itself and with the box around it. */
  ran?: { line: number | null; printed: string; ms: number | null; aroundMs: number | null }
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
  /** For a judge that is a program: its text, and the boxes of the area. Left out: there is none. */
  inBox?: { program: string; run(asked: ProgramToJudge, answer: string, signal: AbortSignal): Promise<JudgedByProgram> } | undefined
  /** After each judgement. */
  onSaid?(done: number, of: number): void
}

/** So many are judged at the same time. A vendor that is asked for more says 429, and then everything waits. */
const AT_ONCE = 8

/** Rejects only with the reason of `signal`: whatever else goes wrong with one answer is said there. */
export async function judgeAnswers(judge: AnyJudge, answers: readonly AnswerToJudge[], { areaId, times, judge: models, content, inBox, onSaid }: JudgeAnswersOptions, signal: AbortSignal): Promise<AnswersJudged> {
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
    if (judge.kind === 'code') return byProgram(judge, answer)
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

  /** Nothing goes to a model here, so a text that may not go to one is judged as it is. Of the others, the signs of hidden values stand in it, as in a run. */
  const byProgram = async (how: CodeJudge, { id, data, ...texts }: AnswerToJudge): Promise<Said> => {
    const seen = data ?? seenInTexts(how, { id, ...texts })
    if (typeof seen === 'string') return { result: null, reason: seen }
    if (!inBox) return { result: null, reason: NO_BOX }
    const checked = await content.check({ areaId, caseId: id, place: 'to_model', value: seen }, signal)
    const judged = await inBox.run({ how, program: inBox.program, seen: checked.verdict === 'pass' ? checked.value : seen }, id, signal)
    const { ms, aroundMs, printed } = judged
    if (judged.kind === 'none') return { result: null, reason: judged.message, ran: { line: judged.line, printed, ms, aroundMs } }
    const { result, reason, at } = judged.mark
    return { result, reason: `${sayPlace(at ?? null)}${reason}`, ran: { line: null, printed, ms, aroundMs } }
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

const NO_BOX = 'There is no box here, and a judge that is a program never runs without one.'
/** What people have marked are texts. One that is JSON is what a workflow has given, and the program gets its fields. */
function valueIn(text: string | undefined): Json {
  if (text === undefined) return null
  try {
    const value = JSON.parse(text) as Json
    return typeof value === 'object' && value !== null ? value : text
  } catch {
    return text
  }
}
/** The texts as a program sees them, or why it cannot be asked: calls and messages have fields, and nobody takes a text apart for them. */
function seenInTexts({ sees }: CodeJudge, { answer, input, told, read, known, seen }: AnswerToJudge): JsonObject | string {
  if (sees.some((what) => what === 'calls' || what === 'searches' || what === 'talk')) return 'It looks at the calls of tools, at what a search found or at the conversation, and this answer is a text alone.'
  const given = seenByProgram(sees, {
    output: valueIn(answer), known: known ?? null, input: valueIn(input), instructions: told ?? '', sources: read === undefined ? [] : [{ source: 'what the program has read', text: read }],
    work: { facts: seen?.facts === undefined ? [] : [{ name: 'what is known of the case', text: seen.facts }] },
  })
  delete given[SEEN_CALL]
  return given
}
