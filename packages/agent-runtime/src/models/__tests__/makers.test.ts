/** The makers that are ready to choose (BLD-1), each against a copy of it that takes only what the maker takes and writes a bill of its own. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MAKER_IDS, type MakerId, makerOf } from '@nexgile/agent-spec/model-makers'
import type { ModelAnswer, ModelMessage } from '../../contracts/index.ts'
import { goodAtItsTest, type MadeUpMakers, madeUpModelsOf, startMakers, TROUBLES, type MadeUpTrouble } from '../../testing/made-up-makers.ts'
import { localSecrets } from '../../secrets/local.ts'
import { compare, sum } from '../decimal.ts'
import { askOne, createModelClient, modelChoice, type ModelNotice, type ModelSettings, readModelSettings, tryOne } from '../index.ts'
import { quickClock, REFUND_TOOL, request } from './setup.ts'

let makers: MadeUpMakers
beforeAll(async () => {
  makers = await startMakers()
})
afterAll(() => makers.close())
/** 09:30 on a Friday in UTC: DeepSeek is dear. */
const DEAR = Date.parse('2027-01-29T09:30:00.000Z')
beforeEach(() => {
  makers.seen.length = 0
  makers.refused.length = 0
  makers.otherwise = undefined
  makers.now = () => new Date(DEAR)
})

const connectionTo = (maker: MakerId, more: object = {}): object => ({ ...(maker === 'google-gemini' ? { kind: maker } : { kind: 'openai-compatible', maker }), key: { env: 'KEY' }, ...more })
/** The model that somebody gets who takes the first. */
const firstOf = (maker: MakerId): string => madeUpModelsOf(maker)[0]!

