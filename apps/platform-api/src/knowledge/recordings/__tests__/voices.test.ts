import { describe, expect, test } from 'bun:test'
import { likeness, people, voiceOf, type Voice } from '../voices.ts'

/** A voice near the axis `axis`; `off` moves it towards the next one. */
const voice = (axis: number, seconds: number, off = 0): Voice => {
  const vector = new Float32Array(6)
  vector[axis] = 1
  vector[(axis + 1) % 6] = off
  return { vector, seconds }
}

describe('who speaks', () => {
  test('voices that are alike are one person, whatever their loudness', () => {
    const loud = voice(0, 20)
    loud.vector = loud.vector!.map((x) => x * 40)
    expect(people([loud, voice(2, 30), voice(0, 15, 0.4), voice(2, 12, 0.3)])).toEqual([0, 1, 0, 1])
  })

  test('a few seconds that are like nobody are a person, a cough is not', () => {
    const [anna, ben] = [voice(0, 60), voice(2, 60)]
    // 5 seconds of a voice of its own; 2 seconds of one
    expect(people([anna, ben, voice(4, 5)])).toEqual([0, 1, 2])
    expect(people([anna, ben, voice(1, 2, 0.6)])).toEqual([0, 1, 1])
  })

  test('5 seconds that are a little like somebody are taken for them, unless little is kept', () => {
    const little: Voice = { vector: Float32Array.from([0.45, 0, 0, 1, 0, 0]), seconds: 5 }
    expect(people([voice(0, 60), voice(2, 60), little])).toEqual([0, 1, 0])
    expect(people([voice(0, 60), voice(2, 60), little], { keepLittle: true })).toEqual([0, 1, 2])
  })

  test('nobody speaks long: everybody counts', () => {
    expect(people([voice(0, 2), voice(2, 2)])).toEqual([0, 1])
  })

  test('a voice nobody could hear has no person', () => {
    expect(people([voice(0, 20), { vector: null, seconds: 0.4 }])).toEqual([0, null])
    expect(people([{ vector: null, seconds: 1 }])).toEqual([null])
    expect(people([])).toEqual([])
  })

  test('the voice of several turns is weighed by their length', () => {
    const both = voiceOf([voice(0, 30), voice(1, 10), { vector: null, seconds: 2 }])
    expect(both.seconds).toBe(42)
    expect(likeness(both.vector!, voice(0, 1).vector!)).toBeGreaterThan(likeness(both.vector!, voice(1, 1).vector!))
    expect(voiceOf([{ vector: null, seconds: 3 }])).toEqual({ vector: null, seconds: 3 })
  })
})
