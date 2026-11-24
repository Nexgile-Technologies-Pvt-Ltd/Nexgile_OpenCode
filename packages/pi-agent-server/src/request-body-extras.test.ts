import { describe, expect, it } from 'bun:test'
import { applyBodyExtras, applyOutputLimitToPayload, createRequestBodyExtension, customEndpointBodyExtras } from './request-body-extras.ts'
import type { CustomEndpointConfig } from './custom-endpoint-models.ts'

describe('connection body extras (LM Studio speculative decoding, PRV-01)', () => {
  it('a draft model becomes draft_model, only on an OpenAI-compatible endpoint', () => {
    expect(customEndpointBodyExtras({ api: 'openai-completions', draftModel: ' qwen/qwen3-0.6b ' })).toEqual({ draft_model: 'qwen/qwen3-0.6b' })
    expect(customEndpointBodyExtras({ api: 'openai-completions' })).toEqual({})
    expect(customEndpointBodyExtras({ api: 'openai-completions', draftModel: '  ' })).toEqual({})
    expect(customEndpointBodyExtras({ api: 'anthropic-messages', draftModel: 'x' })).toEqual({})
    expect(customEndpointBodyExtras(undefined)).toEqual({})
  })

  it('adds the extras to a Chat Completions body and leaves everything else alone', () => {
    const body = { model: 'qwen/qwen3-coder-30b', messages: [{ role: 'user', content: 'hi' }], stream: true }
    expect(applyBodyExtras(body, { draft_model: 'qwen/qwen3-0.6b' })).toEqual({ ...body, draft_model: 'qwen/qwen3-0.6b' })
    // nothing to add, not a chat body, or the field is already there: unchanged (undefined = keep the payload)
    expect(applyBodyExtras(body, {})).toBeUndefined()
    expect(applyBodyExtras({ model: 'm', input: [] }, { draft_model: 'd' })).toBeUndefined()
    expect(applyBodyExtras({ ...body, draft_model: 'own' }, { draft_model: 'd' })).toBeUndefined()
    expect(applyBodyExtras(null, { draft_model: 'd' })).toBeUndefined()
  })

  it('the extension reads the connection at each request', async () => {
    let endpoint: CustomEndpointConfig | undefined = { api: 'openai-completions', draftModel: 'draft-a' }
    const extension = createRequestBodyExtension(() => ({ customEndpoint: endpoint }))
    let handler: ((event: { type: string; payload: unknown }) => unknown) | undefined
    extension.factory({ on: (event: string, fn: typeof handler) => { if (event === 'before_provider_request') handler = fn } } as never)
    const body = { model: 'm', messages: [] }
    expect(await handler!({ type: 'before_provider_request', payload: body })).toEqual({ ...body, draft_model: 'draft-a' })
    endpoint = { api: 'openai-completions' }
    expect(await handler!({ type: 'before_provider_request', payload: body })).toBeUndefined()
  })

  it('the extension applies the connection\'s provider options (PRV-02)', async () => {
    let order = ['anthropic']
    const extension = createRequestBodyExtension(() => ({ provider: 'openrouter', providerOptions: { openRouter: { order, allowFallbacks: false } } }))
    let handler: ((event: { type: string; payload: unknown }) => unknown) | undefined
    extension.factory({ on: (event: string, fn: typeof handler) => { if (event === 'before_provider_request') handler = fn } } as never)
    const body = { model: 'm', messages: [] }
    expect(await handler!({ type: 'before_provider_request', payload: body })).toEqual({ ...body, provider: { order: ['anthropic'], allow_fallbacks: false } })
    order = ['openai']
    expect(await handler!({ type: 'before_provider_request', payload: body })).toEqual({ ...body, provider: { order: ['openai'], allow_fallbacks: false } })
  })
})

describe('the caller\'s output limit (queryLlm maxTokens: call_llm, a page\'s ai.complete)', () => {
  it('lowers the limit each provider body names, never raises one, and adds none', () => {
    const chat = { model: 'deepseek-chat', messages: [], max_tokens: 8192, stream: true }
    expect(applyOutputLimitToPayload(chat, 20)).toEqual({ ...chat, max_tokens: 20 })
    expect(applyOutputLimitToPayload({ model: 'o', messages: [], max_completion_tokens: 8192 }, 1)).toEqual({ model: 'o', messages: [], max_completion_tokens: 1 })
    expect(applyOutputLimitToPayload({ model: 'r', input: [], max_output_tokens: 4000 }, 100.7)).toEqual({ model: 'r', input: [], max_output_tokens: 100 })
    expect(applyOutputLimitToPayload({ contents: [], generationConfig: { maxOutputTokens: 8192, temperature: 0 } }, 50)).toEqual({ contents: [], generationConfig: { maxOutputTokens: 50, temperature: 0 } })
    expect(applyOutputLimitToPayload({ messages: [], inferenceConfig: { maxTokens: 8192 } }, 50)).toEqual({ messages: [], inferenceConfig: { maxTokens: 50 } })
    // Already under it, no field, no cap: unchanged (undefined = keep the payload)
    expect(applyOutputLimitToPayload({ messages: [], max_tokens: 10 }, 20)).toBeUndefined()
    expect(applyOutputLimitToPayload({ messages: [] }, 20)).toBeUndefined()
    expect(applyOutputLimitToPayload(chat, undefined)).toBeUndefined()
    expect(applyOutputLimitToPayload(chat, 0)).toBeUndefined()
    expect(applyOutputLimitToPayload(chat, Number.NaN)).toBeUndefined()
  })

  it('drops an Anthropic thinking budget that no longer fits under the limit, keeps one that does', () => {
    const body = { model: 'claude', messages: [], max_tokens: 32000, thinking: { type: 'enabled', budget_tokens: 16000 } }
    expect(applyOutputLimitToPayload(body, 4000)).toEqual({ model: 'claude', messages: [], max_tokens: 4000 })
    expect(applyOutputLimitToPayload(body, 20000)).toEqual({ ...body, max_tokens: 20000 })
  })

  it('the extension sends the limit its context names, after the connection\'s own changes', async () => {
    const extension = createRequestBodyExtension(() => ({ customEndpoint: { api: 'openai-completions', draftModel: 'd' }, maxOutputTokens: 5 }))
    let handler: ((event: { type: string; payload: unknown }) => unknown) | undefined
    extension.factory({ on: (event: string, fn: typeof handler) => { if (event === 'before_provider_request') handler = fn } } as never)
    expect(await handler!({ type: 'before_provider_request', payload: { model: 'm', messages: [], max_tokens: 8192 } })).toEqual({ model: 'm', messages: [], max_tokens: 5, draft_model: 'd' })
  })
})