interface Options {
  role?: object
  connection?: object
  key?: string
  start?: number
  /** The areas have the new numbers of a call (SEE-1). */
  measures?: boolean
}
function settingsWith(maker: MakerId, connection: object | undefined, areas: object): ModelSettings {
  const reading = readModelSettings({ connections: { [maker]: connectionTo(maker, connection) }, areas })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.settings
}
const connectionsTo = (maker: MakerId): ModelSettings['connections'] => settingsWith(maker, undefined, {}).connections
const partsWith = (key: string, clock: ReturnType<typeof quickClock>) => ({
  secrets: localSecrets({ KEY: key }), network: { fetch: ((input, init) => makers.fetch(input, init)) as MadeUpMakers['fetch'], secrets: [] }, stops: { covering: async () => null }, clock, random: () => 0.5,
})
function clientOf(maker: MakerId, model = firstOf(maker), { role, connection, key, start = DEAR, measures = false }: Options = {}) {
  const settings = settingsWith(maker, connection, { finance: { main: { connection: maker, model, ...role } } })
  const notices: ModelNotice[] = []
  const clock = quickClock(start)
  const client = createModelClient({
    ...partsWith(key ?? makers.keyOf(maker), clock), settings: () => settings, reserveTested: async () => false, tell: async (notice) => void notices.push(notice), measures: () => measures,
  })
  return Object.assign(client, { notices, clock })
}
const answered = (answer: ModelAnswer): Extract<ModelAnswer, { kind: 'answer' }> => {
  if (answer.kind !== 'answer') throw new Error(`${answer.code}: ${answer.message}`)
  return answer
}
const failed = (answer: ModelAnswer): Extract<ModelAnswer, { kind: 'failed' }> => {
  if (answer.kind !== 'failed') throw new Error('it answered')
  return answer
}
describe.each([...MAKER_IDS])('%s', (maker) => {
  const its = makerOf(maker)

  test('with a key and nothing else, its address is known and it answers', async () => {
    makers.plan(maker, { text: ['Good ', 'morning, ', 'Zoë 👋'] })
    const answer = answered(await clientOf(maker).call(request()))
    expect(makers.refused).toEqual([])
    expect(answer).toMatchObject({ ended: 'finished', message: { text: 'Good morning, Zoë 👋', toolCalls: [] }, model: { connection: maker, model: firstOf(maker) } })
    expect(answer.usage.estimated).toBe(false)
    expect(JSON.stringify(answer)).not.toContain(makers.keyOf(maker))
    const [{ chat } = { chat: null }] = makers.seen
    expect(chat!.messages.map(({ role }) => role)).toEqual(['system', 'user'])
    expect(JSON.stringify(chat!.messages)).toContain('You answer in one sentence.')
  })

  describe.each(madeUpModelsOf(maker))('%s', (model) => {
    const thinkings = ['off', 'low', 'high'] as const

    test.each([...thinkings])('calls a tool twice and ends, with thinking "%s"', async (thinking) => {
      makers.plan(maker, { thinks: 'Which invoice is it?', calls: [{ name: 'get-invoice', input: { invoiceId: 'INV-1' } }] }, { text: 'I look at the other one.', calls: [{ name: 'get-invoice', input: { invoiceId: 'INV-2' } }, { name: 'get-invoice', input: { invoiceId: 'INV-3' } }] }, { text: 'Both are paid.' })
      const client = clientOf(maker, model, { role: { thinking, maxOutputTokens: 4_000 } })
      const messages: ModelMessage[] = [{ role: 'user', text: 'Are they paid?' }]
      const ask = async () => {
        const answer = answered(await client.call(request({ tools: [REFUND_TOOL], messages })))
        // as after a restart: what was kept is only JSON
        messages.push(JSON.parse(JSON.stringify(answer.message)) as ModelMessage)
        for (const { callId, input } of answer.message.toolCalls) messages.push({ role: 'tool', callId, name: 'get-invoice', text: `${JSON.stringify(input)} is paid`, isError: false })
        return answer
      }
      const [first, second, last] = [await ask(), await ask(), await ask()]
      expect(makers.refused).toEqual([])
      expect(first.message.toolCalls.map(({ input }) => input)).toEqual([{ invoiceId: 'INV-1' }])
      expect(second.message.toolCalls.map(({ input }) => input)).toEqual([{ invoiceId: 'INV-2' }, { invoiceId: 'INV-3' }])
      expect(new Set(second.message.toolCalls.map(({ callId }) => callId)).size).toBe(2)
      expect(last).toMatchObject({ ended: 'finished', message: { text: 'Both are paid.' } })
      // what a model thinks is never a part of its answer
      expect(first.message.text).toBe('')
      const results = makers.seen[2]!.chat.messages.filter(({ role }) => role === 'tool').map(({ content }) => JSON.stringify(content).replaceAll('\\', ''))
      expect(results).toHaveLength(3)
      for (const [at, result] of results.entries()) expect(result).toContain(`{"invoiceId":"INV-${at + 1}"} is paid`)
    })

    test('the cost of 100 calls with thinking, a cache and long texts is its bill to the cent', async () => {
      const client = clientOf(maker, model, { role: { thinking: 'high', maxOutputTokens: 4_000 } })
      const before = makers.billOf(maker)
      let ours = '0'
      let isKnown = true
      for (let at = 0; at < 100; at++) {
        const read = at % 10 === 9 ? 250_000 + at * 37 : 1_000 + at * 131
        makers.plan(maker, { text: 'Yes.', usage: { read, cached: at % 3 === 0 ? 0 : Math.floor(read * 0.7), wrote: 300 + at * 7, thought: at % 2 === 0 ? 0 : 150 + at } })
        const { costUsd } = answered(await client.call(request()))
        if (costUsd === null) isKnown = false
        else ours = sum([ours, costUsd])
      }
      expect(makers.refused).toEqual([])
      const bill = Number(makers.billOf(maker)) - Number(before)
      if (bill === 0) return expect(isKnown).toBe(false)
      expect(isKnown).toBe(true)
      // nobody knows before who answers for a name without a provider, so the dearest one counts: never less than the bill
      if (maker === 'hugging-face' && !model.includes(':')) return expect(Number(ours)).toBeGreaterThanOrEqual(bill)
      // xAI writes its own number with ten places, and leaves the rest out
      expect(Math.abs(Number(ours) - bill)).toBeLessThan(0.000_001)
    })
  })

  const seeing = madeUpModelsOf(maker).filter((model) => !/gpt-oss|deepseek-v4-pro|nemotron|command-r|GLM/.test(model))
  test.skipIf(seeing.length === 0)('a picture arrives as a picture', async () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).toString('base64')
    answered(await clientOf(maker, seeing[0]!).call(request({ messages: [{ role: 'user', text: 'What is this?', pictures: [{ file: 'photo.jpg', page: 1, about: 'A page.', jpeg: JPEG }] }] })))
    expect(makers.refused).toEqual([])
    expect(JSON.stringify(makers.seen[0]!.chat.messages)).toContain(`data:image/jpeg;base64,${JPEG}`)
  })

  test('it passes the test of the page "Models" with all that it can, and the numbers of the test agree with the bill', async () => {
    const model = seeing[0] ?? firstOf(maker)
    makers.otherwise = goodAtItsTest
    const connections = connectionsTo(maker)
    const before = Number(makers.billOf(maker))
    const ask = askOne({ ...partsWith(makers.keyOf(maker), quickClock(DEAR)), connectionsOf: () => connections, tell: async () => undefined })
    const { lines, costUsd } = await tryOne(ask, 'finance', connections, modelChoice.parse({ connection: maker, model }))
    expect(makers.refused).toEqual([])
    expect(Object.fromEntries(Object.entries(lines).map(([question, line]) => [question, line.state]))).toEqual({ answers: 'yes', tool: 'yes', shape: 'yes', stream: 'yes', picture: seeing.length > 0 ? 'yes' : 'no' })
    const bill = Number(makers.billOf(maker)) - before
    if (bill > 0) expect(Math.abs(Number(costUsd) - bill)).toBeLessThan(1e-8)
    else expect(costUsd).toBeNull()
  })

  test('a wrong key is no trouble of the server: it is said which connection has it, and the key is nowhere', async () => {
    const key = `${makers.keyOf(maker)}-but-wrong`
    const client = clientOf(maker, undefined, { key })
    const answer = failed(await client.call(request()))
    expect(answer.code).toBe('not_allowed')
    expect(answer.tries).toHaveLength(1)
    expect(answer.message).toContain(maker)
    expect(JSON.stringify([answer, client.notices])).not.toContain(key)
  })

  const EXPECTED: Record<MadeUpTrouble, string> = { no_money: 'rate_limited', limit: 'rate_limited', too_long: 'too_long', gone: 'model_gone', filtered: 'filtered', overloaded: 'server_error', broken: 'broken_answer', error_in_stream: 'server_error' }
  test.each([...TROUBLES])('when it says "%s", that is what it means', async (trouble) => {
    makers.plan(maker, ...Array<MadeUpTrouble>(10).fill(trouble))
    const client = clientOf(maker)
    const answer = failed(await client.call(request()))
    // what is planned beyond the tries of this one is not for the next test
    makers.plan(maker)
    const left = 10 - makers.seen.length
    for (let at = 0; at < left; at++) await clientOf(maker).call(request())
    expect({ trouble, code: answer.code, message: answer.message }).toMatchObject({ code: EXPECTED[trouble] })
    if (trouble === 'limit') expect(client.clock.waits.some((ms) => ms >= 7_000 && ms < 9_000)).toBe(true)
    expect(answer.message.length).toBeLessThan(700)
  })

  for (const { address, id, morePercent } of its.addresses.filter(({ id, address }) => id !== 'hosted' && address !== null)) {
    test(`its address "${id}" is asked, and costs ${morePercent ?? 0}% more`, async () => {
      const usage = { read: 1_000_000, wrote: 100_000 }
      const costs: string[] = []
      for (const connection of [{}, { address: address! }]) {
        makers.plan(maker, { text: 'Yes.', usage })
        // what the maker says itself is its bill, and the copy does not know of regions
        costs.push(answered(await clientOf(maker, undefined, { connection }).call(request())).costUsd!)
      }
      expect(makers.refused).toEqual([])
      if (maker !== 'xai' && morePercent !== undefined) expect(Number(costs[1]) / Number(costs[0])).toBeCloseTo(1 + morePercent / 100, 6)
      expect(compare(costs[1]!, costs[0]!)).toBeGreaterThanOrEqual(0)
    })
  }
})

