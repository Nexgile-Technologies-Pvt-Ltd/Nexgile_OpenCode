import { describe, expect, it } from 'bun:test'
import type { LlmConnection } from '@nexgile/shared/config'
import type { BudgetEndNotice } from '@nexgile/shared/budgets'
import type { VoiceCall, VoiceMeter, VoiceUse } from './voice-cost'
import { SpeechlessAddresses, audioFileName, listVoiceEngines, speechRouteFor, transcribeVoice, withBudgetEnds } from './voice-transcription'

const compat = (over: Partial<LlmConnection> = {}): LlmConnection => ({
  slug: 'gateway',
  name: 'Gateway',
  providerType: 'pi_compat',
  authType: 'api_key_with_endpoint',
  baseUrl: 'https://gw.example/v1/',
  customEndpoint: { api: 'openai-completions', headers: { 'x-team': 'a' } },
  ...over,
} as LlmConnection)

const pi = (provider: string, over: Partial<LlmConnection> = {}): LlmConnection => ({
  slug: provider, name: provider, providerType: 'pi', piAuthProvider: provider, authType: 'api_key', ...over,
} as LlmConnection)

const openai = pi('openai', { name: 'OpenAI' })
const deepseek = pi('deepseek', { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com' })
const claude: LlmConnection = { slug: 'claude', name: 'Claude', providerType: 'anthropic', authType: 'api_key' } as LlmConnection
const chatgpt = pi('openai', { slug: 'chatgpt', name: 'ChatGPT', authType: 'oauth' })
const anthropicCompat = compat({ slug: 'ac', customEndpoint: { api: 'anthropic-messages' } })

describe('speech routes', () => {
  it('reaches each provider with a speech service on the same key', () => {
    expect(speechRouteFor(openai)).toMatchObject({ protocol: 'openai-transcriptions', url: 'https://api.openai.com/v1/audio/transcriptions', model: 'gpt-transcribe', format: 'webm' })
    expect(speechRouteFor(compat())).toMatchObject({ url: 'https://gw.example/v1/audio/transcriptions', model: 'whisper-1', headers: { 'x-team': 'a' } })
    expect(speechRouteFor(deepseek)).toMatchObject({ protocol: 'deepseek-asr', url: 'https://api.deepseek.com/v1/tools/asr', format: 'wav', maxSeconds: 120, language: false })
    expect(speechRouteFor(pi('openrouter'))).toMatchObject({ url: 'https://openrouter.ai/api/v1/audio/transcriptions', model: 'openai/whisper-large-v3', format: 'wav' })
    expect(speechRouteFor(pi('mistral'))).toMatchObject({ url: 'https://api.mistral.ai/v1/audio/transcriptions', model: 'voxtral-mini-transcribe-3', format: 'wav' })
    expect(speechRouteFor(pi('xai'))).toMatchObject({ protocol: 'xai-stt', url: 'https://api.x.ai/v1/stt', format: 'webm' })
    expect(speechRouteFor(pi('minimax-cn'))).toMatchObject({ protocol: 'minimax-stt', url: 'https://api.minimaxi.com/v1/speech_to_text', model: 'asr-1.0', format: 'wav' })
    // A z.ai coding-plan base URL shares the host of the speech endpoint
    expect(speechRouteFor(pi('zai', { baseUrl: 'https://api.z.ai/api/coding/paas/v4' })))
      .toMatchObject({ url: 'https://api.z.ai/api/paas/v4/audio/transcriptions', model: 'glm-asr-2512', maxSeconds: 30, language: false })
  })

  it('lets a Gemini model of the connection listen, preferring Flash', () => {
    const google = pi('google', { models: ['pi/gemini-3-pro', 'pi/gemini-3-flash-lite', 'pi/gemini-3-flash'], defaultModel: 'pi/gemini-3-pro' })
    expect(speechRouteFor(google)).toMatchObject({
      protocol: 'gemini', model: 'gemini-3-flash',
      url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash:generateContent',
      // Gemini cannot hear the recorder's WebM
      format: 'wav',
    })
    // Gemini 4 has no Flash: Helium and Hydrogen are its fast models
    expect(speechRouteFor(pi('google', { models: ['pi/gemini-4-neon', 'pi/gemini-3.5-flash-lite', 'pi/gemini-helium'], defaultModel: 'pi/gemini-4-neon' }))?.model).toBe('gemini-helium')
    expect(speechRouteFor(pi('google', { models: ['pi/gemma-3-27b'] }))).toBeNull()
  })

  it('uses the address the connection names, so a proxy or test server is used too', () => {
    expect(speechRouteFor(pi('deepseek', { baseUrl: 'http://127.0.0.1:4100/v1' }))?.url).toBe('http://127.0.0.1:4100/v1/tools/asr')
    expect(speechRouteFor(pi('xai', { baseUrl: 'http://127.0.0.1:4100/v1/' }))?.url).toBe('http://127.0.0.1:4100/v1/stt')
  })

  it('offers nothing for providers and sign-ins without a speech service', () => {
    for (const none of [claude, chatgpt, anthropicCompat, pi('cerebras'), pi('moonshotai'), pi('kimi-coding'), pi('anthropic'), pi('openai-codex', { authType: 'oauth' })]) {
      expect(speechRouteFor(none)).toBeNull()
    }
  })

  it('lists engines with their format and limit, the default connection first', () => {
    expect(listVoiceEngines([claude, compat(), openai, chatgpt, deepseek], 'deepseek')).toEqual([
      { connectionSlug: 'deepseek', connectionName: 'DeepSeek', model: 'DeepSeek ASR', format: 'wav', maxSeconds: 120 },
      { connectionSlug: 'gateway', connectionName: 'Gateway', model: 'whisper-1', format: 'webm' },
      { connectionSlug: 'openai', connectionName: 'OpenAI', model: 'gpt-transcribe', format: 'webm' },
    ])
  })

  it('names the upload after its format', () => {
    expect(audioFileName('audio/webm;codecs=opus')).toBe('speech.webm')
    expect(audioFileName('audio/mp4')).toBe('speech.m4a')
    expect(audioFileName('audio/ogg;codecs=opus')).toBe('speech.ogg')
    expect(audioFileName('audio/wav')).toBe('speech.wav')
  })
})

type Seen = { url: string; init: RequestInit }
function capture(reply: string | object, status = 200) {
  const seen: Seen[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, init })
    return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), { status })
  }) as unknown as typeof globalThis.fetch
  return { seen, fetch }
}

