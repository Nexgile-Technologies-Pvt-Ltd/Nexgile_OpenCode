/**
 * What a model is asked before agents work with it (CNX-2, #2010): does it answer, does it call a tool, does it answer in a shape, does it read a picture, and
 * do its words come while it writes them. The page "Models" and the command `try-models` ask the same with this code, so they say the same.
 * Nothing of a case and nothing of a package stands in a question. (docs/agents/models.md)
 */
import { compileSchema, readAnswer } from '../agent-step/answer.ts'
import type { ModelAnswer, ModelFailure, ModelMessage, ModelRequest, ModelUsage, ModelWatch } from '../contracts/index.ts'
import { sum } from './decimal.ts'

/** In the order in which a page and the command say them. */
const OF_WRITERS = ['answers', 'tool', 'shape', 'stream', 'picture'] as const
/** The last ones are for the models of a search (`search/try.ts`) and for the one that makes pictures (`pictures/try.ts`). */
export const MODEL_QUESTIONS = [...OF_WRITERS, 'vectors', 'sorts', 'pictures'] as const
export type ModelQuestion = (typeof MODEL_QUESTIONS)[number]

export interface ModelLine {
  /** `not_tested`: nobody asked, or the answer says nothing about it. */
  state: 'yes' | 'no' | 'not_tested'
  /** One sentence for people. Null: there is nothing to say beside the state. */
  message: string | null
  /** How long the answer took, or its first words for `stream`. Null: nobody asked. */
  ms: number | null
}
export type ModelLines = Partial<Record<ModelQuestion, ModelLine>>

type Asked = Pick<ModelRequest, 'instructions' | 'messages' | 'tools' | 'maxOutputTokens' | 'releaseDigest'>
/** Asks the model once. `withPictures`: they go along although nobody has said that it takes any. */
export type AskModel = (question: Asked, how?: { reader?: ModelWatch; withPictures?: true }) => Promise<ModelAnswer>

const WORD = 'ready'
const INSTRUCTIONS = 'You help to check a connection. Do exactly what you are asked for.'
/** A model that thinks first needs some of it. */
const ROOM = 2_000
const asks = (message: ModelMessage, tools: ModelRequest['tools'] = []): Asked => ({ releaseDigest: '', instructions: INSTRUCTIONS, messages: [message], tools, maxOutputTokens: ROOM })

