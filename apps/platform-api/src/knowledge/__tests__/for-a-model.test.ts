// A picture as a model can look at it: upright, and not larger than a model takes
import { describe, expect, test } from 'bun:test'
import { imageInfo } from '@nexgile/file-readers/image-info'
import { turnOf } from '@nexgile/shared/utils/photo'
import { madeUpPhoto, seenOf } from '@nexgile/shared/utils/photo-testing'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { pictureForModel } from '../pictures/for-a-model.ts'

const given = (bytes: Uint8Array) => pictureForModel(bytes, imageInfo(bytes)!)

describe('a picture for a model', () => {
  test('one that is upright and small enough goes as it is', async () => {
    for (const as of ['jpeg', 'png', 'webp'] as const) {
      const photo = await madeUpPhoto({ as })
      expect(await given(photo)).toMatchObject({ bytes: photo, isChanged: false })
    }
  })

  test.each([2, 3, 4, 5, 6, 7, 8])('a photo that says %i is turned, and nothing of it says so any more', async (turn) => {
    const shown = (await given(await madeUpPhoto({ width: 300, height: 400, turn })))!
    expect(shown).toMatchObject({ isChanged: true, info: { width: 300, height: 400 } })
    expect(turnOf(shown.bytes)).toBe(1)
    expect(await seenOf(shown.bytes)).toEqual({ width: 300, height: 400, red: 'above left' })
  })

  test('48 million dots, more than 10 MB, and a side of more than 8,000 are made smaller', async () => {
    for (const notes of [{ width: 6048, height: 8064, turn: 6, bytes: 12_000_000 }, { width: 8064, height: 6048 }, { width: 3000, height: 4000, bytes: 4_000_000 }]) {
      const shown = (await given(await madeUpPhoto(notes)))!
      expect(shown.isChanged).toBe(true)
      expect(shown.bytes.byteLength).toBeLessThanOrEqual(SPECS_MCP_LIMITS.imageModelBytes)
      expect(Math.max(shown.info.width!, shown.info.height!)).toBe(2576)
      expect(await seenOf(shown.bytes)).toMatchObject({ red: 'above left' })
    }
  }, 20_000)

  test('a long picture of a screen stays a PNG, with its sharp lines', async () => {
    const long = await madeUpPhoto({ as: 'png', width: 900, height: 12_000 })
    expect((await given(long))!.info).toMatchObject({ contentType: 'image/png', width: 193, height: 2576 })
  })

  test('several at once are all answered', async () => {
    const photo = await madeUpPhoto({ width: 3000, height: 4000, turn: 6 })
    const all = await Promise.all(Array.from({ length: 8 }, () => given(photo)))
    expect(all.map((one) => one?.info.width)).toEqual(Array.from({ length: 8 }, () => 1932))
  }, 20_000)

  test('one that is too large to be opened, or too large and damaged, is not shown; one that is only damaged goes as it is', async () => {
    const photo = await madeUpPhoto({ width: 300, height: 400, turn: 6 })
    expect(await pictureForModel(photo, { contentType: 'image/jpeg', width: 12_000, height: 9_000 })).toBeNull()
    const damaged = photo.slice(0, 400)
    expect(await pictureForModel(damaged, { contentType: 'image/jpeg', width: 300, height: 400 })).toMatchObject({ bytes: damaged, isChanged: false })
    expect(await pictureForModel(damaged, { contentType: 'image/jpeg', width: 9000, height: 400 })).toBeNull()
  })
})
