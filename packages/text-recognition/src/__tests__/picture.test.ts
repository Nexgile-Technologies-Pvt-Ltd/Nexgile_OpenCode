/** From a file to grey dots: every kind of picture that a phone, a scanner or a fax machine writes. */
import { describe, expect, test } from 'bun:test'
import { deflateSync } from 'node:zlib'
import { type Grey, greyOf, openPageReader, pagesOfPicture } from '../index.ts'

const fixture = (name: string) => Bun.file(new URL(`./fixtures/${name}`, import.meta.url)).bytes()
const sizeOf = ({ width, height }: Grey) => [width, height]

/** A white PNG with a black corner at the left top. */
function pngOf(width: number, height: number): Uint8Array {
  const lines = Buffer.alloc((width + 1) * height, 255)
  for (let y = 0; y < height; y++) lines.fill(0, y * (width + 1), y * (width + 1) + (y < height / 4 ? 1 + width / 4 : 1))
  const chunk = (name: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(name), data])
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(data.length)
    sum.writeUInt32BE(Bun.hash.crc32(body))
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 0, 0, 0, 0], 8)
  return new Uint8Array(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(lines)), chunk('IEND', new Uint8Array())]))
}
/** The same photo, which says that the camera was held upright (EXIF orientation 6). */
async function heldUpright(png: Uint8Array): Promise<Uint8Array> {
  const jpeg = await new Bun.Image(png).jpeg({ quality: 90 }).bytes()
  const exif = Buffer.from('ffe10022457869660000 4d4d002a00000008 0001 0112 0003 00000001 00060000 00000000'.replaceAll(' ', ''), 'hex')
  return new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]))
}

describe('a picture', () => {
  test('comes the way up in which it was taken', async () => {
    const plain = await greyOf(pngOf(400, 200))
    expect([sizeOf(plain), plain.data[0], plain.data.at(-1)]).toEqual([[400, 200], 0, 255])
    const upright = await greyOf(await heldUpright(pngOf(400, 200)))
    // the left top corner is at the right now
    expect([sizeOf(upright), upright.data[0]! > 200, upright.data[199]! < 50]).toEqual([[200, 400], true, true])
  })

  test('is made smaller when it has more dots than anybody needs, and is not opened when it has far too many', async () => {
    const [width, height] = sizeOf(await greyOf(pngOf(8_000, 6_000)))
    expect([width! * height! <= 25_000_000, width! * height! > 24_900_000, Math.abs(width! / height! - 4 / 3) < 0.01]).toEqual([true, true, true])
    expect(await greyOf(pngOf(10_000, 9_000)).catch((error: Error) => error.constructor.name)).not.toHaveProperty('data')
  }, 30_000)

  test('of another kind, or cut off, is none', async () => {
    for (const file of [new TextEncoder().encode('no picture'), new Uint8Array(), pngOf(40, 40).subarray(0, 60), (await fixture('photo.heic')).subarray(0, 900), (await fixture('fax.tif')).subarray(0, 40)]) expect(await greyOf(file).then(() => 'opened', () => 'none')).toBe('none')
  })
})

describe('a TIFF', () => {
  test('has several pages, and each is opened alone', async () => {
    const file = await fixture('two-pages.tif')
    expect(pagesOfPicture(file)).toBe(2)
    expect([sizeOf(await greyOf(file, 1)), sizeOf(await greyOf(file, 2))]).toEqual([[1654, 2339], [2339, 1654]])
    expect(await greyOf(file, 3).then(() => 'opened', () => 'none')).toBe('none')
  })

  test('of a fax machine has half of the lines, and is drawn as the paper was', async () => {
    const { width, height } = await greyOf(await fixture('fax.tif'))
    expect([width, Math.abs(height - 1202 * (204 / 98)) < 2]).toEqual([1700, true])
  })

  test('whose list of pages goes in a circle, or out of the file, ends', async () => {
    const file = (await fixture('two-pages.tif')).slice()
    const view = new DataView(file.buffer)
    const first = view.getUint32(4, true)
    const next = first + 2 + view.getUint16(first, true) * 12
    view.setUint32(next, first, true)
    expect(pagesOfPicture(file)).toBe(1)
    view.setUint32(next, 4_000_000_000, true)
    expect(pagesOfPicture(file)).toBe(1)
    view.setUint32(4, 4_000_000_000, true)
    expect(pagesOfPicture(file)).toBe(0)
    expect(pagesOfPicture(new TextEncoder().encode('II*\0'))).toBe(1)
  })
})

test('a photo of a phone (HEIC) and a fax are read', async () => {
  const reader = await openPageReader(['eng', 'deu'], null)
  const wordsOf = async (name: string) => reader.read(await greyOf(await fixture(name))).lines.flat(2).filter(({ isSure }) => isSure).map(({ text }) => text)
  for (const name of ['photo.heic', 'fax.tif']) expect(await wordsOf(name)).toEqual(expect.arrayContaining(['Kestrel', 'Rechnungsnummer', 'RE501645', '2026']))
}, 60_000)
