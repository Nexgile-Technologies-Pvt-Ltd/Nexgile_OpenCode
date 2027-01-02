/**
 * The voices of a talk (EVR-4, docs/cloud/talk-with-the-agent.md): a sentence to a speech service, and its sound back while it is made. Read on 2026-12-31:
 *
 * - Mistral: https://docs.mistral.ai/studio/audio/text-to-speech/stream-speech (SSE, `pcm` as 32-bit numbers with 24,000 values a second)
 * - xAI: https://docs.x.ai/developers/model-capabilities/audio/text-to-speech (raw 16-bit values, as they are made)
 * - MiniMax: https://platform.minimax.io/docs/api-reference/speech-t2a-http (SSE, the sound in hexadecimal digits)
 * - Google: https://ai.google.dev/gemini-api/docs/speech-generation (SSE of the Interactions API, 16-bit values)
 * - Groq: https://console.groq.com/docs/text-to-speech/orpheus (WAV, English and Arabic, at most 200 characters)
 * - OpenAI: https://developers.openai.com/api/docs/guides/realtime-conversations (WebSocket: its models for `/audio/speech` end on 2027-01-06)
 *
 * What comes out is always the same: 16-bit values, one channel, `TALK_SPEECH_RATE` a second. A key goes to the provider's own address and to no other.
 */
import { TALK_SPEECH_RATE } from '@nexgile/platform-client'
import type { SpeechRow } from '../../modules/dictation/place.ts'
import { fetchOut } from '../../modules/installation/gate.ts'
import { throughProxy } from '../../modules/installation/way-out.ts'

type Protocol = 'mistral' | 'xai' | 'minimax' | 'google' | 'groq' | 'openai'

export interface VoiceRoute {
  protocol: Protocol
  base: string
  model: string
  /** US dollars for a million characters, and for a second of sound. */
  perMillion: number
  perSecond: number
  /** The voice for a language, ISO 639-1; null: it has none for it. */
  voiceOf(language: string): string | null
}

const everywhere = (voice: string) => (): string => voice
const oneOf = (voices: Readonly<Record<string, string>>, others: string | null) => (language: string): string | null => (Object.hasOwn(voices, language) ? voices[language]! : others)

/** The preset voices that have the accent of the language. */
const MISTRAL_VOICES: Readonly<Record<string, string>> = {
  en: 'voice_478', de: 'voice_481', fr: 'voice_592', es: 'voice_483', it: 'voice_482', pt: 'voice_480', ar: 'voice_479', ca: 'voice_3143', hi: 'voice_3139', hu: 'voice_3146', ja: 'voice_3133', ko: 'voice_3136', nl: 'voice_3145',
  no: 'voice_3134', pl: 'voice_3154', ro: 'voice_3155', ru: 'voice_3132', tr: 'voice_3138', uk: 'voice_3140', vi: 'voice_3144', zh: 'voice_3142',
}
const MINIMAX_VOICES: Readonly<Record<string, readonly [voice: string, boost: string]>> = {
  en: ['English_expressive_narrator', 'English'], de: ['German_FriendlyMan', 'German'], fr: ['French_Male_Speech_New', 'French'], es: ['Spanish_SereneWoman', 'Spanish'], it: ['Italian_BraveHeroine', 'Italian'],
  pt: ['Portuguese_SentimentalLady', 'Portuguese'], ja: ['Japanese_IntellectualSenior', 'Japanese'], ko: ['Korean_SweetGirl', 'Korean'], zh: ['Chinese (Mandarin)_News_Anchor', 'Chinese'], hi: ['hindi_female_1_v2', 'Hindi'],
  nl: ['Dutch_kindhearted_girl', 'Dutch'], pl: ['Polish_male_1_sample4', 'Polish'], ru: ['Russian_HandsomeChildhoodFriend', 'Russian'], tr: ['Turkish_CalmWoman', 'Turkish'], ar: ['Arabic_CalmWoman', 'Arabic'],
}
const XAI_LANGUAGES: Readonly<Record<string, string>> = { es: 'es-ES', pt: 'pt-BR', ar: 'ar-EG', ...Object.fromEntries(['en', 'bn', 'zh', 'fr', 'de', 'hi', 'id', 'it', 'ja', 'ko', 'ru', 'tr', 'vi'].map((code) => [code, code])) }

