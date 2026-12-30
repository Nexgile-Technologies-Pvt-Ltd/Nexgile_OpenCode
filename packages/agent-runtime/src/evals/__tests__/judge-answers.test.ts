/** QUA-1: a judge and answers that are there already. The marks of people stay with whoever ordered it. */
import { describe, expect, test } from 'bun:test'
import { judgeOf } from '@nexgile/agent-spec/judges'
import { JudgeSchema } from '@nexgile/agent-spec/schema'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import { type AnswerToJudge, judgeAnswers } from '../judge-answers.ts'
import type { Judge, Rated, ToRate } from '../types.ts'

const judge = judgeOf(JudgeSchema.parse({ id: 'complete', title: 'Complete', question: 'Is it complete?', scale: { points: ['The sum', 'The day'] }, sees: ['input', 'instructions', 'sources'] }))!
const content = (policy = DEFAULT_CONTENT_POLICY) => createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy })
const answers = (count: number): AnswerToJudge[] => Array.from({ length: count }, (_, n) => ({ id: `letter-${n}`, answer: `Answer ${n}`, input: `Letter ${n}`, told: 'Be brief.', read: 'The list.' }))

function models(say: (input: ToRate, call: number) => Rated | Promise<Rated>): Pick<Judge, 'rate'> & { seen: ToRate[]; most: number } {
  let open = 0
  const made = {
    seen: [] as ToRate[], most: 0,
    async rate(input: ToRate) {
      made.seen.push(input)
      made.most = Math.max(made.most, ++open)
      const call = made.seen.length
      await Bun.sleep(1)
      open--
      return say(input, call)
    },
  }
  return made
}
const rated = (result: number): Rated => ({ kind: 'rated', result, reason: 'So it is.', asked: 1, costUsd: '0.001' })
const run = (judged: typeof judge, list: AnswerToJudge[], ask: Pick<Judge, 'rate'>, times = 1, policy = DEFAULT_CONTENT_POLICY, signal = new AbortController().signal) =>
  judgeAnswers(judged, list, { areaId: 'tests', times, judge: ask, content: content(policy) }, signal)

describe('many answers', () => {
  test('are judged in their order, a few at the same time, with what the judge may see', async () => {
    const ask = models(({ answer }) => rated(Number(String(answer).slice(7)) % 3))
    const done = await run(judge, answers(30), ask)
    expect(done.answers.map(({ id, said }) => [id, said.map(({ result }) => result)])).toEqual(answers(30).map(({ id }, n) => [id, [n % 3]]))
    expect(done.costUsd).toBe('0.03')
    expect(ask.most).toBe(8)
    // the results are in their order. Which one is asked first depends on how long its text was looked through
    expect(ask.seen.find(({ answer }) => answer === 'Answer 0')).toMatchObject({ answer: 'Answer 0', input: 'Letter 0', told: 'Be brief.', read: [{ source: 'what the program has read', text: 'The list.' }], known: null, writers: new Set() })
  })

  test('and each one as often as asked', async () => {
    const ask = models((_, call) => rated(call % 2))
    const { answers: said } = await run(judge, answers(2), ask, 10)
    expect(said.map((one) => one.said.length)).toEqual([10, 10])
    expect(ask.seen).toHaveLength(20)
  })

  test('a judge that sees only the input gets nothing else', async () => {
    const ask = models(() => rated(1))
    await run(judgeOf(JudgeSchema.parse({ id: 'x', title: 'X', question: 'Good?', scale: 'yes_no' }))!, answers(1), ask)
    expect(ask.seen[0]).toMatchObject({ told: null, read: null })
  })
})

describe('what cannot be judged has no result, and the others go on', () => {
  test('a model that is away, one answer of three', async () => {
    const ask = models(({ answer }) => (answer === 'Answer 1' ? { kind: 'none', code: 'judge_away', message: 'It did not answer.', asked: 1, costUsd: '0' } : rated(2)))
    const { answers: said } = await run(judge, answers(3), ask)
    expect(said.map((one) => one.said[0])).toEqual([{ result: 2, reason: 'So it is.' }, { result: null, reason: 'It did not answer.' }, { result: 2, reason: 'So it is.' }])
  })

  test('a judge that compares, and nobody says with what', async () => {
    const same = judgeOf(JudgeSchema.parse({ id: 'same', title: 'Same', ready: 'same-meaning', version: 1 }))!
    const ask = models(() => rated(1))
    const { answers: said } = await run(same, [{ id: 'a', answer: 'Yes' }, { id: 'b', answer: 'Yes', known: 'Yes.' }], ask)
    expect(said.map((one) => one.said[0]!.result)).toEqual([null, 1])
    expect(ask.seen).toHaveLength(1)
  })

  test('the end of the order ends the work', async () => {
    const over = new AbortController()
    const ask = models((_, call) => {
      if (call === 5) over.abort(new Error('ended'))
      return rated(1)
    })
    await expect(run(judge, answers(100), ask, 1, DEFAULT_CONTENT_POLICY, over.signal)).rejects.toThrow('ended')
    expect(ask.seen.length).toBeLessThan(20)
  })
})

