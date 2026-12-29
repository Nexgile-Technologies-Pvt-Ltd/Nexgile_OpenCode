/** FLW-6: many marked cases and the classes of a step, without a run. The marks of people stay with whoever ordered it. */
import { describe, expect, test } from 'bun:test'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import type { ModelRequest } from '../../contracts/index.ts'
import { dataIn, letsAllThrough, MemoryWorkflows, type ScriptedAnswer, ScriptedModel, scoreReply } from '../../testing/index.ts'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import type { Deciding } from '../classify.ts'
import { type CaseToClassify, classifyCases } from '../measure.ts'

const step: Deciding = {
  title: 'What is it about?', model: 'small',
  classes: [
    { id: 'order', title: 'Order', description: 'Somebody orders something.', examples: ['Please send me two chairs.'] },
    { id: 'question', title: 'Question', description: 'Somebody wants to know something.' },
    { id: 'other', title: 'Other', description: 'Everything else.' },
  ],
}
const cases = (count: number): CaseToClassify[] => Array.from({ length: count }, (_, n) => ({ id: `case-${n}`, of: `Letter ${n}` }))
const orders = (request: ModelRequest): ScriptedAnswer => scoreReply(request, { classOf: () => ({ Order: 80, Question: 15, Other: 5 }) })!
const run = (models: ScriptedModel, list: CaseToClassify[], { of = step, policy = DEFAULT_CONTENT_POLICY as typeof DEFAULT_CONTENT_POLICY, signal = new AbortController().signal, waited = [] as number[] } = {}) =>
  classifyCases(of, list, { areaId: 'tests', models, content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy }), sleep: async (ms) => void waited.push(ms) }, signal)

describe('marked cases', () => {
  test('come back in their order, each with its class and its score, and with the cost of all questions', async () => {
    const models = new ScriptedModel((request) => scoreReply(request, { classOf: (given) => (Number(given.slice(7)) % 2 === 0 ? { Order: 90, Other: 10, Question: 0 } : { Question: 60, Other: 40, Order: 0 }) })!)
    const { cases: said, costUsd } = await run(models, cases(20))
    expect(said.map(({ id, said: one }) => [id, one])).toEqual(cases(20).map(({ id }, n) => [id, n % 2 === 0 ? { class: 'order', score: '0.90' } : { class: 'question', score: '0.60' }]))
    expect(said[0]!.reason).toBe('It is about Order.')
    // each one is asked three times, as in a run
    expect(models.requests).toHaveLength(60)
    expect(Number(costUsd)).toBeGreaterThan(0)
  })

  test('the model gets word for word what it gets in a run, and the same score comes out', async () => {
    const inRun = new ScriptedModel(orders)
    const written = `- { id: sort, title: "${step.title}", kind: classify, of: "\${input.invoiceId}", model: small, classes: ${JSON.stringify(step.classes)}, budget: { money: { amount: "1.00", currency: EUR } } }`
    const flow = new MemoryWorkflows(packageWith(workflowFile('flow', written)), { models: inRun, content: letsAllThrough })
    await flow.run('flow', { invoiceId: 'Two chairs, please.' })
    const alone = new ScriptedModel(orders)
    const { cases: [one] } = await run(alone, [{ id: 'a', of: 'Two chairs, please.' }])
    // the marks around the data are other ones for each text, and the same for the same text
    const asked = ({ requests }: ScriptedModel) => requests.map(({ instructions, messages, chances, maxOutputTokens, role }) => ({ instructions, messages, chances, maxOutputTokens, role }))
    expect(asked(alone)).toHaveLength(3)
    expect(asked(alone)).toEqual(asked(inRun))
    expect(flow.record.of('run-flow', 'step.finished').find((event) => event.step === 'sort')?.output).toMatchObject({ class: one!.said!.class, score: one!.said!.score })
  })

  test('what the vendor says about how likely each class was counts here as in a run', async () => {
    const models = new ScriptedModel((request) => ({ text: orders(request) as string, chances: Object.fromEntries((request.chances?.of ?? []).map((letter) => [letter, 0])) }))
    const likely = new ScriptedModel((request) => ({ text: scoreReply(request, { classOf: () => ({ Order: 100 }) })!, chances: Object.fromEntries((request.chances?.of ?? []).map((letter, at) => [letter, [0.7, 0.2, 0.1][at]!])) }))
    // without a number for the class that it wrote, its own word counts
    expect((await run(models, cases(1))).cases[0]!.said).toEqual({ class: 'order', score: '0.80' })
    const { cases: [one] } = await run(likely, cases(1))
    // asked twice, with the classes the other way round: each of the outer two was likely once and unlikely once
    expect(likely.requests).toHaveLength(2)
    expect(one!.said).toEqual({ class: 'order', score: '0.40' })
  })

  test('what sets the scores right is left out: it is what somebody looks for', async () => {
    const of = { ...step, set_right: { cases: 60, of: `sha256:${'0'.repeat(64)}`, points: [{ said: 80, right: 40 }] } }
    expect((await run(new ScriptedModel(orders), cases(1), { of })).cases[0]!.said).toEqual({ class: 'order', score: '0.80' })
  })

  test('data is looked at as text, and an empty case too', async () => {
    const models = new ScriptedModel(orders)
    await run(models, [{ id: 'a', of: { subject: 'Chairs', pages: 2 } }, { id: 'b', of: null }], { of: { ...step, votes: 1 } })
    // both are asked at the same time, and either can be the first
    expect(models.requests.map(({ messages: [first] }) => dataIn((first as { text: string }).text)[0]!.text).sort()).toEqual(['null', '{\n  "subject": "Chairs",\n  "pages": 2\n}'])
  })
})