describe('transcribeVoice', () => {
  const audioBase64 = Buffer.from('fake-opus-bytes').toString('base64')
  const wavBase64 = Buffer.from('RIFF....WAVEfmt ').toString('base64')

  it('posts the recording, model and language with the key, and returns the text', async () => {
    const { seen, fetch } = capture({ text: ' hello world ' })
    const result = await transcribeVoice({ audioBase64, mimeType: 'audio/webm;codecs=opus', language: 'en' }, {
      connections: [compat()], defaultSlug: 'gateway', getApiKey: async () => 'sk-secret', fetch,
    })
    expect(result).toEqual({ ok: true, text: 'hello world', engine: { connectionSlug: 'gateway', connectionName: 'Gateway', model: 'whisper-1', format: 'webm' } })
    expect(seen[0]?.url).toBe('https://gw.example/v1/audio/transcriptions')
    const headers = seen[0]?.init.headers as Record<string, string>
    expect(headers.authorization).toBe('Bearer sk-secret')
    expect(headers['x-team']).toBe('a')
    const form = seen[0]?.init.body as FormData
    expect(form.get('model')).toBe('whisper-1')
    expect(form.get('language')).toBe('en')
    expect(form.get('response_format')).toBe('json')
    const file = form.get('file') as File
    expect(file.name).toBe('speech.webm')
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('fake-opus-bytes')
  })

  it('gives gpt-transcribe the language in its own field', async () => {
    const { seen, fetch } = capture({ text: 'hello' })
    await transcribeVoice({ audioBase64, mimeType: 'audio/webm', language: 'en' }, { connections: [openai], defaultSlug: 'openai', getApiKey: async () => 'k', fetch })
    const form = seen[0]?.init.body as FormData
    expect(form.get('model')).toBe('gpt-transcribe')
    expect(form.getAll('languages[]')).toEqual(['en'])
    expect(form.has('language')).toBe(false)
  })

  it('leaves the language out on auto-detect', async () => {
    const { seen, fetch } = capture('{"text":"x"}')
    await transcribeVoice({ audioBase64, mimeType: 'audio/webm', language: 'auto' }, { connections: [compat()], defaultSlug: null, getApiKey: async () => 'k', fetch })
    expect((seen[0]?.init.body as FormData).has('language')).toBe(false)
  })

  it('sends DeepSeek only the WAV file, as its ASR endpoint takes', async () => {
    const { seen, fetch } = capture({ request_id: 'r1', text: '今天天气怎么样', duration_ms: 3200 })
    const result = await transcribeVoice({ audioBase64: wavBase64, mimeType: 'audio/wav', language: 'en' }, {
      connections: [deepseek], defaultSlug: 'deepseek', getApiKey: async () => 'sk-ds', fetch,
    })
    expect(result).toMatchObject({ ok: true, text: '今天天气怎么样' })
    expect(seen[0]?.url).toBe('https://api.deepseek.com/v1/tools/asr')
    expect((seen[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer sk-ds')
    const form = seen[0]?.init.body as FormData
    expect([...form.keys()]).toEqual(['file'])
    const file = form.get('file') as File
    expect(file.name).toBe('speech.wav')
    expect(file.type).toBe('audio/wav')
  })

  it('puts xAI’s fields before the file, and z.ai’s request has no language', async () => {
    const x = capture({ text: 'hi' })
    await transcribeVoice({ audioBase64, mimeType: 'audio/webm', language: 'de' }, { connections: [pi('xai')], defaultSlug: null, getApiKey: async () => 'k', fetch: x.fetch })
    expect([...(x.seen[0]?.init.body as FormData).keys()]).toEqual(['language', 'file'])

    const z = capture({ id: '1', text: 'ni hao' })
    const result = await transcribeVoice({ audioBase64: wavBase64, mimeType: 'audio/wav', language: 'zh' }, { connections: [pi('zai')], defaultSlug: null, getApiKey: async () => 'k', fetch: z.fetch })
    expect(result).toMatchObject({ ok: true, text: 'ni hao' })
    expect([...(z.seen[0]?.init.body as FormData).keys()]).toEqual(['file', 'model'])
  })

  it('asks MiniMax for asr-1.0', async () => {
    const { seen, fetch } = capture({ text: 'merchant', duration: 2, trace_id: 't' })
    expect(await transcribeVoice({ audioBase64: wavBase64, mimeType: 'audio/wav' }, { connections: [pi('minimax')], defaultSlug: null, getApiKey: async () => 'k', fetch }))
      .toMatchObject({ ok: true, text: 'merchant' })
    const form = seen[0]?.init.body as FormData
    expect(form.get('model')).toBe('asr-1.0')
    expect(seen[0]?.url).toBe('https://api.minimax.io/v1/speech_to_text')
  })

  it('has a Gemini model listen to the audio and return only the words', async () => {
    const { seen, fetch } = capture({ candidates: [{ content: { parts: [{ text: 'open the ' }, { text: 'settings' }] } }] })
    const google = pi('google', { models: ['pi/gemini-3-flash'] })
    const result = await transcribeVoice({ audioBase64, mimeType: 'audio/wav', language: 'en' }, { connections: [google], defaultSlug: null, getApiKey: async () => 'AIza-key', fetch })
    expect(result).toMatchObject({ ok: true, text: 'open the settings' })
    const headers = seen[0]?.init.headers as Record<string, string>
    expect(headers['x-goog-api-key']).toBe('AIza-key')
    expect(headers.authorization).toBeUndefined()
    const body = JSON.parse(String(seen[0]?.init.body))
    expect(body.contents[0].parts[0].text).toContain('Do not translate, paraphrase, answer questions')
    expect(body.contents[0].parts[0].text).toContain('"en"')
    expect(body.contents[0].parts[1].inlineData).toEqual({ mimeType: 'audio/wav', data: audioBase64 })
  })

  it('says why it failed, without the key', async () => {
    const run = (status: number, body: string) => transcribeVoice({ audioBase64, mimeType: 'audio/webm' }, {
      connections: [compat()], defaultSlug: null, getApiKey: async () => 'sk-secret',
      fetch: (async () => new Response(body, { status })) as unknown as typeof fetch,
    })
    const missing = await run(404, 'nope')
    expect(missing).toMatchObject({ ok: false, code: 'endpoint_missing' })
    const refused = await run(401, '{"error":{"message":"bad key sk-secret"}}')
    expect(refused).toMatchObject({ ok: false, code: 'not_authenticated' })
    expect(JSON.stringify(refused)).not.toContain('sk-secret')
    expect(await run(500, 'boom')).toMatchObject({ ok: false, code: 'request_failed' })
  })

  it('no longer offers a connection whose endpoint turned out to have no speech service, for an hour', async () => {
    let now = 1_000_000
    const speechless = new SpeechlessAddresses(() => now)
    const connections = [compat(), openai]
    const names = () => listVoiceEngines(connections, 'gateway', speechless).map(engine => engine.connectionSlug)
    expect(names()).toEqual(['gateway', 'openai'])

    const deps = { connections, defaultSlug: 'gateway', getApiKey: async () => 'sk', speechless }
    const answer = (status: number) => ({ ...deps, fetch: (async () => new Response('{"text":"hello"}', { status })) as unknown as typeof fetch })
    expect(await transcribeVoice({ audioBase64, mimeType: 'audio/webm' }, answer(500))).toMatchObject({ code: 'request_failed' })
    expect(names()).toEqual(['gateway', 'openai'])
    expect(await transcribeVoice({ audioBase64, mimeType: 'audio/webm' }, answer(404))).toMatchObject({ code: 'endpoint_missing' })
    expect(names()).toEqual(['openai'])
    expect(await transcribeVoice({ audioBase64, mimeType: 'audio/webm' }, answer(200))).toMatchObject({ ok: true, engine: { connectionSlug: 'openai' } })

    now += 60 * 60 * 1000
    expect(names()).toEqual(['gateway', 'openai'])
  })

  it('refuses without an engine or audio', async () => {
    const deps = { connections: [claude], defaultSlug: null, getApiKey: async () => null }
    expect(await transcribeVoice({ audioBase64, mimeType: 'audio/webm' }, deps)).toMatchObject({ ok: false, code: 'no_engine' })
    expect(await transcribeVoice({ audioBase64: '', mimeType: 'audio/webm' }, { ...deps, connections: [compat()] })).toMatchObject({ ok: false, code: 'no_audio' })
  })
})

/** CTL-1: a dictation asks the budgets before it leaves, and says what it used. */
describe('the budgets of a dictation', () => {
  const wav = Buffer.alloc(16_000)
  const audioBase64 = wav.toString('base64')
  const END: BudgetEndNotice = { scope: 'person', period: 'day', work: 'all', amountUsd: 25, resetsAt: '2999-12-31T00:00:00.000Z', timeZone: 'UTC', person: 'mia' }
  const meterWith = (answer: 'go' | 'ended' | 'unreachable') => {
    const calls: VoiceCall[] = []
    const used: Array<VoiceUse | null> = []
    const meter: VoiceMeter = {
      endFor: async ({ connection }) => (answer === 'ended' && connection.slug !== 'gateway' ? END : null),
      begin: async (call) => {
        calls.push(call)
        return answer === 'go' ? { state: 'go', done: (one) => used.push(one) } : answer === 'ended' ? { state: 'ended', end: END } : { state: 'unreachable' }
      },
    }
    return { meter, calls, used }
  }
  const speak = (meter: VoiceMeter, fetch: typeof globalThis.fetch, more = {}) => transcribeVoice({ audioBase64, mimeType: 'audio/wav' }, { connections: [deepseek], defaultSlug: null, getApiKey: async () => 'k', fetch, person: 'mia', meter, ...more })

  it('are asked with who speaks, the model and the length, and hear what the answer says', async () => {
    const { meter, calls, used } = meterWith('go')
    const { fetch } = capture({ text: 'hello', duration_ms: 3_200 })
    expect(await speak(meter, fetch)).toMatchObject({ ok: true, text: 'hello' })
    expect(calls).toEqual([{ person: 'mia', connection: deepseek, model: 'DeepSeek ASR', seconds: 8 }])
    expect(used).toEqual([{ seconds: 3.2 }])
  })

  it('at their end keep the recording here, and the person reads whose budget it is', async () => {
    const { meter, used } = meterWith('ended')
    const { seen, fetch } = capture({ text: 'hello' })
    expect(await speak(meter, fetch)).toMatchObject({ ok: false, code: 'budget', message: expect.stringMatching(/^Your 25 US dollars for today are used\. It goes on again on .*2999|^Your 25 US dollars for today are used\. It goes on again on /), budgetEnd: END })
    expect((await speak(meter, fetch, { person: 'adam' }) as { message: string }).message).toStartWith("Today's budget of the person whom this work is for is used.")
    expect([seen.length, used]).toEqual([0, []])
  })

  it('that nobody can ask for keep the recording here too', async () => {
    const { seen, fetch } = capture({ text: 'hello' })
    expect(await speak(meterWith('unreachable').meter, fetch)).toMatchObject({ ok: false, code: 'network' })
    expect(seen).toEqual([])
  })

  it('count nothing for a recording that was refused, and the whole of one whose answer never came', async () => {
    const { meter, used } = meterWith('go')
    await speak(meter, (async () => new Response('no', { status: 500 })) as unknown as typeof fetch)
    await speak(meter, (async () => { throw new Error('ECONNREFUSED') }) as unknown as typeof fetch)
    await speak(meter, ((_: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))) as unknown as typeof fetch, { timeoutMs: 5 })
    await speak(meter, (async () => new Response(new ReadableStream({ start: (stream) => stream.error(new Error('broken off')) }))) as unknown as typeof fetch)
    expect(used).toEqual([null, null, { seconds: 8 }, { seconds: 8 }])
  })

  it('are looked at before anybody speaks: what costs nothing stays', async () => {
    const connections = [compat(), openai]
    const engines = listVoiceEngines(connections, null)
    expect((await withBudgetEnds(engines, connections, 'mia', meterWith('ended').meter)).map(({ connectionSlug, budgetEnd }) => [connectionSlug, budgetEnd])).toEqual([['gateway', undefined], ['openai', END]])
    expect(await withBudgetEnds(engines, connections, 'mia', null)).toEqual(engines)
  })
})