describe('what is different from maker to maker', () => {
  const costAt = async (maker: MakerId, start: number, usage: { read: number; wrote: number; cached?: number }) => {
    makers.now = () => new Date(start)
    makers.plan(maker, { text: 'Yes.', usage })
    return answered(await clientOf(maker, undefined, { start }).call(request())).costUsd
  }

  test('DeepSeek takes half outside of its dear hours, and on a Saturday and a Sunday', async () => {
    const usage = { read: 1_000_000, wrote: 1_000_000 }
    const before = Number(makers.billOf('deepseek'))
    const costs = []
    for (const at of ['2027-01-29T00:59:59Z', '2027-01-29T01:00:00Z', '2027-01-29T03:59:59Z', '2027-01-29T04:00:00Z', '2027-01-29T06:00:00Z', '2027-01-29T10:00:00Z', '2027-01-30T02:00:00Z', '2027-01-31T02:00:00Z']) costs.push(await costAt('deepseek', Date.parse(at), usage))
    expect(costs).toEqual(['0.75', '1.5', '1.5', '0.75', '1.5', '0.75', '0.75', '0.75'])
    expect(Number(makers.billOf('deepseek')) - before).toBeCloseTo(8.25, 9)
  })

  test('what a model has thought is a number of its own, also where its maker counts it beside the answer', async () => {
    for (const maker of ['xai', 'openai', 'google-gemini', 'deepseek', 'groq', 'openrouter'] as const) {
      makers.plan(maker, { text: 'Yes.', usage: { read: 1_000, wrote: 700, thought: 500 } })
      const answer = answered(await clientOf(maker, undefined, { measures: true, role: { thinking: 'high', maxOutputTokens: 4_000 } }).call(request()))
      expect({ maker, output: answer.usage.output, thinking: answer.measured?.thinking }).toEqual({ maker, output: 700, thinking: 500 })
    }
  })

  test('a price that the customer has written counts before the bill of the vendor', async () => {
    const own = { prices: { input: '1', output: '1' } }
    for (const maker of ['xai', 'openrouter'] as const) {
      makers.plan(maker, { text: 'Yes.', usage: { read: 1_000_000, wrote: 1_000_000 } })
      expect(answered(await clientOf(maker, undefined, { role: own }).call(request())).costUsd).toBe('2')
    }
  })

  test('Groq writes the thinking of its other models into a field of its own because it is asked to', async () => {
    makers.plan('groq', { thinks: 'Nobody shall read this.', text: 'Hello.' })
    expect(answered(await clientOf('groq', 'qwen/qwen3.8-27b', { role: { thinking: 'high' } }).call(request())).message.text).toBe('Hello.')
    expect(makers.seen[0]!.body.reasoning_format).toBe('parsed')
  })

  test('Mistral and Cohere take less temperature than others, so they get the most that they take, and the answer says it', async () => {
    for (const [maker, most] of [['mistral', 1.5], ['cohere', 1]] as const) {
      const answer = answered(await clientOf(maker).call(request({ temperature: 2 })))
      expect(makers.refused).toEqual([])
      expect(makers.seen.at(-1)!.body.temperature).toBe(most)
      expect(answer.kind).toBe('answer')
    }
  })

  test('nobody asks a model for more tokens than it can write: the list knows it, and what somebody has written beside it counts first', async () => {
    const most = () => makers.seen.at(-1)!.body.max_tokens ?? makers.seen.at(-1)!.body.max_completion_tokens
    answered(await clientOf('cohere', 'command-r-plus-08-2024').call(request({ maxOutputTokens: 4_096 })))
    expect(most()).toBe(4_000)
    answered(await clientOf('groq', 'qwen/qwen3.8-27b', { role: { maxOutputTokens: 16_384 } }).call(request({ maxOutputTokens: 20_000 })))
    expect(most()).toBe(16_384)
  })

  test('an answer of more tokens than the model can write is said in words that somebody can use', async () => {
    const answer = failed(await clientOf('groq', 'qwen/qwen3.8-27b', { role: { maxOutputTokens: 20_000 } }).call(request({ maxOutputTokens: 20_000 })))
    expect(answer).toMatchObject({ code: 'bad_request', message: 'The model "qwen/qwen3.8-27b" of the connection "groq" writes 16384 tokens at most, and it is asked for more: write "maxOutputTokens: 16384" beside it.' })
  })

  test('an account without money says where to go, and it is no trouble with the key', async () => {
    for (const [maker, page] of [['deepseek', 'platform.deepseek.com/top_up'], ['openrouter', 'openrouter.ai/settings/credits'], ['hugging-face', 'huggingface.co/settings/billing'], ['openai', 'platform.openai.com']] as const) {
      makers.plan(maker, 'no_money', 'no_money', 'no_money', 'no_money', 'no_money')
      const { code, message } = failed(await clientOf(maker).call(request()))
      expect({ maker, code, message }).toMatchObject({ code: 'rate_limited', message: expect.stringMatching(/^The account at .+ has no money left/) as string })
      expect(message).toContain(page)
    }
  })

  test('a name with a colon at Hugging Face goes out as it is, and its price is that of who answers', async () => {
    makers.plan('hugging-face', { text: 'Yes.', usage: { read: 1_000_000, wrote: 1_000_000 } })
    expect(answered(await clientOf('hugging-face', 'openai/gpt-oss-120b:groq').call(request())).costUsd).toBe('1.04')
    expect(makers.seen[0]!.model).toBe('openai/gpt-oss-120b:groq')
  })

  test('the ids of a model that has worked before are made short for Mistral, and the result still belongs to its call', async () => {
    const callId = 'call_of_another_maker_that_is_long'
    const messages: ModelMessage[] = [{ role: 'user', text: 'Is it paid?' }, { role: 'assistant', text: '', toolCalls: [{ callId, name: 'get-invoice', input: { invoiceId: 'INV-1' } }], vendor: null }, { role: 'tool', callId, name: 'get-invoice', text: 'paid', isError: false }]
    answered(await clientOf('mistral').call(request({ messages, tools: [REFUND_TOOL] })))
    expect(makers.refused).toEqual([])
    const [, , call, result] = makers.seen[0]!.chat.messages
    expect((call!.tool_calls as Array<{ id: string }>)[0]!.id).toBe(result!.tool_call_id as string)
  })

  test('the word that only thinks at a maker which always thinks does not eat the room of the answer', async () => {
    answered(await clientOf('google-gemini', 'gemini-4-neon', { role: { thinking: 'off' } }).call(request({ maxOutputTokens: 100 })))
    const { maxOutputTokens } = makers.seen[0]!.body.generationConfig as { maxOutputTokens: number }
    expect(maxOutputTokens).toBeGreaterThan(1_000)
  })

  test('xAI counts what a model may write for the words of its answer alone, so nothing is put on top for the thinking', async () => {
    answered(await clientOf('xai', 'grok-4.3', { role: { thinking: 'high' } }).call(request({ maxOutputTokens: 1_000 })))
    answered(await clientOf('openai', undefined, { role: { thinking: 'high' } }).call(request({ maxOutputTokens: 1_000 })))
    const [atXai, atOpenAi] = makers.seen.map(({ body }) => body.max_output_tokens as number)
    expect(atXai).toBe(1_000)
    expect(atOpenAi).toBeGreaterThan(1_000)
  })

  test('nobody asks how likely the words were where the maker does not say it, and the answer comes all the same', async () => {
    for (const maker of ['groq', 'xai', 'cohere'] as const) {
      makers.plan(maker, { text: '{"class": "A"}' })
      const answer = answered(await clientOf(maker).call(request({ chances: { field: 'class', of: ['A', 'B'] } })))
      expect([maker, answer.chances, JSON.stringify(makers.seen.at(-1)!.body).includes('logprobs'), makers.refused]).toEqual([maker, undefined, false, []])
    }
    makers.plan('deepseek', { text: '{"class": "A"}' })
    await clientOf('deepseek').call(request({ chances: { field: 'class', of: ['A', 'B'] } }))
    expect(makers.seen.at(-1)!.body.logprobs).toBe(true)
  })
})
