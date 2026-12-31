import { describe, expect, test } from 'bun:test'
import { BEDROCK_REGIONS } from '../bedrock-regions.ts'
import { compare, fromNumber, highest, isDecimal, less, perMillion, sum } from '../decimal.ts'
import { endOfModel } from '../end-of-life.ts'
import { listedModel, PRICE_LIST } from '../price-list.ts'
import { costOf, costOfMore, highestCostOf, type ModelPrices, savedOf } from '../prices.ts'
import { AT_GOOGLE, AT_OPENAI } from '../right-prices.ts'
import { ownPrices, readModelSettings, type WritingConnection } from '../settings.ts'

test('what a cache saved is the cost without it, less the cost', () => {
  const prices: ModelPrices = { input: '3.00', output: '15.00', cacheRead: '0.30', cacheWrite: '3.75', from: 'settings', above: [{ inputTokens: 200_000, input: '6.00', output: '22.50', cacheRead: '0.60', cacheWrite: '7.50' }] }
  for (const [cacheRead, cacheWrite] of [[0, 0], [1_000, 0], [0, 1_000], [700, 300], [250_000, 10]] as const) {
    const usage = { input: 50, output: 20, cacheRead, cacheWrite, estimated: false }
    const without = costOf(cacheRead > 200_000 ? { ...prices, ...prices.above[0]!, above: [] } : { ...prices, above: [] }, { ...usage, input: 50 + cacheRead + cacheWrite, cacheRead: 0, cacheWrite: 0 })
    expect([cacheRead, cacheWrite, savedOf(prices, usage)]).toEqual([cacheRead, cacheWrite, less(without, costOf(prices, usage))])
  }
})