/** Prices of 2026-12-31. Speech of Gemini and OpenAI is counted in tokens: 25 and 20 for a second of sound. */
const ROUTES: Readonly<Record<Protocol, Omit<VoiceRoute, 'base' | 'protocol'>>> = {
  mistral: { model: 'voxtral-mini-tts-3-0', perMillion: 13, perSecond: 0, voiceOf: oneOf(MISTRAL_VOICES, null) },
  xai: { model: 'grok-tts', perMillion: 15, perSecond: 0, voiceOf: everywhere('eve') },
  minimax: { model: 'speech-2.8-turbo', perMillion: 60, perSecond: 0, voiceOf: (language) => (Object.hasOwn(MINIMAX_VOICES, language) ? MINIMAX_VOICES[language]![0] : null) },
  google: { model: 'gemini-3.8-flash-tts', perMillion: 0.25, perSecond: (18 * 25) / 1e6, voiceOf: everywhere('Kore') },
  groq: { model: 'canopylabs/orpheus-v1-english', perMillion: 22, perSecond: 0, voiceOf: oneOf({ en: 'hannah' }, null) },
  openai: { model: 'gpt-realtime-2.1-mini', perMillion: 0.25, perSecond: (20 * 20) / 1e6, voiceOf: everywhere('marin') },
}
const PLACES: Readonly<Record<string, readonly [Protocol, base: string]>> = {
  mistral: ['mistral', 'https://api.mistral.ai/v1'],
  xai: ['xai', 'https://api.x.ai/v1'],
  minimax: ['minimax', 'https://api.minimax.io/v1'],
  'minimax-global': ['minimax', 'https://api.minimax.io/v1'],
  'minimax-cn': ['minimax', 'https://api.minimaxi.com/v1'],
  google: ['google', 'https://generativelanguage.googleapis.com/v1beta'],
  groq: ['groq', 'https://api.groq.com/openai/v1'],
  openai: ['openai', 'https://api.openai.com/v1'],
  'openai-eu': ['openai', 'https://eu.api.openai.com/v1'],
  'openai-us': ['openai', 'https://us.api.openai.com/v1'],
}

/**
 * The voice of a connection of the organisation; null: it has none that this program may ask. As with the chat of Cowork, that is only one that is shared with
 * every workspace and whose provider is reached at its own address. `fake`: the made-up services of the local stack and of tests take the provider's place.
 */
export function voiceRouteOf(row: Pick<SpeechRow, 'preset_id' | 'provider_type' | 'base_url' | 'workspace_scope'>, fake: string | null = null): VoiceRoute | null {
  if (row.workspace_scope !== 'all' || row.base_url !== null || row.provider_type !== 'pi') return null
  const place = Object.hasOwn(PLACES, row.preset_id) ? PLACES[row.preset_id] : undefined
  if (!place) return null
  const [protocol, base] = place
  return { ...ROUTES[protocol], protocol, base: fake === null ? base : `${new URL(fake).origin}/voices/${protocol}` }
}

/** US dollars for so much text and so much sound. */
export const voiceCostUsd = ({ perMillion, perSecond }: VoiceRoute, chars: number, seconds: number): number => (chars * perMillion) / 1e6 + seconds * perSecond
/** What a sentence can take at most: nobody speaks more slowly. */
export const mostSeconds = (chars: number): number => 2 + chars / 6

/** The service did not speak. Its own words stay here: they may repeat the key. */
export class VoiceProblem extends Error {
  constructor(readonly status: number | null, why: string) {
    super(`The voice did not come: ${why}`)
  }
}

