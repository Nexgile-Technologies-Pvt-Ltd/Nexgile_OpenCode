/** A request goes out with the price of its moment, its place and its speed: Pi counts with what the model says. */
import { describe, expect, test } from 'bun:test'
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import { getModels } from '@earendil-works/pi-ai/compat'
import { atPriceNow, countAtPriceNow } from './billed-price.ts'

type Any = Parameters<typeof atPriceNow>[0]
const model = (provider: string, id: string): Any => (getModels(provider as never) as Any[]).find(one => one.id === id)!
const night = new Date('2027-01-03T12:00:00Z')

describe('the price of a request', () => {
  test('DeepSeek at a quiet hour: half', () => {
    const flash = model('deepseek', 'deepseek-flash')
    expect(atPriceNow(flash, undefined, {}, night).cost).toMatchObject({ input: 0.15, output: 0.6, cacheRead: 0.003 })
    expect(atPriceNow(flash, undefined, {}, new Date('2027-01-04T07:00:00Z'))).toBe(flash)
  })

  test('OpenAI in the EU, and a model whose price the catalog has from a reduction that is over', () => {
    const sol = model('openai', 'gpt-5.6-sol')
    expect(atPriceNow(sol, undefined, {}).cost).toMatchObject({ input: 5, output: 30 })
    expect(atPriceNow({ ...sol, baseUrl: 'https://eu.api.openai.com/v1' }, undefined, {}).cost).toMatchObject({ input: 5.5, output: 33, tiers: [{ input: 11, output: 49.5 }] })
  })

  test('Bedrock with a speed and a region, Google in a region', () => {
    const claude = model('amazon-bedrock', 'us.anthropic.claude-sonnet-5-6')
    expect(atPriceNow(claude, 'flex', { AWS_REGION: 'us-east-1' }).cost).toMatchObject({ input: 1.1, output: 5.5 })
    expect(atPriceNow(claude, 'priority', {}).cost).toMatchObject({ input: 3.85, output: 19.25 })
    expect(atPriceNow(claude, 'standard', {})).toBe(claude)
    const nova = model('amazon-bedrock', 'amazon.nova-lite-v1:0') ?? model('amazon-bedrock', 'us.amazon.nova-lite-v1:0')
    expect(atPriceNow(nova, undefined, { AWS_REGION: 'ap-northeast-1' }).cost).toMatchObject({ input: 0.072, output: 0.288 })
    const neon = model('google-vertex', 'gemini-4-neon')
    expect(atPriceNow(neon, undefined, { GOOGLE_CLOUD_LOCATION: 'europe-west4' }).cost).toMatchObject({ input: 3.3, output: 16.5 })
    expect(atPriceNow(neon, undefined, { GOOGLE_CLOUD_LOCATION: 'global' })).toBe(neon)
  })

  test('a model at an address of the customer keeps what was entered', () => {
    const own = { ...model('openai', 'gpt-5.6-sol'), provider: 'custom-endpoint', baseUrl: 'https://eu.api.openai.com/v1' }
    expect(atPriceNow(own, 'flex', { AWS_REGION: 'ap-northeast-1' }, night)).toBe(own)
  })
})

test('every request of the runtime goes out with it, with the speed of that moment', () => {
  const costs: number[] = []
  const runtime = { streamSimple: ((one: Any) => (costs.push(one.cost.input), createAssistantMessageEventStream())) as Parameters<typeof countAtPriceNow>[0]['streamSimple'] }
  let speed: string | undefined = 'flex'
  countAtPriceNow(runtime, () => speed)
  const claude = model('amazon-bedrock', 'us.anthropic.claude-sonnet-5-6')
  void runtime.streamSimple(claude, { messages: [] } as never)
  speed = undefined
  void runtime.streamSimple(claude, { messages: [] } as never)
  expect(costs).toEqual([1.1, 2.2])
})
