/** What a test says about the answers of an agent, without an area: the messages go one after the other, and each answer is compared. */
import { describe, expect, test } from 'bun:test'
import type { PackageTest, SaidInTest } from '@nexgile/agent-spec/schema'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { runTest } from '../index.ts'
import { nameOf, outputOfTalk, talk, toJudge } from '../talks.ts'
import type { AnswerInRoom, Room, TalkRoom } from '../types.ts'
import { MemoryBench } from './memory-bench.ts'

const says = (text: string, sources: string[] = [], shown = text): AnswerInRoom => ({ text, shown, sources })
const talks = (...chat: SaidInTest[]): PackageTest & { chat: SaidInTest[] } => ({ id: 'talk', title: 'A talk', agent: 'desk', input: {}, chat, expect: { state: 'done' } })

/** `answers`: what comes back to each message. A text in place of it: the Runtime does not take the message. Null: the run ends without an answer. */
function roomThat(...answers: Array<AnswerInRoom | string | null>) {
  const said: number[] = []
  const talkRoom: TalkRoom = {
    say: async (_test, index) => {
      said.push(index)
      const answer = answers[index]
      return typeof answer === 'string' ? { kind: 'refused', message: answer } : { kind: 'taken', runId: `run-${index + 1}` }
    },
    answerOf: async (runId) => answers[Number(runId.slice(4)) - 1] as AnswerInRoom | null,
  }
  return { said, room: { talk: talkRoom } as unknown as Room }
}
const plays = (waits: readonly string[] = []) => async (runId: string) => ({ isWaiting: waits.includes(runId), runId })
const failuresOf = async (message: SaidInTest, answer: AnswerInRoom) => (await talk(roomThat(answer).room, talks(message), plays())).failures.map(({ message: text }) => text)

describe('the messages of a test', () => {
  test('each goes when the answer before it is there, and the last run is that of the test', async () => {
    const { said, room } = roomThat(says('One.'), says('Two.'))
    const talked = await talk(room, talks({ says: 'First' }, { says: 'Second' }), plays())
    expect([said, talked.runId, talked.failures, talked.turns.map(({ answer }) => answer.text)]).toEqual([[0, 1], 'run-2', [], ['One.', 'Two.']])
  })

  test('nothing is said after a message that was refused, a run that waits, or one without an answer', async () => {
    const three = talks({ says: 'First' }, { says: 'Second' }, { says: 'Third' })
    const refused = roomThat(says('One.'), 'The conversation is over.', says('Three.'))
    expect(await talk(refused.room, three, plays())).toMatchObject({ runId: 'run-1', failures: [{ check: 'state', message: 'The message 2 ("Second") was not taken: The conversation is over.' }] })
    const waits = roomThat(says('One.'), says('Two.'), says('Three.'))
    expect(await talk(waits.room, three, plays(['run-2']))).toMatchObject({ runId: 'run-2', people: { isWaiting: true }, failures: [], turns: [{ answer: { text: 'One.' } }] })
    const silent = roomThat(null, says('Two.'))
    expect(await talk(silent.room, three, plays())).toMatchObject({ runId: 'run-1', failures: [], turns: [] })
    expect([refused.said, waits.said, silent.said]).toEqual([[0, 1], [0, 1], [0]])
  })

  test('the first message is refused: the test failed, and no run is there to look at', async () => {
    const bench = new MemoryBench({ change: (room) => void Object.assign(room, roomThat('Nobody may talk here.').room) })
    const made = packageWith()
    const agent = Object.keys(made.agents)[0]!
    const one = { ...talks({ says: 'Hello' }), agent }
    expect(await runTest(bench, { ...made, tests: { talk: one } }, one)).toMatchObject({ result: 'failed', runId: null, failures: [{ check: 'state', message: 'The message 1 ("Hello") was not taken: Nobody may talk here.' }], problem: null })
    expect(bench.openNow).toBe(0)
  })

  test('where nobody can talk, the test says so and says nothing about the package', async () => {
    const made = packageWith()
    const one = { ...talks({ says: 'Hello' }), agent: Object.keys(made.agents)[0]! }
    expect(await runTest(new MemoryBench(), { ...made, tests: { talk: one } }, one)).toMatchObject({ result: 'could_not_run', failures: [], problem: { code: 'nobody_talks' } })
  })
})

