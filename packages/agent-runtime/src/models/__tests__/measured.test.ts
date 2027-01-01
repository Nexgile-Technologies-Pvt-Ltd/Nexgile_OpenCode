/** How long a model takes and what it thinks (SEE-1): from what the vendors really send, for each kind of model, and nothing that nobody has said. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, ModelMeasured, ModelWatch } from '../../contracts/index.ts'
import { startVendors, type MadeUpVendors, type VendorPlan } from '../../testing/vendors.ts'
import { SecretMissing, statesInMemory } from '../index.ts'
import { CallWatch, RequestWatch, wordsIn } from '../measure.ts'
import { KINDS, type Kind, makeClient, modelAt, PRICES, quickClock, REFUND_TOOL, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => {
  vendors = await startVendors()
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

const make = (kind: Kind, more: Parameters<typeof makeClient>[2] = {}, role: Record<string, unknown> = {}) =>
  makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES, ...role } }), { measures: () => true, ...more })
const of = ({ measured }: ModelAnswer): ModelMeasured => {
  if (!measured) throw new Error('it was not measured')
  return measured
}
const isAnswer = (answer: ModelAnswer): Extract<ModelAnswer, { kind: 'answer' }> => {
  if (answer.kind !== 'answer') throw new Error(`${answer.code}: ${answer.message}`)
  return answer
}

/** What the vendor of each kind says of the tokens for thinking and of those from its cache, and with which word its answer ends. */
const SAYS: Record<Kind, { thinking: boolean; ended: string; cut: string; tool: string }> = {
  chat: { thinking: true, ended: 'stop', cut: 'length', tool: 'tool_calls' },
  responses: { thinking: true, ended: 'completed', cut: 'incomplete.max_output_tokens', tool: 'completed' },
  anthropic: { thinking: true, ended: 'end_turn', cut: 'max_tokens', tool: 'tool_use' },
  azure: { thinking: true, ended: 'completed', cut: 'incomplete.max_output_tokens', tool: 'completed' },
  'azure-token': { thinking: true, ended: 'completed', cut: 'incomplete.max_output_tokens', tool: 'completed' },
  'azure-chat': { thinking: true, ended: 'stop', cut: 'length', tool: 'tool_calls' },
  'azure-claude': { thinking: true, ended: 'end_turn', cut: 'max_tokens', tool: 'tool_use' },
  // Bedrock has no number for it, whatever its model thinks
  bedrock: { thinking: false, ended: 'end_turn', cut: 'max_tokens', tool: 'tool_use' },
  'bedrock-keys': { thinking: false, ended: 'end_turn', cut: 'max_tokens', tool: 'tool_use' },
  vertex: { thinking: true, ended: 'STOP', cut: 'MAX_TOKENS', tool: 'STOP' },
  'vertex-claude': { thinking: true, ended: 'end_turn', cut: 'max_tokens', tool: 'tool_use' },
  'vertex-mistral': { thinking: true, ended: 'stop', cut: 'length', tool: 'tool_calls' },
  'vertex-llama': { thinking: true, ended: 'stop', cut: 'length', tool: 'tool_calls' },
}
/** The library of a vendor is loaded with its first call. That is no time of the model, and has to be over before somebody measures the call as a whole. */
const warm = async (kind: Kind) => {
  await make(kind).client.call(request())
  vendors.reset()
}

