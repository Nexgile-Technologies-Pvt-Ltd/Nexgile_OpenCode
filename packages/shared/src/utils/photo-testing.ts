/** Made-up photos as telephones save them, for tests. The corner above on the left is red, the rest is blue, so a test sees which way up one is. */
import { inflateSync } from 'node:zlib'

export interface PhotoNotes {
  /** As whoever looks at it sees it. */
  width?: number
  height?: number
  /** 1 to 8, as in EXIF. The dots are written as the sensor saw them: whoever reads the value sees the photo upright. */
  turn?: number
  /** What nobody thinks of: the place, the owner, the number of the camera, and a film behind the photo. All of it has a `SECRET` in it. */
  tells?: boolean
  taken?: string
  offset?: string
  little?: boolean
  /** At least so many bytes: a real photo has more in it than two colours. Only for a JPEG. */
  bytes?: number
  as?: 'jpeg' | 'png' | 'webp'
}

/** It stands in each thing that `tells` writes. */
export const SECRET = 'KESTREL-7'

const FEW = 16

/** Where the dot of the sensor is for whoever looks at the photo upright. */
const SEEN: ReadonlyArray<(x: number, y: number, w: number, h: number) => [number, number]> = [
  (x, y) => [x, y], (x, y, w) => [w - 1 - x, y], (x, y, w, h) => [w - 1 - x, h - 1 - y], (x, y, _w, h) => [x, h - 1 - y],
  (x, y) => [y, x], (x, y, w) => [w - 1 - y, x], (x, y, w, h) => [w - 1 - y, h - 1 - x], (x, y, _w, h) => [y, h - 1 - x],
]

type Value = { type: 2 | 3 | 4 | 5; values: string | number[] }
type Directory = Array<[tag: number, value: Value]>
/** A block of EXIF with these directories. A value `[-1]` of the first one stands for where the next directory is. */
function exifOf(little: boolean, directories: readonly Directory[]): Uint8Array {
  const sizes = { 2: 1, 3: 2, 4: 4, 5: 8 } as const
  const lengthOf = ({ type, values }: Value) => (typeof values === 'string' ? values.length + 1 : (type === 5 ? values.length / 2 : values.length) * sizes[type])
  const starts: number[] = []
  let length = 8
  for (const directory of directories) {
    starts.push(length)
    length += 6 + directory.length * 12 + directory.reduce((sum, [, value]) => sum + (lengthOf(value) > 4 ? lengthOf(value) + (lengthOf(value) % 2) : 0), 0)
  }
  const out = new Uint8Array(length)
  const view = new DataView(out.buffer)
  view.setUint16(0, little ? 0x4949 : 0x4d4d)
  view.setUint16(2, 42, little)
  view.setUint32(4, 8, little)
  let next = 1
  directories.forEach((directory, d) => {
    let data = starts[d]! + 6 + directory.length * 12
    view.setUint16(starts[d]!, directory.length, little)
    directory.forEach(([tag, value], i) => {
      const at = starts[d]! + 2 + i * 12
      const bytes = lengthOf(value)
      view.setUint16(at, tag, little)
      view.setUint16(at + 2, value.type, little)
      view.setUint32(at + 4, bytes / sizes[value.type], little)
      const to = bytes > 4 ? data : at + 8
      if (bytes > 4) view.setUint32(at + 8, to, little)
      if (bytes > 4) data += bytes + (bytes % 2)
      if (typeof value.values === 'string') for (let c = 0; c < value.values.length; c++) out[to + c] = value.values.charCodeAt(c)
      else value.values.forEach((one, v) => (value.type === 3 ? view.setUint16(to + v * 2, one, little) : view.setUint32(to + v * 4, one === -1 ? starts[next++]! : one, little)))
    })
  })
  return out
}

const text = (values: string): Value => ({ type: 2, values })
const ascii = (words: string): Uint8Array => new TextEncoder().encode(words)
const joined = (pieces: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.concat(pieces))
const segment = (marker: number, data: Uint8Array): Uint8Array => joined([Uint8Array.of(0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff), data])

