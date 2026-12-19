/**
 * BRN-1.3: the numbers a nightly real-model run prints (`specs/support/run-numbers.ts`) and the token usage the real
 * model's proxy reads from a provider's answer (`apps/electron/e2e/support/real-model-proxy.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { summarizeStream, usageOf } from '../../../../electron/e2e/support/real-model-proxy.ts'
import { costOf, MODEL_PRICES, numbersLine, pricesOf, runNumbers, type NumbersModel } from '../../specs/support/run-numbers.ts'

const sse = (...chunks: unknown[]) => [...chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`), 'data: [DONE]\n\n'].join('')

describe('usageOf', () => {
  test("DeepSeek's cache hits, OpenAI's cached tokens, and nothing without prompt_tokens", () => {
    expect(usageOf({ prompt_tokens: 1000, prompt_cache_hit_tokens: 900, prompt_cache_miss_tokens: 100, completion_tokens: 50 })).toEqual({ input: 1000, cached: 900, output: 50 })
    expect(usageOf({ prompt_tokens: 1000, prompt_tokens_details: { cached_tokens: 640 }, completion_tokens: 7 })).toEqual({ input: 1000, cached: 640, output: 7 })
    expect(usageOf({ prompt_tokens: 12 })).toEqual({ input: 12, cached: 0, output: 0 })
    for (const none of [undefined, null, 'usage', {}, { prompt_tokens: '12' }, { completion_tokens: 3 }]) expect(usageOf(none)).toBeUndefined()
  })
})

describe('summarizeStream', () => {
  test('a streamed answer: its usage from the last chunk that carries one', () => {
    const body = sse(
      { choices: [{ delta: { content: 'Hello' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 300, prompt_cache_hit_tokens: 256, completion_tokens: 2 } },
    )
    expect(summarizeStream(body)).toMatchObject({ streamed: true, textChars: 5, finish: 'stop', usage: { input: 300, cached: 256, output: 2 } })
  })

  test('an answer that is not streamed (the judge): its JSON body, and no usage when the provider sends none', () => {
    const json = JSON.stringify({ choices: [{ message: { content: '{"marks":[]}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 9 } })
    expect(summarizeStream(json)).toMatchObject({ streamed: false, usage: { input: 40, cached: 0, output: 9 } })
    expect(summarizeStream(sse({ choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }] })).usage).toBeUndefined()
    expect(summarizeStream('not json').usage).toBeUndefined()
  })
})

describe('the prices', () => {
  test('NEXGILE_E2E_MODEL_PRICES wins when it is three numbers of 0 or more; else the list price, or none', () => {
    expect(pricesOf('deepseek', '1, 0.1, 2')).toEqual({ input: 1, cached: 0.1, output: 2 })
    expect(pricesOf('deepseek', '0,0,0')).toEqual({ input: 0, cached: 0, output: 0 })
    for (const bad of [undefined, '', '1,2', '1,2,3,4', '1,-2,3', 'a,b,c', '1,,3']) expect(pricesOf('deepseek', bad)).toEqual(MODEL_PRICES.deepseek!)
    expect(pricesOf('openai', undefined)).toEqual(MODEL_PRICES.openai!)
    expect(pricesOf('another', undefined)).toBeNull()
  })

  test('the cache hits at their own price, never counted twice; more hits than tokens is not a negative cost', () => {
    const p = { input: 0.3, cached: 0.006, output: 1.2 }
    expect(costOf({ input: 1_000_000, cached: 0, output: 0 }, p)).toBeCloseTo(0.3, 10)
    expect(costOf({ input: 1_000_000, cached: 1_000_000, output: 0 }, p)).toBeCloseTo(0.006, 10)
    expect(costOf({ input: 8_476_000, cached: 8_306_000, output: 44_000 }, p)).toBeCloseTo((170_000 * 0.3 + 8_306_000 * 0.006 + 44_000 * 1.2) / 1e6, 10)
    expect(costOf({ input: 10, cached: 20, output: 0 }, p)).toBeGreaterThanOrEqual(0)
  })
})

describe('runNumbers and numbersLine', () => {
  const started = Date.parse('2026-12-19T10:00:00Z')
  const at = (s: number) => new Date(started + s * 1000).toISOString()
  const model = (responses: NumbersModel['proxy']['responses'], provider = 'deepseek'): NumbersModel => ({ provider, proxy: { responses } })
  const records = [
    { messages: [{ costUsd: 0.01, createdAt: at(0), finishedAt: at(60) }, { costUsd: null, createdAt: at(70), finishedAt: null }] },
    { messages: [{ costUsd: 0.02, createdAt: at(100), finishedAt: at(130) }] },
  ]

  test("the turns are the streamed requests and the judge's are apart; the answers' time is from each question to its end", () => {
    const n = runNumbers(
      model([
        { streamed: true, usage: { input: 1000, cached: 900, output: 10 } },
        { streamed: true, usage: { input: 2000, cached: 1800, output: 20 } },
        { streamed: true },
        { streamed: false, usage: { input: 500, cached: 0, output: 50 } },
      ]),
      records,
      started,
      started + 300_000,
    )
    expect(n).toMatchObject({ requests: 3, usage: { input: 3000, cached: 2700, output: 30 }, judge: { input: 500, cached: 0, output: 50 }, answerMs: 90_000, wallMs: 300_000 })
    expect(n.platformCostUsd).toBeCloseTo(0.03, 10)
    expect(n.costUsd).toBeCloseTo(costOf(n.usage, MODEL_PRICES.deepseek!), 12)
    expect(numbersLine(n)).toBe(`3 model requests, 3000 tokens in (90% from the cache), 30 out, about ${n.costUsd!.toFixed(3)} USD at list prices; the platform counted 0.030 USD; 1.5 min in answers, 5.0 min in all; the judge: 500 tokens in, 50 out`)
  })

  test('no prices, or no usage reported: the cost is unknown, and the line says how to give prices', () => {
    const unpriced = runNumbers(model([{ streamed: true, usage: { input: 20_000, cached: 0, output: 12_345 } }], 'another'), [], started, started)
    expect(unpriced.costUsd).toBeNull()
    expect(numbersLine(unpriced)).toBe('1 model requests, 20k tokens in (0% from the cache), 12k out, cost unknown (no prices for this provider: NEXGILE_E2E_MODEL_PRICES); 0.0 min in answers, 0.0 min in all')
    expect(runNumbers(model([{ streamed: true }]), [], started, started).costUsd).toBeNull()
    expect(numbersLine(runNumbers(model([]), [], started, started))).toContain('0 model requests, 0 tokens in, 0 out')
  })
})
