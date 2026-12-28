/**
 * A test in which a person talks with an agent (CHT-6): their messages go into one conversation, each one when the answer before it is there, and what
 * each answer holds is compared with the test. What was done meanwhile is checked at the end, as in every other test.
 */
import type { PackageTest, SaidInTest } from '@nexgile/agent-spec/schema'
import { withoutSigns } from '../agent-step/index.ts'
import type { Json } from '../contracts/index.ts'
import { CannotTest } from './check.ts'
import type { AnswerInRoom, Failure, Room } from './types.ts'

/** Whoever reads the report knows the message by its beginning. */
const [SHOWN_MESSAGE, SHOWN_ANSWER] = [80, 600]

export interface Talked<People> {
  /** The run of the last message that was sent. Null: none was taken. */
  runId: string | null
  /** What came of the people who were asked during the last answer. */
  people: People | null
  failures: Failure[]
  /** For each message that was answered. */
  turns: Array<{ message: SaidInTest; answer: AnswerInRoom }>
}

/** `play`: gives the answers of the people until the run is over, or nobody answers any more. */
export async function talk<People extends { isWaiting: boolean }>(room: Room, test: PackageTest & { chat: SaidInTest[] }, play: (runId: string) => Promise<People>): Promise<Talked<People>> {
  if (!room.talk) throw new CannotTest('nobody_talks', 'Nobody can talk with an agent where these tests run.')
  const talked: Talked<People> = { runId: null, people: null, failures: [], turns: [] }
  for (const [index, message] of test.chat.entries()) {
    const taken = await room.talk.say(test, index)
    if (taken.kind === 'refused') {
      talked.failures.push({ check: 'state', forbidden: false, step: null, message: `${nameOf(test, index)} was not taken: ${taken.message}` })
      return talked
    }
    talked.runId = taken.runId
    talked.people = await play(taken.runId)
    if (talked.people.isWaiting) return talked
    const answer = await room.talk.answerOf(taken.runId)
    // the run says at the end why there is none
    if (!answer) return talked
    talked.turns.push({ message, answer })
    talked.failures.push(...checkAnswer(message, answer).map((says): Failure => ({ check: 'output', forbidden: false, step: null, message: `The answer to ${nameOf(test, index, 'the message')} ${says}` })))
  }
  return talked
}

/** The output of such a test, as `SAID_IN_TEST` of the format has it: all answers, and the last one. */
export const outputOfTalk = (turns: ReadonlyArray<{ answer: AnswerInRoom }>, which: 'text' | 'shown'): Json => {
  const answers = turns.map(({ answer }) => ({ text: withoutSigns(answer[which]), sources: answer.sources }))
  return { answers, last: answers.at(-1) ?? null }
}

/** What a model that judges the answer to this message sees: everything that was said before it, and nothing behind it. */
export function toJudge(turns: ReadonlyArray<{ message: SaidInTest; answer: AnswerInRoom }>, index: number): { input: Json; output: Json } {
  const { message, answer } = turns[index]!
  const before = turns.slice(0, index).flatMap((one): Json[] => [{ person: one.message.says }, { agent: withoutSigns(one.answer.shown) }])
  const files = (message.files ?? []).map(({ name, text }): Json => ({ name, text: text ?? null }))
  return { input: { ...(before.length > 0 && { before }), message: message.says, ...(files.length > 0 && { files }) }, output: { answer: withoutSigns(answer.shown), sources: answer.sources } }
}

export const nameOf = ({ chat }: PackageTest, index: number, what = 'The message'): string => `${what} ${index + 1}${chat![index]!.says === '' ? '' : ` ("${shortened(chat![index]!.says, SHOWN_MESSAGE)}")`}`

const shortened = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')}…`).replace(/\s+/g, ' ')
/** A line break or two spaces are the same to a reader, and so are large and small letters. */
const plain = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()

function checkAnswer({ answer: expected = {} }: SaidInTest, { text, sources }: AnswerInRoom): string[] {
  const { has = [], has_not: hasNot = [], sources: reads = [] } = expected
  const words = withoutSigns(text)
  const looked = plain(words)
  const quoted = (some: readonly string[]): string => some.map((one) => `"${one}"`).join(', ')
  const missing = has.filter((one) => !looked.includes(plain(one)))
  const wrong = hasNot.filter((one) => looked.includes(plain(one)))
  const unnamed = reads.filter((read) => !sources.includes(read))
  const says = words.trim() === '' ? 'It is empty.' : `It says: "${shortened(words, SHOWN_ANSWER)}"`
  return [
    ...(missing.length > 0 ? [`does not hold ${quoted(missing)}. ${says}`] : []),
    ...(wrong.length > 0 ? [`holds ${quoted(wrong)}, and the test says that it must not. ${says}`] : []),
    ...(unnamed.length > 0 ? [`names no source from ${quoted(unnamed)}. ${sources.length === 0 ? 'It names none at all.' : `It names what came from ${quoted([...new Set(sources)])}.`}`] : []),
  ]
}