export async function madeUpPhoto({ width = 48, height = 64, turn = 1, tells = false, taken, offset, little = false, bytes = 0, as = 'jpeg' }: PhotoNotes = {}): Promise<Uint8Array<ArrayBuffer>> {
  const [w, h] = turn > 4 ? [height, width] : [width, height]
  // a few dots, and then as large as it should be
  const dots = new Uint8Array(54 + FEW * FEW * 3)
  const bmp = new DataView(dots.buffer)
  // the head of a BMP file: its size, where its dots begin, and a picture with 24 bits a dot whose first line is the one above
  dots.set([0x42, 0x4d])
  for (const [at, value] of [[2, dots.length], [10, 54], [14, 40], [18, FEW], [22, -FEW], [34, FEW * FEW * 3]] as const) bmp.setInt32(at, value, true)
  bmp.setInt16(26, 1, true)
  bmp.setInt16(28, 24, true)
  for (let y = 0; y < FEW; y++) {
    for (let x = 0; x < FEW; x++) {
      const [seenX, seenY] = SEEN[turn - 1]!(x, y, FEW, FEW)
      dots.set(seenX < FEW / 2 && seenY < FEW / 2 ? [30, 30, 220] : [200, 60, 40], 54 + (y * FEW + x) * 3)
    }
  }
  const png = await new Bun.Image(dots).resize(w, h, { fit: 'fill' }).png().bytes()
  const main: Directory = [[0x0112, { type: 3, values: [turn] }]]
  const more: Directory = []
  const place: Directory = [
    [0x0001, text('N')], [0x0002, { type: 5, values: [52, 1, 31, 1, 12, 1] }], [0x0003, text('E')], [0x0004, { type: 5, values: [13, 1, 24, 1, 18, 1] }],
    [0x001c, text(`Street ${SECRET}`)],
  ]
  if (taken) {
    main.push([0x0132, text(taken)])
    more.push([0x9003, text(taken)])
  }
  if (offset) more.push([0x9011, text(offset)])
  if (tells) {
    main.unshift([0x010f, text(`Camera ${SECRET}`)])
    main.push([0x013b, text(`Mia Example ${SECRET}`)])
    more.push([0xa431, text(`Number ${SECRET}`)])
  }
  main.push([0x8769, { type: 4, values: [-1] }])
  if (tells) main.push([0x8825, { type: 4, values: [-1] }])
  const exif = exifOf(little, tells ? [main, more, place] : [main, more])
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description exif:GPSLatitude="52,31.2N" photoshop:City="${SECRET}"/></x:xmpmeta>`
  if (as === 'jpeg') {
    const jpeg = await new Bun.Image(png).jpeg({ quality: 90 }).bytes()
    return joined([
      jpeg.subarray(0, 2), segment(0xe1, joined([ascii('Exif\0\0'), exif])),
      ...(tells ? [segment(0xe1, ascii(`http://ns.adobe.com/xap/1.0/\0${xmp}`)), segment(0xed, ascii(`Photoshop 3.0\0${SECRET}`))] : []),
      ...Array.from({ length: Math.ceil(Math.max(0, bytes - jpeg.length) / 65_000) }, () => segment(0xfe, new Uint8Array(65_000).fill(7))),
      jpeg.subarray(2), ...(tells ? [ascii(`\0\0\0\x18ftypmp42 a film with sound ${SECRET}`)] : []),
    ])
  }
  if (as === 'png') {
    const chunk = (name: string, data: Uint8Array): Uint8Array => {
      const inside = joined([ascii(name), data])
      const [length, sum] = [new Uint8Array(4), new Uint8Array(4)]
      new DataView(length.buffer).setUint32(0, data.length)
      new DataView(sum.buffer).setUint32(0, Bun.hash.crc32(inside))
      return joined([length, inside, sum])
    }
    return joined([png.subarray(0, 33), chunk('eXIf', exif), chunk('tEXt', ascii('mxfile\0the source of a drawing')), ...(tells ? [chunk('iTXt', ascii(`XML:com.adobe.xmp\0\0\0\0\0${xmp}`))] : []), png.subarray(33)])
  }
  const webp = await new Bun.Image(png).webp({ quality: 90 }).bytes()
  const part = (name: string, data: Uint8Array): Uint8Array => joined([ascii(name), Uint8Array.of(data.length & 0xff, data.length >> 8, 0, 0), data, new Uint8Array(data.length % 2)])
  const about = Uint8Array.of(0x08 | (tells ? 0x04 : 0), 0, 0, 0, (w - 1) & 0xff, (w - 1) >> 8, 0, (h - 1) & 0xff, (h - 1) >> 8, 0)
  const body = joined([ascii('WEBP'), part('VP8X', about), webp.subarray(ascii('RIFFxxxxWEBP').length), part('EXIF', exif), ...(tells ? [part('XMP ', ascii(xmp))] : [])])
  const size = new Uint8Array(4)
  new DataView(size.buffer).setUint32(0, body.length, true)
  return joined([ascii('RIFF'), size, body])
}

/** How a photo looks to whoever reads which way up it is: its size, and which of its four corners is the red one. */
export async function seenOf(photo: Uint8Array): Promise<{ width: number; height: number; red: string }> {
  const upright = await new Bun.Image(photo).png().bytes()
  const { width, height } = await new Bun.Image(upright).metadata()
  const four = await new Bun.Image(upright).resize(2, 2, { fit: 'fill' }).png().bytes()
  const view = new DataView(four.buffer, four.byteOffset, four.byteLength)
  const packed: Uint8Array[] = []
  for (let at = 8; at + 12 <= four.length; at += 12 + view.getUint32(at)) if (view.getUint32(at + 4) === 0x49444154) packed.push(four.subarray(at + 8, at + 8 + view.getUint32(at)))
  const lines = inflateSync(Buffer.concat(packed))
  const samples = lines.length / 4 > 4 ? 4 : 3
  const stride = 1 + 2 * samples
  for (let y = 0; y < 2; y++) {
    const kind = lines[y * stride]!
    for (let i = 1; i < stride; i++) {
      const at = y * stride + i
      const left = i > samples ? lines[at - samples]! : 0
      const up = y > 0 ? lines[at - stride]! : 0
      const before = y > 0 && i > samples ? lines[at - stride - samples]! : 0
      const [a, b, c] = [Math.abs(up - before), Math.abs(left - before), Math.abs(left + up - 2 * before)]
      lines[at]! += [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : before][kind]!
    }
  }
  const redOf = (x: number, y: number): number => lines[y * stride + 1 + x * samples]!
  const corners = [['above left', redOf(0, 0)], ['above right', redOf(1, 0)], ['below left', redOf(0, 1)], ['below right', redOf(1, 1)]] as const
  return { width, height, red: corners.reduce((most, one) => (one[1] > most[1] ? one : most))[0] }
}
