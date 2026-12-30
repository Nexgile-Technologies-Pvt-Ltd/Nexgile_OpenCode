/** STU-10: what a Runtime tells while somebody tries a draft, what the person says to it, and what an older or a newer program makes of it. */
import { describe, expect, test } from 'bun:test'
import { asksToPress, isBesideSteps, pressOf, readOrder, STUDIO_LINK_LIMITS as L, StudioLinkAnswer, StudioLinkAsk, StudioLinkNews, TRY_LIMITS, TryProgress, TryResult, TrySaid, TrySheet, trySheetKey, TRY_TOLD } from '@nexgile/agent-spec/studio-link'
import first from './messages-1.json'
import chats from './messages-7.json'

const AT = '2027-01-04T08:00:00.000Z'
const step = {
  key: 'inside>book/back-1', id: 'book', kind: 'action', state: 'waiting', startedAt: AT, endedAt: null, input: { value: null }, output: null, problem: null, costUsd: '0.001125',
  rules: [{ rule: 'who-decides', by: 'table', row: 'otherwise', output: { value: { role: 'lead' } } }],
  models: [{ role: 'main', model: 'careful-1', inputTokens: 1000, outputTokens: 25, costUsd: null, failure: null }],
  tools: [{ key: 'book', kind: 'action', id: 'book-refund', input: { cut: '{"note":"x', bytes: 5_242_880 }, state: 'asked', output: null, problem: null }],
  asks: [{ id: 'a-1', role: 'finance-lead', title: 'Book a refund', until: AT, state: 'open', about: { kind: 'approval', action: 'book-refund', input: { value: { amount: '900.00' } }, amount: { value: '900', currency: 'EUR' }, effect: 'final', askedBy: 'action:book-refund', because: null, given: 1, needed: 2 } }],
  leftOut: 0, waits: null,
}
const progress = { steps: [step], said: [{ number: 1, problem: null }, { number: 2, problem: 'This try has not asked that.' }], costUsd: '0.001125' }
const order = first.news.orders[0]!

