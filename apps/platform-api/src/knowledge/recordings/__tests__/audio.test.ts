/** `fixtures/beep.*`: a second of silence, a second of 440 Hz and a second of silence, made with ffmpeg; `silent-film.mp4` has no sound. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSound, SAMPLE_RATE, SoundProblem } from '../audio.ts'

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'recording-audio-'))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

const fixture = (name: string) => join(import.meta.dir, 'fixtures', name)
const loudness = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / (samples.length || 1))

/** A WAV file: `channels` of 16-bit samples, each 0.5 from second 1 to second 2 in the first channel only. */
function wav(rate: number, channels: number, seconds: number): Uint8Array {
  const frames = rate * seconds
  const data = new DataView(new ArrayBuffer(44 + frames * channels * 2))
  const text = (at: number, word: string) => [...word].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  data.setUint32(4, data.byteLength - 8, true)
  text(8, 'WAVEfmt ')
  data.setUint32(16, 16, true)
  data.setUint16(20, 1, true)
  data.setUint16(22, channels, true)
  data.setUint32(24, rate, true)
  data.setUint32(28, rate * channels * 2, true)
  data.setUint16(32, channels * 2, true)
  data.setUint16(34, 16, true)
  text(36, 'data')
  data.setUint32(40, frames * channels * 2, true)
  for (let i = rate; i < Math.min(rate * 2, frames); i++) data.setInt16(44 + i * channels * 2, 16_384, true)
  return new Uint8Array(data.buffer)
}

describe('the sound of a recording', () => {
  test.each(['beep.mp3', 'beep.m4a', 'beep.mp4'])('%s is read as one channel at 16,000 samples a second', async (name) => {
    const sound = await openSound(fixture(name))
    expect(sound.seconds).toBeGreaterThan(2.9)
    expect(sound.seconds).toBeLessThan(3.2)
    const samples = await sound.read(0, 3)
    expect(samples).toHaveLength(3 * SAMPLE_RATE)
    const [before, beep, after] = [0.1, 1.1, 2.15].map((from) => loudness(samples.slice(from * SAMPLE_RATE, (from + 0.8) * SAMPLE_RATE)))
    expect(before).toBeLessThan(0.002)
    expect(beep).toBeGreaterThan(0.05)
    expect(after).toBeLessThan(0.002)
    // 440 waves a second go through zero 880 times
    const tone = samples.slice(1.1 * SAMPLE_RATE, 1.9 * SAMPLE_RATE)
    const crossings = tone.filter((x, i) => i > 0 && x >= 0 !== tone[i - 1]! >= 0).length
    expect(crossings / 0.8).toBeGreaterThan(860)
    expect(crossings / 0.8).toBeLessThan(900)
    await sound.close()
  })

  test('a stretch from the middle is the same sound as in the whole', async () => {
    const sound = await openSound(fixture('beep.mp3'))
    const whole = await sound.read(0, 3)
    const middle = await sound.read(1.25, 1.75)
    const same = whole.slice(1.25 * SAMPLE_RATE, 1.75 * SAMPLE_RATE)
    expect(middle).toHaveLength(same.length)
    expect(loudness(middle.map((x, i) => x - same[i]!))).toBeLessThan(0.01 * loudness(same))
    await sound.close()
  })

  test.each([
    [8_000, 1],
    [44_100, 2],
    [48_000, 6],
  ])('a WAV file of %d samples a second and %d channels', async (rate, channels) => {
    const path = join(dir, `${rate}-${channels}.wav`)
    await Bun.write(path, wav(rate, channels, 3))
    const sound = await openSound(path)
    expect(sound.seconds).toBeCloseTo(3, 2)
    const samples = await sound.read(0, 3)
    // the mean of the channels, of which one has sound
    expect(samples[1.5 * SAMPLE_RATE]).toBeCloseTo(0.5 / channels, 2)
    expect(samples[0.5 * SAMPLE_RATE]).toBeCloseTo(0, 3)
    await sound.close()
  })

  test('a video without sound says so, and what is no recording cannot be read', async () => {
    const reasonOf = async (path: string) => {
      const problem = await openSound(path).then(
        () => null,
        (err: unknown) => err,
      )
      return problem instanceof SoundProblem ? problem.reason : problem
    }
    expect(await reasonOf(fixture('silent-film.mp4'))).toBe('no_sound')
    const other = join(dir, 'notes.mp3')
    await Bun.write(other, 'These are the notes of our meeting, not a recording.\n'.repeat(50))
    expect(await reasonOf(other)).toBe('cannot_read')
    await Bun.write(other, '')
    expect(await reasonOf(other)).toBe('cannot_read')
    // cut off in its first kilobyte
    const cut = join(dir, 'cut.m4a')
    await Bun.write(cut, (await Bun.file(fixture('beep.m4a')).bytes()).slice(0, 900))
    expect(await reasonOf(cut)).toBe('cannot_read')
  })
})
