/**
 * BRW-08: the recorder page's GIF encoder, run as the page runs it (its source as text). The file
 * is read back with a small GIF decoder: header, palette, loop, each frame's delay and pixels.
 * That a browser plays it, and the WebM path, are checked in the running app (browser-recording.e2e.ts).
 */
import { describe, expect, it } from 'bun:test'
import { GIF_ENCODER_SOURCE, RECORDER_SCRIPT } from '../recorder-page'

type Encoder = { addFrame(rgba: Uint8ClampedArray, at: number): boolean; finish(at: number): Uint8Array; frames: number }
const GifEncoder = new Function(`${GIF_ENCODER_SOURCE}; return GifEncoder`)() as new (w: number, h: number) => Encoder

/** Reads a GIF made by the encoder: its size, palette and frames (delay in ms, palette indices). */
function decodeGif(bytes: Uint8Array) {
  let p = 0
  const u8 = () => bytes[p++]!
  const u16 = () => { const v = bytes[p]! | (bytes[p + 1]! << 8); p += 2; return v }
  const header = String.fromCharCode(...bytes.subarray(0, 6)); p = 6
  const width = u16(); const height = u16()
  const packed = u8(); u8(); u8()
  const paletteSize = 2 << (packed & 7)
  const palette = bytes.subarray(p, p + paletteSize * 3); p += paletteSize * 3
  let loops = false
  const frames: { delayMs: number; indices: number[] }[] = []
  let delay = 0
  for (;;) {
    const block = u8()
    if (block === 0x3b) break
    if (block === 0x21) {
      const label = u8()
      if (label === 0xf9) { u8(); u8(); delay = u16() * 10; u8(); u8() }
      else {
        const size = u8()
        const app = String.fromCharCode(...bytes.subarray(p, p + size)); p += size
        if (app === 'NETSCAPE2.0') loops = true
        for (let n = u8(); n; n = u8()) p += n
      }
      continue
    }
    if (block !== 0x2c) throw new Error(`unexpected block ${block}`)
    u16(); u16(); const w = u16(); const h = u16(); u8()
    const minCodeSize = u8()
    const data: number[] = []
    for (let n = u8(); n; n = u8()) { data.push(...bytes.subarray(p, p + n)); p += n }
    // LZW decode
    const clear = 1 << minCodeSize; const eoi = clear + 1
    let codeSize = minCodeSize + 1; let dict: number[][] = []; let prev: number[] | null = null
    const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = []; dict[eoi] = []; codeSize = minCodeSize + 1; prev = null }
    reset()
    const out: number[] = []
    let bit = 0
    while (bit + codeSize <= data.length * 8) {
      let code = 0
      for (let i = 0; i < codeSize; i++, bit++) code |= ((data[bit >> 3]! >> (bit & 7)) & 1) << i
      if (code === clear) { reset(); continue }
      if (code === eoi) break
      let entry: number[]
      if (code < dict.length) entry = dict[code]!
      else if (prev) entry = [...prev, prev[0]!]
      else throw new Error('bad code')
      out.push(...entry)
      if (prev && dict.length < 4096) {
        dict.push([...prev, entry[0]!])
        if (dict.length >= (1 << codeSize) && codeSize < 12) codeSize++
      }
      prev = entry
    }
    expect(out.length).toBe(w * h)
    frames.push({ delayMs: delay, indices: out })
  }
  return { header, width, height, palette, loops, frames }
}

function solid(width: number, height: number, [r, g, b]: [number, number, number]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 255 }
  return px
}

describe('GIF encoder (BRW-08)', () => {
  it('writes a looping GIF89a whose frames keep their colours and timing; an unchanged frame only lengthens the last', () => {
    const enc = new GifEncoder(40, 30)
    expect(enc.addFrame(solid(40, 30, [255, 0, 0]), 0)).toBe(true)
    expect(enc.addFrame(solid(40, 30, [255, 0, 0]), 300)).toBe(false)
    expect(enc.addFrame(solid(40, 30, [0, 0, 255]), 700)).toBe(true)
    const gif = decodeGif(enc.finish(1_900))

    expect(gif.header).toBe('GIF89a')
    expect([gif.width, gif.height]).toEqual([40, 30])
    expect(gif.loops).toBe(true)
    expect(gif.frames.map(f => f.delayMs)).toEqual([700, 1200])
    const colour = (index: number) => Array.from(gif.palette.subarray(index * 3, index * 3 + 3))
    expect(colour(gif.frames[0]!.indices[0]!)).toEqual([255, 0, 0])
    expect(colour(gif.frames[1]!.indices[123]!)).toEqual([0, 0, 255])
    expect(new Set(gif.frames[0]!.indices).size).toBe(1)
  })

  it('compresses a large, busy frame past the 4096-code table and still decodes it exactly', () => {
    const width = 320; const height = 200
    const px = new Uint8ClampedArray(width * height * 4)
    let seed = 7
    for (let i = 0; i < px.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; px[i] = i % 4 === 3 ? 255 : seed & 0xff }
    const enc = new GifEncoder(width, height)
    enc.addFrame(px, 0)
    const bytes = enc.finish(100)
    const gif = decodeGif(bytes)
    expect(gif.frames).toHaveLength(1)
    // Same indices as the encoder's own mapping: decode it with the page's palette function
    const indices = new Function(`${GIF_ENCODER_SOURCE}; return gifIndices`)() as (rgba: Uint8ClampedArray, w: number, h: number) => Uint8Array
    expect(gif.frames[0]!.indices).toEqual(Array.from(indices(px, width, height)))
    expect(gif.frames[0]!.delayMs).toBe(500)
  })

  it('the page script defines the recorder and parses as a script', () => {
    expect(() => new Function(RECORDER_SCRIPT.replace(/window\./g, 'globalThis.'))).not.toThrow()
    expect(RECORDER_SCRIPT).toContain('MediaRecorder')
  })
})
