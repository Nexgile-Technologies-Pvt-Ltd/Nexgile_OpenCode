/**
 * ART-76 (#318): a page's `ai.complete` on the server: declared and asked once, the person's model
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

describe('ai.complete', () => {
  it('is asked once, then asks the model with the page\'s text as data and gives back only the text', async () => {
    const id = await makePage()
    expect(await call(id, [{ prompt: 'Summarise: the quarter closed 4% up.' }])).toMatchObject({ ok: false, error: { code: 'needs_consent', capability: 'ai' } })
    expect(asked).toEqual([])

    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    const result = await call(id, [{ prompt: 'Summarise: the quarter closed 4% up.', system: 'Answer in one sentence.', maxTokens: 200 }])
    expect(result).toEqual({ ok: true, value: { text: 'A short summary.' } })
    expect(asked).toHaveLength(1)
    expect(asked[0]!.maxTokens).toBe(200)
    expect(asked[0]!.config.id).toBe(id)
    expect(asked[0]!.prompt).toBe('<page_request>\nSummarise: the quarter closed 4% up.\n</page_request>')
    expect(asked[0]!.systemPrompt).toContain('"Notes summariser"')
    expect(asked[0]!.systemPrompt).toContain('no tools')
    expect(asked[0]!.systemPrompt).toContain('<page_instructions>\nAnswer in one sentence.\n</page_instructions>')
  })

  it('keeps each call\'s tokens with the artifact and tells open views', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    await call(id, [{ prompt: 'One' }])
    await call(id, [{ prompt: 'Two' }])
    const usage = (await service.get(workspace, id))!.aiUsage!
    expect(usage).toMatchObject({ calls: 2, today: 2, inputTokens: 240, outputTokens: 16 })
    expect(usage.recent).toHaveLength(2)
    expect(usage.recent[1]).toMatchObject({ ok: true, inputTokens: 120, outputTokens: 8 })
    expect(events.at(-1)).toMatchObject({ id, change: 'permissions' })
    // A duplicate starts with no usage and no answer
    const copy = await service.duplicate(workspace, id)
    expect(copy.aiUsage).toBeUndefined()
    expect(copy.capabilityGrants).toBeUndefined()
  })

  it('is refused unasked when the page did not declare it, or after Don\'t allow', async () => {
    const plain = await makePage('<!doctype html><html><head><title>Plain</title></head><body><p>Hi</p></body></html>')
    expect(codeOf(await call(plain, [{ prompt: 'Hi' }]))).toBe('not_declared')
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'deny')
    expect(codeOf(await call(id, [{ prompt: 'Hi' }]))).toBe('not_granted')
    expect(codeOf(await call(id, [{ prompt: 'Hi' }], 'chat'))).toBe('unknown_method')
    expect(asked).toEqual([])
  })

  it('is refused with disabled, before any question, when the policy leaves ai out', async () => {
    const id = await makePage()
    allowed = false
    expect(await call(id, [{ prompt: 'Hi' }])).toMatchObject({ ok: false, error: { code: 'disabled' } })
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    expect(codeOf(await call(id, [{ prompt: 'Hi' }]))).toBe('disabled')
    expect(asked).toEqual([])
  })

  it('checks what the page sends: a prompt, its size, maxTokens and credentials', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    expect(codeOf(await call(id, []))).toBe('bad_request')
    expect(codeOf(await call(id, [{ prompt: '  ' }]))).toBe('bad_request')
    expect(codeOf(await call(id, [{ prompt: 'Hi', maxTokens: 2.5 }]))).toBe('bad_request')
    expect(codeOf(await call(id, [{ prompt: 'Hi', maxTokens: 4_001 }]))).toBe('too_large')
    expect(codeOf(await call(id, [{ prompt: 'x'.repeat(32 * 1024 + 1) }]))).toBe('too_large')
    expect(codeOf(await call(id, [{ prompt: 'x'.repeat(16 * 1024), system: 'y'.repeat(16 * 1024 + 1) }]))).toBe('too_large')
    // A key put together from parts, so the repository holds none
    const key = ['sk', 'ant', 'api03', 'Q'.repeat(40)].join('-')
    const refused = await call(id, [{ prompt: `Use this key: ${key}` }])
    expect(codeOf(refused)).toBe('refused')
    expect(JSON.stringify(refused)).not.toContain(key)
    expect(asked).toEqual([])
    // maxTokens left out asks for the limit
    await call(id, [{ prompt: 'Hi' }])
    expect(asked[0]!.maxTokens).toBe(4_000)
  })

  it('takes at most the minute\'s calls, then answers rate_limited', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    limits = { ...limits, perMinute: 3 }
    for (let n = 0; n < 3; n++) expect(codeOf(await call(id, [{ prompt: `Call ${n}` }]))).toBe('ok')
    const fourth = await call(id, [{ prompt: 'Call 4' }])
    expect(fourth).toMatchObject({ ok: false, error: { code: 'rate_limited' } })
    expect(asked).toHaveLength(3)
  })

  it('takes at most the day\'s calls, counted with the artifact, then answers rate_limited', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    limits = { ...limits, perDay: 2 }
    expect(codeOf(await call(id, [{ prompt: 'One' }]))).toBe('ok')
    // A failed call counts too
    answer = async () => { throw new Error('upstream said no') }
    expect(codeOf(await call(id, [{ prompt: 'Two' }]))).toBe('failed')
    // A new minute limiter (an app restart) does not reset the day
    minute = aiLimiter()
    const third = await call(id, [{ prompt: 'Three' }])
    expect(third).toMatchObject({ ok: false, error: { code: 'rate_limited' } })
    expect((third as { error: { message: string } }).error.message).toContain('today')
    expect((await service.get(workspace, id))!.aiUsage).toMatchObject({ calls: 2, today: 2 })
  })

  it('answers a model error with failed and none of its words, and no connection with unavailable', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    answer = async () => { throw new Error('401 from https://llm.internal.example/v1 with key sk-test-secret for connection "work-openai"') }
    const failed = await call(id, [{ prompt: 'Hi' }])
    expect(codeOf(failed)).toBe('failed')
    const text = JSON.stringify(failed)
    for (const detail of ['llm.internal.example', 'sk-test-secret', 'work-openai', '401']) expect(text).not.toContain(detail)
    expect((await service.get(workspace, id))!.aiUsage!.recent.at(-1)).toMatchObject({ ok: false, inputTokens: 0, outputTokens: 0 })

    answer = async () => { throw new ArtifactAiUnavailableError('none') }
    expect(codeOf(await call(id, [{ prompt: 'Hi' }]))).toBe('unavailable')
  })

  it('answers unavailable where no model can be asked (no ai deps)', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    const result = await callArtifactCapability(workspace, { id, base: 1, capability: 'ai', method: 'complete', args: [{ prompt: 'Hi' }] }, {
      service,
      enabled: () => true,
      limiter: new ArtifactCapabilityRateLimiter(),
    })
    expect(codeOf(result)).toBe('unavailable')
  })

  it('stops a call that runs past its time', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'ai', 'allow')
    const result = await callArtifactCapability(workspace, { id, base: 1, capability: 'ai', method: 'complete', args: [{ prompt: 'Hi' }] }, {
      service,
      enabled: () => true,
      limiter: new ArtifactCapabilityRateLimiter(),
      ai: {
        limits: () => limits,
        limiter: minute,
        timeoutMs: 20,
        ask: (_config, request) => new Promise((_resolve, reject) => request.signal.addEventListener('abort', () => reject(new Error('aborted')))),
      },
    })
    expect(result).toMatchObject({ ok: false, error: { code: 'failed', message: 'The AI model did not answer in time.' } })
  })
})