describe('what the Runtime tells', () => {
  test('is read as it was sent, and what a newer Runtime says more is left out', () => {
    expect(TryProgress.parse(progress)).toEqual(progress as never)
    expect(TryProgress.parse({ ...progress, mood: 'good', steps: [{ ...step, speed: 3, asks: [{ ...step.asks[0], color: 'red' }] }] })).toEqual(progress as never)
    const result = { state: 'failed', output: null, problem: { code: 'approval_refused', message: 'No', step: 'book' }, costUsd: '0', startedAt: AT, endedAt: AT }
    expect(TryResult.parse(result)).toEqual(result as never)
  })

  test('is read with the programs of a step, and without them as an older Runtime tells it', () => {
    const printed = { text: 'KeyError', bytes: 8 }
    const code = {
      key: 'days-late', language: 'python', state: 'failed', limit: null, refusal: null, limits: { seconds: 2, memoryBytes: 134_217_728 }, times: { waitedMs: 0, startMs: 180, tookMs: 21 }, output: { text: '', bytes: 0 }, errors: printed, line: 7,
    }
    const of = (change: object) => ({ ...progress, steps: [{ ...step, problem: { code: 'script_failed', message: 'It failed in line 7.' }, code: [{ ...code, ...change }] }] })
    for (const change of [{}, { state: 'refused', refusal: 'not_allowed', limits: null, times: null }, { state: 'broke_off', limit: 'time' }]) expect(TryProgress.parse(of(change))).toEqual(of(change) as never)
    expect(TryProgress.parse(progress).steps[0]).not.toHaveProperty('code')
    for (const wrong of [{ state: 'dancing' }, { errors: { ...printed, text: 'x'.repeat(TRY_LIMITS.toolValueBytes + 1) } }, { errors: 'KeyError' }, { line: 0 }]) expect([wrong, TryProgress.safeParse(of(wrong)).success]).toEqual([wrong, false])
  })

  test('is read with what an agent wants to press on its computer, which is no action of the package', () => {
    const input = { for: 'buy', on: 'Order', fields: [{ name: 'Pieces', value: '5' }], to: 'POST portal.example.test/orders', says: ['Really?'], address: 'https://portal.example.test/order' }
    const askFor = (action: string, value: object = { value: input }) => ({ ...step.asks[0]!, about: { ...step.asks[0]!.about, action, input: value } })
    const read = (ask: object) => TryProgress.safeParse({ ...progress, steps: [{ ...step, asks: [ask] }] }).data?.steps[0]?.asks[0]
    const told = read(askFor('computer:fetch'))!
    expect([told.about, asksToPress(told), pressOf(told)]).toEqual([askFor('computer:fetch').about as never, true, input as never])
    expect(read(askFor(`computer:${'f'.repeat(100)}`))).toBeDefined()
    for (const action of ['computer:', 'computer:a:b', 'Computer:fetch', 'computer:Fetch', 'other:fetch', `computer:${'f'.repeat(101)}`]) expect([action, read(askFor(action))]).toEqual([action, undefined])
    // cut, of another shape, or of an action of the package
    for (const value of [{ cut: '{"for":"buy"', bytes: 900_000 }, { value: { ...input, for: 'dance' } }, { value: null }]) expect(pressOf(read(askFor('computer:fetch', value))!)).toBeNull()
    expect([asksToPress(read(askFor('book-refund'))!), pressOf(read(askFor('book-refund'))!)]).toEqual([false, null])
    expect(asksToPress({ about: { kind: 'question', text: 'computer:fetch', form: {}, details: {} } })).toBe(false)
  })

  test('is read with a tool that does not exist, under the name that the model made up', () => {
    for (const id of ['_displayName', 'functions.search documents', '', '…'.repeat(300)]) expect(TryProgress.safeParse({ ...progress, steps: [{ ...step, tools: [{ ...step.tools[0], id, state: 'refused' }] }] }).success).toBe(true)
  })

  test.each<[string, object]>([
    ['more steps than one request may have', { steps: Array.from({ length: TRY_LIMITS.steps + 1 }, () => step) }],
    ['more models than one step may have', { steps: [{ ...step, models: Array.from({ length: TRY_LIMITS.perStep + 1 }, () => step.models[0]) }] }],
    ['a state that nobody knows', { steps: [{ ...step, state: 'dancing' }] }],
    ['a cost that is no number', { costUsd: '1e9' }],
    ['a cost below zero', { costUsd: '-1' }],
    ['a text without an end', { steps: [{ ...step, problem: { code: 'x', message: 'x'.repeat(TRY_LIMITS.text + 1) } }] }],
    ['an answer to number 0', { said: [{ number: 0, problem: null }] }],
  ])('is refused with %s', (_, over) => expect(TryProgress.safeParse({ ...progress, ...over }).success).toBe(false))
})

test('a person decides, answers and says "go on now", and nothing else', () => {
  for (const said of [
    { do: 'decide', ask: 'a-1', answer: 'no', reason: 'Too much' },
    { do: 'answer', ask: 'q-1', answer: { note: 'late' } },
    { do: 'go_on', step: 'inside>pause' },
    { do: 'go_on', step: 'paid', brings: { by: 'transfer' } },
  ]) expect(TrySaid.parse(said)).toEqual(said as never)
  for (const wrong of [{ do: 'decide', ask: 'a-1', answer: 'maybe', reason: null }, { do: 'decide', ask: 'a-1', answer: 'yes' }, { do: 'stop_run', run: 'x' }, { do: 'answer', ask: 'q-1', answer: 'yes' }, null]) {
    expect([wrong, TrySaid.safeParse(wrong).success]).toEqual([wrong, false])
  }
})

describe('programs of two ages', () => {
  test('an order names a model and an earlier try, or neither, as the first ones did', () => {
    const more = { ...order, model: 'quick', from: { order: order.id, step: 'book', input: { amount: '1.00' } } }
    expect(readOrder(more)).toEqual({ id: order.id, order: more as never })
    expect(readOrder({ ...order, model: 'no such name!' }).order).toBeNull()
    expect(readOrder({ ...order, from: { order: 'x', step: 'book' } }).order).toBeNull()
  })

  test('a Runtime of today names its models and what it has heard, one of the first days does not', () => {
    const today = { ...first.ask, areas: [{ ...first.ask.areas[1]!, models: [{ role: 'main', model: 'careful-1' }] }], heard: [{ order: order.id, number: 3 }] }
    expect(StudioLinkAsk.parse(today)).toEqual(today as never)
    expect(StudioLinkAsk.parse(first.ask)).not.toHaveProperty('heard')
    expect(StudioLinkAsk.safeParse({ ...today, areas: [{ ...today.areas[0], models: Array.from({ length: L.models + 1 }, () => ({ role: 'main', model: 'x' })) }] }).success).toBe(false)
  })

  test('what a person says travels as it is: a Runtime that does not know it can still answer', () => {
    const said = [{ order: order.id, number: 1, what: { do: 'dance' } }]
    expect(StudioLinkNews.parse({ ...first.news, said }).said).toEqual(said)
    expect(StudioLinkNews.parse(first.news).said).toBeUndefined()
  })

  test('an input that does not fit is an answer of its own', () => {
    expect(StudioLinkAnswer.parse({ failed: 'input_refused', message: 'The input does not fit.' })).toEqual({ failed: 'input_refused', message: 'The input does not fit.' })
  })
})

