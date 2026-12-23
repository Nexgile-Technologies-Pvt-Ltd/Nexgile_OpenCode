import { describe, expect, test } from 'bun:test'
import { parseRequest, parseWorkerLine, REQUEST_MAX_BYTES, splitRequest, withRequest, type WriteDownRequest } from '../protocol.ts'

/** `bytes` in pieces of `size`. */
const pieces = (bytes: Uint8Array, size: number) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.byteLength; at += size) controller.enqueue(bytes.slice(at, at + size))
      controller.close()
    },
  })
const bytesOf = async (stream: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(stream).arrayBuffer())

const REQUEST: WriteDownRequest = { from: 612.25, earlier: [{ start: 1.5, end: 12, voice: 0 }, { start: 13, end: 20.125, voice: 3 }] }
const RECORDING = Uint8Array.from({ length: 5000 }, (_, i) => i % 251)

describe('the request and the recording in one body', () => {
  test.each([1, 7, 64, 4096, 100_000])('come apart as they were, in pieces of %d bytes', async (size) => {
    const body = await bytesOf(withRequest(REQUEST, pieces(RECORDING, 999)))
    const split = await splitRequest(pieces(body, size))
    expect(split!.request).toEqual(REQUEST)
    expect(await bytesOf(split!.recording)).toEqual(RECORDING)
  })

  test('a body that is not ours is refused', async () => {
    const withLength = (length: number, rest: Uint8Array) => {
      const body = new Uint8Array(4 + rest.byteLength)
      new DataView(body.buffer).setUint32(0, length)
      body.set(rest, 4)
      return pieces(body, 512)
    }
    const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
    expect(await splitRequest(pieces(new Uint8Array(0), 1))).toBeNull()
    expect(await splitRequest(pieces(new Uint8Array(3), 1))).toBeNull()
    expect(await splitRequest(withLength(50, new Uint8Array(10)))).toBeNull()
    expect(await splitRequest(withLength(REQUEST_MAX_BYTES + 1, RECORDING))).toBeNull()
    expect(await splitRequest(withLength(8, RECORDING))).toBeNull()
    const wrong = json({ from: -1, earlier: [] })
    expect(await splitRequest(withLength(wrong.byteLength, wrong))).toBeNull()
  })

  test('a request names times and voices only', () => {
    expect(parseRequest({ from: 0, earlier: [{ start: 1, end: 2, voice: 0, text: 'never needed' }] })).toEqual({ from: 0, earlier: [{ start: 1, end: 2, voice: 0 }] })
    for (const wrong of [null, 'x', {}, { from: Number.NaN, earlier: [] }, { from: 0, earlier: {} }, { from: 0, earlier: [{ start: 3, end: 2, voice: 0 }] }, { from: 0, earlier: [{ start: 1, end: 2, voice: 0.5 }] }, { from: 0, earlier: [null] }]) {
      expect(parseRequest(wrong)).toBeNull()
    }
  })
})

describe('the lines of the worker', () => {
  const stretch = { from: 0, to: 300, seconds: 900, lines: [{ start: 1, end: 2, voice: 0, text: 'Hello.' }] }

  test('are a stretch, the speakers or a failure', () => {
    expect(parseWorkerLine(JSON.stringify({ stretch }))).toEqual({ stretch })
    expect(parseWorkerLine('{"speakers":{"0":"Speaker 1","4":"Speaker 2"}}')).toEqual({ speakers: { 0: 'Speaker 1', 4: 'Speaker 2' } })
    expect(parseWorkerLine('{"failed":"no_speech"}')).toEqual({ failed: 'no_speech' })
  })

  test('a NUL in a text goes: the database takes none', () => {
    const line = parseWorkerLine(JSON.stringify({ stretch: { ...stretch, lines: [{ ...stretch.lines[0], text: 'a\0b' }] } }))
    expect(line).toMatchObject({ stretch: { lines: [{ text: 'ab' }] } })
  })

  test('anything else is no line of ours', () => {
    for (const line of ['', 'onnxruntime: a warning', '[]', '7', 'null', '{}', '{"failed":"because"}', '{"speakers":{"anna":"x"}}', '{"speakers":{"0":7}}', JSON.stringify({ stretch: { ...stretch, to: 0 } }), JSON.stringify({ stretch: { ...stretch, lines: [{ start: 1, end: 2, voice: 0 }] } })]) {
      expect(parseWorkerLine(line)).toBeNull()
    }
  })
})
