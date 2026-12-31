import { describe, expect, it } from 'bun:test'
import type { LlmConnection } from '@nexgile/shared/config'
import type { FileAttachment } from '@nexgile/shared/protocol'
import { setAgentKeyBroker, type AgentKeyBroker } from '@nexgile/shared/agent/key-broker'
import { buildBackendRuntimeSignature, buildRestartRequiredSignature, filterAttachmentsForModelInput } from './runtime-config'

const baseCompat: LlmConnection = {
  slug: 'local',
  name: 'Local',
  providerType: 'pi_compat',
  authType: 'none',
  createdAt: 1,
  baseUrl: 'http://127.0.0.1:1234/v1',
  defaultModel: 'gemma',
  piAuthProvider: 'openai',
  customEndpoint: { api: 'openai-completions', supportsImages: true },
  models: [{ id: 'gemma', supportsImages: true } as never],
}

function sig(connection: LlmConnection) {
  return buildBackendRuntimeSignature({
    connection,
    provider: 'pi',
    authType: 'api_key',
    resolvedModel: 'gemma',
  })
}

const imageAttachment: FileAttachment = {
  type: 'image',
  path: '/tmp/image.png',
  name: 'image.png',
  mimeType: 'image/png',
  size: 123,
  base64: 'abc',
}

const textAttachment: FileAttachment = {
  type: 'text',
  path: '/tmp/note.txt',
  name: 'note.txt',
  mimeType: 'text/plain',
  size: 12,
  text: 'hello',
}

describe('buildBackendRuntimeSignature', () => {
  it('changes when a custom endpoint model image override changes', () => {
    const enabled = sig(baseCompat)
    const disabled = sig({
      ...baseCompat,
      models: [{ id: 'gemma', supportsImages: false } as never],
    })

    expect(disabled).not.toBe(enabled)
  })

  // An edited output cap must refresh live sessions, or it only applies after restart.
  it('changes when the custom endpoint maxTokens changes', () => {
    const withCap = (maxTokens?: number) => sig({
      ...baseCompat,
      customEndpoint: { api: 'openai-completions', supportsImages: true, maxTokens },
    })

    expect(withCap(32_768)).not.toBe(withCap(undefined))
    expect(withCap(32_768)).not.toBe(withCap(65_536))
  })

  // LM Studio's draft model (PRV-01) goes with every request: an edit must reach live sessions.
  it('changes when the LM Studio draft model changes', () => {
    const withDraft = (draftModel?: string) => sig({
      ...baseCompat,
      customEndpoint: { api: 'openai-completions', draftModel },
    })

    expect(withDraft('qwen/qwen3-0.6b')).not.toBe(withDraft(undefined))
    expect(withDraft('qwen/qwen3-0.6b')).not.toBe(withDraft('qwen/qwen3-1.7b'))
  })

  it('ignores non-runtime metadata such as lastUsedAt', () => {
    expect(sig({ ...baseCompat, lastUsedAt: 1 })).toBe(sig({ ...baseCompat, lastUsedAt: 2 }))
  })
})

describe('filterAttachmentsForModelInput', () => {
  it('omits images for pi_compat text-only models while preserving other attachments', () => {
    const result = filterAttachmentsForModelInput(
      [imageAttachment, textAttachment],
      { ...baseCompat, models: [{ id: 'gemma', supportsImages: false } as never] },
      'gemma',
    )

    expect(result.omittedImages.map(a => a.name)).toEqual(['image.png'])
    expect(result.attachments?.map(a => a.name)).toEqual(['note.txt'])
  })

  it('keeps images when the per-model override enables images', () => {
    const result = filterAttachmentsForModelInput([imageAttachment], baseCompat, 'gemma')

    expect(result.omittedImages).toHaveLength(0)
    expect(result.attachments).toEqual([imageAttachment])
  })

  it('treats explicit supportsImages=false as overriding endpoint-level true', () => {
    const result = filterAttachmentsForModelInput(
      [imageAttachment],
      { ...baseCompat, customEndpoint: { api: 'openai-completions', supportsImages: true }, models: [{ id: 'gemma', supportsImages: false } as never] },
      'gemma',
    )

    expect(result.omittedImages).toEqual([imageAttachment])
    expect(result.attachments).toBeUndefined()
  })
})

describe('buildRestartRequiredSignature', () => {
  it('a chat with an endpoint without a key starts its agent again when budgets in money begin or end (CTL-1); one with a key does not', () => {
    const of = (connection: LlmConnection) => buildRestartRequiredSignature({ connection, provider: 'pi', resolvedModel: 'gemma' })
    const withKey: LlmConnection = { ...baseCompat, authType: 'api_key' }
    const [free, paid] = [of(baseCompat), of(withKey)]
    let isCounted = false
    setAgentKeyBroker({ grant: async () => null, keyless: () => isCounted } as AgentKeyBroker)
    try {
      expect([of(baseCompat), of(withKey)]).toEqual([free, paid])
      isCounted = true
      expect(of(baseCompat)).not.toBe(free)
      expect(of(withKey)).toBe(paid)
    } finally {
      setAgentKeyBroker(null)
    }
    expect(of(baseCompat)).toBe(free)
  })
})
