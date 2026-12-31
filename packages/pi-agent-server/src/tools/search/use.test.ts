/** What a search of the web at a model's provider used, read from its answer (CTL-1). */
import { afterEach, describe, expect, it } from 'bun:test'
import { createLiveSearchProvider } from './resolve-provider.ts'
import { googleUse, responsesUse, searchCostUsd, type SearchUse } from './use.ts'

const PRICES = { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 0 }

describe('the use of a search', () => {
  it('of the Responses API: tokens without the cache, and each search', () => {
    const use = responsesUse({ output: [{ type: 'web_search_call', action: { type: 'search' } }, { type: 'web_search_call', action: { type: 'open_page' } }, { type: 'web_search_call' }], usage: { input_tokens: 1_000, input_tokens_details: { cached_tokens: 400 }, output_tokens: 50 } }, 'm')
    expect(use).toEqual({ model: 'm', tokens: { input: 600, output: 50, cacheRead: 400, cacheWrite: 0 }, searchUsd: 0.02 })
    expect(searchCostUsd(use!, PRICES)).toBeCloseTo(0.0006 + 0.0005 + 0.00004 + 0.02, 9)
    expect(searchCostUsd(use!, undefined)).toBe(0.02)
  })

  it('of OpenRouter: the price that the answer names', () => {
    expect(searchCostUsd(responsesUse({ usage: { input_tokens: 1, output_tokens: 1, cost: 0.123 } }, 'm')!, PRICES)).toBe(0.123)
  })

  it('of Google: its queries and its thinking', () => {
    expect(googleUse({ candidates: [{ groundingMetadata: { webSearchQueries: ['a', 'b'] } }], usageMetadata: { promptTokenCount: 10, toolUsePromptTokenCount: 5, candidatesTokenCount: 3, thoughtsTokenCount: 4 } }, 'g')).toEqual({ model: 'g', tokens: { input: 15, output: 7, cacheRead: 0, cacheWrite: 0 }, searchUsd: 0.028 })
  })

  it('that no answer names is none', () => {
    for (const answer of [null, 'x', {}, { usage: {} }, { usageMetadata: 3 }]) expect([responsesUse(answer, 'm'), googleUse(answer, 'm')]).toEqual([null, null])
  })
})

describe('the provider that is found for the connection', () => {
  const real = globalThis.fetch
  afterEach(() => { globalThis.fetch = real })
  const answerWith = (body: unknown, status = 200) => { globalThis.fetch = (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch }
  const jwt = `x.${btoa(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acc' } }))}.x`
  const responses = { output: [{ type: 'web_search_call' }, { content: [{ type: 'output_text', text: 'found', annotations: [{ type: 'url_citation', url: 'https://a.test', title: 'A' }] }] }], usage: { input_tokens: 7, output_tokens: 2 } }
  const google = { candidates: [{ content: { parts: [{ text: 'found' }] }, groundingMetadata: { webSearchQueries: ['q'] } }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2 } }

  it.each([
    ['openai', { type: 'api_key', key: 'k' }, responses, 'gpt-6-luna'],
    ['openrouter', { type: 'api_key', key: 'k' }, responses, 'openai/gpt-6-luna'],
    ['openai-codex', { type: 'oauth', access: jwt, refresh: 'r', expires: 1 }, responses, 'gpt-6-astra'],
    ['google', { type: 'api_key', key: 'k' }, google, 'gemini-3.5-flash-lite'],
  ])('tells what a search at %s used', async (provider, credential, answer, model) => {
    const heard: SearchUse[] = []
    answerWith(answer)
    const search = createLiveSearchProvider(() => ({ piAuth: { provider, credential } as never, model: provider === 'openai-codex' ? 'pi/gpt-6-astra' : undefined }), use => heard.push(use))
    expect((await search.search('q', 3)).length).toBe(1)
    expect(heard).toHaveLength(1)
    expect(heard[0]).toMatchObject({ model, tokens: { input: 7, output: 2, cacheRead: 0, cacheWrite: 0 } })
    expect(heard[0]!.searchUsd).toBeGreaterThan(0)
  })

  it('tells nothing of a search that failed', async () => {
    const heard: SearchUse[] = []
    answerWith({ error: 'no' }, 500)
    await createLiveSearchProvider(() => ({ piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'k' } } as never }), use => heard.push(use)).search('q', 3).catch(() => {})
    expect(heard).toEqual([])
  })
})
