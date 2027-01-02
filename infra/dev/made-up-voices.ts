/**
 * The made-up voices of the stack's fake model (EVR-4, docs/cloud/talk-with-the-agent.md): each speech service that a talk can use, as strict about a request
 * as the vendor's documents of 2026-12-31 are, and with the same kind of answer.
 *
 * What they say are tones: a word of `TALK_WORDS` of `made-up-speech.ts` is its tone there, so a page whose loudspeaker is heard by its microphone hears that
 * word; everything else is a hum below all words. A text with the word "voiceless" in it is refused with a 503.
 *
 * Development and test only.
 */
import { sayWords, TALK_WORDS } from './made-up-speech.ts'

const RATE = 24_000
const HUM_HZ = 180
/** Nobody speaks much faster. */
const SECONDS_PER_SIGN = 0.055
/** From the request to the first sound. */
export const VOICE_DELAY_MS = 120

export interface VoiceAnswer {
  status: number
  contentType: string
  chunks: Buffer[]
}

/** The sound of a text, 24,000 values a second. */
export function toneVoice(text: string): Float32Array {
  const parts: Float32Array[] = []
  let rest = text
  const words = Object.values(TALK_WORDS).flat()
  while (rest) {
    const found = words.map((word) => ({ word, at: placeOf(rest, word) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at || b.word.length - a.word.length)[0]
    const before = (found ? rest.slice(0, found.at) : rest).trim()
    if (before) parts.push(hum(before.length * SECONDS_PER_SIGN))
    if (!found) break
    parts.push(sayWords([found.word], { sampleRate: RATE, pauseSeconds: 0.05, loudness: 0.25 }))
    rest = rest.slice(found.at + found.word.length)
  }
  const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** Where a word stands by itself: not the "el" of "tell". */
const placeOf = (text: string, word: string): number => text.search(new RegExp(`(?<!\\p{L})${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'u'))

function hum(seconds: number): Float32Array {
  const samples = new Float32Array(Math.round(seconds * RATE))
  for (let i = 0; i < samples.length; i++) samples[i] = 0.15 * Math.sin((2 * Math.PI * HUM_HZ * i) / RATE)
  return samples
}

const as16Bit = (samples: Float32Array): Buffer => Buffer.from(Int16Array.from(samples, (value) => Math.round(value * 32_767)).buffer)
const asFloats = (samples: Float32Array): Buffer => Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
function asWav(samples: Float32Array, rate = RATE): Buffer {
  const data = as16Bit(samples)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0, 'latin1')
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8, 'latin1')
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36, 'latin1')
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}
/** Pieces of an odd number of bytes: they end in the middle of a value, as those of a network do. */
function pieces(bytes: Buffer, size = 9_601): Buffer[] {
  const all: Buffer[] = []
  for (let at = 0; at < bytes.length; at += size) all.push(bytes.subarray(at, at + size))
  return all
}
const event = (value: unknown, name?: string): Buffer => Buffer.from(`${name ? `event: ${name}\n` : ''}data: ${JSON.stringify(value)}\n\n`)

type Body = Record<string, unknown>
const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= most
const only = (body: Body, names: readonly string[]): string | null => Object.keys(body).find((name) => !names.includes(name)) ?? null

/** What is wrong with a request; null: nothing. */
type Check = (body: Body) => string | null
const wants = (names: readonly string[], ...rules: ReadonlyArray<readonly [name: string, isRight: (body: Body) => boolean]>): Check => (body) => {
  const extra = only(body, names)
  return extra ? `unknown field ${extra}` : (rules.find(([, isRight]) => !isRight(body))?.[0] ?? null)
}
const inside = (value: unknown): Body => (typeof value === 'object' && value !== null ? (value as Body) : {})

interface Service {
  path: string
  header: string
  check: Check
  textOf(body: Body): string
  answer(samples: Float32Array, body: Body): Omit<VoiceAnswer, 'status'>
}

const SSE = 'text/event-stream'
const SERVICES: Readonly<Record<string, Service>> = {
  mistral: {
    path: '/audio/speech', header: 'authorization',
    check: wants(
      ['model', 'input', 'voice_id', 'language', 'response_format', 'stream'],
      ['model', (b) => b.model === 'voxtral-mini-tts-3-0'], ['input', (b) => isText(b.input, 10_000)], ['voice_id', (b) => /^voice_\d+$/.test(String(b.voice_id))], ['language', (b) => b.language === undefined || /^[a-z]{2}$/.test(String(b.language))],
      ['response_format', (b) => b.response_format === 'pcm'], ['stream', (b) => b.stream === true],
    ),
    textOf: (b) => String(b.input),
    answer: (samples) => ({ contentType: SSE, chunks: [...pieces(asFloats(samples)).map((piece) => event({ type: 'speech.audio.delta', audio_data: piece.toString('base64') }, 'speech.audio.delta')), event({ type: 'speech.audio.done', usage: {} }, 'speech.audio.done')] }),
  },
  xai: {
    path: '/tts', header: 'authorization',
    check: wants(
      ['text', 'voice_id', 'language', 'output_format', 'speed', 'optimize_streaming_latency', 'text_normalization', 'with_timestamps'],
      ['text', (b) => isText(b.text, 60_000)], ['language', (b) => /^(?:auto|[a-z]{2}(?:-[A-Z]{2})?)$/.test(String(b.language)) && !['es', 'pt', 'ar'].includes(String(b.language))],
      ['output_format', (b) => inside(b.output_format).codec === 'pcm' && inside(b.output_format).sample_rate === RATE],
    ),
    textOf: (b) => String(b.text),
    answer: (samples) => ({ contentType: 'audio/pcm', chunks: pieces(as16Bit(samples)) }),
  },
  minimax: {
    path: '/t2a_v2', header: 'authorization',
    check: wants(
      ['model', 'text', 'stream', 'stream_options', 'output_format', 'language_boost', 'voice_setting', 'audio_setting'],
      ['model', (b) => b.model === 'speech-2.8-turbo'], ['text', (b) => isText(b.text, 10_000)], ['voice_setting', (b) => typeof inside(b.voice_setting).voice_id === 'string'],
      ['audio_setting', (b) => inside(b.audio_setting).format === 'pcm' && [8_000, 16_000, 22_050, RATE, 32_000, 44_100].includes(Number(inside(b.audio_setting).sample_rate))],
    ),
    textOf: (b) => String(b.text),
    answer(samples, body) {
      const all = as16Bit(samples)
      const base = { trace_id: 'made-up', base_resp: { status_code: 0, status_msg: 'success' } }
      const isWithoutAll = inside(body.stream_options).exclude_aggregated_audio === true
      return { contentType: SSE, chunks: [...pieces(all).map((piece) => event({ data: { audio: piece.toString('hex'), status: 1 }, ...base })), event({ data: { audio: isWithoutAll ? '' : all.toString('hex'), status: 2 }, ...base })] }
    },
  },
  google: {
    path: '/interactions', header: 'x-goog-api-key',
    check: wants(
      ['model', 'input', 'response_format', 'generation_config', 'stream', 'store'],
      ['model', (b) => b.model === 'gemini-3.8-flash-tts'], ['input', (b) => googleText(b) !== ''], ['response_format', (b) => inside(b.response_format).type === 'audio' && inside(b.response_format).mime_type === 'audio/l16'],
      ['speech_config', (b) => Array.isArray(inside(b.generation_config).speech_config)], ['stream', (b) => b.stream === true], ['store', (b) => b.store === false],
    ),
    textOf: (b) => googleText(b),
    answer: (samples) => ({
      contentType: SSE,
      chunks: [
        event({ event_type: 'interaction.created' }), ...pieces(as16Bit(samples)).map((piece) => event({ event_type: 'step.delta', index: 0, delta: { type: 'audio', data: piece.toString('base64'), mime_type: 'audio/l16' } })),
        event({ event_type: 'interaction.completed' }), Buffer.from('data: [DONE]\n\n'),
      ],
    }),
  },
  groq: {
    path: '/audio/speech', header: 'authorization',
    check: wants(
      ['model', 'input', 'voice', 'response_format'],
      ['model', (b) => b.model === 'canopylabs/orpheus-v1-english'], ['input', (b) => isText(b.input, 200)], ['voice', (b) => ['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy'].includes(String(b.voice))], ['response_format', (b) => b.response_format === 'wav'],
    ),
    textOf: (b) => String(b.input),
    answer: (samples) => ({ contentType: 'audio/wav', chunks: pieces(asWav(samples)) }),
  },
}

function googleText(body: Body): string {
  const [first] = Array.isArray(body.input) ? (body.input as unknown[]) : []
  const [content] = Array.isArray(inside(first).content) ? (inside(first).content as unknown[]) : []
  return inside(content).type === 'text' ? String(inside(content).text ?? '') : ''
}

/** The part of the address before the path of the service: `/voices/mistral`. */
export const VOICES_PATH = '/voices/'

/** The answer to a request below `/voices/`; null: it is none of these services. */
export function madeUpVoice(method: string, path: string, headers: Readonly<Record<string, unknown>>, body: unknown): VoiceAnswer | null {
  if (!path.startsWith(VOICES_PATH)) return null
  const [name = '', ...rest] = path.slice(VOICES_PATH.length).split('/')
  const service = Object.hasOwn(SERVICES, name) ? SERVICES[name] : undefined
  const refuse = (status: number, message: string): VoiceAnswer => ({ status, contentType: 'application/json', chunks: [Buffer.from(JSON.stringify({ error: { message } }))] })
  if (!service || method !== 'POST' || `/${rest.join('/')}` !== service.path) return refuse(404, 'there is no such service')
  if (!String(headers[service.header] ?? '').replace(/^Bearer\s*/, '').trim()) return refuse(401, 'the key is missing')
  const wrong = service.check(inside(body))
  if (wrong) return refuse(400, `this is wrong: ${wrong}`)
  const text = service.textOf(inside(body))
  if (text.includes('voiceless')) return refuse(503, 'the made-up voice is away')
  return { status: 200, ...service.answer(toneVoice(text), inside(body)) }
}
