import { describe, expect, it } from 'bun:test'
import type { LlmConnection } from '@nexgile/shared/config'
import { audioFileName, listVoiceEngines, transcribeVoice, voiceEndpointFor } from './voice-transcription'

const compat = (over: Partial<LlmConnection> = {}): LlmConnection => ({
  slug: 'gateway',
  name: 'Gateway',
  providerType: 'pi_compat',
  authType: 'api_key_with_endpoint',
  baseUrl: 'https://gw.example/v1/',
  customEndpoint: { api: 'openai-completions', headers: { 'x-team': 'a' } },
  ...over,
} as LlmConnection)

const openai: LlmConnection = { slug: 'openai', name: 'OpenAI', providerType: 'pi', piAuthProvider: 'openai', authType: 'api_key' } as LlmConnection
const claude: LlmConnection = { slug: 'claude', name: 'Claude', providerType: 'anthropic', authType: 'api_key' } as LlmConnection
const chatgpt: LlmConnection = { slug: 'chatgpt', name: 'ChatGPT', providerType: 'pi', piAuthProvider: 'openai', authType: 'oauth' } as LlmConnection
const anthropicCompat = compat({ slug: 'ac', customEndpoint: { api: 'anthropic-messages' } })

describe('voice engines', () => {
  it('offers OpenAI-protocol connections with a key, the default first, and nothing else', () => {
    expect(voiceEndpointFor(openai)).toEqual({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe' })
    expect(voiceEndpointFor(compat())?.model).toBe('whisper-1')
    for (const none of [claude, chatgpt, anthropicCompat]) expect(voiceEndpointFor(none)).toBeNull()
    expect(listVoiceEngines([claude, compat(), openai, chatgpt], 'openai').map(e => e.connectionSlug)).toEqual(['openai', 'gateway'])
  })

  it('names the upload after its format', () => {
    expect(audioFileName('audio/webm;codecs=opus')).toBe('speech.webm')
    expect(audioFileName('audio/mp4')).toBe('speech.m4a')
    expect(audioFileName('audio/ogg;codecs=opus')).toBe('speech.ogg')
  })
})

describe('transcribeVoice', () => {
  const audioBase64 = Buffer.from('fake-opus-bytes').toString('base64')

  it('posts the recording, model and language with the key, and returns the text', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const result = await transcribeVoice({ audioBase64, mimeType: 'audio/webm;codecs=opus', language: 'en' }, {
      connections: [compat()],
      defaultSlug: 'gateway',
      getApiKey: async () => 'sk-secret',
      fetch: (async (url: string, init: RequestInit) => {
        seen = { url, init }
        return new Response(JSON.stringify({ text: ' hello world ' }), { status: 200 })
      }) as unknown as typeof fetch,
    })
    expect(result).toEqual({ ok: true, text: 'hello world', engine: { connectionSlug: 'gateway', connectionName: 'Gateway', model: 'whisper-1' } })
    expect(seen?.url).toBe('https://gw.example/v1/audio/transcriptions')
    expect((seen?.init.headers as Record<string, string>).authorization).toBe('Bearer sk-secret')
    expect((seen?.init.headers as Record<string, string>)['x-team']).toBe('a')
    const form = seen?.init.body as FormData
    expect(form.get('model')).toBe('whisper-1')
    expect(form.get('language')).toBe('en')
    const file = form.get('file') as File
    expect(file.name).toBe('speech.webm')
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('fake-opus-bytes')
  })

  it('leaves the language out on auto-detect', async () => {
    let form: FormData | undefined
    await transcribeVoice({ audioBase64, mimeType: 'audio/webm', language: 'auto' }, {
      connections: [compat()], defaultSlug: null, getApiKey: async () => 'k',
      fetch: (async (_url: string, init: RequestInit) => { form = init.body as FormData; return new Response('{"text":"x"}') }) as unknown as typeof fetch,
    })
    expect(form?.has('language')).toBe(false)
  })

  it('says why it failed, without the key', async () => {
    const run = (status: number, body: string) => transcribeVoice({ audioBase64, mimeType: 'audio/webm' }, {
      connections: [compat()], defaultSlug: null, getApiKey: async () => 'sk-secret',
      fetch: (async () => new Response(body, { status })) as unknown as typeof fetch,
    })
    expect(await run(404, 'nope')).toMatchObject({ ok: false, code: 'endpoint_missing' })
    const refused = await run(401, '{"error":{"message":"bad key sk-secret"}}')
    expect(refused).toMatchObject({ ok: false, code: 'not_authenticated' })
    expect(JSON.stringify(refused)).not.toContain('sk-secret')
    expect(await run(500, 'boom')).toMatchObject({ ok: false, code: 'request_failed' })
  })

  it('refuses without an engine or audio', async () => {
    const deps = { connections: [claude], defaultSlug: null, getApiKey: async () => null }
    expect(await transcribeVoice({ audioBase64, mimeType: 'audio/webm' }, deps)).toMatchObject({ ok: false, code: 'no_engine' })
    expect(await transcribeVoice({ audioBase64: '', mimeType: 'audio/webm' }, { ...deps, connections: [compat()] })).toMatchObject({ ok: false, code: 'no_audio' })
  })
})
