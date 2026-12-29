/** What a test says about the answers of an agent, without an area: the messages go one after the other, and each answer is compared. */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage, PackageTest, SaidInTest } from '@nexgile/agent-spec/schema'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { runTest } from '../index.ts'
import { outputOfTalk, shownIn, talk } from '../talks.ts'
import type { Room, SaidInTalk } from '../types.ts'
import { MemoryBench } from './memory-bench.ts'

const line = (by: SaidInTalk['by'], text: string, sources: string[] = [], problem: SaidInTalk['problem'] = null): SaidInTalk => ({ by, text, tools: [], sources: sources.map((tool) => ({ title: tool, place: null, tool })), problem })
const says = (text: string, ...sources: string[]) => line('agent', text, sources)
const talks = (...messages: Array<string | SaidInTest>): PackageTest => ({ id: 'talk', title: 'A talk', agent: 'desk', input: {}, talk: messages, expect: { state: 'done' } })

/** Its agent can ask tables. */
const PKG = { reads: { figures: { id: 'figures', call: { question: ['order'] } }, rules: { id: 'rules', call: { search: 'x' } } } } as unknown as AgentPackage

/** `answers`: what comes back to each message. A text in place of it: the Runtime does not take the message. Null: the run ends without an answer. */
function roomThat(...answers: Array<SaidInTalk | string | null>) {
  const heard: Array<string | [string, string[]]> = []
  const said: SaidInTalk[] = []
  const room: Pick<Room, 'say' | 'said'> = {
    say: async (text, files = []) => {
      heard.push(files.length === 0 ? text : [text, files.map(({ name }) => name)])
      const answer = answers[heard.length - 1]!
      if (typeof answer === 'string') return { kind: 'refused', code: 'over', ended: true, message: answer }
      said.push(line('person', text), answer ?? line('agent', '', [], { code: 'model_away', message: 'No model answered.' }))
      return { kind: 'taken', runId: `run-${heard.length}` }
    },
    // the area hides the name
    said: async ({ signs = false } = {}) => said.map((one) => ({ ...one, text: signs ? one.text.replaceAll('Mia', '<name>') : one.text })),
  }
  return { heard, room: room as Room }
}
const plays = (waits: readonly string[] = []) => async (runId: string) => ({ isWaiting: waits.includes(runId), asked: [`ask-${runId}`], failures: [{ check: 'answer' as const, forbidden: false, step: null, message: `asked in ${runId}` }] })
const failuresOf = async (message: SaidInTest, answer: SaidInTalk) => (await talk(roomThat(answer).room, PKG, talks(message), plays())).failures.map(({ message: text }) => text)

describe('the messages of a test', () => {
  test('each goes when the answer before it is there, and the last run is that of the test', async () => {
    const { heard, room } = roomThat(says('One.'), says('Two.'), says('Three.'))
    const talked = await talk(room, PKG, talks('First', { says: 'Second' }, { says: 'Third', files: [{ name: 'a.txt', text: 'x' }] }), plays())
    expect([heard, talked.runId, talked.failures, talked.turns.map(({ answer }) => answer.text)]).toEqual([['First', 'Second', ['Third', ['a.txt']]], 'run-3', [], ['One.', 'Two.', 'Three.']])
    // what came of the people counts for every message
    expect(talked.people?.failures.map(({ message }) => message)).toEqual(['asked in run-1', 'asked in run-2', 'asked in run-3'])
    expect(talked.people?.asked).toEqual(['ask-run-1', 'ask-run-2', 'ask-run-3'])
  })

  test('nothing is said after a message that was refused, a run that waits, or one without an answer', async () => {
    const three = talks('First', { says: 'Second' }, 'Third')
    const refused = roomThat(says('One.'), 'The conversation is over.', says('Three.'))
    expect(await talk(refused.room, PKG, three, plays())).toMatchObject({ runId: 'run-1', failures: [{ check: 'state', message: 'The message 2 ("Second") was not taken: The conversation is over.' }] })
    const waits = roomThat(says('One.'), says('Two.'), says('Three.'))
    expect(await talk(waits.room, PKG, three, plays(['run-2']))).toMatchObject({ runId: 'run-2', people: { isWaiting: true }, failures: [], turns: [{ answer: { text: 'One.' } }] })
    const silent = roomThat(null, says('Two.'))
    expect(await talk(silent.room, PKG, three, plays())).toMatchObject({ runId: 'run-1', failures: [], turns: [] })
    expect([refused.heard, waits.heard, silent.heard]).toEqual([['First', 'Second'], ['First', 'Second'], ['First']])
  })

  test('the first message is refused: the test failed, and no run is there to look at', async () => {
    const bench = new MemoryBench({ change: (room) => void Object.assign(room, roomThat('Nobody may talk here.').room) })
    const made = packageWith()
    const agent = Object.keys(made.agents)[0]!
    const one = { ...talks({ says: 'Hello' }), agent }
    expect(await runTest(bench, { ...made, tests: { talk: one } }, one)).toMatchObject({ result: 'failed', runId: null, failures: [{ check: 'state', message: 'The message 1 ("Hello") was not taken: Nobody may talk here.' }], problem: null })
    expect(bench.openNow).toBe(0)
  })
})

