/** A picture for somebody who looks at it: the same as in the file, in its colours, and nothing else of the file. */
import { describe, expect, test } from 'bun:test'
import { greyOf, showDots, showPicture } from '../index.ts'
import { dotsOfPng } from '../picture.ts'
import { madeUpPicture } from '../testing.ts'

const dotsIn = async (picture: Uint8Array) => dotsOfPng(await new Bun.Image(picture).png({ compressionLevel: 0 }).bytes())
/** One colour, and a red square in the middle. */
function sheet(width: number, height: number) {
  const data = new Uint8Array(width * height * 4).fill(255)
  for (let y = height / 2 - 20; y < height / 2 + 20; y++) for (let x = width / 2 - 20; x < width / 2 + 20; x++) data.set([220, 0, 0, 255], (y * width + x) * 4)
  return { data, width, height, channels: 4 as const }
}

describe('a picture', () => {
  test.each([['photo-24.jpg', 1], ['photo.heic', 1], ['two-pages.tif', 2], ['fax.tif', 1]])('%s has the form that its words have their places in', async (name, page) => {
    const file = await madeUpPicture(name).bytes()
    const [grey, shown] = [await greyOf(file, page), await showPicture(file, page, { mostSide: 800 })]
    expect([Math.max(shown.width, shown.height), (await new Bun.Image(shown.bytes).metadata()).format]).toEqual([800, 'webp'])
    expect(shown.width / shown.height).toBeCloseTo(grey.width / grey.height, 2)
  }, 20_000)

  test('keeps its colours, and a small one its size', async () => {
    const shown = await showDots(sheet(200, 100), { mostSide: 2000 })
    const { data, width, channels } = await dotsIn(shown.bytes)
    expect([shown.width, shown.height]).toEqual([200, 100])
    const [red, green] = data.subarray((50 * width + 100) * channels)
    expect([red! > 180, green! < 60]).toEqual([true, true])
  })

  test('says nothing of where and with what it was taken', async () => {
    const jpeg = await new Bun.Image(await madeUpPicture('photo-24.jpg').bytes()).resize(300).jpeg().bytes()
    // the part of a photo in which a phone writes its place and its name
    const note = new TextEncoder().encode('Exif\0\0GPS 48.2082 N 16.3738 E, phone of Ada Example')
    const withPlace = Buffer.concat([jpeg.subarray(0, 2), new Uint8Array([0xff, 0xe1, (note.length + 2) >> 8, (note.length + 2) & 255]), note, jpeg.subarray(2), new TextEncoder().encode('something behind the picture')])
    expect(withPlace.toString('latin1')).toContain('Ada Example')
    const { bytes } = await showPicture(withPlace, 1, { mostSide: 1000 })
    expect(Buffer.from(bytes).toString('latin1')).not.toMatch(/Exif|EXIF|GPS|Ada|behind/)
  })
})

test('a place that nobody may see is black, also in a turned picture, and what is beside it stays', async () => {
  const covers = (angle: number) => ({ of: { width: 200, height: 200, angle }, places: [{ x: 100, y: 100, w: 60, h: 20 }] })
  const greyAt = async (angle: number, points: Array<[x: number, y: number]>) => {
    // half as large as the picture in which the place was found
    const paper = { data: new Uint8Array(400 * 400).fill(255), width: 400, height: 400, channels: 1 as const }
    const { data, width, channels } = await dotsIn((await showDots(paper, { mostSide: 100, covers: covers(angle) })).bytes)
    return points.map(([x, y]) => (data[(y * width + x) * channels]! < 60 ? 'black' : data[(y * width + x) * channels]! > 200 ? 'white' : 'between'))
  }
  // 100 dots wide now: the word lies from 35 to 65, and from 45 to 55
  expect(await greyAt(0, [[50, 50], [37, 50], [63, 50], [50, 35], [50, 65], [25, 50]])).toEqual(['black', 'black', 'black', 'white', 'white', 'white'])
  expect(await greyAt(90, [[50, 50], [50, 37], [50, 63], [35, 50], [65, 50], [50, 25]])).toEqual(['black', 'black', 'black', 'white', 'white', 'white'])
})

test('a page that lies on its side is shown upright, as a JPEG for a model', async () => {
  // black in its upper left corner when it is upright
  const at = async (turned: number, black: [x: number, y: number]) => {
    const data = new Uint8Array(120 * 80).fill(255)
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) data[(black[1] + y) * 120 + black[0] + x] = 0
    const shown = await showDots({ data, width: 120, height: 80, channels: 1 }, { mostSide: 500, turned, as: 'jpeg' })
    expect((await new Bun.Image(shown.bytes).metadata()).format).toBe('jpeg')
    const dots = await dotsIn(shown.bytes)
    return [shown.width, shown.height, dots.data[(10 * dots.width + 10) * dots.channels]! < 60]
  }
  expect(await at(3, [0, 0])).toEqual([120, 80, true])
  // turned by a quarter with the clock: what was in the upper left corner lies in the upper right one
  expect(await at(88, [100, 0])).toEqual([80, 120, true])
  expect(await at(-90, [0, 60])).toEqual([80, 120, true])
  expect(await at(180, [100, 60])).toEqual([120, 80, true])
})

test('one that is damaged, or has no such page, is not shown', async () => {
  const tiff = await madeUpPicture('two-pages.tif').bytes()
  await expect(showPicture(tiff, 3, { mostSide: 100 })).rejects.toThrow('no such page')
  await expect(showPicture(new Uint8Array([1, 2, 3]), 1, { mostSide: 100 })).rejects.toThrow()
})
