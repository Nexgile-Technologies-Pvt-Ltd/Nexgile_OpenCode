/**
 * ART-76 (#318): the `ai` capability's shared rules: what `complete` takes, the system prompt the
 * page's words go into as data, the usage kept per artifact, the minute's limit, and the frame's
 * `nexgile.ai.complete`.
 */
import { describe, expect, it } from 'bun:test'
import {
  ArtifactAiRateLimiter,
  DEFAULT_ARTIFACT_AI_LIMITS,
  artifactAiCallsToday,
  artifactAiDay,
  artifactAiPrompt,
  artifactAiSystemPrompt,
  artifactAiUsageWithCall,
  artifactAiUsageWithResult,
  validateAiArgs,
} from '../ai.ts'
import { CAPABILITY_METHODS, CAPABILITY_PROTOCOL, UNASKED_METHODS, capabilityAccess, capabilityShimScript, resolveCapabilityCall } from '../capabilities.ts'

describe('validateAiArgs', () => {
  it('takes a prompt, an optional system text and maxTokens up to the limit', () => {
    expect(validateAiArgs([{ prompt: 'Hi' }])).toEqual({ ok: true, value: { prompt: 'Hi', maxTokens: 4_000 } })
    expect(validateAiArgs([{ prompt: 'Hi', system: 'Be brief.', maxTokens: 50 }])).toEqual({ ok: true, value: { prompt: 'Hi', system: 'Be brief.', maxTokens: 50 } })
    // An empty system text is no system text
    expect(validateAiArgs([{ prompt: 'Hi', system: '  ' }])).toEqual({ ok: true, value: { prompt: 'Hi', maxTokens: 4_000 } })
  })

  it('refuses what is not a request, and what is over a limit', () => {
    const code = (args: unknown[], limits = DEFAULT_ARTIFACT_AI_LIMITS) => {
      const result = validateAiArgs(args, limits)
      return result.ok ? 'ok' : result.error.code
    }
    expect(code([])).toBe('bad_request')
    expect(code(['Hi'])).toBe('bad_request')
    expect(code([{ prompt: '' }])).toBe('bad_request')
    expect(code([{ prompt: 'Hi', system: 3 }])).toBe('bad_request')
    expect(code([{ prompt: 'Hi', maxTokens: 0 }])).toBe('bad_request')
    expect(code([{ prompt: 'Hi', maxTokens: 4_001 }])).toBe('too_large')
    expect(code([{ prompt: 'a'.repeat(32 * 1024) }])).toBe('ok')
    expect(code([{ prompt: 'a'.repeat(32 * 1024 + 1) }])).toBe('too_large')
    // Bytes, not characters: 9,000 four-byte emoji are 36,000 bytes in 18,000 UTF-16 units
    expect(code([{ prompt: '😀'.repeat(9_000) }])).toBe('too_large')
    // The organisation's limits
    expect(code([{ prompt: 'a'.repeat(2_000) }], { ...DEFAULT_ARTIFACT_AI_LIMITS, maxPromptBytes: 1_024 })).toBe('too_large')
    expect(code([{ prompt: 'Hi', maxTokens: 600 }], { ...DEFAULT_ARTIFACT_AI_LIMITS, maxTokens: 500 })).toBe('too_large')
  })
})

describe('what the model is sent', () => {
  it('marks the page\'s request and instructions as the page\'s, and says the model has no tools', () => {
    expect(artifactAiPrompt('Summarise this')).toBe('<page_request>\nSummarise this\n</page_request>')
    const plain = artifactAiSystemPrompt('Quiz maker')
    expect(plain).toContain('"Quiz maker"')
    expect(plain).toContain('no tools, no files, no web')
    expect(plain).not.toContain('page_instructions')
    // A page puts the answer into its text: Markdown marks would show as they are
    expect(plain).toContain('Write plain text')
    const withSystem = artifactAiSystemPrompt('Quiz\nmaker', 'Answer in JSON.')
    expect(withSystem).toContain('"Quiz maker"')
    expect(withSystem).toContain('<page_instructions>\nAnswer in JSON.\n</page_instructions>')
  })
})