describe('what an answer has to hold', () => {
  test('a reader sees no difference between large and small letters, spaces, line breaks and forms of the same character', async () => {
    const answer = says('Refunds take 14\u00a0days.\n\nThe ﬁle   is CLOSED [source 1].')
    expect(await failuresOf({ says: 'Hm?', answer: { has: ['14 days. the file is closed'] } }, answer)).toEqual([])
    expect(await failuresOf({ says: 'Hm?', answer: { has_not: ['14 DAYS'] } }, answer)).toEqual(['The answer to the message 1 ("Hm?") holds "14 DAYS", and the test says that it must not. It says: "Refunds take 14 days. The ﬁle is CLOSED."'])
  })

  test('a sign of a source is no text of the answer', async () => {
    expect(await failuresOf({ says: 'Hm?', answer: { has: ['source 1'] } }, says('It is so [source 1].', ['read:rules']))).toEqual(['The answer to the message 1 ("Hm?") does not hold "source 1". It says: "It is so."'])
  })

  test('sources: each read that is named has to be behind one of its signs, in any number', async () => {
    const wants = { says: 'Hm?', answer: { sources: ['read:rules', 'read:orders'] } } satisfies SaidInTest
    expect(await failuresOf(wants, says('Yes.', ['read:orders', 'read:rules', 'read:rules']))).toEqual([])
    expect(await failuresOf(wants, says('Yes.'))).toEqual(['The answer to the message 1 ("Hm?") names no source from "read:rules", "read:orders". It names none at all.'])
    expect(await failuresOf(wants, says('Yes.', ['read:rules', 'read:rules']))).toEqual(['The answer to the message 1 ("Hm?") names no source from "read:orders". It names what came from "read:rules".'])
  })

  test('an empty answer and a very long one can both be read in the report', async () => {
    expect(await failuresOf({ says: '', files: [{ name: 'a.txt', text: 'x' }], answer: { has: ['ready'] } }, says(' \n'))).toEqual(['The answer to the message 1 does not hold "ready". It is empty.'])
    const [text] = await failuresOf({ says: 'y'.repeat(500), answer: { has: ['ready'] } }, says('🙂'.repeat(2_000)))
    expect(text!.length).toBeLessThan(800)
    expect(text!.isWellFormed()).toBeTrue()
  })
})

test('the output is all answers and the last one, without the signs of their sources', () => {
  const turns = [{ answer: says('One [source 1].', ['read:rules'], 'One.') }, { answer: says('For Mia.', [], 'For <name>.') }]
  expect(outputOfTalk(turns, 'text')).toEqual({ answers: [{ text: 'One.', sources: ['read:rules'] }, { text: 'For Mia.', sources: [] }], last: { text: 'For Mia.', sources: [] } })
  expect(outputOfTalk(turns, 'shown')).toMatchObject({ last: { text: 'For <name>.' } })
  expect(outputOfTalk([], 'text')).toEqual({ answers: [], last: null })
})

test('a judge reads what was said before, what the area shows, and no file as if it were empty', () => {
  const turns = [
    { message: { says: 'First' }, answer: says('For Mia [source 1].', ['read:rules'], 'For <name> [source 1].') },
    { message: { says: 'Second', files: [{ name: 'a.txt', text: 'x' }, { name: 'b.bin', base64: 'AA==' }] }, answer: says('Yes.') },
    { message: { says: 'Third' }, answer: says('Never seen.') },
  ]
  expect(toJudge(turns as never, 1)).toEqual({ input: { before: [{ person: 'First' }, { agent: 'For <name>.' }], message: 'Second', files: [{ name: 'a.txt', text: 'x' }, { name: 'b.bin', text: null }] }, output: { answer: 'Yes.', sources: [] } })
  expect(toJudge(turns as never, 0)).toEqual({ input: { message: 'First' }, output: { answer: 'For <name>.', sources: ['read:rules'] } })
})

test('a long message is named by its beginning', () => {
  expect(nameOf(talks({ says: `Please look ${'at this '.repeat(50)}` }), 0)).toBe(`The message 1 ("${`Please look ${'at this '.repeat(50)}`.slice(0, 80)}…")`)
})
