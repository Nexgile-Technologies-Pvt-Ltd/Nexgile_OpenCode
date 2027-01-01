import { describe, expect, test } from 'bun:test'
import { hearTones, sayInTones, type MadeUpSentence, writtenDown } from '../../../../../../infra/dev/made-up-speech'
import { PIECE_RULES, PieceCutter, type Piece } from '../pieces'
import { Resampler, SPEECH_RATE } from '../resample'

const said = (piece: Piece): string => hearTones(piece.samples, SPEECH_RATE).map(({ word }) => word).join(' ')
const hum = (length: number, loudness: number): Float32Array => {
  let seed = 7
  return Float32Array.from({ length }, () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647 - 0.5) * 2 * loudness)
}
/** Everything through the cutter as a microphone gives it: many small parts. */
function pieces(samples: Float32Array, part = 1_600): Piece[] {
  const cutter = new PieceCutter()
  const done: Piece[] = []
  for (let at = 0; at < samples.length; at += part) done.push(...cutter.push(samples.subarray(at, at + part)))
  const last = cutter.end()
  return last ? [...done, last] : done
}
const over = (speech: Float32Array, room: Float32Array): Float32Array => speech.map((value, i) => value + room[i]!)

describe('the sound at 16,000 values a second', () => {
  test('words of 48,000 and 44,100 values a second are the same words, whatever the size of the parts', () => {
    for (const rate of [48_000, 44_100, 16_000]) {
      const speech = sayInTones([['de', 0, 1, 2, 3, 4, 5]], { sampleRate: rate })
      const whole = new Resampler(rate).push(speech)
      expect(hearTones(whole, SPEECH_RATE).map(({ word }) => word)).toEqual(['Bitte', 'ändere', 'die', 'Rundung', 'in', 'total'])
      const inParts = new Resampler(rate)
      const parts: number[] = []
      for (let at = 0; at < speech.length; at += 128) parts.push(...inParts.push(speech.subarray(at, at + 128)))
      expect(parts.length).toBe(whole.length)
      expect(Math.max(...parts.map((value, i) => Math.abs(value - whole[i]!)))).toBeLessThan(1e-4)
      expect(Math.abs(whole.length - (speech.length * SPEECH_RATE) / rate)).toBeLessThan(40)
    }
  })

  test('a whistle above 8,000 Hz does not come back as a word', () => {
    const whistle = Float32Array.from({ length: 48_000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 14_000 * i) / 48_000))
    const heard = new Resampler(48_000).push(whistle)
    expect(Math.max(...heard.slice(200).map(Math.abs))).toBeLessThan(0.01)
  })
})

describe('the pieces of a dictation', () => {
  const three: MadeUpSentence[] = [['de', 0, 1, 2, 3], ['de', 4, 5, 6, 7], ['fr', 0, 1, 2]]

  test('one piece for each sentence, every word once and in its order', () => {
    const cut = pieces(sayInTones(three, { sampleRate: SPEECH_RATE }))
    expect(cut.map(said)).toEqual(writtenDown(three))
    expect(cut.map((piece) => piece.number)).toEqual([1, 2, 3])
  })

  test('the pauses inside a sentence do not cut it', () => {
    const [sentence] = pieces(sayInTones([['de', 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]], { sampleRate: SPEECH_RATE }))
    expect(said(sentence!)).toBe('Bitte ändere die Rundung in total Punkt TS und starte danach Tests')
  })

  test('quiet, a click and the noise of a room are no piece', () => {
    expect(pieces(new Float32Array(SPEECH_RATE * 5))).toEqual([])
    const click = new Float32Array(SPEECH_RATE * 2)
    click.fill(0.8, 16_000, 16_800)
    expect(pieces(click)).toEqual([])
    expect(pieces(hum(SPEECH_RATE * 10, 0.02)).length).toBeLessThanOrEqual(1)
  })

  test('sentences in a loud room are still cut at their pauses', () => {
    const speech = sayInTones([['de', 0, 1, 2], ['es', 0, 1, 2]], { sampleRate: SPEECH_RATE })
    const room = new Float32Array(SPEECH_RATE + speech.length)
    room.set(speech, SPEECH_RATE)
    const cut = pieces(over(room, hum(room.length, 0.03)))
    expect(cut.map(said)).toEqual(['Bitte ändere die', 'Mira el archivo'])
  })

  test('whoever speaks without a pause is cut between two words, and no word is lost or said twice', () => {
    const words = Array.from({ length: 120 }, (_, i) => i % 12)
    const cut = pieces(sayInTones([['de', ...words]], { sampleRate: SPEECH_RATE }))
    expect(cut.length).toBeGreaterThan(1)
    for (const piece of cut) expect(piece.samples.length / SPEECH_RATE).toBeLessThanOrEqual(PIECE_RULES.maxSeconds)
    expect(cut.map(said).join(' ')).toBe(writtenDown([['de', ...words]])[0]!)
  })

  test('the running piece can be read before its pause is over, and is then the same speech as the piece', () => {
    const cutter = new PieceCutter()
    const speech = sayInTones([['ja', 0, 1, 2]], { sampleRate: SPEECH_RATE })
    expect(cutter.running()).toBeNull()
    let early: ReturnType<PieceCutter['running']> = null
    let done: Piece[] = []
    for (let at = 0; at < speech.length && done.length === 0; at += 160) {
      done = cutter.push(speech.subarray(at, at + 160))
      const now = cutter.running()
      if (now?.isPausing) early ??= now
    }
    expect(said(early!)).toBe('この コードを 見て')
    expect(early!.speechEnd).toBe(done[0]!.speechEnd)
    expect(early!.number).toBe(1)
    expect(cutter.running()).toBeNull()
    expect(cutter.quietSeconds).toBeCloseTo(PIECE_RULES.pauseSeconds, 1)
  })

  test('ten minutes keep no more than the running piece', () => {
    const cutter = new PieceCutter()
    const minute = sayInTones(Array.from({ length: 24 }, () => ['de', 0, 1, 2, 3] as MadeUpSentence), { sampleRate: SPEECH_RATE, pauseSeconds: 1.38 })
    let count = 0
    for (let i = 0; i < 10; i++) for (let at = 0; at < minute.length; at += 1_600) count += cutter.push(minute.subarray(at, at + 1_600)).length
    expect(count).toBe(240)
    expect((cutter as unknown as { kept: Float32Array }).kept.length).toBeLessThan(SPEECH_RATE * 20)
  })
})
