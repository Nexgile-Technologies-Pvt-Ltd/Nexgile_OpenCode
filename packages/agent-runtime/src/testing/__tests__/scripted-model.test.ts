import { expect, test } from 'bun:test'
import type { ModelMessage, ModelRequest } from '../../contracts/index.ts'
import { notJson } from '../../contracts/index.ts'
import { gate, rejection, ScriptedModel, type ScriptedAnswer } from '../index.ts'

const request = (messages: ModelMessage[] = [{ role: 'user', text: 'Check the refund R-1.' }], change: Partial<ModelRequest> = {}): ModelRequest => ({
  areaId: 'finance',
  releaseDigest: 'a'.repeat(64),
  role: 'main',
  instructions: 'You check refunds.',
  messages,
  tools: [{ name: 'get-invoice', description: 'Reads one invoice.', input: { type: 'object' } }],
  maxOutputTokens: 1000,
  ...change,
})

test('it says one answer after the other, chosen by the messages, so that a restart gets the same one', async () => {
  const model = new ScriptedModel([{ text: 'I look.', calls: [{ name: 'get-invoice', input: { number: 'R-1' } }, { name: 'get-invoice', input: { number: '你好 🙂' } }] }, 'It is fine.'])
  const first = await model.call(request())
  if (first.kind !== 'answer') throw new Error(first.code)
  expect(first).toMatchObject({
    ended: 'tool_calls',
    message: { role: 'assistant', text: 'I look.', toolCalls: [{ callId: 'call-1-1', name: 'get-invoice', input: { number: 'R-1' } }, { callId: 'call-1-2', name: 'get-invoice', input: { number: '你好 🙂' } }] },
    model: { connection: 'made-up', model: 'scripted-1' },
    tries: [{ failure: null }],
  })
  // It is kept as a durable step, so it has to be JSON, and the same each time
  expect(notJson(first)).toBeNull()
  expect(await model.call(request())).toEqual(first)
  const messages: ModelMessage[] = [{ role: 'user', text: 'Check the refund R-1.' }, first.message, { role: 'tool', callId: 'call-1-1', name: 'get-invoice', text: '100.00', isError: false }, { role: 'tool', callId: 'call-1-2', name: 'get-invoice', text: 'none', isError: true }]
  expect(await model.call(request(messages))).toMatchObject({ kind: 'answer', ended: 'finished', message: { text: 'It is fine.', toolCalls: [] } })
  expect(model.requests).toHaveLength(3)
  expect((await rejection(model.call(request([...messages, { role: 'assistant', text: 'It is fine.', toolCalls: [], vendor: null }])))).message).toBe('The script of the made-up model has no answer 3')
})

test('it counts tokens and cost from the texts, never more than it said before', async () => {
  const model = new ScriptedModel(['x'.repeat(400)], { prices: { input: '3', output: '15' } })
  const [short, long] = [await model.call(request()), await model.call(request([{ role: 'user', text: 'word '.repeat(4000) }]))]
  if (short.kind !== 'answer' || long.kind !== 'answer') throw new Error('both should answer')
  expect(short.usage).toMatchObject({ output: 100, cacheRead: 0, cacheWrite: 0, estimated: false })
  expect(long.usage.input - short.usage.input).toBeGreaterThan(4900)
  expect(Number(short.costUsd)).toBeCloseTo((short.usage.input * 3 + 100 * 15) / 1e6, 12)
  const highest = await model.highestCost(request())
  expect(highest.kind === 'cost' && Number(highest.usd)).toBeGreaterThan(Number(short.costUsd))
})

test('without a price it says so, and the cost of an answer is not known', async () => {
  const model = new ScriptedModel(['yes'], { prices: null })
  expect(await model.highestCost(request())).toMatchObject({ kind: 'price_unknown', model: { model: 'scripted-1' } })
  expect(await model.call(request())).toMatchObject({ kind: 'answer', costUsd: null })
})

test('it plays failures, an answer that is cut, and arguments that are no JSON', async () => {
  const play = (answer: ScriptedAnswer) => new ScriptedModel([answer]).call(request())
  expect(await play({ fails: 'rate_limited', retryAfterMs: 5000 })).toMatchObject({ kind: 'failed', code: 'rate_limited', retryAfterMs: 5000, costUsd: '0', tries: [{ failure: 'rate_limited' }] })
  expect(await play({ text: 'half an ans', cut: true })).toMatchObject({ kind: 'answer', ended: 'length', message: { text: 'half an ans' } })
  expect(await play({ calls: [{ name: 'get-invoice', input: {}, inputProblem: 'The text ends too early.' }] })).toMatchObject({ message: { toolCalls: [{ input: {}, inputProblem: 'The text ends too early.' }] } })
  expect(await play('')).toMatchObject({ kind: 'answer', ended: 'finished', message: { text: '', toolCalls: [] } })
})

test('a script can be a function of the request, and many calls at the same moment get each their own answer', async () => {
  const model = new ScriptedModel(async ({ messages }, place) => `${place}: ${(messages[0] as { text: string }).text}`)
  const answers = await Promise.all(Array.from({ length: 30 }, (_, at) => model.call(request([{ role: 'user', text: `case ${at}` }]))))
  expect(answers.map(answer => answer.kind === 'answer' && answer.message.text)).toEqual(Array.from({ length: 30 }, (_, at) => `0: case ${at}`))
})

test('a cancel ends a call before it, while the script thinks, and in the middle of the answer', async () => {
  const reason = new Error('the run is over')
  expect(await rejection(new ScriptedModel(['x']).call(request(), AbortSignal.abort(reason)))).toBe(reason)
  const thinking = gate()
  const controller = new AbortController()
  const call = rejection(new ScriptedModel([async () => (thinking.open(), await new Promise<never>(() => {}))]).call(request(), controller.signal))
  await thinking.opened
  controller.abort(reason)
  expect(await call).toBe(reason)
  const during = new AbortController()
  const long = rejection(new ScriptedModel(['x'.repeat(1_000_000)]).call(request(), during.signal))
  // The answer comes in many small parts, each in a turn of its own
  for (let at = 0; at < 20; at++) await Promise.resolve()
  during.abort(reason)
  expect(await long).toBe(reason)
})
