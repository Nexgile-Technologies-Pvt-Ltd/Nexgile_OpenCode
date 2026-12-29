/**
 * A test in which a person talks with an agent (`talk`): their messages go into one conversation, each one when the answer before it is there, and what
 * each answer holds is compared with the test (CHT-6). What was done meanwhile is checked at the end, as in every other test.
 */
import { holdsWords } from '@nexgile/agent-spec/answer-text'
import { type AgentPackage, type PackageTest, type SaidInTest, saidInTest } from '@nexgile/agent-spec/schema'
import { withoutSigns } from '../agent-step/index.ts'
import type { Json } from '../contracts/index.ts'
import { differenceOfRows, rowsGiven } from './rows.ts'
import type { Failure, Room, RunFacts, SaidInTalk } from './types.ts'

/** Whoever reads the report knows the message by its beginning. */
const [SHOWN_MESSAGE, SHOWN_ANSWER] = [80, 600]

interface Turn {
  message: SaidInTest
  /** Of the message, in a sentence: `the message 2 ("Please refund it.")`. */
  name: string
  answer: { text: string; sources: string[] }
  /** What a model that judges this answer sees: all that was said before it, and nothing behind it. */
  toJudge: RunFacts['shown']
}

export interface Talked<People> {
  /** The run of the last message that was sent. Null: none was taken. */
  runId: string | null
  /** What came of the people who were asked. */
  people: People | null
  /** Of the messages and their answers. */
  failures: Failure[]
  /** Each message that was answered. */
  turns: Turn[]
}

/** `play`: gives the answers of the people until the run is over, or nobody answers any more. */
export async function talk<People extends { failures: Failure[]; isWaiting: boolean; asked: string[] }>(room: Room, pkg: AgentPackage, test: PackageTest, play: (runId: string) => Promise<People>): Promise<Talked<People>> {
  const talked: Talked<People> = { runId: null, people: null, failures: [], turns: [] }
  for (const [index, message] of saidInTest(test).entries()) {
    const name = `the message ${index + 1}${message.says === '' ? '' : ` ("${shortened(message.says, SHOWN_MESSAGE)}")`}`
    const sent = await room.say(message.says, message.files)
    if (sent.kind === 'refused') {
      talked.failures.push({ check: 'state', forbidden: false, step: null, message: `T${name.slice(1)} was not taken: ${sent.message}` })
      break
    }
    talked.runId = sent.runId
    const people = await play(sent.runId)
    talked.people = { ...people, failures: [...(talked.people?.failures ?? []), ...people.failures], asked: [...(talked.people?.asked ?? []), ...people.asked] }
    // nobody goes on talking to somebody who has not answered, and the run says at the end why there is no answer
    if (people.isWaiting) break
    const [read, signed] = [await room.said(), await room.said({ signs: true })]
    const last = read.at(-1)
    if (last?.by !== 'agent' || last.problem) break
    const answer = { text: last.text, sources: last.sources.map(({ tool }) => tool) }
    talked.turns.push({ message, name, answer, toJudge: shownIn(signed, message) })
    const wrong = [...checkAnswer(message, answer), ...(message.answer?.rows ? await checkRows(room, pkg, sent.runId, { ...message.answer, rows: message.answer.rows }) : [])]
    talked.failures.push(...wrong.map((says): Failure => ({ check: 'output', forbidden: false, step: null, message: `The answer to ${name} ${says}` })))
  }
  return talked
}

/** The output of such a test, as `SAID_IN_TEST` of the format has it: all answers, and the last one. */
export function outputOfTalk(turns: readonly Turn[]): Json {
  const answers = turns.map(({ answer: { text, sources } }) => ({ text: withoutSigns(text), sources }))
  return { answers, last: answers.at(-1) ?? null }
}

/** The last answer, and what was said before it. `message`: the one that it answers, for the files that came with it. */
export function shownIn(said: readonly SaidInTalk[], message?: SaidInTest): RunFacts['shown'] {
  const last = said.at(-1)
  const hasAnswer = last?.by === 'agent' && last.problem === null
  const files = (message?.files ?? []).map(({ name, text }): Json => ({ name, text: text ?? null }))
  const talkOf = (some: readonly SaidInTalk[]): Json => ({ talk: some.map(({ by, text }) => ({ by, text: withoutSigns(text) })), ...(files.length > 0 && { files }) })
  const before = hasAnswer ? said.slice(0, -1) : said
  return {
    input: talkOf(before),
    given: talkOf(before.filter(({ by }) => by === 'person')),
    output: hasAnswer ? withoutSigns(last.text) : null,
  }
}

const shortened = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')}…`).replace(/\s+/g, ' ')

function checkAnswer({ answer: expected = {} }: SaidInTest, { text, sources }: Turn['answer']): string[] {
  const { has = [], has_not: hasNot = [], sources: reads = [] } = expected
  const words = withoutSigns(text)
  const quoted = (some: readonly string[]): string => some.map((one) => `"${one}"`).join(', ')
  const missing = has.filter((one) => !holdsWords(text, one))
  const wrong = hasNot.filter((one) => holdsWords(text, one))
  const unnamed = reads.filter((read) => !sources.includes(read))
  const says = words.trim() === '' ? 'It is empty.' : `It says: "${shortened(words, SHOWN_ANSWER)}"`
  return [
    ...(missing.length > 0 ? [`does not hold ${quoted(missing)}. ${says}`] : []),
    ...(wrong.length > 0 ? [`holds ${quoted(wrong)}, and the test says that it must not. ${says}`] : []),
    ...(unnamed.length > 0 ? [`names no source from ${quoted(unnamed)}. ${sources.length === 0 ? 'It names none at all.' : `It names what came from ${quoted([...new Set(sources)])}.`}`] : []),
  ]
}

/** One of the questions that the agent asked for this answer has to give exactly these rows. The agent may ask more, to be sure of them or to explain them. */
async function checkRows(room: Room, pkg: AgentPackage, runId: string, expected: Parameters<typeof differenceOfRows>[0]): Promise<string[]> {
  const given = rowsGiven(pkg, await room.readsOf(runId))
  if (given.length === 0) return ['rests on no table: the agent asked none, or got no answer.']
  let last = ''
  for (const signed of given) {
    const difference = differenceOfRows(expected, (await room.reveal(runId, signed)) as (string | null)[][])
    if (difference === null) return []
    last = difference
  }
  return [`has not the rows that have to come back. ${given.length === 1 ? 'The question' : `None of ${given.length} questions gave them. The last one`} ${last}`]
}
