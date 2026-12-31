import { describe, expect, test } from 'bun:test'
import type { Sound } from '../audio.ts'
import type { SpeechEngine, Turn } from '../engine.ts'
import { writeDown, type HeardLine, type Speakers, type Stretch, type WriteDownOptions } from '../write-down.ts'
import { engine, soundOf, type Said } from './meeting.ts'

async function all(sound: Sound, options: WriteDownOptions = {}, ears = engine): Promise<{ stretches: Stretch[]; speakers: Speakers }> {
  const run = writeDown(sound, ears, options)
  const stretches: Stretch[] = []
  for (;;) {
    const next = await run.next()
    if (next.done) return { stretches, speakers: next.value }
    stretches.push(next.value)
  }
}
const read = (lines: readonly HeardLine[], speakers: Speakers) => lines.map((l) => `${Math.round(l.start)}-${Math.round(l.end)} ${speakers[l.voice]}: ${l.text}`)

/** Two people take turns of 20 seconds with a pause of one second. */
const talk = (seconds: number, first = 0): Said[] => Array.from({ length: Math.floor((seconds - first) / 21) }, (_, i) => ({ start: first + i * 21, end: first + i * 21 + 20, who: 2 + (i % 2) * 2 }))

/** Takes whoever answers within half a second for the one before, as the real models do. */
const hasty: SpeechEngine = {
  ...engine,
  turns: (samples) =>
    engine.turns(samples).reduce<Turn[]>((turns, turn) => {
      const last = turns.at(-1)
      if (last && turn.start - last.end <= 0.5) last.end = turn.end
      else turns.push({ ...turn })
      return turns
    }, []),
}

describe('writing a recording down', () => {
  test('each line has its time, its speaker and its words', async () => {
    const { stretches, speakers } = await all(soundOf([{ start: 1, end: 12, who: 3 }, { start: 13, end: 30, who: 1 }, { start: 31, end: 45, who: 3 }], 50))
    expect(stretches).toHaveLength(1)
    expect(stretches[0]).toMatchObject({ from: 0, to: 50, seconds: 50 })
    expect(read(stretches[0]!.lines, speakers)).toEqual(['1-12 Speaker 1: [3]', '13-30 Speaker 2: [1]', '31-45 Speaker 1: [3]'])
  })

  test('a long recording is cut in pauses, and a person keeps their number in every stretch', async () => {
    const said = talk(600)
    const { stretches, speakers } = await all(soundOf(said, 600), { stretchSeconds: 100 })
    expect(stretches.length).toBeGreaterThan(5)
    // no turn is cut in two, and no second is heard twice or left out
    const lines = stretches.flatMap((s) => s.lines)
    expect(read(lines, speakers)).toEqual(said.map((s) => `${s.start}-${s.end} Speaker ${s.who / 2}: [${s.who}]`))
    expect(stretches.map((s) => s.from)).toEqual([0, ...stretches.slice(0, -1).map((s) => s.to)])
    expect(stretches.at(-1)!.to).toBe(600)
  })

  test('a run that goes on after another gives the same as one that did it all', async () => {
    const sound = soundOf(talk(400), 400)
    const whole = await all(sound, { stretchSeconds: 100 })
    const early = whole.stretches.slice(0, 2)
    const earlier = early.flatMap((s) => s.lines)
    const rest = await all(sound, { stretchSeconds: 100, from: early.at(-1)!.to, earlier: earlier.map(({ start, end, voice }) => ({ start, end, voice })) })
    expect(read([...earlier, ...rest.stretches.flatMap((s) => s.lines)], rest.speakers)).toEqual(read(whole.stretches.flatMap((s) => s.lines), whole.speakers))
    expect(rest.stretches[0]!.from).toBe(early.at(-1)!.to)
  })

  test('everything was written down before: only the speakers are said', async () => {
    const sound = soundOf(talk(90), 90)
    const whole = await all(sound)
    const again = await all(sound, { from: 90, earlier: whole.stretches[0]!.lines })
    expect(again).toEqual({ stretches: [], speakers: whole.speakers })
  })

  test('a speech without a pause is cut where a turn begins, or at the end', async () => {
    const { stretches } = await all(soundOf([{ start: 0, end: 130, who: 2 }, { start: 130, end: 300, who: 4 }], 300), { stretchSeconds: 200 })
    expect(stretches[0]!.to).toBeCloseTo(130, 1)
    const alone = await all(soundOf([{ start: 0, end: 300, who: 2 }], 300), { stretchSeconds: 200 })
    expect(alone.stretches.map((s) => s.to)).toEqual([200, 300])
    // the model takes half a minute at once
    expect(Math.max(...alone.stretches[0]!.lines.map((l) => l.end - l.start))).toBeLessThanOrEqual(28)
  })

  test('two people who answer each other at once stay two, in every stretch', async () => {
    // three answers without a pause, then one that is
    const said = talk(400).map((s, i) => ({ ...s, end: s.end + (i % 4 === 3 ? 0 : 0.7) }))
    const { stretches, speakers } = await all(soundOf(said, 400), { stretchSeconds: 200 }, hasty)
    expect(stretches.length).toBeGreaterThan(1)
    expect(read(stretches.flatMap((s) => s.lines), speakers)).toEqual(said.map((s) => `${s.start}-${Math.round(s.end)} Speaker ${s.who / 2}: [${s.who}]`))
  })

  test('one person whose voice sounds different after a pause stays one', async () => {
    // a short piece alone sounds like somebody else, as in a room with an echo
    const echo: SpeechEngine = { ...hasty, voice: (pieces) => (pieces.reduce((sum, piece) => sum + piece.length, 0) < 3 * 16_000 ? Float32Array.from([0, 0, 0, 0, 0, 1, 0.4]) : engine.voice(pieces)) }
    const said = [0, 20, 40].flatMap((at) => [{ start: at, end: at + 10, who: 2 }, { start: at + 10.3, end: at + 12, who: 2 }, { start: at + 12.3, end: at + 18, who: 2 }])
    const { stretches, speakers } = await all(soundOf(said, 60), {}, echo)
    expect(read(stretches[0]!.lines, speakers)).toEqual(['0-18 Speaker 1: [2]', '20-38 Speaker 1: [2]', '40-58 Speaker 1: [2]'])
  })

  test('silence has no line, and a word too short to tell its voice goes with the one before', async () => {
    expect(await all(soundOf([], 700))).toMatchObject({ speakers: {}, stretches: [{ lines: [] }, { lines: [] }, { lines: [] }] })
    const { stretches, speakers } = await all(soundOf([{ start: 1, end: 15, who: 2 }, { start: 16, end: 16.4, who: 5 }, { start: 17, end: 40, who: 4 }], 45))
    expect(read(stretches[0]!.lines, speakers)).toEqual(['1-16 Speaker 1: [2]', '17-40 Speaker 2: [4]'].map((l) => (l.startsWith('1-') ? expect.stringMatching(/^1-1[56] Speaker 1: /) : l)) as string[])
  })
})
