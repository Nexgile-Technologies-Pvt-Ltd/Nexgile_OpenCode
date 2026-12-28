import { describe, expect, test } from 'bun:test'
import { BadFrame, fileFrames, frameOf, FrameReader, MOST_BODY, MOST_HEAD } from '../frames.ts'

const raw = (size: number, head: string, body = ''): Buffer => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(size)
  return Buffer.concat([length, Buffer.from(head), Buffer.from(body)])
}
const head = (text: string, body = '') => raw(Buffer.byteLength(text), text, body)

describe('frames', () => {
  test('come out as they went in, in whatever pieces they arrive', () => {
    const all = Buffer.concat([frameOf({ is: 'ready' }), frameOf({ is: 'file', name: 'ä €.csv' }, Buffer.from('a;b\n1;2')), frameOf({ is: 'file', name: 'empty' }), frameOf({ is: 'ended', code: 0 })])
    const whole = new FrameReader().push(all).map(({ head: { bytes: _, ...rest }, body }) => [rest, Buffer.from(body).toString()])
    expect(whole).toEqual([[{ is: 'ready' }, ''], [{ is: 'file', name: 'ä €.csv' }, 'a;b\n1;2'], [{ is: 'file', name: 'empty' }, ''], [{ is: 'ended', code: 0 }, '']])
    for (const size of [1, 2, 3, 5, 17, 64]) {
      const reader = new FrameReader()
      const found = []
      for (let at = 0; at < all.byteLength; at += size) found.push(...reader.push(all.subarray(at, at + size)))
      expect(found.map(({ head: { bytes: _, ...rest }, body }) => [rest, Buffer.from(body).toString()])).toEqual(whole)
    }
  })

  test('a file has as many as it needs, and an empty one has one', () => {
    const sizes = (bytes: number) => new FrameReader().push(Buffer.concat([...fileFrames({ is: 'file' }, new Uint8Array(bytes))])).map(({ body }) => body.byteLength)
    expect(sizes(0)).toEqual([0])
    expect(sizes(MOST_BODY)).toEqual([MOST_BODY])
    expect(sizes(2 * MOST_BODY + 5)).toEqual([MOST_BODY, MOST_BODY, 5])
  })

  test('a body that is kept does not hold the memory of what came with it', () => {
    const [frame] = new FrameReader().push(Buffer.concat([frameOf({}, new Uint8Array(3)), new Uint8Array(3)]))
    expect(frame!.body.buffer.byteLength).toBe(3)
  })

  test.each([
    ['a head that is longer than one may be', raw(MOST_HEAD + 1, '')],
    ['a length that would take all the memory', raw(0xff_ff_ff_ff, '')],
    ['a body that is longer than one may be', head(`{"bytes":${MOST_BODY + 1}}`)],
    ['no length of the body', head('{}')],
    ['a length below nothing', head('{"bytes":-1}')],
    ['a length that is no whole number', head('{"bytes":1.5}')],
    ['a length as a text', head('{"bytes":"1"}')],
    ['no JSON', head('hello')],
    ['a list', head('[1]')],
    ['nothing', head('null')],
  ])('refuses %s', (_, bytes) => {
    expect(() => new FrameReader().push(bytes)).toThrow(BadFrame)
  })

  test('nothing is made that nobody would read', () => {
    expect(() => frameOf({ name: 'x'.repeat(MOST_HEAD) })).toThrow(BadFrame)
    expect(() => frameOf({}, new Uint8Array(MOST_BODY + 1))).toThrow(BadFrame)
  })
})