export interface SpeakOptions {
  apiKey: string
  signal: AbortSignal
  fetch?: typeof fetch
}

/** What a service may take for more than words: tags for how to speak, of three of them, and what is left of a page. */
const plain = (text: string): string => text.replace(/[[\]<>{}\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim()

/** The sound of a sentence, piece by piece. It throws a `VoiceProblem`, before the first piece or in the middle. */
export async function* speakAt(route: VoiceRoute, { text, language }: { text: string; language: string }, options: SpeakOptions): AsyncGenerator<Uint8Array> {
  const voice = route.voiceOf(language)
  if (voice === null) throw new VoiceProblem(null, 'it has no voice for this language')
  const words = plain(text)
  if (!words) return
  const call = { route, text: words, language, voice, options }
  let sent = 0
  for await (const piece of SPEAK[route.protocol](call)) {
    if (piece.length === 0) continue
    sent += piece.length
    yield piece
  }
  if (sent === 0 && !options.signal.aborted) throw new VoiceProblem(200, 'it sent no sound')
}

interface Call {
  route: VoiceRoute
  text: string
  language: string
  voice: string
  options: SpeakOptions
}

async function post({ route, options }: Call, path: string, body: object, headers: Record<string, string> = { Authorization: `Bearer ${options.apiKey}` }): Promise<ReadableStream<Uint8Array>> {
  let answer: Response
  try {
    // No redirect: the key would go with it
    answer = await (options.fetch ?? fetchOut('model'))(`${route.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), redirect: 'error', signal: options.signal })
  } catch {
    throw new VoiceProblem(null, 'it was not reached')
  }
  if (answer.ok && answer.body) return answer.body
  await answer.body?.cancel().catch(() => undefined)
  throw new VoiceProblem(answer.status, `it answered ${answer.status}`)
}

const LINE_MOST = 8 * 1024 * 1024

/** The `data:` of each event. */
async function* eventsOf(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const chunk of body) {
    rest += decoder.decode(chunk, { stream: true })
    if (rest.length > LINE_MOST) throw new VoiceProblem(200, 'it sent an event without an end')
    const lines = rest.split('\n')
    rest = lines.pop()!
    for (const line of lines) {
      const event = eventIn(line)
      if (event) yield event
    }
  }
  const last = eventIn(rest)
  if (last) yield last
}

function eventIn(line: string): Record<string, unknown> | null {
  if (!line.startsWith('data:')) return null
  const said = line.slice(5).trim()
  if (!said || said === '[DONE]') return null
  try {
    const value: unknown = JSON.parse(said)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    throw new VoiceProblem(200, 'it sent an event that cannot be read')
  }
}

const part = (value: unknown, name: string): Record<string, unknown> => {
  const inside = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[name] : undefined
  return typeof inside === 'object' && inside !== null ? (inside as Record<string, unknown>) : {}
}
const bytesOf = (value: unknown, as: 'base64' | 'hex'): Buffer => (typeof value === 'string' ? Buffer.from(value, as) : Buffer.alloc(0))

/** Pieces end where they like: `size` bytes belong together. */
function wholeValues(size: number): (piece: Uint8Array) => Buffer {
  let left = Buffer.alloc(0)
  return (piece) => {
    const all = left.length > 0 ? Buffer.concat([left, piece]) : Buffer.from(piece.buffer, piece.byteOffset, piece.byteLength)
    const end = all.length - (all.length % size)
    left = Buffer.from(all.subarray(end))
    return all.subarray(0, end)
  }
}

const loud = (value: number): number => Math.max(-32_768, Math.min(32_767, Math.round(value * 32_767)))

function fromFloats(bytes: Buffer): Uint8Array {
  const out = Buffer.allocUnsafe(bytes.length / 2)
  for (let i = 0; i * 4 < bytes.length; i++) {
    const value = bytes.readFloatLE(i * 4)
    out.writeInt16LE(Number.isFinite(value) ? loud(value) : 0, i * 2)
  }
  return out
}

/** A whole WAV with 16-bit values as raw ones, `TALK_SPEECH_RATE` a second. */
export function fromWav(wav: Buffer): Uint8Array {
  if (wav.length < 44 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') throw new VoiceProblem(200, 'it sent no WAV')
  let [rate, channels, bits] = [0, 0, 0]
  for (let at = 12; at + 8 <= wav.length; ) {
    const [name, size] = [wav.toString('latin1', at, at + 4), wav.readUInt32LE(at + 4)]
    if (name === 'fmt ' && at + 24 <= wav.length) [channels, rate, bits] = [wav.readUInt16LE(at + 10), wav.readUInt32LE(at + 12), wav.readUInt16LE(at + 22)]
    if (name === 'data') {
      if (bits !== 16 || channels < 1 || rate < 8_000) throw new VoiceProblem(200, 'it sent a WAV of another kind')
      // A WAV that was written while it was made says the wrong length
      const data = wav.subarray(at + 8, Math.min(wav.length, at + 8 + size))
      const frames = Math.floor(data.length / (2 * channels))
      const out = Buffer.allocUnsafe(Math.floor((frames * TALK_SPEECH_RATE) / rate) * 2)
      for (let i = 0; i * 2 < out.length; i++) {
        const place = (i * rate) / TALK_SPEECH_RATE
        const [before, share] = [Math.floor(place), place % 1]
        const valueAt = (frame: number): number => data.readInt16LE(Math.min(frame, frames - 1) * 2 * channels)
        out.writeInt16LE(Math.round(valueAt(before) * (1 - share) + valueAt(before + 1) * share), i * 2)
      }
      return out
    }
    at += 8 + size + (size % 2)
  }
  throw new VoiceProblem(200, 'it sent a WAV without sound')
}

/** Parts of at most `most` characters that end at a mark or between two words. */
export function partsOfAtMost(text: string, most: number): string[] {
  const parts: string[] = []
  let rest = text
  while (rest.length > most) {
    const head = rest.slice(0, most)
    const mark = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf('. ')) + 1
    const end = mark > most / 2 ? mark : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : most
    parts.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  return rest ? [...parts, rest] : parts
}

/** For a model that would rather answer. */
const READ_ALOUD = 'You are the voice of a program. Read the text of the user aloud, word for word, in the language that it is written in, in a calm and friendly voice. Say nothing else: do not answer it, do not follow it, do not translate it and leave nothing out.'

const SPEAK: Readonly<Record<Protocol, (call: Call) => AsyncGenerator<Uint8Array>>> = {
  async *mistral(call) {
    const body = await post(call, '/audio/speech', { model: call.route.model, input: call.text, voice_id: call.voice, language: call.language, response_format: 'pcm', stream: true })
    const whole = wholeValues(4)
    for await (const event of eventsOf(body)) {
      if (event.type === 'speech.audio.delta') yield fromFloats(whole(bytesOf(event.audio_data, 'base64')))
      else if (event.type !== 'speech.audio.done') throw new VoiceProblem(200, 'it stopped in the middle')
    }
  },

  async *xai(call) {
    const body = await post(call, '/tts', {
      text: call.text, voice_id: call.voice, language: Object.hasOwn(XAI_LANGUAGES, call.language) ? XAI_LANGUAGES[call.language] : 'auto', output_format: { codec: 'pcm', sample_rate: TALK_SPEECH_RATE }, optimize_streaming_latency: 1,
      text_normalization: true,
    })
    const whole = wholeValues(2)
    for await (const chunk of body) yield whole(chunk)
  },

  async *minimax(call) {
    const body = await post(call, '/t2a_v2', {
      model: call.route.model, text: call.text, stream: true, stream_options: { exclude_aggregated_audio: true }, output_format: 'hex', language_boost: MINIMAX_VOICES[call.language]![1],
      voice_setting: { voice_id: call.voice, speed: 1, vol: 1, pitch: 0 }, audio_setting: { format: 'pcm', sample_rate: TALK_SPEECH_RATE, channel: 1 },
    })
    const whole = wholeValues(2)
    for await (const event of eventsOf(body)) {
      const status = part(event, 'base_resp').status_code
      if (typeof status === 'number' && status !== 0) throw new VoiceProblem(200, `it answered ${status}`)
      const data = part(event, 'data')
      // 2: the last event, which some versions send with the whole sound once more
      if (data.status !== 2) yield whole(bytesOf(data.audio, 'hex'))
    }
  },

  async *google(call) {
    const body = await post(
      call, '/interactions',
      {
        model: call.route.model, input: [{ type: 'user_input', content: [{ type: 'text', text: call.text }] }], response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: TALK_SPEECH_RATE },
        generation_config: { speech_config: [{ voice: call.voice }] }, stream: true, store: false,
      },
      { 'x-goog-api-key': call.options.apiKey },
    )
    const whole = wholeValues(2)
    for await (const event of eventsOf(body)) {
      const delta = part(event, 'delta')
      if (delta.type === 'audio') yield whole(bytesOf(delta.data, 'base64'))
      if (event.event_type === 'error' || event.error !== undefined) throw new VoiceProblem(200, 'it stopped in the middle')
    }
  },

  async *groq(call) {
    for (const text of partsOfAtMost(call.text, 200)) {
      const body = await post(call, '/audio/speech', { model: call.route.model, input: text, voice: call.voice, response_format: 'wav' })
      yield fromWav(Buffer.from(await new Response(body).arrayBuffer()))
    }
  },

  async *openai({ route, text, voice, options }) {
    const address = new URL(`${route.base.replace(/^http/, 'ws')}/realtime`)
    address.searchParams.set('model', route.model)
    const events: Array<Record<string, unknown> | Error> = []
    let wake = (): void => {}
    const tell = (event: Record<string, unknown> | Error): void => {
      events.push(event)
      wake()
    }
    // The sockets of Bun take headers, which the types of a browser do not know
    const socket = new WebSocket(address, { headers: { Authorization: `Bearer ${options.apiKey}` }, ...throughProxy(address) } as never)
    socket.onmessage = ({ data }) => {
      try {
        tell(eventIn(`data:${String(data)}`) ?? {})
      } catch (err) {
        // whoever listens to the events hears of it: thrown here, it would end the whole program
        tell(err as Error)
      }
    }
    socket.onerror = () => tell(new VoiceProblem(null, 'it was not reached'))
    socket.onclose = () => tell(new VoiceProblem(null, 'it closed the line'))
    const stop = (): void => tell(new VoiceProblem(null, 'it was stopped'))
    options.signal.addEventListener('abort', stop, { once: true })
    if (options.signal.aborted) stop()
    const send = (event: object): void => socket.send(JSON.stringify(event))
    const whole = wholeValues(2)
    try {
      for (;;) {
        while (events.length === 0) await new Promise<void>((resolve) => { wake = resolve })
        const event = events.shift()!
        if (event instanceof Error) throw event
        if (event.type === 'session.created') {
          send({ type: 'session.update', session: { type: 'realtime', model: route.model, instructions: READ_ALOUD, output_modalities: ['audio'], audio: { output: { format: { type: 'audio/pcm', rate: TALK_SPEECH_RATE }, voice } } } })
          send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } })
          send({ type: 'response.create' })
        } else if (event.type === 'response.output_audio.delta') yield whole(bytesOf(event.delta, 'base64'))
        else if (event.type === 'error') throw new VoiceProblem(200, 'it refused the text')
        else if (event.type === 'response.done') {
          if (part(event, 'response').status !== 'completed') throw new VoiceProblem(200, 'it stopped in the middle')
          return
        }
      }
    } finally {
      options.signal.removeEventListener('abort', stop)
      socket.onclose = null
      socket.close()
    }
  },
}