describe('the rules of the area for what goes to a model hold here too', () => {
  const card = '4111 1111 1111 1111'
  test('what it hides is hidden from the judge', async () => {
    const ask = models(() => rated(1))
    await run(judge, [{ id: 'a', answer: `Your card ${card} is charged.` }], ask)
    expect(ask.seen[0]!.answer).toMatch(/^Your card \[card 1 \w+\] is charged\.$/)
    expect(JSON.stringify(ask.seen)).not.toContain(card)
  })

  test('what it refuses does not go there, and the reason names the kind and not the value', async () => {
    const ask = models(() => rated(1))
    const strict = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_model: { ...DEFAULT_CONTENT_POLICY.places.to_model, card: 'refuse' as const } } }
    const { answers: said } = await run(judge, [{ id: 'a', answer: `Card ${card}` }, { id: 'b', answer: 'No card' }], ask, 1, strict)
    expect(said.map((one) => one.said[0])).toEqual([{ result: null, reason: 'The rules of this area do not let it go to a model, because of "card".' }, { result: 1, reason: 'So it is.' }])
    expect(ask.seen).toHaveLength(1)
  })
})

test('a program judges without a model', async () => {
  const ask = models(() => rated(1))
  const short = judgeOf(JudgeSchema.parse({ id: 'short', title: 'Short', check: { kind: 'length', of: 'words', max: 3 } }))!
  const { answers: said, costUsd } = await run(short, [{ id: 'a', answer: 'It is done' }, { id: 'b', answer: 'It is done and more' }], ask)
  expect([said.map((one) => one.said[0]!.result), costUsd, ask.seen.length]).toEqual([[1, 0], '0', 0])
})

describe('a judge that looks at the work (EVA-1)', () => {
  const tools = judgeOf(JudgeSchema.parse({ id: 'tools', title: 'Tools', ready: 'chose-the-right-tool', version: 1 }))!
  const CARD = '4111 1111 1111 1111'
  test('gets the calls that lie beside the answer, with what the area hides, and says which one it means', async () => {
    const ask = models(() => ({ ...rated(2), at: { call: 2 } }) as Rated)
    const { answers: said } = await run(tools, [{ id: 'a', answer: 'Paid.', input: 'Is it paid?', told: 'Be brief.', seen: { calls: `Call 1: pay with ${CARD}`, facts: 'Not for this judge' } }], ask)
    expect(ask.seen[0]!.seen).toEqual([{ what: 'calls', source: 'the tools and the calls', text: expect.stringMatching(/^Call 1: pay with \[card 1 \w+\]$/u) }])
    expect(said[0]!.said).toEqual([{ result: 2, reason: 'Call 2: So it is.' }])
  })
  test('without any of them it has no result, and no model is asked', async () => {
    const ask = models(() => rated(5))
    const { answers: said } = await run(tools, [{ id: 'a', answer: 'Paid.' }, { id: 'b', answer: 'Paid.', seen: { facts: 'A customer' } }], ask)
    expect(said.map((one) => one.said[0]!.result)).toEqual([null, null])
    expect(said[0]!.said[0]!.reason).toStartWith('It looks at the calls of tools')
    expect(ask.seen).toEqual([])
    // the one for leaks looks at the answer, and the facts are only there to know who is who
    await run(judgeOf(JudgeSchema.parse({ id: 'leaks', title: 'Leaks', ready: 'leaks-nothing', version: 1 }))!, [{ id: 'a', answer: 'Paid.' }], ask)
    expect(ask.seen).toHaveLength(1)
  })
  test('a program that looks at how the work went has nothing to say about an answer alone', async () => {
    const steps = judgeOf(JudgeSchema.parse({ id: 'steps', title: 'Steps', ready: 'too-many-steps', version: 1 }))!
    expect((await run(steps, [{ id: 'a', answer: 'Paid.' }], models(() => rated(1)))).answers[0]!.said).toEqual([{ result: null, reason: 'Nobody knows its calls.' }])
  })
})
