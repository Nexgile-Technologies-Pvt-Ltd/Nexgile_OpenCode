/**
 * The made-up speech service of the stack's fake model, and the made-up speech that it hears (EVR-3, docs/cloud/dictation.md).
 *
 * A word is a tone: each of `MADE_UP_WORDS` has a frequency of its own, 0.2 seconds long, with a short silence after it. `sayInTones` makes the
 * samples of a person who speaks, `hearTones` writes down what is in a recording. So a test knows of every word whether it arrived, once and in its
 * place, whatever the page did with the sound on its way: another sample rate, pieces that were cut at pauses, a made-up microphone.
 *
 * `POST /v1/audio/transcriptions`, as OpenAI and Whisper servers take it, is answered by `answerSpeech`. A piece with the tone `away` in it is refused
 * with a 503 the first time that it is heard, as a service that is away for a moment. A recording that is no 16-bit WAV gets one fixed sentence.
 *
 * Development and test only.
 */
import { createHash } from 'node:crypto'

/** The words that this language of tones has, by the language that they are of. The order is their frequency: add at the end. */
export const MADE_UP_WORDS = {
  de: ['Bitte', 'ändere', 'die', 'Rundung', 'in', 'total', 'Punkt', 'TS', 'und', 'starte', 'danach', 'Tests', 'noch einmal.'],
  fr: ['Regarde', 'le', 'fichier', 'point', 'corrige', 'cette', 'erreur.'],
  es: ['Mira', 'el', 'archivo', 'punto', 'corrige', 'este', 'fallo.'],
  hi: ['कृपया', 'यह', 'कोड', 'देखो', 'डॉट', 'जीओ', 'ठीक करो।'],
  ja: ['この', 'コードを', '見て', 'ドット', '間違いを', '直して', 'ください。'],
  en: ['Please', 'fix', 'the', 'rounding', 'dot', 'orders', 'SQL', 'today.'],
} as const
export type MadeUpLanguage = keyof typeof MADE_UP_WORDS

/** Not a word: the service answers 503 the first time that it hears a piece with this in it. */
export const AWAY = 'away'

/** Words of a talk with the agent (EVR-4). They come after all others, so that those keep their frequency. */
export const TALK_WORDS = {
  en: [
    'Yes.', 'No.', 'What waits for me?', 'How far is the export?', 'Tell it:', 'only new ones.', 'Stop.', 'Start a task:', 'write the tests.', 'delete the old files.', 'Goodbye.', 'and', 'How much did it cost?', 'Yes, but', 'Okay.', 'use the blue one.',
    'I am still thinking', 'What is new?',
  ],
  de: ['Ja, bitte.', 'Was wartet auf mich?', 'Sag ihm:', 'nur die neuen.', 'Nein, danke.', 'Starte eine Aufgabe:', 'schreib die Tests.'],
} as const
export type TalkLanguage = keyof typeof TALK_WORDS

const VOCABULARY: ReadonlyArray<{ language: MadeUpLanguage | null; word: string }> = [
  ...(Object.keys(MADE_UP_WORDS) as MadeUpLanguage[]).flatMap((language) => MADE_UP_WORDS[language].map((word) => ({ language, word }))),
  { language: null, word: AWAY },
  ...(Object.keys(TALK_WORDS) as TalkLanguage[]).flatMap((language) => TALK_WORDS[language].map((word) => ({ language, word }))),
]
const LOWEST_HZ = 400
const STEP_HZ = 60
const hzOf = (index: number): number => LOWEST_HZ + index * STEP_HZ

const WORD_SECONDS = 0.2
const BETWEEN_SECONDS = 0.08
/** Seconds of quiet between two sentences: a pause at which the page may cut. */
export const PAUSE_SECONDS = 1.5

/** One sentence: `['de', 0, 1, 2]` are the words 0 to 2 of German; `'away'` the tone of a service that is away. */
export type MadeUpSentence = readonly [MadeUpLanguage, ...Array<number | typeof AWAY>]