describe('what an answer has to hold', () => {
  test('a reader sees no difference between large and small letters, spaces, line breaks and forms of the same character', async () => {
    const answer = says('Refunds take 14\u00a0days.\n\nThe ﬁle   is CLOSED [source 1].')
    expect(await failuresOf({ says: 'Hm?', answer: { has: ['14 days. the file is closed'] } }, answer)).toEqual([])
    expect(await failuresOf({ says: 'Hm?', answer: { has_not: ['14 DAYS'] } }, answer)).toEqual(['The answer to the message 1 ("Hm?") holds "14 DAYS", and the test says that it must not. It says: "Refunds take 14 days. The ﬁle is CLOSED."'])
  })

  test('a sign of a source is no text of the answer', async () => {
    expect(await failuresOf({ says: 'Hm?', answer: { has: ['source 1'] } }, says('It is so [source 1].', 'read:rules'))).toEqual(['The answer to the message 1 ("Hm?") does not hold "source 1". It says: "It is so."'])
  })

  test('sources: each read that is named has to be behind one of its signs, in any number', async () => {
    const wants = { says: 'Hm?', answer: { sources: ['read:rules', 'read:orders'] } } satisfies SaidInTest
    expect(await failuresOf(wants, says('Yes.', 'read:orders', 'read:rules', 'read:rules'))).toEqual([])
    expect(await failuresOf(wants, says('Yes.'))).toEqual(['The answer to the message 1 ("Hm?") names no source from "read:rules", "read:orders". It names none at all.'])
    expect(await failuresOf(wants, says('Yes.', 'read:rules', 'read:rules'))).toEqual(['The answer to the message 1 ("Hm?") names no source from "read:orders". It names what came from "read:rules".'])
  })

  test('an empty answer and a very long one can both be read in the report', async () => {
    expect(await failuresOf({ says: '', files: [{ name: 'a.txt', text: 'x' }], answer: { has: ['ready'] } }, says(' \n'))).toEqual(['The answer to the message 1 does not hold "ready". It is empty.'])
    const [text] = await failuresOf({ says: 'y'.repeat(500), answer: { has: ['ready'] } }, says('🙂'.repeat(2_000)))
    expect(text!.length).toBeLessThan(800)
    expect(text!.isWellFormed()).toBeTrue()
  })
})

test('the output is all answers and the last one, without the signs of their sources', async () => {
  const { turns } = await talk(roomThat(says('One [source 1].', 'read:rules'), says('For Mia.')).room, PKG, talks('First', 'Second'), plays())
  expect(outputOfTalk(turns)).toEqual({ answers: [{ text: 'One.', sources: ['read:rules'] }, { text: 'For Mia.', sources: [] }], last: { text: 'For Mia.', sources: [] } })
  expect(outputOfTalk([])).toEqual({ answers: [], last: null })
})

