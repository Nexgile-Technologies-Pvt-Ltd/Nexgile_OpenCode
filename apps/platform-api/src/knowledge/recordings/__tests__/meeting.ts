/** A made-up meeting for the tests of recordings: each speaker is a loudness of their own, and what they say is counted. */
import { SAMPLE_RATE, type Sound } from '../audio.ts'
import type { SpeechEngine, Turn } from '../engine.ts'

export interface Said {
  /** From second `start` to second `end`. */
  start: number
  end: number
  /** 1 to 6. */
  who: number
}

const level = (who: number) => who / 10
const speakerAt = (sample: number) => Math.round(sample * 10)

export function soundOf(said: readonly Said[], seconds: number): Sound & { reads: Array<[number, number]> } {
  const reads: Array<[number, number]> = []
  return {
    seconds,
    reads,
    async read(from, to) {
      reads.push([from, to])
      const samples = new Float32Array(Math.round((to - from) * SAMPLE_RATE))
      for (const { start, end, who } of said) samples.fill(level(who), Math.max(0, Math.round((start - from) * SAMPLE_RATE)), Math.max(0, Math.round((end - from) * SAMPLE_RATE)))
      return samples
    },
    async close() {},
  }
}

/** Hears who speaks by the loudness, and says so: `[2]` for the second speaker. */
export const engine: SpeechEngine = {
  turns(samples) {
    const turns: Turn[] = []
    let start = 0
    for (let i = 1; i <= samples.length; i++) {
      if (i < samples.length && samples[i] === samples[start]) continue
      // the numbers of a diarization mean nothing outside its answer
      if (samples[start]! > 0) turns.push({ start: start / SAMPLE_RATE, end: i / SAMPLE_RATE, speaker: 10 - speakerAt(samples[start]!) })
      start = i
    }
    return turns
  },
  voice(pieces) {
    const vector = new Float32Array(7)
    for (const piece of pieces) for (let i = 0; i < piece.length; i += 160) vector[speakerAt(piece[i]!)]! += 1
    vector[0] = 0
    return vector.some((x) => x > 0) ? vector : null
  },
  words(samples) {
    const heard = new Set(Array.from(samples.filter((_, i) => i % 160 === 0), speakerAt))
    heard.delete(0)
    return heard.size > 0 ? `[${[...heard].join('')}]` : ''
  },
}
