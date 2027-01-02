/** What is known of the models of the makers that are ready to choose (BLD-1) before anybody asks them: prices, sizes, what they can, and their last day. */
import { describe, expect, test } from 'bun:test'
import { MAKER_IDS, type MakerId, makerOf } from '@nexgile/agent-spec/model-makers'
import { alwaysThinks } from '../by-maker.ts'
import { endOfModel } from '../end-of-life.ts'
import { listedModel, listedModels } from '../price-list.ts'
import { MAKER_SOURCES, modelOfRow } from '../maker-prices.ts'
import { makerRepair } from '../maker-repair.ts'
import { costOf, highestCostOf } from '../prices.ts'
import { readModelSettings, type WritingConnection } from '../settings.ts'

function connectionTo(maker: MakerId | null, address?: string): WritingConnection {
  const kind = maker === 'google-gemini' ? { kind: maker } : { kind: 'openai-compatible', ...(maker !== null && { maker }) }
  const reading = readModelSettings({ connections: { c: { ...kind, ...(address !== undefined && { address }), key: { env: 'KEY' } } }, areas: {} })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.settings.connections.c as WritingConnection
}
const pricesAt = async (maker: MakerId | null, model: string, address?: string) => (await listedModel(connectionTo(maker, address), model))?.prices ?? null
const TODAY = '2026-12-31'

describe.each([...MAKER_IDS])('%s', (maker) => {
  test('has models to choose, each once, with sizes that can be true and a price that is above 0 or not there', async () => {
    const models = await listedModels(connectionTo(maker), TODAY)
    expect(models.length).toBeGreaterThan(maker === 'deepseek' ? 1 : 3)
    expect(new Set(models.map(({ model }) => model)).size).toBe(models.length)
    for (const { model, title, prices, contextTokens, maxOutputTokens, source, ends } of models) {
      expect({ model, isNamed: title !== '' && model !== '' && !/\s/.test(model) }).toEqual({ model, isNamed: true })
      for (const size of [contextTokens, maxOutputTokens]) if (size !== null) expect({ model, isSize: Number.isSafeInteger(size) && size >= 1_000 }).toEqual({ model, isSize: true })
      // a price of 0 would pass every limit of money, so only what its maker calls free has one
      if (prices && !(Number(prices.input) > 0)) expect(model).toMatch(/[:/]free$|Ternary-Bonsai/)
      if (prices) expect({ model, isLess: Number(prices.cacheRead) <= Number(prices.input) }).toEqual({ model, isLess: true })
      expect(source).toEqual(MAKER_SOURCES[maker])
      if (ends !== undefined) expect(ends >= TODAY).toBe(true)
    }
  })

  test('the model that somebody finds in the list is the one that is asked, with the same price', async () => {
    const connection = connectionTo(maker)
    for (const { model, prices, sees, tools } of (await listedModels(connection, TODAY)).slice(0, 40)) expect(await listedModel(connection, model)).toMatchObject({ prices, sees, tools })
    expect(await listedModel(connection, 'nobody-has-this-one')).toBeNull()
  })

  test('says where its prices stand, with a day', () => {
    const { day, page } = MAKER_SOURCES[maker]
    expect(day).toMatch(/^202\d-\d\d-\d\d$/)
    expect(page).toStartWith('https://')
  })
})

