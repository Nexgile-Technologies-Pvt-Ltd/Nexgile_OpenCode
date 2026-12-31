import { describe, expect, it } from 'bun:test'
import { noTranscriberText, pickVoiceEngine } from '../useVoiceDictation'
import { encodeWav, joinTranscripts, splitAtQuietPoints, withDictation } from '../voice-audio'

const RATE = 16_000

/** Tone of `seconds` with silent gaps at the given times (each 0.3 s long). */
function speech(seconds: number, gapsAt: number[]): Float32Array {
  const samples = new Float32Array(Math.round(seconds * RATE))
  for (let i = 0; i < samples.length; i++) samples[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / RATE)
  for (const at of gapsAt) samples.fill(0, Math.round(at * RATE), Math.round((at + 0.3) * RATE))
  return samples
}

describe('splitAtQuietPoints', () => {
  it('keeps a clip that fits, or has no limit, whole', () => {
    const clip = speech(10, [])
    expect(splitAtQuietPoints(clip, RATE, 30)).toEqual([clip])
    expect(splitAtQuietPoints(clip, RATE)).toEqual([clip])
  })

  it('cuts five minutes into pieces under each limit, in the pauses', () => {
    // Pauses a little before each limit: DeepSeek's 120 s and z.ai's 30 s
    const cases: Array<[number, number[], number]> = [
      [120, [118, 237], 3],
      [30, [28, 57, 86, 115, 144, 173, 202, 231, 260, 289], 11],
    ]
    for (const [max, gaps, count] of cases) {
      const clip = speech(300, gaps)
      const pieces = splitAtQuietPoints(clip, RATE, max)
      expect(pieces.length).toBe(count)
      expect(pieces.reduce((sum, piece) => sum + piece.length, 0)).toBe(clip.length)
      for (const piece of pieces) expect(piece.length / RATE).toBeLessThanOrEqual(max - 0.25)
      // Every cut but the last piece's end falls inside a silent gap
      let at = 0
      for (const piece of pieces.slice(0, -1)) {
        at += piece.length
        const seconds = at / RATE
        expect(gaps.some(gap => seconds >= gap && seconds <= gap + 0.3)).toBe(true)
      }
    }
  })

  it('still cuts under the limit when nobody pauses', () => {
    const pieces = splitAtQuietPoints(speech(65, []), RATE, 30)
    expect(pieces.length).toBe(3)
    for (const piece of pieces) expect(piece.length / RATE).toBeLessThanOrEqual(29.75)
  })
})

describe('encodeWav', () => {
  it('writes a 16-bit mono PCM header and clamped samples', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 2]), RATE)
    const view = new DataView(wav.buffer)
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe('RIFF')
    expect(new TextDecoder().decode(wav.subarray(8, 12))).toBe('WAVE')
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(RATE)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(40, true)).toBe(8)
    expect(wav.length).toBe(52)
    expect([0, 1, 2, 3].map(i => view.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 32767])
  })
})

describe('joinTranscripts', () => {
  it('joins the pieces, skipping empty ones', () => {
    expect(joinTranscripts([' open the', '', 'settings page '])).toBe('open the settings page')
  })
})

describe('withDictation', () => {
  it('puts the words after what is typed, one space apart', () => {
    expect(withDictation('', ' open the page ')).toBe('open the page')
    expect(withDictation('Please', 'open the page')).toBe('Please open the page')
    expect(withDictation('Please ', 'open the page')).toBe('Please open the page')
    expect(withDictation('One line\n', 'قطار 🚆 4711')).toBe('One line\nقطار 🚆 4711')
  })

  it('leaves what is typed alone when nothing was said', () => {
    expect(withDictation('Please', '  \n')).toBe('Please')
  })
})

describe('noTranscriberText', () => {
  it('says what a connection answered before what the person can do', () => {
    expect(noTranscriberText('Add one in Settings.')).toBe('Add one in Settings.')
    expect(noTranscriberText('Add one in Settings.', 'Acme has no speech-to-text endpoint (404).')).toBe('Acme has no speech-to-text endpoint (404). Add one in Settings.')
  })
})

describe('pickVoiceEngine', () => {
  const engine = (connectionSlug: string, more = {}) => ({ connectionSlug, connectionName: connectionSlug, model: 'm', format: 'wav' as const, ...more })
  it('takes the first that a budget at its end does not stop', () => {
    const budgetEnd = { scope: 'person', period: 'day', work: 'all', amountUsd: 1, resetsAt: '2027-01-01T00:00:00.000Z', timeZone: 'UTC' } as const
    expect(pickVoiceEngine([engine('a'), engine('b')])?.connectionSlug).toBe('a')
    expect(pickVoiceEngine([engine('a', { budgetEnd }), engine('own')])?.connectionSlug).toBe('own')
    expect(pickVoiceEngine([engine('a', { budgetEnd })])).toBeNull()
    expect(pickVoiceEngine([])).toBeNull()
  })
})