function indexOf(language: MadeUpLanguage, word: number | typeof AWAY): number {
  const at = word === AWAY ? VOCABULARY.findIndex((entry) => entry.word === AWAY) : VOCABULARY.findIndex((entry) => entry.language === language && entry.word === MADE_UP_WORDS[language][word])
  if (at < 0) throw new Error(`there is no word ${word} in ${language}`)
  return at
}

/** The words of sentences as they are written, one text each. */
export const writtenDown = (sentences: readonly MadeUpSentence[]): string[] =>
  sentences.map(([language, ...words]) => joined(language, words.filter((word) => word !== AWAY).map((word) => MADE_UP_WORDS[language][word as number]!)))

const joined = (language: MadeUpLanguage | null, words: readonly string[]): string => words.join(language === 'ja' ? '' : ' ')

/** The samples of somebody who says the sentences, with a pause after each. */
export function sayInTones(sentences: readonly MadeUpSentence[], options: { sampleRate?: number; pauseSeconds?: number; loudness?: number } = {}): Float32Array {
  return tones(sentences.map(([language, ...words]) => words.map((word) => indexOf(language, word))), options)
}

/** The same with the words as they are written, of any of the lists: `['Tell it:', 'only new ones.']`. */
export function sayWords(words: readonly string[], options: { sampleRate?: number; pauseSeconds?: number; loudness?: number } = {}): Float32Array {
  return tones([words.map((word) => {
    const at = VOCABULARY.findIndex((entry) => entry.word === word)
    if (at < 0) throw new Error(`there is no word ${word}`)
    return at
  })], options)
}

function tones(sentences: ReadonlyArray<readonly number[]>, options: { sampleRate?: number; pauseSeconds?: number; loudness?: number }): Float32Array {
  const { sampleRate = 48_000, pauseSeconds = PAUSE_SECONDS, loudness = 0.3 } = options
  const tone = Math.round(WORD_SECONDS * sampleRate)
  const between = Math.round(BETWEEN_SECONDS * sampleRate)
  const pause = Math.round(pauseSeconds * sampleRate)
  const length = sentences.reduce((sum, words) => sum + words.length * (tone + between) + pause, 0)
  const samples = new Float32Array(length)
  const edge = 0.01 * sampleRate
  let at = 0
  for (const words of sentences) {
    for (const word of words) {
      const turn = (2 * Math.PI * hzOf(word)) / sampleRate
      for (let i = 0; i < tone; i++) samples[at + i] = loudness * Math.min(1, i / edge, (tone - i) / edge) * Math.sin(turn * i)
      at += tone + between
    }
    at += pause
  }
  return samples
}

/** How strong one frequency is in a window (Goertzel). */
function strength(samples: Float32Array, from: number, length: number, hz: number, sampleRate: number): number {
  const k = 2 * Math.cos((2 * Math.PI * hz) / sampleRate)
  let a = 0
  let b = 0
  for (let i = from; i < from + length; i++) {
    const next = samples[i]! + k * a - b
    b = a
    a = next
  }
  return a * a + b * b - k * a * b
}

/** The words in a recording, in their order. A tone that was cut in two is heard twice, as a word would be broken. */
export function hearTones(samples: Float32Array, sampleRate: number): Array<{ language: MadeUpLanguage | null; word: string }> {
  const window = Math.round(0.04 * sampleRate)
  const heard: number[] = []
  let current = { index: -1, windows: 0 }
  const done = (): void => {
    // less than two windows is the click of an edge
    if (current.windows >= 2) heard.push(current.index)
    current = { index: -1, windows: 0 }
  }
  for (let from = 0; from + window <= samples.length; from += window) {
    let energy = 0
    for (let i = from; i < from + window; i++) energy += samples[i]! * samples[i]!
    if (energy / window < 1e-4) {
      done()
      continue
    }
    let best = 0
    let strongest = 0
    for (let index = 0; index < VOCABULARY.length; index++) {
      const now = strength(samples, from, window, hzOf(index), sampleRate)
      if (now > strongest) {
        strongest = now
        best = index
      }
    }
    // a pure tone has nearly all of the window's energy at one frequency; noise has not
    if (strongest < 0.2 * energy * (window / 2)) done()
    else if (current.index === best) current.windows += 1
    else {
      done()
      current = { index: best, windows: 1 }
    }
  }
  done()
  return heard.map((index) => VOCABULARY[index]!)
}

