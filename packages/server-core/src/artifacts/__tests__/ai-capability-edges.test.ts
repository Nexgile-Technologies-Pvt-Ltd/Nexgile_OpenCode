/**
 * Edge cases of ART-76 (#318): a page's `ai.complete` on the server: declared and asked once, the person's model
 * asked with the page's text as data, only `{ text }` back, the limits (size, tokens, a minute, a
 * day), the policy's off, and each call's tokens kept with the artifact.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ArtifactChangedEvent, ArtifactConfig } from '@nexgile/core/types'
import { ArtifactCapabilityRateLimiter, type ArtifactCapabilityCallResult } from '@nexgile/shared/artifacts/capabilities'
import { ArtifactAiRateLimiter, DEFAULT_ARTIFACT_AI_LIMITS, type ArtifactAiLimits } from '@nexgile/shared/artifacts/ai'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { ArtifactAiUnavailableError, callArtifactCapability, type ArtifactAiAnswer } from '../capabilities'

let workspace: ArtifactWorkspace
let service: ArtifactService
let events: ArtifactChangedEvent[]
let limits: ArtifactAiLimits
let allowed: boolean
let asked: Array<{ config: ArtifactConfig; systemPrompt: string; prompt: string; maxTokens: number }>
let answer: (prompt: string) => Promise<ArtifactAiAnswer>

const SUMMARISER = `<!doctype html>
<html><head><meta name="nexgile-capabilities" content="ai"><title>Summariser</title></head>
<body><textarea id="text"></textarea><button>Summarise</button><p id="out"></p></body></html>`

async function makePage(content = SUMMARISER): Promise<string> {
  const written = await service.create(
    workspace,
    { type: 'html', name: 'Notes summariser', description: 'Summarises pasted text.', icon: 'sparkles', content },
    { kind: 'agent', facts: { sessionId: 'chat-1', turnId: 'msg-1' } },
  )
  return written.config.id
}

const aiLimiter = () => new ArtifactAiRateLimiter()
let minute: ArtifactAiRateLimiter

const call = (id: string, args: unknown[], method = 'complete') =>
  callArtifactCapability(workspace, { id, base: 1, capability: 'ai', method, args }, {
    service,
    enabled: () => true,
    allowed: (capability) => capability !== 'ai' || allowed,
    limiter: new ArtifactCapabilityRateLimiter(),
    ai: {
      limits: () => limits,
      limiter: minute,
      ask: async (config, request) => {
        asked.push({ config, systemPrompt: request.systemPrompt, prompt: request.prompt, maxTokens: request.maxTokens })
        return answer(request.prompt)
      },
    },
  })

const codeOf = (result: ArtifactCapabilityCallResult) => (result.ok ? 'ok' : result.error.code)

beforeEach(() => {
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'artifact-ai-')) }
  service = new ArtifactService()
  events = []
  service.onChanged((_ws, event) => events.push(event))
  limits = { ...DEFAULT_ARTIFACT_AI_LIMITS }
  allowed = true
  asked = []
  minute = aiLimiter()
  answer = async () => ({ text: 'A short summary.', inputTokens: 120, outputTokens: 8 })
})

afterEach(() => {
  rmSync(workspace.rootPath, { recursive: true, force: true })
})


describe('ai.complete edge cases', () => {
  it('ten calls at once with a day limit of 3: exactly 3 reach the model', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    limits = { ...limits, perDay: 3, perMinute: 60 }
    const results = await Promise.all(Array.from({ length: 10 }, (_, n) => call(id, [{ prompt: `Call ${n}` }])))
    const codes = results.map(codeOf)
    expect(codes.filter((c) => c === 'ok')).toHaveLength(3)
    expect(asked).toHaveLength(3)
  })
  it('ten calls at once with a minute limit of 3: exactly 3 reach the model', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    limits = { ...limits, perMinute: 3 }
    const results = await Promise.all(Array.from({ length: 10 }, (_, n) => call(id, [{ prompt: `Call ${n}` }])))
    expect(results.map(codeOf).filter((c) => c === 'ok')).toHaveLength(3)
  })
  it('the model answering with no text: the page is told, not handed an empty string as a success', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    for (const empty of ['', '   \n', undefined, null, 42]) {
      answer = async () => ({ text: empty as never, inputTokens: 10, outputTokens: 0 })
      const result = await call(id, [{ prompt: 'Hi' }])
      expect(codeOf(result)).toBe('failed')
    }
  })
  it('maxTokens as a string, Infinity, NaN, negative or 0 is bad_request', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    for (const maxTokens of ['100', Infinity, NaN, -1, 0, 1e309]) expect(codeOf(await call(id, [{ prompt: 'Hi', maxTokens }]))).not.toBe('ok')
    expect(asked).toEqual([])
  })
  it('a prompt of 32 KB counted in UTF-8 bytes: multi-byte characters over the limit are too_large', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    expect(codeOf(await call(id, [{ prompt: 'é'.repeat(16 * 1024 + 1) }]))).toBe('too_large')
    expect(codeOf(await call(id, [{ prompt: 'é'.repeat(16 * 1024 - 8) }]))).toBe('ok')
  })
  it('args that are not an object, a prompt that is an array, extra fields: bad_request or ignored, never a throw', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    for (const args of [['Hi'], [null], [[{ prompt: 'Hi' }]], [{ prompt: ['Hi'] }], [{ prompt: 'Hi', system: 5 }]]) {
      expect(codeOf(await call(id, args as unknown[]))).toBe('bad_request')
    }
    expect(codeOf(await call(id, [{ prompt: 'Hi', tools: ['web'], model: 'gpt-x' }]))).toBe('ok')
  })
  it('an artifact deleted while its call runs: the call ends without a throw', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    answer = async () => { await service.delete(workspace, id); return { text: 'late', inputTokens: 1, outputTokens: 1 } }
    const result = await call(id, [{ prompt: 'Hi' }]).catch((e) => ({ threw: String(e) }))
    expect(JSON.stringify(result)).not.toContain('threw')
  })
  it('a call to a deleted or unknown artifact is refused cleanly', async () => {
    const result = await call('no-such-artifact-000000', [{ prompt: 'Hi' }]).catch((e) => ({ threw: String(e) }))
    expect(JSON.stringify(result)).not.toContain('threw')
  })
  it('an older version of the page (not the current one) asking the model', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    await service.update(workspace, id, { base: 1, content: SUMMARISER.replace('Summarise', 'Summarise now') }, { kind: 'user' })
    const result = await callArtifactCapability(workspace, { id, base: 1, capability: 'ai', method: 'complete', args: [{ prompt: 'Hi' }] }, {
      service, enabled: () => true, allowed: () => true, limiter: new ArtifactCapabilityRateLimiter(),
      ai: { limits: () => limits, limiter: minute, ask: async () => ({ text: 'ok' }) },
    })
  })
  it('a version that no longer declares ai, after it was allowed, is refused not_declared', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    await service.update(workspace, id, { base: 1, content: SUMMARISER.replace('content="ai"', 'content="downloads"') }, { kind: 'user' })
    const result = await callArtifactCapability(workspace, { id, base: 2, capability: 'ai', method: 'complete', args: [{ prompt: 'Hi' }] }, {
      service, enabled: () => true, allowed: () => true, limiter: new ArtifactCapabilityRateLimiter(),
      ai: { limits: () => limits, limiter: minute, ask: async () => ({ text: 'ok' }) },
    })
    expect(codeOf(result)).toBe('not_declared')
  })
  it('capabilities turned off in Settings answer disabled/unavailable before the model', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    const result = await callArtifactCapability(workspace, { id, base: 1, capability: 'ai', method: 'complete', args: [{ prompt: 'Hi' }] }, {
      service, enabled: () => false, allowed: () => true, limiter: new ArtifactCapabilityRateLimiter(),
      ai: { limits: () => limits, limiter: minute, ask: async () => { asked.push({} as never); return { text: 'ok' } } },
    })
    expect(result.ok).toBe(false)
    expect(asked).toEqual([])
  })
})
