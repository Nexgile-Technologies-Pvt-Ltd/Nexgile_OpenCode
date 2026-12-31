import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { cropped, jpegOf, pngOf, ScreenPicture } from '../picture.ts'

const folder = mkdtempSync(join(tmpdir(), 'nx-screen-picture-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** An X window dump as Xvfb keeps it: 6 x 4 pixels in rows of 8, blue, green, red and a byte without meaning each. */
function dump(name: string, change: Partial<Record<number, number>> = {}): { path: string; paint(x: number, y: number, red: number, green: number, blue: number): void } {
  const [width, height, across, colours, headerBytes] = [6, 4, 8, 2, 160]
  const start = headerBytes + colours * 12
  const file = Buffer.alloc(start + across * 4 * height)
  const fields: Record<number, number> = { 0: headerBytes, 1: 7, 4: width, 5: height, 11: 32, 12: across * 4, 19: colours, ...change }
  for (const [index, value] of Object.entries(fields)) file.writeUInt32BE(value, Number(index) * 4)
  const path = join(folder, name)
  writeFileSync(path, file)
  return {
    path,
    paint(x, y, red, green, blue) {
      file.set([blue, green, red, 0x5a], start + (y * across + x) * 4)
      writeFileSync(path, file)
    },
  }
}

const pixel = (rgba: Buffer, width: number, x: number, y: number) => [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]

describe('ScreenPicture', () => {
  it('reads the pixels of the size the screen has now, from a dump that is larger', () => {
    const { path, paint } = dump('size')
    paint(1, 2, 10, 20, 30)
    const picture = new ScreenPicture(path)
    expect([picture.maxWidth, picture.maxHeight]).toEqual([6, 4])
    const pixels = picture.take({ width: 5, height: 3 })!
    expect([pixels.width, pixels.height, pixels.rgba.length]).toEqual([5, 3, 5 * 3 * 4])
    expect(pixel(pixels.rgba, 5, 1, 2)).toEqual([10, 20, 30, 255])
    expect(pixel(pixels.rgba, 5, 0, 0)).toEqual([0, 0, 0, 255])
    picture.close()
  })

  it('says when nothing changed since the last look, and forgets it when told', () => {
    const { path, paint } = dump('changed')
    const picture = new ScreenPicture(path)
    const size = { width: 6, height: 4 }
    expect(picture.take(size, true)).not.toBeNull()
    expect(picture.take(size, true)).toBeNull()
    expect(picture.take(size)).not.toBeNull()
    paint(5, 3, 1, 2, 3)
    expect(pixel(picture.take(size, true)!.rgba, 6, 5, 3)).toEqual([1, 2, 3, 255])
    expect(picture.take({ width: 5, height: 4 }, true)).not.toBeNull()
    expect(picture.take({ width: 5, height: 4 }, true)).toBeNull()
    picture.forget()
    expect(picture.take({ width: 5, height: 4 }, true)).not.toBeNull()
    picture.close()
  })

  it('refuses a dump of another form', () => {
    expect(() => new ScreenPicture(dump('depth', { 11: 16 }).path)).toThrow('has a form this runner does not read')
    expect(() => new ScreenPicture(dump('version', { 1: 6 }).path)).toThrow('has a form this runner does not read')
  })
})

describe('the picture\'s files', () => {
  const pixels = { rgba: Buffer.from(Array.from({ length: 40 * 20 }, (_, i) => [i % 256, 0, 200, 255]).flat()), width: 40, height: 20 }

  it('a JPEG fits the box and never grows', async () => {
    const small = await sharp(await jpegOf(pixels, { maxWidth: 20, maxHeight: 20, quality: 60 })).metadata()
    expect([small.format, small.width, small.height]).toEqual(['jpeg', 20, 10])
    const same = await sharp(await jpegOf(pixels, { maxWidth: 400, maxHeight: 400, quality: 60 })).metadata()
    expect([same.width, same.height]).toEqual([40, 20])
  })

  it('a PNG of an area has its pixels, and black where the area leaves the screen', async () => {
    const area = cropped(pixels, { x: -2, y: 18, width: 5, height: 4 })
    const { data, info } = await sharp(await pngOf(area)).raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height, info.channels]).toEqual([5, 4, 3])
    const at = (x: number, y: number) => [...data.subarray((y * 5 + x) * 3, (y * 5 + x) * 3 + 3)]
    expect(at(1, 0)).toEqual([0, 0, 0])
    expect(at(2, 0)).toEqual([(18 * 40) % 256, 0, 200])
    expect(at(4, 1)).toEqual([(19 * 40 + 2) % 256, 0, 200])
    expect(at(4, 2)).toEqual([0, 0, 0])
  })
})