export const TEST_QUESTION: Asked = asks({ role: 'user', text: `Call the tool "note" with the word "${WORD}".` }, [
  { name: 'note', description: 'Writes down one word.', input: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'], additionalProperties: false } },
])
type Answered = Extract<ModelAnswer, { kind: 'answer' }>
export const callsTheTool = (answer: Answered): boolean => answer.message.toolCalls.some(({ name, input }) => name === 'note' && String((input as { word?: unknown } | null)?.word).toLowerCase().includes(WORD))

const SHAPE = { type: 'object', properties: { order: { type: 'string' }, items: { type: 'integer' }, paid: { type: 'boolean' } }, required: ['order', 'items', 'paid'], additionalProperties: false }
/** As an agent with an `output` is asked: the answer is JSON alone. */
export const SHAPE_QUESTION: Asked = asks({ role: 'user', text: `Read this text: "The order A-17 has 3 items and is paid."\nAnswer with one JSON value alone, without any text before or after it. It has to fit this JSON Schema:\n${JSON.stringify(SHAPE)}` })
const shape = compileSchema(SHAPE)

/** 256 by 192 dots, black on white: a number that no model guesses from the question. */
const PICTURE =
  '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'
const IN_PICTURE = '47'
export const PICTURE_QUESTION: Asked = asks({ role: 'user', text: 'Which number stands in the picture? Answer with the number alone.', pictures: [{ file: 'number.jpg', page: 1, about: 'A picture with one number:', jpeg: PICTURE }] })

export interface ModelTried {
  /** The answer to the first question, which says whether the model can do the work of an agent at all. */
  first: ModelAnswer
  firstMs: number
  lines: ModelLines
  usage: ModelUsage
  /** Of all questions together. Null: there is no price. */
  costUsd: string | null
}

export interface HowToTry {
  /** The first question alone. */
  onlyFirst?: boolean
  /** Whether it takes pictures, as the settings or the list of the program say. Null: nobody has said it, so the test finds it out. */
  sees: boolean | null
}

/** After one of these the model answers nobody any more. */
const ENDS: ReadonlySet<ModelFailure> = new Set<ModelFailure>(['not_allowed', 'model_gone'])

export async function tryModel(ask: AskModel, { onlyFirst = false, sees }: HowToTry): Promise<ModelTried> {
  const [first, firstMs] = await timed(() => ask(TEST_QUESTION))
  const isMore = !onlyFirst && first.kind === 'answer'
  const [inShape, seen] = isMore ? await Promise.all([askShape(ask), sees === false ? null : askPicture(ask, sees === null)]) : []
  // its key ran out after the first question, or somebody took the model away. A picture alone can be refused for less, so that one does not count
  const end = inShape?.answer.kind === 'failed' && ENDS.has(inShape.answer.code) ? inShape.answer : first
  const answers = [first, ...(inShape ? [inShape.answer] : []), ...(seen ? [seen.answer] : [])]
  const costs = answers.map(({ costUsd }) => costUsd)
  return { first: end, firstMs, lines: linesOf(end, firstMs, inShape, seen, onlyFirst), usage: usageOf(answers), costUsd: first.costUsd === null ? null : sum(costs.filter((cost) => cost !== null)) }
}

function linesOf(first: ModelAnswer, ms: number, inShape: { lines: ModelLines } | undefined, seen: { line: ModelLine } | null | undefined, onlyFirst: boolean): ModelLines {
  if (first.kind === 'failed') return { answers: { state: 'no', message: first.message, ms }, ...(!onlyFirst && Object.fromEntries(OF_WRITERS.filter((question) => question !== 'answers').map((question) => [question, { state: 'not_tested', message: null, ms: null }]))) }
  return {
    answers: { state: 'yes', message: null, ms },
    tool: callsTheTool(first) ? { state: 'yes', message: null, ms } : { state: 'no', message: whyNoTool(first), ms },
    ...(inShape && { ...inShape.lines, picture: seen?.line ?? { state: 'no', message: 'The settings or the list of models say that it takes no pictures, so it gets the text alone.', ms: null } }),
  }
}

export function whyNoTool(answer: Answered): string {
  return answer.ended === 'length' ? 'It used up the room for its answer before it called the tool.' : 'It answered, and did not call the tool that it was asked to call. An agent with tools needs a model that does.'
}

async function askShape(ask: AskModel): Promise<{ answer: ModelAnswer; lines: ModelLines }> {
  // both times count from one moment, or the first words come after the last ones when the machine has much to do
  let begun = 0
  let pieces = 0
  let firstAfter = 0
  const reader: ModelWatch = {
    text() {
      if (++pieces === 1) firstAfter = Math.round(performance.now() - begun)
    },
    enough: new AbortController().signal,
  }
  const [answer, ms] = await timed((at) => {
    begun = at
    return ask(SHAPE_QUESTION, { reader })
  })
  // what stops one question and not the first one, such as a limit for each minute, says nothing about the model
  if (answer.kind === 'failed') return { answer, lines: { shape: { state: 'not_tested', message: answer.message, ms }, stream: { state: 'not_tested', message: answer.message, ms: null } } }
  const read = readAnswer(answer.message.text, shape)
  return {
    answer,
    lines: {
      shape: read.ok ? { state: 'yes', message: null, ms } : { state: 'no', message: `${forPeople(read.message)} An agent whose answer has a shape asks it again, and gives up after some tries.`, ms },
      stream:
        pieces > 1
          ? { state: 'yes', message: null, ms: firstAfter }
          : pieces === 1
            ? { state: 'no', message: 'All words came at once. Whoever talks with an agent sees nothing before the end of its answer.', ms: firstAfter }
            : { state: 'not_tested', message: 'It wrote nothing.', ms: null },
    },
  }
}

/** Without what the sentence tells the model to do now. */
const forPeople = (message: string): string => `${message.split('. Answer with ')[0]!.replaceAll(/\n(?:- )?/g, ' ').replace(/\.$/, '')}.`

async function askPicture(ask: AskModel, isUnknown: boolean): Promise<{ answer: ModelAnswer; line: ModelLine }> {
  const [answer, ms] = await timed(() => ask(PICTURE_QUESTION, { withPictures: true }))
  if (answer.kind === 'failed') return { answer, line: answer.code === 'bad_request' || answer.code === 'too_long' ? { state: 'no', message: answer.message, ms } : { state: 'not_tested', message: answer.message, ms } }
  if (!answer.message.text.includes(IN_PICTURE)) return { answer, line: { state: 'no', message: 'It did not find the number in a picture.', ms } }
  return { answer, line: { state: 'yes', message: isUnknown ? 'Agents show it no pictures yet, because neither the settings nor the list of models say that it takes them ("sees: true").' : null, ms } }
}

async function timed(work: (begun: number) => Promise<ModelAnswer>): Promise<[ModelAnswer, number]> {
  const begun = performance.now()
  const answer = await work(begun)
  return [answer, Math.round(performance.now() - begun)]
}

function usageOf(answers: readonly ModelAnswer[]): ModelUsage {
  const all: ModelUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }
  for (const { usage } of answers) {
    if (!usage) continue
    all.input += usage.input
    all.output += usage.output
    all.cacheRead += usage.cacheRead
    all.cacheWrite += usage.cacheWrite
    all.estimated ||= usage.estimated
  }
  return all
}