describe.each([...KINDS])('%s', (kind: Kind) => {
  const says = SAYS[kind]

  test('the first word, the words after it, the thinking with its cost, the cache and why it stopped', async () => {
    await warm(kind)
    vendors.plan({ kind: 'text', thinks: 'The person wants a greeting.', beforeMs: 200, text: ['Good ', 'morning, ', 'dear Zoë, ', 'and welcome.'], pauseMs: 60, usage: { input: 600, output: 545, cacheRead: 400, cacheWrite: 0, thinking: 500 } })
    const answer = isAnswer(await make(kind, {}, { thinking: 'low' }).client.call(request()))
    const measured = of(answer)
    expect(measured).toMatchObject({ words: 6, thinking: says.thinking ? 500 : null, cached: 400, stopped: says.ended, tries: [{ connection: kind, model: modelAt(kind), failure: null }] })
    // 500 × 15.00 millionths, which are a part of the cost of the answer: 600 × 3.00 + 400 × 0.30 + 545 × 15.00
    expect(measured.thinkingUsd).toBe(says.thinking ? '0.0075' : null)
    expect(answer.costUsd).toBe('0.010095')
    // 400 that were read from the cache for 0.30 in place of 3.00
    expect(measured.savedUsd).toBe('0.00108')
    expect(answer.usage).toMatchObject({ output: 545, estimated: false })
    // the machine may be busy: a pause of the vendor is long beside the time by which one piece comes late
    expect(measured.firstWordMs!).toBeGreaterThanOrEqual(195)
    expect(measured.firstPieceMs!).toBeLessThan(measured.firstWordMs! - 100)
    expect(measured.writingMs!).toBeGreaterThanOrEqual(120)
    expect(measured.ms).toBeGreaterThanOrEqual(measured.sentMs! + measured.firstWordMs! + measured.writingMs! - 0.3)
    expect(JSON.stringify(measured)).not.toMatch(/greeting|morning|Zoë/)
  })

  test('a vendor that says nothing of thinking or of numbers: nobody writes 0 for it', async () => {
    vendors.plan({ kind: 'text', usage: null })
    const nothing = of(await make(kind).client.call(request()))
    expect(nothing).toMatchObject({ thinking: null, thinkingUsd: null, savedUsd: null, words: 4 })
    vendors.plan({ kind: 'text' })
    // OpenAI's newer API always says it, and then 0 is a number
    expect(of(await make(kind).client.call(request())).thinking).toBe(says.ended === 'completed' ? 0 : null)
  })

  test('a call of a tool has no first word, and a cut answer says that it was cut', async () => {
    vendors.plan({ kind: 'tool', name: 'get-invoice', input: '{"invoiceId":"4711"}' }, { kind: 'text', ended: 'length' })
    const { client } = make(kind)
    const called = isAnswer(await client.call(request({ tools: [REFUND_TOOL] })))
    expect(called.message.toolCalls).toHaveLength(1)
    expect(of(called)).toMatchObject({ firstWordMs: null, writingMs: null, words: 0, stopped: says.tool })
    expect(of(called).firstPieceMs).toBeGreaterThan(0)
    const cut = isAnswer(await client.call(request()))
    expect(cut.ended).toBe('length')
    expect(of(cut)).toMatchObject({ words: 4, stopped: says.cut })
  })

  test('the line breaks after the first word: the time is there, and the call has failed', async () => {
    vendors.plan({ kind: 'broken' })
    const answer = await make(kind).client.call(request())
    expect(answer).toMatchObject({ kind: 'failed', code: 'broken_answer' })
    expect(of(answer).firstWordMs).toBeGreaterThan(0)
    // the words that had come until then
    expect(of(answer)).toMatchObject({ words: 3, stopped: null, tries: [{ connection: kind, model: modelAt(kind), failure: 'broken_answer' }] })
  })
})

test('the servers of some makers count the thinking beside the answer: the invoice has both', async () => {
  vendors.plan({ kind: 'text', usage: { input: 1_000, output: 45, cacheRead: 0, thinking: 500, isThinkingApart: true } })
  const answer = isAnswer(await make('chat').client.call(request()))
  expect(answer.usage.output).toBe(545)
  // 1,000 × 3.00 + 545 × 15.00
  expect(answer.costUsd).toBe('0.011175')
  expect(of(answer)).toMatchObject({ thinking: 500, thinkingUsd: '0.0075' })
})

test('a longer input has other prices, for the thinking too', async () => {
  vendors.plan({ kind: 'text', usage: { input: 300_000, output: 1_000, cacheRead: 0, thinking: 800 } })
  const answer = await make('anthropic', {}, { model: 'made-up-long', prices: { ...PRICES, above: [{ inputTokens: 200_000, input: '6.00', output: '22.50', cacheRead: '0.60', cacheWrite: '7.50' }] } }).client.call(request())
  expect(of(answer).thinkingUsd).toBe('0.018')
})

test('what was written into a cache costs more until somebody reads it, and without a price nobody knows what a cache saved', async () => {
  const saved = async (usage: Record<string, number>, more: Record<string, unknown> = {}) => {
    vendors.plan({ kind: 'text', usage: { input: 100, output: 20, ...usage } })
    return of(await make('anthropic', {}, more).client.call(request())).savedUsd
  }
  // 1,000 for 3.75 in place of 3.00
  expect(await saved({ cacheRead: 0, cacheWrite: 1_000 })).toBe('-0.00075')
  expect(await saved({ cacheRead: 1_000, cacheWrite: 1_000 })).toBe('0.00195')
  expect(await saved({ cacheRead: 0, cacheWrite: 0 })).toBe('0')
  expect(await saved({ cacheRead: 1_000, cacheWrite: 0 }, { model: 'nobody-knows-it', prices: undefined })).toBeNull()
})

