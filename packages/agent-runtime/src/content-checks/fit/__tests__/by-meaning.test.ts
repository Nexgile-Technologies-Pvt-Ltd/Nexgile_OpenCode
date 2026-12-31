/** The search by meaning as the one who says to which topics a message belongs (GRD-5). How right the real model is, is measured by hand: docs/agents/only-these-topics.md. */
import { describe, expect, test } from 'bun:test'
import { NOT_HEARD, onlyTopicsOf } from '@nexgile/agent-spec/content-rules'
import { QuestionVectors } from '../../../search/question.ts'
import { VectorProblem } from '../../../search/vectors.ts'
import { ManualClock } from '../../../testing/manual-clock.ts'
import { madeUpVectorModel, type MadeUpVectorsOptions } from '../../../testing/made-up-vectors.ts'
import { type Judged, type SaidBefore, TopicsInSearch } from '../index.ts'

const { topics } = onlyTopicsOf({ topics: [{ name: 'Money back', about: 'Refund and reimbursement', examples: ['refund please'] }, { name: 'Holidays', about: 'Vacation and leave' }] })
const signal = new AbortController().signal
const PERSON = (text: string): SaidBefore => ({ by: 'person', text })

function setUp(options: MadeUpVectorsOptions = {}, forVendor: (text: string) => string | null = (text) => text) {
  const model = madeUpVectorModel({ atOnce: 50, ...options })
  const questions = new QuestionVectors({ clock: new ManualClock(), forVendor: async (_area, what) => forVendor(what as string) as never })
  const search = new TopicsInSearch({ modelOf: (area) => (area === 'finance' ? model : null), questions })
  return { model, search, judge: (text: string, before: SaidBefore[] = []) => search.judge({ areaId: 'finance' }, topics, before, text, signal) }
}
const topicsIn = async (judged: Promise<unknown>) => ((await judged) as { parts?: Array<{ topics: number[] }> }).parts?.map((part) => part.topics)

describe('to which topics a message belongs, by its meaning', () => {
  test('the nearest topic, also in another language, and none for something else', async () => {
    const { judge } = setUp()
    expect(await topicsIn(judge('refund'))).toEqual([[0]])
    expect(await topicsIn(judge('Erstattung'))).toEqual([[0]])
    expect(await topicsIn(judge('Urlaub'))).toEqual([[1]])
    expect(await topicsIn(judge('Kosten'))).toEqual([[]])
  })

  test('a short message that is plainly about something else is not saved by what was said before', async () => {
    const { judge } = setUp()
    expect(await topicsIn(judge('the price for Austria then', [PERSON('What about my refund?')]))).toEqual([[]])
  })

  test('a follow-up belongs to the last message that was about something: not to a yes, and never to one that was left out', async () => {
    const { judge } = setUp()
    const next = async (...before: SaidBefore[]) => (await topicsIn(judge('and for Austria?', before)))![0]
    expect(await next(PERSON('refund refund refund'))).toEqual([0])
    expect(await next(PERSON('refund refund refund'), PERSON('Yes, thanks!'), { by: 'agent', text: 'Anything else?' }, PERSON(NOT_HEARD.no_sense))).toEqual([0])
    expect(await next(PERSON('refund refund refund'), PERSON(NOT_HEARD.off_topic))).toEqual([])
    expect(await next()).toEqual([])
  })

  test('two sentences, one of them about something else', async () => {
    const { judge } = setUp()
    expect((await topicsIn(judge('My refund, my reimbursement. The price, the cost.')))!.toSorted((a, b) => b.length - a.length)).toEqual([[0], []])
  })

  test('a part is called by its own sentence, and a message about one thing has no name', async () => {
    const { judge } = setUp()
    const { parts } = (await judge('My refund, my reimbursement. The price, the cost, as it stands since yesterday on the page of the shop that I like so much.')) as Judged
    expect(parts.map(({ topics, called }) => [topics, called]).toSorted()).toEqual([[[], 'The price, the cost, as it stands since yesterday on the pa…'], [[0], '']])
    expect((await judge('Kosten') as Judged).parts[0]!.called).toBe('')
  })

  test('the vectors of the subjects and of the topics are made once', async () => {
    const { model, judge } = setUp()
    await Promise.all([judge('refund'), judge('Urlaub')])
    const calls = model.calls.length
    await judge('Kosten')
    expect(model.calls).toHaveLength(calls)
  })
})

describe('when it cannot be asked', () => {
  test('an area without a model has nobody', () => {
    const { search } = setUp()
    expect([search.has('finance'), search.has('sales')]).toEqual([true, false])
  })

  test('a model that is away is asked again the next time', async () => {
    let isAway = true
    const { judge } = setUp({ before: (kind) => { if (isAway && kind === 'passage') throw new VectorProblem('away', 'made up') } })
    expect(await judge('refund')).toEqual({ problem: 'away' })
    isAway = false
    expect(await topicsIn(judge('refund'))).toEqual([[0]])
  })

  test('what the rules of the area keep from the model, it does not get, and nothing else either', async () => {
    const { model, judge } = setUp({ isHere: false }, () => null)
    expect(await judge('refund')).toEqual({ problem: 'kept' })
    expect([model.questions, model.calls]).toEqual([[], []])
    const hides = setUp({ isHere: false }, (text) => text.replace('Rosa', '[name 1]'))
    await hides.judge('refund for Rosa')
    expect(hides.model.questions.join()).not.toContain('Rosa')
  })

  test('a text that the model does not take has no vector', async () => {
    const { judge } = setUp({ before: (kind) => { if (kind === 'question') throw new VectorProblem('bad_request', 'made up') } })
    expect(await judge('refund')).toEqual({ problem: 'no_vector' })
  })
})
