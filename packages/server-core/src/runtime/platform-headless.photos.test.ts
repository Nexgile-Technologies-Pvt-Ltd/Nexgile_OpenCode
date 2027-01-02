// A photo from a telephone lies on its side, and only a note in the file says so. Whatever is made of it is upright.
import { describe, expect, test } from 'bun:test'
import { turnOf } from '@nexgile/shared/utils/photo'
import { madeUpPhoto, seenOf } from '@nexgile/shared/utils/photo-testing'
import { resizeImageForAPI, setImageProcessor } from '../services/image-utils'
import { createHeadlessPlatform } from './platform-headless'

const { imageProcessor } = createHeadlessPlatform()
const photoOf = async (notes: Parameters<typeof madeUpPhoto>[0]) => Buffer.from(await madeUpPhoto(notes))

describe('pictures of a workspace', () => {
  test.each([1, 2, 3, 4, 5, 6, 7, 8])('a photo that says %i is measured and shown as a person sees it', async (turn) => {
    const photo = await photoOf({ width: 300, height: 400, turn })
    expect(await imageProcessor.getMetadata(photo)).toEqual({ width: 300, height: 400, ...(turn > 1 && { isTurned: true }) })
    for (const opts of [{ format: 'jpeg' as const }, { resize: { width: 90, height: 90 } }]) {
      const made = new Uint8Array(await imageProcessor.process(photo, opts))
      expect(turnOf(made)).toBe(1)
      expect(await seenOf(made)).toMatchObject({ red: 'above left', ...(opts.resize ? { width: 68, height: 90 } : { width: 300, height: 400 }) })
    }
  })

  test('a large one that is made smaller for a model is upright, and as large as it says', async () => {
    setImageProcessor(imageProcessor)
    const made = (await resizeImageForAPI(await photoOf({ width: 3024, height: 4032, turn: 6 }), { isPhoto: true }))!
    expect(made).toMatchObject({ format: 'jpeg', width: 1176, height: 1568 })
    expect(await seenOf(new Uint8Array(made.buffer))).toEqual({ width: 1176, height: 1568, red: 'above left' })
  })
})
