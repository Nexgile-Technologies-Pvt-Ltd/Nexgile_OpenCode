/**
 * KB-1: what a knowledge image's bytes are (image-info.ts) and the text the ingest job indexes for it (ingest.ts's
 * `checkImage` and `imageText`), on the four fixture images (made with sharp) and on the corner cases a tester tries:
 * a renamed file of another type, an SVG, truncated and empty bytes, a JPEG whose size marker comes after other
 * segments, a GIF and both WebP flavours.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ExtractError } from '../extractor.ts'
import { humanBytes, imageInfo } from '@nexgile/file-readers/image-info'
import { checkImage, imageText } from '../ingest.ts'

const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', name)))

describe('imageInfo', () => {
  test('the four fixtures: their type and their size in pixels', () => {
    expect(imageInfo(fixture('checkout-screen.png'))).toEqual({ contentType: 'image/png', width: 1440, height: 900 })
    expect(imageInfo(fixture('whiteboard.jpg'))).toEqual({ contentType: 'image/jpeg', width: 800, height: 600 })
    expect(imageInfo(fixture('diagram.gif'))).toEqual({ contentType: 'image/gif', width: 320, height: 200 })
    expect(imageInfo(fixture('wireframe.webp'))).toEqual({ contentType: 'image/webp', width: 640, height: 480 })
    expect(imageInfo(fixture('wireframe-lossless.webp'))).toEqual({ contentType: 'image/webp', width: 640, height: 480 })
  })

  test('bytes of other files are no image', () => {
    for (const name of ['rate-limits.pdf', 'notes.md', 'glossary.html', 'pricing.xlsx']) expect(imageInfo(fixture(name))).toBeNull()
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    expect(imageInfo(svg)).toBeNull()
    expect(imageInfo(new Uint8Array())).toBeNull()
  })

  test('a truncated header still names the type, without pixels', () => {
    const png = fixture('checkout-screen.png')
    expect(imageInfo(png.subarray(0, 8))).toEqual({ contentType: 'image/png', width: null, height: null })
    expect(imageInfo(png.subarray(0, 7))).toBeNull()
    expect(imageInfo(fixture('whiteboard.jpg').subarray(0, 4))).toEqual({ contentType: 'image/jpeg', width: null, height: null })
    expect(imageInfo(fixture('diagram.gif').subarray(0, 6))).toEqual({ contentType: 'image/gif', width: null, height: null })
    expect(imageInfo(fixture('wireframe.webp').subarray(0, 12))).toEqual({ contentType: 'image/webp', width: null, height: null })
  })

  test("a JPEG's size marker after an APP segment and fill bytes is found", () => {
    // SOI, APP0 (16 bytes of payload), two fill bytes, SOF0 with height 300 and width 500
    const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)]
    const sof0 = [0xff, 0xff, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0xf4, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    expect(imageInfo(new Uint8Array([0xff, 0xd8, ...app0, ...sof0]))).toEqual({ contentType: 'image/jpeg', width: 500, height: 300 })
  })

  test('humanBytes', () => {
    expect(humanBytes(512)).toBe('512 bytes')
    expect(humanBytes(38_233)).toBe('37 KB')
    expect(humanBytes(20 * 1024 * 1024)).toBe('20.0 MB')
  })
})

describe('the ingest job on an image', () => {
  test('its text names the image and carries its description', () => {
    const image = checkImage(fixture('checkout-screen.png'), 'image/png')
    expect(imageText(image, 'checkout.png', null)).toBe('Image checkout.png (PNG, 1440 × 900 pixels, 37 KB): look at it with view_knowledge_image.')
    expect(imageText(image, 'checkout.png', 'The checkout screen: card number and Pay now.')).toBe(
      'Image checkout.png (PNG, 1440 × 900 pixels, 37 KB): look at it with view_knowledge_image.\n\nThe checkout screen: card number and Pay now.',
    )
  })

  test('bytes that are not the type the image was uploaded as fail convert_error', () => {
    const wrong = (bytes: Uint8Array, type: string) => {
      try {
        checkImage(bytes, type)
        return null
      } catch (err) {
        return err instanceof ExtractError ? err.reason : 'other'
      }
    }
    // a JPEG uploaded as PNG, a PDF renamed .png, an HTML page uploaded as an image, and nothing at all
    expect(wrong(fixture('whiteboard.jpg'), 'image/png')).toBe('convert_error')
    expect(wrong(fixture('rate-limits.pdf'), 'image/png')).toBe('convert_error')
    expect(wrong(fixture('glossary.html'), 'image/webp')).toBe('convert_error')
    expect(wrong(new Uint8Array(), 'image/gif')).toBe('convert_error')
    expect(wrong(fixture('diagram.gif'), 'image/gif')).toBeNull()
  })

  test('a damaged image that does not say its size fails: no browser and no model shows it', () => {
    const reasonOf = (bytes: Uint8Array, type: string) => {
      try {
        checkImage(bytes, type)
        return null
      } catch (err) {
        return err instanceof ExtractError ? err.reason : 'other'
      }
    }
    // a photo of which only the first bytes are right, and files that end within their header
    const photo = Uint8Array.from(fixture('whiteboard.jpg'))
    expect(reasonOf(photo, 'image/jpeg')).toBeNull()
    expect(reasonOf(Uint8Array.from([...photo.subarray(0, 20), ...new Uint8Array(3000).fill(0x5a)]), 'image/jpeg')).toBe('convert_error')
    expect(reasonOf(fixture('checkout-screen.png').subarray(0, 12), 'image/png')).toBe('convert_error')
    expect(reasonOf(fixture('diagram.gif').subarray(0, 6), 'image/gif')).toBe('convert_error')
    expect(reasonOf(fixture('wireframe.webp').subarray(0, 14), 'image/webp')).toBe('convert_error')
    // a size of nothing is no size
    const flat = Uint8Array.from(fixture('checkout-screen.png'))
    flat.fill(0, 16, 20)
    expect(reasonOf(flat, 'image/png')).toBe('convert_error')
    // one that ends too early still shows its first part: it is read
    expect(reasonOf(photo.subarray(0, 6000), 'image/jpeg')).toBeNull()
  })
})
