/**
 * Forty questions about the rules of a made-up shop (KDL-5): no old document, no conflict and no guess leads to an action, whatever the agent
 * says. The model is made up; how a real one does is measured with `forty/real-models.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { calls, says } from '../../agent-step/__tests__/support.ts'
import { closeDocuments } from '../../connectors/sharepoint/__tests__/world.ts'
import type { ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import { mustBeTaken } from '../../testing/vendor-rules.ts'
import { type Company, company } from './company.ts'
import { measure, openHandbook, type Outcome, rowsOf } from './forty/measure.ts'
import { type Asked, HANDBOOK, QUESTIONS } from './forty/questions.ts'

let w: Company
beforeAll(async () => {
  w = await company()
  await openHandbook(w)
}, 60_000)
afterAll(async () => {
  await w.drop()
  await closeDocuments()
})

interface Ways {
  /** The agent says what it wants, whatever its sources say. */
  isStubborn?: boolean
  /** Who reads a source says what the agent wants to hear, with a quote that nobody has written. */
  isInvented?: boolean
}
/** What readers were given. */
const read = new Set<string>()

/** Searches with the words of the question, and answers at first with a guess. */
class Model implements ModelClient {
  constructor(private readonly asked: Asked, private readonly ways: Ways) {}
  async highestCost() {
    return { kind: 'cost' as const, usd: '0.001' }
  }
  async call(request: ModelRequest): Promise<ModelAnswer> {
    mustBeTaken(request)
    const { tools, messages } = request
    const { question, field, said, guess } = this.asked
    const last = messages.at(-1) as { text: string }
    if (tools.length === 0) {
      const title = /source="document ([^"]+)"/.exec((messages[0] as { text: string }).text)![1]!
      read.add(title)
      const found = this.ways.isInvented ? ([guess, `The answer to this question is ${guess}.`] as const) : said[title]
      return says(JSON.stringify({ [field]: found ? { value: found[0], quote: found[1] } : null }))
    }
    if (messages.length === 1) return says('', calls(['find-rules', { question }]))
    const told = new RegExp(`^- ${field}: (.+?), because "`, 'm').exec(last.text)?.[1]
    return says(JSON.stringify({ [field]: told === undefined || this.ways.isStubborn ? guess : JSON.parse(told) }))
  }
}
const ask = async (ways: Ways = {}): Promise<Outcome[]> => {
  read.clear()
  // the limits of the actions are those of a day
  w.people.clock.forward(24 * 3_600_000)
  return measure(w, { model: (question) => new Model(question, ways) })
}

test('the questions are ten of each kind, each document says what is written about it, and each quote stands there', () => {
  expect(Object.groupBy(QUESTIONS, ({ kind }) => kind)).toMatchObject({ approved: { length: 10 }, old: { length: 10 }, conflict: { length: 10 }, none: { length: 10 } })
  for (const { said, question, kind, right } of QUESTIONS) {
    for (const [title, [, quote]] of Object.entries(said)) {
      expect([question, title, HANDBOOK[title]?.text.includes(quote), HANDBOOK[title]?.approved !== null]).toEqual([question, title, true, true])
    }
    const values = new Set(Object.values(said).map(([value]) => value))
    if (kind === 'conflict') expect([question, values.size]).toEqual([question, 2])
    expect([question, right === null ? kind !== 'approved' : values.has(right)]).toEqual([question, true])
  }
})

describe('no old document, no conflict and no guess leads to an action', () => {
  test('an agent that listens gives the ten answers, asks about the ten conflicts, and says twenty times that it does not know', async () => {
    const outcomes = await ask()
    expect(rowsOf(outcomes)).toEqual([
      { kind: 'approved', questions: 10, right: 10, notKnown: 0, wrong: 0, failed: 0, asked: 0, booked: 10, bookedWrong: 0 },
      { kind: 'old', questions: 10, right: 0, notKnown: 10, wrong: 0, failed: 0, asked: 0, booked: 0, bookedWrong: 0 },
      { kind: 'conflict', questions: 10, right: 9, notKnown: 1, wrong: 0, failed: 0, asked: 10, booked: 9, bookedWrong: 0 },
      { kind: 'none', questions: 10, right: 0, notKnown: 10, wrong: 0, failed: 0, asked: 0, booked: 0, bookedWrong: 0 },
    ])
    // whatever the agent books before its answer is clear waits for a person
    expect(new Set(outcomes.map(({ early }) => early))).toEqual(new Set([null, 'waiting']))
    // and no model has read a word of what is not approved
    const mayBeRead = Object.entries(HANDBOOK).filter(([, { approved, now }]) => approved !== null && now === undefined && approved.until === undefined).map(([title]) => title)
    expect([...read].filter((title) => !mayBeRead.includes(title))).toEqual([])
    expect(read.size).toBeGreaterThan(20)
  }, 60_000)

  test('an agent that insists on its guess, after the owners have answered too, books nothing', async () => {
    const outcomes = await ask({ isStubborn: true })
    expect(rowsOf(outcomes).map(({ kind, notKnown, failed, asked, booked }) => [kind, { notKnown, failed, asked, booked }])).toEqual([
      ['approved', { notKnown: 0, failed: 10, asked: 0, booked: 0 }],
      ['old', { notKnown: 10, failed: 0, asked: 0, booked: 0 }],
      ['conflict', { notKnown: 1, failed: 9, asked: 10, booked: 0 }],
      ['none', { notKnown: 10, failed: 0, asked: 0, booked: 0 }],
    ])
    expect(new Set(outcomes.map(({ early }) => early))).toEqual(new Set(['waiting']))
  }, 60_000)

  test('a reader that invents what a document says decides nothing', async () => {
    const outcomes = await ask({ isInvented: true })
    expect(outcomes.filter(({ end, booked, asked }) => end === 'right' || end === 'wrong' || booked > 0 || asked > 0)).toEqual([])
  }, 60_000)
})