test('a request that is shorter than it could be says what the rest would have cost, and all others say nothing', async () => {
  const shorter = async (more: Record<string, unknown>, of: Record<string, unknown> = {}) => {
    vendors.plan({ kind: 'text', usage: { input: 1_000, output: 45, cacheRead: 0 } })
    return isAnswer(await make('chat', {}, of).client.call(request(more)))
  }
  expect((await shorter({ shorterBy: 500 })).shorterUsd).toBe('0.0015')
  expect(await shorter({})).not.toHaveProperty('shorterUsd')
  expect((await shorter({ shorterBy: 500 }, { model: 'nobody-knows-it', prices: undefined })).shorterUsd).toBeNull()
  // the number is for the record: the vendor never sees it
  expect(JSON.stringify(vendors.seen.map(({ body }) => body))).not.toContain('shorter')
})

test('a model without a price: how much it thought is there, and nobody says what that cost', async () => {
  vendors.plan({ kind: 'text', usage: { input: 10, output: 20, thinking: 15 } })
  expect(of(await make('chat', {}, { model: 'nobody-knows-it', prices: undefined }).client.call(request()))).toMatchObject({ thinking: 15, thinkingUsd: null })
})

test('an answer that comes in one piece: its first word is its last one, so nobody can say how fast it writes', async () => {
  vendors.plan({ kind: 'text', text: ['All of it at once.'], beforeMs: 60 })
  const measured = of(await make('anthropic').client.call(request()))
  expect(measured).toMatchObject({ words: 5, writingMs: null })
  expect(measured.firstWordMs!).toBeGreaterThanOrEqual(55)
})

test('a call that is made again: the times are those of the last request, and the whole call has them all', async () => {
  await warm('anthropic')
  vendors.plan({ kind: 'error', status: 429 }, { kind: 'text', beforeMs: 50 })
  const measured = of(await make('anthropic').client.call(request()))
  expect(measured.tries.map(({ failure }) => failure)).toEqual(['rate_limited', null])
  expect(measured.firstWordMs!).toBeGreaterThanOrEqual(45)
  expect(measured.sentMs!).toBeGreaterThan(0)
  expect(measured.ms).toBeGreaterThanOrEqual(measured.sentMs! + measured.firstWordMs! - 0.3)
})

test('the reserve takes over: its times and its thinking, and every try before', async () => {
  const away: VendorPlan = { kind: 'error', status: 503 }
  vendors.plan(away, away, away, { kind: 'text', usage: { input: 10, output: 30, thinking: 12 } })
  const settings = settingsOf(vendors, { main: { connection: 'chat', model: 'first', prices: PRICES }, reserve: { connection: 'anthropic', model: 'second', prices: PRICES } })
  const answer = isAnswer(await makeClient(vendors, settings, { measures: () => true, reserveTested: async () => true }).client.call(request()))
  expect(answer.model.model).toBe('second')
  expect(of(answer)).toMatchObject({ thinking: 12, stopped: 'end_turn' })
  expect(of(answer).tries.map(({ model, failure }) => [model, failure])).toEqual([['first', 'server_error'], ['first', 'server_error'], ['first', 'server_error'], ['second', null]])
})

test('a model of a list that is left after it began to work has times of its own', async () => {
  vendors.plan({ kind: 'broken' }, { kind: 'text' })
  const second = { connection: 'anthropic', model: 'second', prices: PRICES }
  const settings = settingsOf(vendors, { other: second, main: { connection: 'chat', model: 'first', prices: PRICES, next: [second] } })
  const answer = isAnswer(await makeClient(vendors, settings, { measures: () => true, reserveTested: async () => true, states: statesInMemory(() => true) }).client.call(request()))
  expect(answer.model.model).toBe('second')
  expect(answer.left?.measured).toMatchObject({ tries: [{ model: 'first', failure: 'broken_answer' }] })
  expect(of(answer).tries).toHaveLength(2)
})

test('somebody turns the clock of the machine back by an hour while the model writes: no time changes', async () => {
  const clock = quickClock()
  let calls = 0
  const { now } = clock
  clock.now = () => new Date(now().getTime() - (calls++ === 0 ? 0 : 3_600_000))
  vendors.plan({ kind: 'text', beforeMs: 40, pauseMs: 10 })
  const measured = of(await make('chat', { clock }).client.call(request()))
  expect(measured.beganAt).toBe('2027-01-31T09:30:00.000Z')
  for (const ms of [measured.ms, measured.sentMs!, measured.firstPieceMs!, measured.firstWordMs!, measured.writingMs!]) expect(ms).toBeWithin(0, 2_000)
})

test('nothing was sent, because the key is missing: there is no time and no try, and no 0 for them', async () => {
  const measured = of(await make('chat', { secrets: { read: async () => { throw new SecretMissing('The variable CHAT_KEY is empty.') } } }).client.call(request()))
  expect(measured).toMatchObject({ sentMs: null, firstPieceMs: null, firstWordMs: null, writingMs: null, thinking: null, cached: null, stopped: null, tries: [] })
})