test('what a shorter text saved costs as much as the rest of the input: at the price of the cache when most of it came from there', () => {
  const prices: ModelPrices = { input: '3.00', output: '15.00', cacheRead: '0.30', cacheWrite: '3.75', from: 'settings', above: [{ inputTokens: 200_000, input: '6.00', output: '22.50', cacheRead: '0.60', cacheWrite: '7.50' }] }
  const more = (usage: Partial<Parameters<typeof costOfMore>[1]>, tokens = 1_000) => costOfMore(prices, { input: 0, output: 900, cacheRead: 0, cacheWrite: 0, estimated: false, ...usage }, tokens)
  expect([more({ input: 500 }), more({ cacheRead: 500 }), more({ input: 250, cacheRead: 250 }), more({ input: 200_001 })]).toEqual(['0.003', '0.0003', '0.00165', '0.006'])
  // nothing was read, so nothing says what a token would have cost
  expect([more({}), more({ input: 500 }, 0)]).toEqual(['0', '0'])
})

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

  test('one less another one, also below 0', () => {
    expect([less('0.3', '0.1'), less('0.1', '0.3'), less('1', '1.00'), less('0', '0.000001'), less('10', '0.5')]).toEqual(['0.2', '-0.2', '0', '-0.000001', '9.5'])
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
    ['amazon-bedrock', { kind: 'amazon-bedrock', region: 'us-east-1', access: 'machine' }],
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

  describe('says what the vendors ask, also where Pi says less', () => {
    const at = async (connection: Record<string, unknown>, name: string) => {
      const { input, output, cacheRead, cacheWrite, above } = (await listedModel(of(connection), name))!.prices!
      return [[input, output, cacheRead, cacheWrite], ...above.map((one) => [one.inputTokens, one.input, one.output, one.cacheRead, one.cacheWrite])]
    }
    const openai = (host: string) => ({ kind: 'openai-compatible', address: `https://${host}/v1`, key, api: 'responses' })
    const bedrock = (region: string) => ({ kind: 'amazon-bedrock', region, access: 'machine' })
    const google = (location: string) => ({ kind: 'google-vertex', project: 'made-up', location, access: 'machine' })

    test('a line of ours that says what the list says can go', async () => {
      const { getBuiltinModels } = await import('@earendil-works/pi-ai/providers/all')
      const same = [...Object.entries(AT_OPENAI).map((one) => ['openai', ...one] as const), ...Object.entries(AT_GOOGLE).map((one) => ['google-vertex', ...one] as const)].filter(([provider, id, right]) => {
        const listed = (getBuiltinModels(provider) as ReadonlyArray<{ id: string; cost: object }>).find((model) => model.id === id)
        return !listed || Bun.deepEquals({ ...listed.cost, ...right }, listed.cost)
      })
      expect(same.map(([, id]) => `take ${id} out of right-prices.ts`)).toEqual([])
    })

    test('OpenAI: a promotion that is over, and a tenth more in a region, but not for the models from before that rule', async () => {
      expect(await at(openai('api.openai.com'), 'gpt-5.6-sol')).toEqual([['5', '30', '0.5', '6.25'], [272_000, '10', '45', '1', '12.5']])
      expect(await at(openai('eu.api.openai.com'), 'gpt-5.6-sol')).toEqual([['5.5', '33', '0.55', '6.875'], [272_000, '11', '49.5', '1.1', '13.75']])
      expect(await at(openai('EU.api.openai.com'), 'gpt-4.1')).toEqual(await at(openai('api.openai.com'), 'gpt-4.1'))
      // what looks like a region of theirs and is none
      for (const host of ['eu.api.openai.com.example.test', 'eu-api.openai.com', 'other.api.openai.com']) expect(await listedModel(of(openai(host)), 'gpt-4.1')).toBeNull()
      expect(endOfModel(of(openai('eu.api.openai.com')), 'gpt-4.1')).toEqual(endOfModel(of(openai('api.openai.com')), 'gpt-4.1'))
    })

    test('Google: a tenth more outside of "global", once, also for Claude, and other prices for a long input', async () => {
      const [[input, output]] = (await at(google('global'), 'gemini-3.5-flash')) as [string[]]
      expect((await at(google('europe-west4'), 'gemini-3.5-flash'))[0]!.slice(0, 2)).toEqual([perMillion(input!, 1_100_000), perMillion(output!, 1_100_000)])
      const [[ofClaude]] = (await at(google('global'), 'anthropic/claude-opus-5')) as [string[]]
      expect((await at(google('europe-west4'), 'anthropic/claude-opus-5'))[0]![0]).toBe(perMillion(ofClaude!, 1_100_000))
      expect((await at(google('global'), 'gemini-3.1-pro-preview'))[1]).toEqual([200_000, '4', '18', '0.4', '4'])
    })

    test('Amazon Bedrock: what the region costs that asks, also through a profile of the EU, and not through a global one', async () => {
      expect(await at(bedrock('us-east-1'), 'amazon.nova-pro-v1:0')).toEqual([['0.8', '3.2', '0.2', '0.8']])
      expect(await at(bedrock('eu-central-1'), 'eu.amazon.nova-pro-v1:0')).toEqual([['1.05', '4.2', '0.2625', '1.05']])
      expect(await at(bedrock('eu-west-1'), 'eu.amazon.nova-pro-v1:0')).toEqual([['0.92', '3.68', '0.23', '0.92']])
      // Pi lists this one with a profile alone, and `eu.` there has the price of Ireland
      expect(await at(bedrock('eu-central-1'), 'eu.amazon.nova-2-lite-v1:0')).toEqual([['0.429', '3.597', '0.10725', '0.429']])
      // without a price of its own, what comes from the cache costs as much as any other input
      expect(await at(bedrock('eu-west-2'), 'zai.glm-5')).toEqual([['1.55', '4.96', '1.55', '1.55']])
      expect(await at(bedrock('eu-west-2'), 'global.amazon.nova-2-lite-v1:0')).toEqual(await at(bedrock('us-east-1'), 'global.amazon.nova-2-lite-v1:0'))
      expect(await at(bedrock('eu-west-2'), 'eu.anthropic.claude-opus-5')).toEqual(await at(bedrock('eu-central-1'), 'eu.anthropic.claude-opus-5'))
    })

    test('every line of the regions of Bedrock has a model of the list and prices that are true', async () => {
      const { getBuiltinModels } = await import('@earendil-works/pi-ai/providers/all')
      // some stand there with a profile alone, such as `us.` and `eu.`
      const known = new Set<string>(getBuiltinModels('amazon-bedrock').map(({ id }) => id.replace(/^us\./, '')))
      const rows = Object.values(BEDROCK_REGIONS).flatMap((of) => of.split(', ')).map((row) => row.split(' '))
      expect(rows.length).toBeGreaterThan(300)
      for (const [model, ...prices] of rows) {
        expect(known.has(model!) ? '' : `${model} is not in the list any more: bun scripts/bedrock-prices.ts`).toBe('')
        expect([2, 3]).toContain(prices.length)
        expect(prices.every((price) => Number(price) > 0 && Number(price) < 100)).toBe(true)
      }
    })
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
