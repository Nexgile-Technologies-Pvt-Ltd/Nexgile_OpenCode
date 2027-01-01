import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

/** The part of the audio thread that the worklet needs. */
const RATE = 1_280
type Processor = { process(inputs: Float32Array[][]): boolean }
let Capture!: new () => Processor
const sent: Float32Array[] = []
const world = globalThis as Record<string, unknown>

beforeAll(async () => {
  world.sampleRate = RATE
  world.AudioWorkletProcessor = class { port = { postMessage: (samples: Float32Array) => void sent.push(samples.slice()) } }
  world.registerProcessor = (_name: string, processor: typeof Capture) => { Capture = processor }
  await import('../capture-worklet.js')
})
afterAll(() => { for (const name of ['sampleRate', 'AudioWorkletProcessor', 'registerProcessor']) delete world[name] })

const block = (value: number) => new Float32Array(128).fill(value)

describe('what the microphone hears, handed on ten times a second', () => {
  test('several channels are one', () => {
    sent.length = 0
    expect(new Capture().process([[block(0.5), block(0.25)]])).toBe(true)
    expect(sent).toEqual([block(0.375)])
  })

  test('a microphone that gives nothing, as Firefox says it of a muted one, is silence and no end of the time', () => {
    sent.length = 0
    const capture = new Capture()
    for (const inputs of [[[block(0.5)]], [[]], [[]], [[block(0.25)]]]) expect(capture.process(inputs)).toBe(true)
    expect(sent).toEqual([block(0.5), block(0), block(0), block(0.25)])
  })
})