describe('a case without a result says why, and the others go on', () => {
  const only = (letter: string, say: (request: ModelRequest) => ScriptedAnswer) => new ScriptedModel((request) => (dataIn((request.messages[0] as { text: string }).text)[0]!.text === letter ? say(request) : orders(request)))

  test('an answer that never fits is repaired twice at most', async () => {
    const models = only('Letter 1', () => 'It is an order.')
    const { cases: said } = await run(models, cases(3), { of: { ...step, votes: 1 } })
    expect(said.map(({ said: one }) => one?.class ?? null)).toEqual(['order', null, 'order'])
    expect(said[1]!.reason).toStartWith('The model gave no usable answer in 3 tries.')
    expect(models.requests).toHaveLength(5)
  })

  test('a model with too much to do is asked again after a while, also as long as it asks for, and then the case counts', async () => {
    const waited: number[] = []
    let asked = 0
    const models = only('Letter 1', (request) => (++asked <= 2 ? { fails: 'rate_limited', retryAfterMs: asked === 1 ? 30_000 : 3_600_000 } : orders(request)))
    const { cases: said } = await run(models, cases(2), { of: { ...step, votes: 1 }, waited })
    expect(said.map(({ said: one }) => one?.class)).toEqual(['order', 'order'])
    expect(waited).toEqual([30_000, 120_000])
  })

  test('one that stays away gives no result after the last wait, and one that refuses is not asked again', async () => {
    const waited: number[] = []
    const { cases: said } = await run(only('Letter 1', () => ({ fails: 'server_error', message: 'It is away.' })), cases(2), { of: { ...step, votes: 1 }, waited })
    expect([said[1]!.said, waited]).toEqual([null, [5_000, 20_000, 60_000]])
    expect(said[1]!.reason).toBe('The model did not answer in several tries. The last answer: It is away.')
    const refusing = only('Letter 1', () => ({ fails: 'not_allowed', message: 'The key is refused.' }))
    expect((await run(refusing, cases(2), { of: { ...step, votes: 1 } })).cases[1]).toEqual({ id: 'case-1', said: null, reason: 'The key is refused.' })
    expect(refusing.requests).toHaveLength(2)
  })

  test('the end of the order ends the work', async () => {
    const over = new AbortController()
    const models = new ScriptedModel((request) => {
      if (models.requests.length === 5) over.abort(new Error('Nobody waits for it.'))
      return orders(request)
    })
    await expect(run(models, cases(200), { signal: over.signal })).rejects.toThrow('Nobody waits for it.')
    expect(models.requests.length).toBeLessThan(40)
  })

  test('nothing is looked at for an order that is over, also where no model would hear of it', async () => {
    const models = new ScriptedModel(orders)
    const policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_model: { ...DEFAULT_CONTENT_POLICY.places.to_model, card: 'refuse' as const } } }
    const refused = Array.from({ length: 3 }, (_, n) => ({ id: `case-${n}`, of: 'My card is 4111 1111 1111 1111.' }))
    await expect(run(models, refused, { policy, signal: AbortSignal.abort(new Error('Nobody waits for it.')) })).rejects.toThrow('Nobody waits for it.')
    expect(models.requests).toHaveLength(0)
  })
})

describe('the rules of the area for what goes to a model hold here too', () => {
  const card = '4111 1111 1111 1111'
  test('what it hides is hidden from the model', async () => {
    const models = new ScriptedModel(orders)
    await run(models, [{ id: 'a', of: { text: `My card is ${card}.` } }])
    expect(JSON.stringify(models.requests)).toMatch(/My card is \[card 1 \w+\]\./)
    expect(JSON.stringify(models.requests)).not.toContain(card)
  })

  test('what it refuses does not go there, and the reason names the kind and not the value', async () => {
    const models = new ScriptedModel(orders)
    const policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_model: { ...DEFAULT_CONTENT_POLICY.places.to_model, card: 'refuse' as const } } }
    const { cases: said } = await run(models, [{ id: 'a', of: `Card ${card}` }, { id: 'b', of: 'No card' }], { of: { ...step, votes: 1 }, policy })
    expect(said).toEqual([
      { id: 'a', said: null, reason: 'The rules of this area do not let it go to a model, because of "card".' },
      { id: 'b', said: { class: 'order', score: '0.80' }, reason: 'It is about Order.' },
    ])
    expect(models.requests).toHaveLength(1)
  })
})
