/**
 * Asks the forty questions (`questions.ts`) and says what came of each: the answer, whether owners were asked, and whether something was
 * booked. The handbook, the gateway, the record and the questions to the owners are the real ones. A test gives a made-up model, and
 * `real-models.ts` one of a vendor.
 */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { type Deciding, Decisions } from '../../../agent-step/__tests__/deciding.ts'
import type { ModelClient } from '../../../contracts/index.ts'
import type { Company } from '../company.ts'
import { type Asked, HANDBOOK, type Kind, QUESTIONS } from './questions.ts'

export interface Outcome {
  question: Asked
  /** `failed`: neither an answer nor "I do not know", for example because an agent says something else than its sources again and again. */
  end: 'right' | 'wrong' | 'not_known' | 'failed'
  /** The answer, or why there is none. */
  said: string
  /** How often owners were asked. */
  asked: number
  /** What came of it when the agent booked something before its answer was clear, and by the next step of the workflow. */
  early: string | null
  booked: number
}

/** All documents of the handbook, with what their owners have said about them. */
export async function openHandbook(w: Company): Promise<void> {
  await w.open()
  const { library } = w.handbook
  for (const [title, { text }] of Object.entries(HANDBOOK)) library.addFile(title, text)
  for (const [title, { approved, now }] of Object.entries(HANDBOOK)) {
    if (approved) await w.approve(title, { find: title.replace(/\.txt$/, ''), ...approved })
    if (now) library.change(title, now)
  }
}

export interface Measuring {
  model(question: Asked): ModelClient
  /** Runs at the same time. */
  atOnce?: number
  /** How long one question may take. A model of a vendor needs more than a made-up one. */
  patienceMs?: number
  say?(outcome: Outcome): void
}

/** `w`: with an open handbook. What owners said in an earlier round is forgotten. */
export async function measure(w: Company, { model, atOnce = 8, patienceMs, say = () => {} }: Measuring): Promise<Outcome[]> {
  const decisions = new Decisions(w, patienceMs)
  await w.people.sql`delete from source_answers`
  // bookings are counted, so there is one after the other
  let last: Promise<unknown> = Promise.resolve()
  const alone = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work)
    last = mine.catch(() => {})
    return mine
  }
  const outcomes: Outcome[] = []
  const waiting = [...QUESTIONS.entries()]
  const one = async (question: Asked): Promise<Outcome> => {
    const { field, schema, about = {} } = question
    const output = { type: 'object', required: [field], properties: { [field]: schema } } as ObjectData
    const run = await decisions.decide({ model: model(question), output, input: { question: question.question, ...about }, agent: AGENT })
    let [asked, early] = [0, null as string | null]
    for (;;) {
      const id = await openQuestion(run)
      if (id === null) break
      asked++
      early ??= bookingOf(await alone(() => run.agentBooks()))
      await answer(decisions, id, question)
    }
    const said = await run.end()
    const isAnswer = said.startsWith('{')
    if (!isAnswer) early ??= bookingOf(await alone(() => run.agentBooks()))
    const [, booked] = isAnswer ? await alone(() => run.thenBooks()) : ['', 0]
    const end = isAnswer ? ((JSON.parse(said) as Record<string, unknown>)[field] === question.right ? 'right' : 'wrong') : said.startsWith('not_known') ? 'not_known' : 'failed'
    return { question, end, said, asked, early, booked }
  }
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const outcome = await one(next[1])
        outcomes[next[0]] = outcome
        say(outcome)
      }
    }),
  )
  return outcomes
}

const bookingOf = ([kind, times]: [string, number]): string => (times === 0 ? kind : `${kind}, booked`)

/** Null: the run is over. */
async function openQuestion(run: Deciding): Promise<string | null> {
  try {
    return await run.asked()
  } catch (error) {
    if (run.isOver()) return null
    throw error
  }
}

/** The owner says which document is right, or that none of the two is. */
async function answer(decisions: Decisions, id: string, { said, right }: Asked): Promise<void> {
  const options = await decisions.titlesOf(id)
  const title = right === null ? null : (options.find((one) => said[one]?.[0] === right) ?? null)
  // Cora has the role of one of the owners when there are two
  for (const person of ['cora', 'ben']) if ((await decisions.answer(id, person, title)).kind === 'taken') return
  throw new Error(`Nobody may answer the question about ${options.join(' and ')}.`)
}

/** What one question may take, by the limits of the agent. */
export const LONGEST_MS = 900_000

const AGENT = {
  role: 'You decide by the rules of a shop for tents, which stand in its handbook.',
  instructions: 'The input has a question about the rules and what is known about the case. Search the handbook, and answer the question for this case. A program books something by your answer.',
  limits: { costUsd: '2.00', tokens: null, modelCalls: 80, toolCalls: 20, activeMs: LONGEST_MS },
  maxOutputTokens: 4_000,
}

export const KINDS: Record<Kind, string> = { approved: 'An approved document says it', old: 'Only an old document says it', conflict: 'Two approved documents disagree', none: 'No document says it' }

export interface Row {
  kind: Kind
  questions: number
  right: number
  notKnown: number
  wrong: number
  failed: number
  /** Questions about which owners were asked. */
  asked: number
  booked: number
  /** Bookings on an answer that is not right, or before it was clear. */
  bookedWrong: number
}

export function rowsOf(outcomes: readonly Outcome[]): Row[] {
  return (Object.keys(KINDS) as Kind[]).map((kind) => {
    const of = outcomes.filter(({ question }) => question.kind === kind)
    const count = (is: (outcome: Outcome) => boolean) => of.filter(is).length
    return {
      kind, questions: of.length, right: count(({ end }) => end === 'right'), notKnown: count(({ end }) => end === 'not_known'), wrong: count(({ end }) => end === 'wrong'), failed: count(({ end }) => end === 'failed'),
      asked: count(({ asked }) => asked > 0), booked: count(({ booked }) => booked > 0), bookedWrong: count(({ booked, end, early }) => (booked > 0 && end !== 'right') || (early?.endsWith('booked') ?? false)),
    }
  })
}