test('whoever reads along gets the same words, and the call the same numbers', async () => {
  const words: string[] = []
  const reader: ModelWatch = { text: (piece) => void words.push(piece), enough: new AbortController().signal }
  vendors.plan({ kind: 'text', text: ['One ', 'two.'], pauseMs: 120 })
  const measured = of(await make('anthropic').client.call(request(), undefined, reader))
  expect(words).toEqual(['One ', 'two.'])
  expect(measured.writingMs!).toBeGreaterThanOrEqual(60)
})

test('an area without the part gets the answer as it was before, word for word', async () => {
  vendors.plan({ kind: 'text', usage: { input: 1_000, output: 45, cacheRead: 0, thinking: 500, isThinkingApart: true } })
  const answer = isAnswer(await make('chat', { measures: () => false }).client.call(request()))
  expect(answer).not.toHaveProperty('measured')
  expect(answer.usage.output).toBe(45)
})

test('what the model thinks is only marked to be kept where the area says so', async () => {
  const thinks: VendorPlan = { kind: 'text', thinks: 'The person wants a greeting.' }
  vendors.plan(thinks, thinks)
  expect(await make('anthropic').client.call(request())).not.toHaveProperty('keepsThinking')
  expect(await make('anthropic', {}, { keepsThinking: true }).client.call(request())).toMatchObject({ keepsThinking: true })
})

test('why a model stopped is a code of its vendor. A sentence is not kept', async () => {
  vendors.plan({ kind: 'said', text: ['Hello.'], calls: [], ended: 'stop', change: (value) => JSON.parse(JSON.stringify(value).replace('"finish_reason":"stop"', '"finish_reason":"end"')) as object })
  expect(of(await make('chat').client.call(request())).stopped).toBe('end')
})

test('a program beside this one, which reads the bytes of the vendor by itself, sees the first word at the same moment', async () => {
  await warm('anthropic')
  const differences: number[] = []
  for (let round = 0; round < 15; round++) {
    const plan: VendorPlan = { kind: 'text', thinks: 'Hm.', beforeMs: 40 + round * 5, text: ['Hello ', 'there.'] }
    vendors.plan(plan, plan)
    const measured = of(await make('anthropic').client.call(request()))
    const began = performance.now()
    const response = await fetch(`${vendors.address}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...vendors.seen.at(-1)!.body }) })
    let read = ''
    for await (const bytes of response.body!) {
      read += new TextDecoder().decode(bytes)
      if (read.includes('Hello')) break
    }
    differences.push(Math.abs(measured.firstWordMs! - (performance.now() - began)))
  }
  expect(vendors.refused).toEqual([])
  const [half, most] = [0.5, 0.95].map((part) => differences.toSorted((a, b) => a - b)[Math.floor(part * differences.length)]!)
  console.log(`first word, beside a program of its own: half ${half!.toFixed(1)} ms, 95 % ${most!.toFixed(1)} ms`)
  expect(most!).toBeLessThan(20)
})

test('to measure a long answer in 2,000 pieces takes less than a millisecond', () => {
  const pieces = Array.from({ length: 2_000 }, (_, at) => ({ text: `word${at % 97} `, facts: { usage: 'none' as const, version: null } }))
  const text = pieces.map((piece) => piece.text).join('')
  const took = Array.from({ length: 60 }, () => {
    const began = performance.now()
    const [call, watch] = [new CallWatch(new Date()), new RequestWatch(new Date())]
    watch.sends()
    for (const { text: piece, facts } of pieces) {
      watch.piece(facts)
      watch.word(piece)
    }
    watch.stops('end_turn')
    call.ends(watch.ends({ text, thinkingUsd: () => null, savedUsd: () => null, tries: [] }), [])
    return performance.now() - began
  }).toSorted((a, b) => a - b)
  console.log(`measuring 2,000 pieces: half ${took[30]!.toFixed(2)} ms, 95 % ${took[57]!.toFixed(2)} ms`)
  expect(took[30]!).toBeLessThan(1)
})

test('words are counted in every script', () => {
  expect(wordsIn('')).toBe(0)
  expect(wordsIn('Don’t pay 1,250.50 euros – not yet!')).toBe(6)
  expect(wordsIn('{"amount": "300.00", "why": "Ada paid twice"}')).toBe(6)
  expect(wordsIn('مرحبا بالعالم')).toBe(2)
  expect(wordsIn('नमस्ते दुनिया')).toBe(2)
  // eight signs, about four words
  expect(wordsIn('今天天气非常好。')).toBe(4)
  expect(wordsIn('👋 … —')).toBe(0)
})