/** The samples of a 16-bit WAV with one channel; null for anything else. */
export function samplesOfWav(bytes: Buffer): { samples: Float32Array; sampleRate: number } | null {
  if (bytes.length < 44 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') return null
  let sampleRate = 0
  for (let at = 12; at + 8 <= bytes.length;) {
    const name = bytes.toString('latin1', at, at + 4)
    const size = bytes.readUInt32LE(at + 4)
    if (name === 'fmt ') {
      if (bytes.readUInt16LE(at + 8) !== 1 || bytes.readUInt16LE(at + 10) !== 1 || bytes.readUInt16LE(at + 22) !== 16) return null
      sampleRate = bytes.readUInt32LE(at + 12)
    } else if (name === 'data' && sampleRate > 0) {
      const count = Math.floor(Math.min(size, bytes.length - at - 8) / 2)
      const samples = new Float32Array(count)
      for (let i = 0; i < count; i++) samples[i] = bytes.readInt16LE(at + 8 + i * 2) / 0x8000
      return { samples, sampleRate }
    }
    at += 8 + size + (size % 2)
  }
  return null
}

/** The fields and the file of a multipart body. */
export function multipartOf(bytes: Buffer, contentType: string): { fields: Array<[string, string]>; file: Buffer | null } {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1]
  const fields: Array<[string, string]> = []
  let file: Buffer | null = null
  if (!boundary) return { fields, file }
  const mark = Buffer.from(`--${boundary}`)
  for (let at = bytes.indexOf(mark); at >= 0;) {
    const next = bytes.indexOf(mark, at + mark.length)
    if (next < 0) break
    const part = bytes.subarray(at + mark.length + 2, next - 2)
    const head = part.indexOf('\r\n\r\n')
    if (head >= 0) {
      const headers = part.toString('utf8', 0, head)
      const name = /name="([^"]*)"/.exec(headers)?.[1] ?? ''
      const value = part.subarray(head + 4)
      if (/filename=/i.test(headers)) file = Buffer.from(value)
      else fields.push([name, value.toString('utf8')])
    }
    at = next
  }
  return { fields, file }
}

const PIECES_KEPT = 1000

/** The service: what it answers to one request. It remembers the pieces that it refused once. */
export function madeUpSpeechService(): (bytes: Buffer, contentType: string) => { status: number; body: unknown; asked: { fields: Array<[string, string]>; seconds: number | null } } {
  const refused = new Set<string>()
  return (bytes, contentType) => {
    const { fields, file } = multipartOf(bytes, contentType)
    const refuse = (status: number, message: string, seconds: number | null = null) => ({ status, body: { error: { message, type: 'invalid_request_error', code: null } }, asked: { fields, seconds } })
    if (!file) return refuse(400, 'send the recording as "file"')
    const wav = samplesOfWav(file)
    if (!wav) return { status: 200, body: { text: 'These words were recorded.', language: 'en' }, asked: { fields, seconds: null } }
    const seconds = Math.round((wav.samples.length / wav.sampleRate) * 100) / 100
    const heard = hearTones(wav.samples, wav.sampleRate)
    if (heard.some(({ word }) => word === AWAY)) {
      const piece = createHash('sha256').update(file).digest('hex')
      if (!refused.has(piece)) {
        refused.add(piece)
        if (refused.size > PIECES_KEPT) refused.delete(refused.values().next().value as string)
        return refuse(503, 'The made-up speech service is away for a moment', seconds)
      }
    }
    const words = heard.filter(({ word }) => word !== AWAY)
    const language = words[0]?.language ?? (fields.find(([name]) => name === 'language')?.[1] ?? 'en')
    return { status: 200, body: { text: joined(words[0]?.language ?? null, words.map(({ word }) => word)), language }, asked: { fields, seconds } }
  }
}