describe('usage per artifact', () => {
  it('counts calls per day and adds each call\'s tokens, keeping the last 20 calls', () => {
    const monday = new Date(2026, 10, 23, 23, 59)
    const tuesday = new Date(2026, 10, 24, 0, 1)
    expect(artifactAiDay(monday)).toBe('2026-11-23')
    let usage = artifactAiUsageWithCall(undefined, monday)
    usage = artifactAiUsageWithResult(usage, { at: monday.toISOString(), ok: true, inputTokens: 100, outputTokens: 20 }, monday)
    expect(usage).toMatchObject({ calls: 1, day: '2026-11-23', today: 1, inputTokens: 100, outputTokens: 20 })
    expect(artifactAiCallsToday(usage, monday)).toBe(1)
    // A new day starts at none
    expect(artifactAiCallsToday(usage, tuesday)).toBe(0)
    usage = artifactAiUsageWithCall(usage, tuesday)
    expect(usage).toMatchObject({ calls: 2, day: '2026-11-24', today: 1 })
    for (let n = 0; n < 25; n++) usage = artifactAiUsageWithResult(usage, { at: tuesday.toISOString(), ok: false }, tuesday)
    expect(usage.recent).toHaveLength(20)
    expect(usage.inputTokens).toBe(100)
    // Token counts that are not numbers count as none
    usage = artifactAiUsageWithResult(usage, { at: tuesday.toISOString(), ok: true, inputTokens: Number.NaN, outputTokens: -3 }, tuesday)
    expect(usage).toMatchObject({ inputTokens: 100, outputTokens: 20 })
  })

  it('limits calls per artifact per minute, at the limit given at each call', () => {
    const limiter = new ArtifactAiRateLimiter()
    for (let n = 0; n < 10; n++) expect(limiter.take('ws:a', 10, 1_000 + n)).toBe(true)
    expect(limiter.take('ws:a', 10, 2_000)).toBe(false)
    expect(limiter.take('ws:b', 10, 2_000)).toBe(true)
    expect(limiter.take('ws:a', 11, 2_000)).toBe(true)
    expect(limiter.take('ws:a', 11, 61_100)).toBe(true)
  })
})

describe('the capability', () => {
  it('has complete, asked once', () => {
    expect(CAPABILITY_METHODS.ai).toEqual(['complete'])
    expect(UNASKED_METHODS.ai).toEqual([])
    expect(capabilityAccess({}, 'ai', 'complete')).toBe('ask')
    expect(capabilityAccess({ capabilityGrants: { ai: { allowed: true, at: '2026-11-24T10:00:00Z' } } }, 'ai', 'complete')).toBe('allowed')
    expect(resolveCapabilityCall(['ai'], 'ai', 'complete')).toEqual({ ok: true, value: { capability: 'ai', method: 'complete' } })
    expect(resolveCapabilityCall(['db'], 'ai', 'complete')).toMatchObject({ ok: false, error: { code: 'not_declared' } })
  })

  it('nexgile.ai.complete posts { prompt, system, maxTokens }, takes a string as the prompt, and resolves with the answer', async () => {
    const posted: Array<Record<string, unknown>> = []
    const listeners: Array<(event: { source: unknown; data: unknown }) => void> = []
    const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) }
    const fakeWindow: Record<string, unknown> = {
      parent,
      addEventListener: (_type: string, listener: (event: { source: unknown; data: unknown }) => void) => listeners.push(listener),
    }
    const body = capabilityShimScript(['ai']).replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')
    new Function('window', 'document', 'btoa', body)(fakeWindow, {}, (text: string) => Buffer.from(text, 'binary').toString('base64'))
    const ai = (fakeWindow.nexgile as { ai: { complete: (request: unknown) => Promise<unknown> } }).ai
    expect(Object.isFrozen(ai)).toBe(true)

    const asking = ai.complete({ prompt: 'Summarise', system: 'Be brief.', maxTokens: 100, extra: 'dropped' })
    expect(posted[0]).toEqual({ protocol: CAPABILITY_PROTOCOL, type: 'call', call: 1, name: 'ai', method: 'complete', args: [{ prompt: 'Summarise', system: 'Be brief.', maxTokens: 100 }] })
    listeners.forEach(listener => listener({ source: parent, data: { protocol: CAPABILITY_PROTOCOL, type: 'result', call: 1, ok: true, value: { text: 'Short.' } } }))
    expect(await asking).toEqual({ text: 'Short.' })

    const plain = ai.complete('Just a prompt')
    expect(posted[1]!.args).toEqual([{ prompt: 'Just a prompt' }])
    listeners.forEach(listener => listener({ source: parent, data: { protocol: CAPABILITY_PROTOCOL, type: 'result', call: 2, ok: false, error: { code: 'rate_limited', message: 'Later.' } } }))
    expect(((await plain.catch((error: unknown) => error)) as { code: string }).code).toBe('rate_limited')
    expect(((await ai.complete(null).catch((error: unknown) => error)) as { code: string }).code).toBe('bad_request')
  })

  it('is not there in an export: the kept page answers unavailable', async () => {
    const fakeWindow: Record<string, unknown> = { addEventListener: () => {} }
    const body = capabilityShimScript(['ai'], { collections: [], readOnly: 'read only' }).replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')
    new Function('window', 'document', 'btoa', body)(fakeWindow, {}, (text: string) => text)
    const ai = (fakeWindow.nexgile as { ai: { complete: (request: unknown) => Promise<unknown> } }).ai
    expect(((await ai.complete('Hi').catch((error: unknown) => error)) as { code: string }).code).toBe('unavailable')
  })
})
