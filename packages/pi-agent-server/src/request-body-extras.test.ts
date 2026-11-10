import { describe, expect, it } from 'bun:test'
import { applyBodyExtras, createRequestBodyExtension, customEndpointBodyExtras } from './request-body-extras.ts'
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