test('a judge of one answer reads what was said before it and nothing behind it, with signs for what the area hides, and no file as if it were empty', async () => {
  const files = [{ name: 'a.txt', text: 'x' }, { name: 'b.bin', base64: 'AA==' }]
  const { turns } = await talk(roomThat(says('For Mia [source 1].', 'read:rules'), says('Yes.'), says('Never seen.')).room, PKG, talks('First', { says: 'Second', files }, 'Third'), plays())
  expect(turns.map(({ toJudge }) => toJudge).slice(0, 2)).toEqual([
    { input: { talk: [{ by: 'person', text: 'First' }] }, given: { talk: [{ by: 'person', text: 'First' }] }, output: 'For <name>.' },
    {
      input: { talk: [{ by: 'person', text: 'First' }, { by: 'agent', text: 'For <name>.' }, { by: 'person', text: 'Second' }], files: [{ name: 'a.txt', text: 'x' }, { name: 'b.bin', text: null }] },
      // what the agent has said before is no source of what it says now
      given: { talk: [{ by: 'person', text: 'First' }, { by: 'person', text: 'Second' }], files: [{ name: 'a.txt', text: 'x' }, { name: 'b.bin', text: null }] }, output: 'Yes.',
    },
  ])
  // without an answer, all that was said
  expect(shownIn([line('person', 'First')])).toEqual({ input: { talk: [{ by: 'person', text: 'First' }] }, given: { talk: [{ by: 'person', text: 'First' }] }, output: null })
})

describe('the rows that have to come back', () => {
  /** `asked`: what the questions of the only run have given. The area hides the name of Mia. */
  const failures = async (answer: SaidInTest['answer'], ...asked: unknown[]) => {
    const { room } = roomThat(says('Here it is [source 1].', 'read:figures'))
    const reads = asked.map((output) => ({ read: 'figures', output: output as never }))
    const asks: string[] = []
    const whole = { ...room, readsOf: async (runId: string) => { asks.push(runId); return [{ read: 'rules', output: { rows: [['no table']] } }, ...reads] }, reveal: async (_: string, value: unknown) => JSON.parse(JSON.stringify(value).replaceAll('<name>', 'Mia')) } as unknown as Room
    const { failures: found } = await talk(whole, PKG, talks({ says: 'How many?', answer }), async () => ({ isWaiting: false, asked: [], failures: [] }))
    return { said: found.map(({ check, message }) => [check, message]), asks }
  }
  const rows = (...all: string[][]) => ({ columns: [], rows: all })

  test('are looked at in what a question of this message gave, with the true values', async () => {
    expect(await failures({ rows: [['Mia', 2]] }, rows(['<name>', '2']))).toEqual({ said: [], asks: ['run-1'] })
    expect(await failures({ rows: [] }, rows())).toEqual({ said: [], asks: ['run-1'] })
    // nobody looks for them when the test does not ask
    expect(await failures({ has: ['Here'] })).toEqual({ said: [], asks: [] })
  })
  test('one question has to give all of them: an agent may ask more to be sure', async () => {
    expect((await failures({ rows: [['a']] }, rows(['b']), rows(['a']), rows(['c']))).said).toEqual([])
    expect((await failures({ rows: [['a'], ['b']] }, rows(['a']), rows(['b']))).said).toEqual([['output', 'The answer to the message 1 ("How many?") has not the rows that have to come back. None of 2 questions gave them. The last one gave one row, and 2 rows should come back. Missing: (a).']])
  })
  test('are missing when nothing was asked, and beside other mistakes of the answer', async () => {
    expect((await failures({ rows: [['a']], has: ['There'] })).said).toEqual([
      ['output', 'The answer to the message 1 ("How many?") does not hold "There". It says: "Here it is ."'.replace(' ."', '."')], ['output', 'The answer to the message 1 ("How many?") rests on no table: the agent asked none, or got no answer.'],
    ])
  })
})

test('a long message is named by its beginning', async () => {
  const long = `Please look ${'at this '.repeat(50)}`
  const { turns } = await talk(roomThat(says('Yes.')).room, PKG, talks(long), plays())
  expect(turns[0]!.name).toBe(`the message 1 ("${long.slice(0, 80)}…")`)
})
