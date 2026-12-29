import { describe, expect, test } from 'bun:test'
import { compare, fromNumber, highest, isDecimal, perMillion, sum } from '../decimal.ts'
import { listedModel, PRICE_LIST } from '../price-list.ts'
import { costOf, highestCostOf, type ModelPrices } from '../prices.ts'
import { ownPrices, readModelSettings, type WritingConnection } from '../settings.ts'

describe('decimal', () => {
  test('nothing is rounded', () => {
    expect(sum(['0.1', '0.2'])).toBe('0.3')
    expect(sum([])).toBe('0')
    expect(sum(['0', '0.000'])).toBe('0')
    expect(sum(['999999999999', '0.000000000001'])).toBe('999999999999.000000000001')
    expect(perMillion('0.075', 1)).toBe('0.000000075')
    expect(perMillion('2.50', 1_000_000)).toBe('2.5')
    expect(perMillion('3', 0)).toBe('0')
    expect(perMillion('123456789012.123456789012', 1)).toBe('123456.789012123456789012')
  })

  test('compares by value and not as text', () => {
    expect(compare('10', '9.99')).toBe(1)
    expect(compare('0.5', '0.50')).toBe(0)
    expect(compare('0.05', '0.5')).toBe(-1)
    expect(highest(['1.5', '1.25', '1.50'])).toBe('1.5')
    expect(highest([])).toBe('0')
  })

  test('what is no decimal is refused', () => {
    for (const text of ['', '-1', '+1', '1,5', '.5', '5.', '1e3', ' 1', '1 ', 'NaN', '٣', '1'.repeat(13), '0.' + '1'.repeat(13)]) expect([text, isDecimal(text)]).toEqual([text, false])
    for (const text of ['0', '00.5', '2.50', '1'.repeat(12)]) expect([text, isDecimal(text)]).toEqual([text, true])
    expect(() => sum(['1', '-1'])).toThrow()
    for (const count of [-1, 0.5, Number.NaN, 2 ** 60]) expect(() => perMillion('1', count)).toThrow()
  })

  test('the numbers of a list, also the very small ones', () => {
    expect(fromNumber(0.0000001)).toBe('0.0000001')
    expect(fromNumber(1.5e-7)).toBe('0.00000015')
    expect(fromNumber(1e21)).toBe('1000000000000000000000')
    expect(fromNumber(2.5)).toBe('2.5')
    for (const wrong of [-1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => fromNumber(wrong)).toThrow()
  })
})

const usage = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({ input, output, cacheRead, cacheWrite, estimated: false })

describe('cost of a call', () => {
  // Two made-up models. The sums on the right are worked out by hand
  const large: ModelPrices = { input: '3.00', output: '15.00', cacheRead: '0.30', cacheWrite: '3.75', above: [], from: 'settings' }
  const small: ModelPrices = {
    input: '0.10',
    output: '0.40',
    cacheRead: '0.025',
    cacheWrite: '0.10',
    above: [
      { inputTokens: 200_000, input: '0.20', output: '0.60', cacheRead: '0.05', cacheWrite: '0.20' },
      { inputTokens: 500_000, input: '0.30', output: '0.80', cacheRead: '0.075', cacheWrite: '0.30' },
    ],
    from: 'settings',
  }

  test('of two models', () => {
    // 1,234 × 3 + 567 × 15 = 3,702 + 8,505 = 12,207 millionths
    expect(costOf(large, usage(1_234, 567))).toBe('0.012207')
    // 1,234 × 0.10 + 567 × 0.40 = 123.4 + 226.8 = 350.2 millionths
    expect(costOf(small, usage(1_234, 567))).toBe('0.0003502')
  })

  test('tokens from the cache have their own price', () => {
    // 100 × 3 + 50 × 15 + 9,000 × 0.30 + 1,000 × 3.75 = 300 + 750 + 2,700 + 3,750 = 7,500 millionths
    expect(costOf(large, usage(100, 50, 9_000, 1_000))).toBe('0.0075')
    // The same tokens without a cache: 10,100 × 3 + 750 = 31,050 millionths
    expect(costOf(large, usage(10_100, 50))).toBe('0.03105')
  })

  test('a long input changes the price of the whole call, and tokens from the cache count for its length', () => {
    expect(costOf(small, usage(200_000, 0))).toBe('0.02')
    expect(costOf(small, usage(200_001, 0))).toBe('0.0400002')
    // 1 × 0.20 + 200,000 × 0.05 + 10 × 0.60 = 10,006.2 millionths
    expect(costOf(small, usage(1, 10, 200_000))).toBe('0.0100062')
    expect(costOf(small, usage(600_000, 1_000_000))).toBe('0.98')
    // The order of the steps in the settings does not matter
    expect(costOf({ ...small, above: [...small.above].reverse() }, usage(600_000, 1_000_000))).toBe('0.98')
  })

  test('no call within the bound costs more than the highest cost', () => {
    const most = { inputTokens: 600_000, outputTokens: 4_000 }
    for (const prices of [large, small, { ...small, cacheWrite: '9.00' }]) {
      const bound = highestCostOf(prices, most)
      for (const share of [0, 0.3, 1]) {
        for (const length of [1, 200_000, 200_001, 500_001, 600_000]) {
          const cached = Math.floor(length * share)
          for (const one of [usage(length - cached, 4_000, cached), usage(length - cached, 4_000, 0, cached)]) {
            expect(compare(costOf(prices, one), bound)).toBeLessThanOrEqual(0)
          }
        }
      }
    }
    // 1,000 × 3.75 + 100 × 15
    expect(highestCostOf(large, { inputTokens: 1_000, outputTokens: 100 })).toBe('0.00525')
  })

  test('the settings of the customer: a cached token without a price of its own costs as much as any other', () => {
    const reading = readModelSettings({
      connections: { c: { kind: 'anthropic', key: { env: 'KEY' } } },
      areas: { finance: { main: { connection: 'c', model: 'm', prices: { input: '1.10', output: '5', above: [{ inputTokens: 10, input: '2', output: '6', cacheRead: '0.2' }] } } } },
    })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    expect(ownPrices(reading.settings.areas.finance!.main!)).toEqual({
      input: '1.10', output: '5', cacheRead: '1.10', cacheWrite: '1.10',
      above: [{ inputTokens: 10, input: '2', output: '6', cacheRead: '0.2', cacheWrite: '2' }],
      from: 'settings',
    })
  })
})

describe('the list that comes with the program', () => {
  const of = (value: Record<string, unknown>): WritingConnection => {
    const reading = readModelSettings({ connections: { c: value }, areas: {} })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    return reading.settings.connections.c as WritingConnection
  }
  const key = { env: 'KEY' }

  /** Models of the list itself, so that a newer Pi with other models does not break the test. */
  const firstPriced = async (provider: 'anthropic' | 'openai' | 'amazon-bedrock' | 'google-vertex' | 'deepseek') => {
    const { getBuiltinModels } = await import('@earendil-works/pi-ai/providers/all')
    return getBuiltinModels(provider).find(model => model.cost.input > 0 && model.cost.output > 0)!
  }

  test.each([
    ['anthropic', { kind: 'anthropic', key }],
    ['openai', { kind: 'openai-compatible', address: 'https://api.openai.com/v1', key }],
    ['openai', { kind: 'openai-compatible', address: 'https://api.openai.com/v1', key, api: 'responses' }],
    ['amazon-bedrock', { kind: 'amazon-bedrock', region: 'eu-central-1', access: 'machine' }],
    ['google-vertex', { kind: 'google-vertex', project: 'made-up', location: 'global', access: 'machine' }],
  ] as const)('%s: a known model has a price and a size', async (provider, connection) => {
    const known = await firstPriced(provider)
    const listed = await listedModel(of(connection), known.id)
    expect(listed!.prices).toMatchObject({ input: fromNumber(known.cost.input), output: fromNumber(known.cost.output), from: 'list' })
    expect(listed!.contextTokens).toBe(known.contextWindow)
  })

  test('the list says of which day it is, and whoever takes a newer one writes its version and its day down', async () => {
    const { version } = (await Bun.file(new URL('../package.json', import.meta.resolve('@earendil-works/pi-ai'))).json()) as { version: string }
    expect({ version, help: 'write the version and the day of its release into PRICE_LIST of price-list.ts' }).toEqual({ version: PRICE_LIST.version, help: 'write the version and the day of its release into PRICE_LIST of price-list.ts' })
    expect(new Date(PRICE_LIST.day).toISOString().slice(0, 10)).toBe(PRICE_LIST.day)
  })

  test('a vendor with an API like Anthropic\'s is known by its address, and what is known of its models holds there too', async () => {
    const known = await firstPriced('deepseek')
    const at = (address: string, name: string) => listedModel(of({ kind: 'anthropic', address, key }), name)
    expect(await at('https://api.deepseek.com/anthropic', known.id)).toMatchObject({ contextTokens: known.contextWindow, reasoning: true, compat: undefined, thinkingLevelMap: undefined })
    expect(await at('https://api.anthropic.com', known.id)).toBeNull()
    // a program of the customer's own in front of Anthropic's models
    const claude = await firstPriced('anthropic')
    expect(await at('https://models.example.test/anthropic', claude.id)).toMatchObject({ contextTokens: claude.contextWindow })
  })

  test('a model that the list does not know, or a server that nobody knows, has none', async () => {
    const known = await firstPriced('openai')
    expect(await listedModel(of({ kind: 'anthropic', key }), 'made-up-model')).toBeNull()
    expect(await listedModel(of({ kind: 'openai-compatible', address: 'https://models.example.test/v1', key }), known.id)).toBeNull()
  })

  test('a price of 0 in the list is no price', async () => {
    const { getBuiltinModels, getBuiltinProviders } = await import('@earendil-works/pi-ai/providers/all')
    const free = getBuiltinProviders().flatMap(provider => getBuiltinModels(provider) as ReadonlyArray<{ id: string; baseUrl: string; api: string; cost: { input: number; output: number } }>)
      .find(model => model.cost.input === 0 && model.api === 'openai-completions' && URL.canParse(model.baseUrl))
    if (!free) return
    const listed = await listedModel(of({ kind: 'openai-compatible', address: free.baseUrl, key: 'none' }), free.id)
    expect(listed).not.toBeNull()
    expect(listed!.prices).toBeNull()
  })
})