describe('the sheets beside a chat (docs/agents/sheets.md#in-studio)', () => {
  const chat = chats.order as unknown as { id: string; chat: object }
  const read = (sheets: unknown) => readOrder({ ...chat, chat: { ...chat.chat, sheets } }).order as { chat: { sheets?: unknown } } | null
  const change = { from: 1, newest: 2, cells: [{ line: 0, column: 1, is: '1.234,50' }] }
  test('go to the Runtime with a message, and an order without them is one of before', () => {
    const sheets = { open: { sheet: 1, version: 2, view: { search: 'lamp', where: [], sort: { column: 'Lamps', down: true } } }, changes: [{ sheet: 1, change }, { sheet: 2, change: { from: 1, newest: 1, title: '', text: '# New' } }] }
    expect(read(sheets)?.chat.sheets).toEqual(sheets)
    expect(read(undefined)?.chat.sheets).toBeUndefined()
    expect(read({})?.chat.sheets).toEqual({})
  })
  test.each([
    ['one that has no number', { open: { sheet: 0, version: 1 } }],
    ['a version that is no whole number', { open: { sheet: 1, version: 1.5 } }],
    ['a text and cells at once', { changes: [{ sheet: 1, change: { ...change, text: 'x' } }] }],
    ['a cell before the first', { changes: [{ sheet: 1, change: { ...change, cells: [{ line: -1, column: 0, is: 'x' }] } }] }],
    ['more changes than one message may have', { changes: Array.from({ length: TRY_LIMITS.sheetChanges + 1 }, () => ({ sheet: 1, change })) }],
    ['something else in a change', { changes: [{ sheet: 1, change: { ...change, by: 'agent' } }] }],
  ])('%s is not taken', (_, sheets) => expect(read(sheets)).toBeNull())

  test('come back as what the answer has made, and what stands in each of them as an entry of its own', () => {
    const about = { sheet: 1, version: 2, kind: 'chart', title: null, by: 'person', basedOn: 1, at: AT }
    const talk = { text: 'x', by: 'agent', sources: [], firstWordMs: null, waitedMs: 0 }
    const said = (sheets?: unknown) => TryProgress.safeParse({ ...progress, steps: [{ ...step, talk: { ...talk, ...(sheets !== undefined && { sheets }) } }] })
    expect(said([about]).data?.steps[0]?.talk?.sheets).toEqual([about as never])
    expect(said().data?.steps[0]?.talk).toEqual(talk as never)
    // a kind that only a newer Runtime knows is no mistake, and one without a maker is
    expect(said([{ ...about, kind: 'hologram' }]).success).toBe(true)
    expect(said([{ ...about, by: 'nobody' }]).success).toBe(false)
  })
  test('their entries are no steps, and no step of a package can have such a name', () => {
    expect([trySheetKey({ sheet: 12, version: 3 }), TRY_TOLD, 'answer', 'answer/rules', 'answer@sheets', 'answer/sheet/1/1'].map(isBesideSteps)).toEqual([true, true, false, false, false, false])
  })
  test('what stands in one is read by its kind, and nothing else is taken for one', () => {
    expect(TrySheet.parse({ content: { kind: 'picture', file: 'f', name: 'a.png', media: 'image/png', shows: 'A lamp' }, picture: 'AAAA' })).toMatchObject({ picture: 'AAAA' })
    expect(TrySheet.parse({ content: { kind: 'document', text: 'x' } }).picture).toBeUndefined()
    for (const wrong of [{ content: { kind: 'document' } }, { content: { kind: 'hologram', text: 'x' } }, { content: null }, 'x']) expect(TrySheet.safeParse(wrong).success).toBe(false)
  })
})