describe('prices', () => {
  test('a region costs more where its maker says so', async () => {
    expect((await pricesAt('mistral', 'mistral-large-4'))?.input).toBe('0.7')
    expect((await pricesAt('mistral', 'mistral-large-4', 'https://api.eu.mistral.ai/v1'))?.input).toBe('0.77')
    expect((await pricesAt('xai', 'grok-4.7', 'https://us.api.grok.com/v1'))?.above[0]).toMatchObject({ inputTokens: 199_999, input: '4.4' })
    expect((await pricesAt('together', 'zai-org/GLM-5.3', 'https://us-api.together.ai/v1'))).toMatchObject({ input: '1.575', output: '4.95', cacheRead: '0.2925' })
  })

  test('typed by hand, the same address has the same prices', async () => {
    for (const maker of MAKER_IDS.filter((id) => id !== 'google-gemini' && id !== 'xai' && id !== 'openai')) {
      const [{ model } = { model: '' }] = await listedModels(connectionTo(maker), TODAY)
      expect(await listedModel(connectionTo(null, makerOf(maker).addresses[0]!.address!), model)).toEqual(await listedModel(connectionTo(maker), model))
    }
  })

  test('a server of one\'s own costs what its machine costs, which nobody knows here', async () => {
    expect(await pricesAt('nvidia-nim', 'nvidia/nemotron-3-ultra-550b-a55b', 'http://nim.example.test:8000/v1')).toBeNull()
    expect(await pricesAt('hugging-face', 'openai/gpt-oss-120b', 'https://abc.eu-west-1.aws.endpoints.huggingface.cloud/v1')).toBeNull()
    // a program of the customer in front of a maker: the maker still sends the bill
    expect((await pricesAt('groq', 'openai/gpt-oss-120b', 'https://models.example.test/groq'))?.input).toBe('0.33')
    // without a word about the maker, nobody guesses
    expect(await pricesAt(null, 'openai/gpt-oss-120b', 'https://models.example.test/groq')).toBeNull()
  })

  test('what is free for tries only is no price of 0', async () => {
    const listed = await listedModel(connectionTo('nvidia-nim'), 'nvidia/nemotron-3-ultra-550b-a55b')
    expect(listed).toMatchObject({ prices: null, onlyTries: true })
    expect((await listedModel(connectionTo('nvidia-nim', 'http://nim.example.test:8000/v1'), 'nvidia/nemotron-3-ultra-550b-a55b'))?.onlyTries).toBeUndefined()
  })

  test('at Hugging Face a name with who answers has that price, and one without it the highest of all and the smallest sizes', async () => {
    const [open, one] = [await listedModel(connectionTo('hugging-face'), 'openai/gpt-oss-120b'), await listedModel(connectionTo('hugging-face'), 'openai/gpt-oss-120b:groq')]
    expect(one!.prices).toMatchObject({ input: '0.33', output: '0.71', cacheRead: '0.17' })
    expect(Number(open!.prices!.input)).toBeGreaterThanOrEqual(0.35)
    expect(open!.maxOutputTokens!).toBeLessThan(one!.maxOutputTokens!)
    expect(await listedModel(connectionTo('hugging-face'), 'openai/gpt-oss-120b:nobody')).toBeNull()
    expect((await listedModel(connectionTo('hugging-face'), 'openai/gpt-oss-120b:fastest'))!.prices).toEqual(open!.prices)
  })

  test('without the hour of a call the dear price counts, so a limit of money always holds', async () => {
    const prices = (await pricesAt('deepseek', 'deepseek-flash'))!
    const usage = { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0, estimated: false }
    expect(costOf(prices, usage)).toBe('1.5')
    expect(costOf(prices, usage, new Date('2027-01-30T02:00:00Z'))).toBe('0.75')
    expect(highestCostOf(prices, { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe('1.5')
  })

  test('a row says a price, what is free, and what nobody says', () => {
    expect(modelOfRow('a 1/2 1000 - tj')).toEqual({ model: 'a', rates: { input: '1', output: '2', cacheRead: '1', cacheWrite: '1' }, above: [], reads: 1000, writes: null, sees: false, tools: true, shape: true, reasons: false })
    expect(modelOfRow('b - - - ?')).toMatchObject({ rates: null, reads: null, tools: null, shape: null })
    expect(modelOfRow('c 1/2/0.5/3 1000 500 vrnlh 2027-02-01 >300 2/4/1')).toMatchObject({ rates: { cacheRead: '0.5', cacheWrite: '3' }, sees: true, tools: false, reasons: true, ends: '2027-02-01', above: [{ inputTokens: 299, input: '2', cacheRead: '1', cacheWrite: '2' }], thinkingLevelMap: { off: 'none', minimal: null, low: 'low', medium: null, high: 'high' } })
  })
})

describe('what a model can', () => {
  test('a maker that writes no shape, no tool or no picture is known for it', async () => {
    const of = async (maker: MakerId, model: string) => {
      const { tools, shape, sees } = (await listedModel(connectionTo(maker), model))!
      return { tools, shape, sees }
    }
    expect(await of('deepseek', 'deepseek-flash')).toEqual({ tools: true, shape: false, sees: true })
    expect(await of('groq', 'openai/gpt-oss-120b')).toEqual({ tools: true, shape: true, sees: false })
    expect(await of('groq', 'qwen/qwen3.8-27b')).toMatchObject({ shape: false })
    expect(await of('cohere', 'command-a-vision-07-2025')).toEqual({ tools: false, shape: true, sees: true })
    expect(await of('google-gemini', 'gemini-4-neon')).toEqual({ tools: true, shape: true, sees: true })
  })

  test('who always thinks is known, so its answer has room and its price holds it', async () => {
    const always = async (maker: MakerId, model: string) => alwaysThinks(connectionTo(maker), await listedModel(connectionTo(maker), model))
    expect([await always('google-gemini', 'gemini-4-neon'), await always('groq', 'openai/gpt-oss-120b'), await always('xai', 'grok-4.7'), await always('openrouter', 'openai/gpt-oss-120b')]).toEqual([true, true, true, true])
    expect([await always('deepseek', 'deepseek-flash'), await always('cohere', 'command-a-plus-05-2026'), await always('together', 'Qwen/Qwen3.5-9B'), await always('openai', 'gpt-6-luna')]).toEqual([false, false, false, false])
    expect(alwaysThinks(connectionTo('groq'), null)).toBe(false)
  })

  test('the last day of a model comes from the page of its maker, and from the list of OpenRouter', async () => {
    expect(endOfModel(connectionTo('google-gemini'), 'gemini-3.1-flash-lite')).toMatchObject({ day: '2027-05-07', instead: 'gemini-3.5-flash-lite' })
    expect(endOfModel(connectionTo('mistral'), 'mistral-large-2512')).toMatchObject({ day: '2027-04-30' })
    expect(endOfModel(connectionTo('groq'), 'openai/gpt-oss-120b')).toBeNull()
    // the same name at another maker says nothing about this one
    expect(endOfModel(connectionTo('together'), 'openai/gpt-oss-120b')).toMatchObject({ day: '2026-12-09' })
    const ending = (await listedModels(connectionTo('openrouter'), TODAY)).find(({ ends }) => ends !== undefined)
    if (ending) expect(endOfModel(connectionTo('openrouter'), ending.model)?.day).toBe(ending.ends!)
  })
})

describe('what somebody has to repair', () => {
  const said = (maker: MakerId, status: number, words: string) => makerRepair('ours', maker, 'a-model')(status, words)

  test('what each maker says in words of its own', () => {
    expect(said('groq', 413, 'Request too large on tokens per minute (TPM): Limit 8000')).toMatchObject({ code: 'too_long' })
    expect(said('openai', 429, 'Request too large for made-up-main in organization org-1 on tokens per min (TPM): Limit 30000, Requested 51000. The input or output tokens must be reduced in order to run successfully.')).toMatchObject({ code: 'too_long' })
    expect(said('openai', 429, 'Rate limit reached for made-up-main in organization org-1 on tokens per min (TPM): Limit 30000, Used 29000, Requested 5100. Please try again in 8.2s.')).toBeNull()
    expect(said('groq', 498, 'capacity exceeded')).toMatchObject({ code: 'server_error' })
    expect(said('cohere', 498, 'deny-listed token')).toMatchObject({ code: 'filtered' })
    expect(said('hugging-face', 400, '{"code":"model_not_supported"}')).toMatchObject({ code: 'model_gone' })
    expect(said('openrouter', 404, 'No endpoints found matching your data policy')).toMatchObject({ code: 'not_allowed' })
    expect(said('openrouter', 404, 'No endpoints found that support tool use')).toMatchObject({ code: 'bad_request', isLikely: true })
    expect(said('deepseek', 402, 'Insufficient Balance')).toMatchObject({ code: 'rate_limited', message: expect.stringContaining('https://platform.deepseek.com/top_up') as string })
  })

  test('an ordinary answer says nothing of this kind', () => {
    for (const maker of MAKER_IDS) {
      for (const [status, words] of [[429, 'You exceeded your current quota, please check your plan and billing details. Please retry in 7.2s.'], [500, 'server error'], [400, 'messages.0 is wrong'], [401, 'invalid api key']] as const) expect(said(maker, status, words)).toBeNull()
      expect(makerRepair('ours', maker, 'a-model')(null, '')).toBeNull()
    }
  })
})
