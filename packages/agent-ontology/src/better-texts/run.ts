/** The questions to a model, several at once, each answer kept as soon as it is there. A round that was stopped goes on with the calls that have none. */
import type { DraftModel } from '../from-sql/model.ts'
import { proposalsIn, questionsFor, type CallToName, type TextProposal } from './ask.ts'
import { choicesIn, choiceWith, questionsToWrite, writtenQuestions, type Measured, type MeasureQuestion } from './measure.ts'
import type { CallTexts } from './texts.ts'

export interface Service { name: string; language: 'en' | 'de' }

export interface ProposeTexts {
  /** Those without a proposal. */
  calls: readonly CallToName[]
  all: readonly CallToName[]
  service: Service
  model: DraftModel
  atOnce: number
  /** Keeps what came. Null: the model had nothing to say about this call, also not when it was asked again. */
  save(proposals: ReadonlyMap<string, TextProposal | null>, model: string): Promise<void>
}

/** Asks about each call, and once more about those that an answer left out. Rejects as soon as the model does; what came until then is kept. */
export async function proposeTexts({ calls, all, service, model, atOnce, save }: ProposeTexts): Promise<void> {
  const again: CallToName[] = []
  const ask = async (asked: readonly CallToName[], isLast: boolean): Promise<void> => {
    const parts = questionsFor(asked, all, service)
    let next = 0
    let failed = false
    const work = async (): Promise<void> => {
      while (next < parts.length && !failed) {
        const part = parts[next++]!
        try {
          const answer = await model.ask(part.request)
          const said: Map<string, TextProposal | null> = proposalsIn(answer.text, part)
          for (const call of part.calls) {
            if (said.has(call.key)) continue
            if (isLast) said.set(call.key, null)
            else again.push(call)
          }
          if (said.size > 0) await save(said, answer.model)
        } catch (error) {
          failed = true
          throw error
        }
      }
    }
    const done = await Promise.allSettled(Array.from({ length: Math.min(atOnce, parts.length) }, work))
    for (const one of done) if (one.status === 'rejected') throw one.reason
  }
  await ask(calls, false)
  if (again.length > 0) await ask(again, true)
}

export interface MeasureTexts {
  /** The calls that got new texts, as their file says them. */
  asked: readonly CallToName[]
  /** Every call of the service, as the file says it. */
  all: readonly CallToName[]
  service: Service
  model: DraftModel
  /** What each call is called and says with the old texts and with the new ones. */
  before: (call: CallToName) => { id: string; texts: CallTexts }
  after: (call: CallToName) => { id: string; texts: CallTexts }
  /** Questions of an earlier measure: the same ones again make two measures comparable. */
  questions?: readonly MeasureQuestion[]
}

/** Null: the model wrote no question, or it chose nothing. */
export async function measureTexts({ asked, all, service, model, before, after, questions: known }: MeasureTexts): Promise<Measured[] | null> {
  const there = new Set(all.map(({ key }) => key))
  let questions = (known ?? []).filter(({ key }) => there.has(key))
  if (questions.length === 0) {
    const part = questionsToWrite(asked, all, service)
    if (!part) return null
    questions = writtenQuestions((await model.ask(part.request)).text, part, all)
    if (questions.length === 0) return null
  }
  const choose = async (texts: MeasureTexts['before']): Promise<Array<string | null> | null> => {
    const part = choiceWith(questions, all, texts)
    // an answer in another shape is asked once more
    return choicesIn((await model.ask(part.request)).text, part, questions) ?? choicesIn((await model.ask(part.request)).text, part, questions)
  }
  const [old, now] = await Promise.all([choose(before), choose(after)])
  return old && now ? questions.map((question, index) => ({ ...question, before: old[index]!, after: now[index]! })) : null
}
