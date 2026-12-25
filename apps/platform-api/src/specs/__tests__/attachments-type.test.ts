/**
 * SPC-17 step 4: what the inspection reads from an attachment's bytes. Every allowed type passes with its real
 * signature; every refused shape (another type's bytes, markup, binaries, empty, UTF-16, NUL bytes, broken JSON) is
 * `type_not_allowed`; image sizes come from the header of each format (PNG, JPEG with several SOF markers, GIF, WebP
 * VP8, VP8L, VP8X), a header cut short is refused, and the size limits hold at their edges; text with a credential is
 * `secret_in_attachment` naming the rule, never the value.
 */
import { describe, expect, test } from 'bun:test'
import { ATTACHMENT_CONTENT_TYPES, ATTACHMENT_EVIDENCE_TYPES, ATTACHMENT_LIMITS } from '@nexgile/platform-client'
import { imageSize, imageSizeAllowed, inspectAttachment, sniffImage, sniffVideo, textOf } from '../attachment-inspect.ts'
import { be16, bytes, enc, gif, jpeg, le32, mp4, pad, png, webm, webpExtended, webpLossless, webpLossy } from './attachment-fixtures.ts'

const PDF = bytes('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')
const ZIP = bytes([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 8, 0], pad(40))
const ELF = bytes([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], pad(40))
const PE = bytes('MZ', [0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff], pad(40))
const HTML = bytes('<!DOCTYPE html>\n<html><body><script>alert(1)</script></body></html>\n')
const SVG = bytes('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>\n')

const j = (...parts: string[]) => parts.join('')
const AWS = j('AKIA', 'Z7QW3RTY', 'UIOP4ASD')
const PRIVATE_KEY = j('-----BEGIN ', 'RSA PRIVATE KEY-----\nMIIEow', 'IBAAKCAQEA', 'x7Qz'.repeat(12), '\n-----END RSA PRIVATE KEY-----')
const GITHUB = j('gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8')

describe('every allowed type passes with its own bytes', () => {
  const good: Record<string, Uint8Array> = {
    'image/png': png(640, 480),
    'image/jpeg': jpeg(1280, 720),
    'image/gif': gif(32, 16),
    'image/webp': webpLossy(300, 200),
    'application/pdf': PDF,
    'text/plain': bytes('2026-12-03T10:00:00Z INFO started\n2026-12-03T10:00:01Z ERROR failed: timeout\n'),
    'text/markdown': bytes('# Notes\n\n- one\n- two\n\n<details><summary>more</summary>text</details>\n'),
    'text/csv': bytes('id,name\n1,Alpha\n2,Beta\n'),
    'application/json': bytes('{"ok":true,"items":[1,2,3]}'),
  }
  test('the list covers ATTACHMENT_CONTENT_TYPES', () => {
    expect(Object.keys(good).sort()).toEqual([...ATTACHMENT_CONTENT_TYPES].sort())
  })
  for (const [type, b] of Object.entries(good)) {
    test(type, () => {
      expect(inspectAttachment(b, type).ok).toBe(true)
    })
  }
  test('images report their size; other files none', () => {
    expect(inspectAttachment(good['image/png']!, 'image/png')).toEqual({ ok: true, width: 640, height: 480 })
    expect(inspectAttachment(good['application/pdf']!, 'application/pdf')).toEqual({ ok: true, width: null, height: null })
  })
  test('a CSV file as a spreadsheet writes it in Windows-1252 passes, and its text is still searched for credentials', () => {
    const csv = bytes('Gr', [0xf6, 0xdf], 'e;Preis\r\n5;', [0x80], '\r\n')
    for (const type of ['text/csv', 'text/plain', 'text/markdown']) expect(inspectAttachment(csv, type)).toEqual({ ok: true, width: null, height: null })
    expect(textOf(csv, 'text/csv')).toBe('Größe;Preis\r\n5;€\r\n')
    const key = `aws_access_key_id = ${'AKIA'}${'QX7ZJ3M5RT2WL9PB'}`
    expect(inspectAttachment(bytes('Schl', [0xfc], 'ssel\n', key, '\n'), 'text/plain')).toMatchObject({ ok: false, reason: 'secret_in_attachment' })
  })

  test('UTF-8 text with a byte order mark and non-ASCII letters passes', () => {
    expect(inspectAttachment(bytes([0xef, 0xbb, 0xbf], 'Grüße, 東京, ½\n'), 'text/plain').ok).toBe(true)
  })
})

describe('refused shapes are type_not_allowed', () => {
  const cases: Array<[string, Uint8Array, string]> = [
    ['HTML declared as PNG', HTML, 'image/png'],
    ['SVG declared as PNG', SVG, 'image/png'],
    ['a JPEG declared as PNG', jpeg(10, 10), 'image/png'],
    ['a PNG declared as GIF', png(10, 10), 'image/gif'],
    ['a ZIP declared as PDF', ZIP, 'application/pdf'],
    ['HTML declared as PDF', HTML, 'application/pdf'],
    ['HTML declared as text', HTML, 'text/plain'],
    ['HTML declared as Markdown', HTML, 'text/markdown'],
    ['SVG declared as text', SVG, 'text/plain'],
    ['XML declared as text', bytes('<?xml version="1.0"?><svg/>'), 'text/plain'],
    ['an ELF binary as text', ELF, 'text/plain'],
    ['a PE binary as text', PE, 'text/plain'],
    ['a ZIP as CSV', ZIP, 'text/csv'],
    ['a PDF as text', PDF, 'text/plain'],
    ['a PNG as text', png(4, 4), 'text/plain'],
    ['an empty file as text', new Uint8Array(0), 'text/plain'],
    ['an empty file as PNG', new Uint8Array(0), 'image/png'],
    ['UTF-16 LE text', bytes([0xff, 0xfe], [0x68, 0, 0x69, 0]), 'text/plain'],
    ['UTF-16 BE text', bytes([0xfe, 0xff], [0, 0x68, 0, 0x69]), 'text/plain'],
    ['text with a NUL byte', bytes('a\u0000b\n'), 'text/plain'],
    ['bytes that are text in no encoding', bytes([0x61, 0xc3, 0x28, 0x81]), 'text/plain'],
    ['a control character in text that is not UTF-8', bytes('Gr', [0xf6, 0xdf], 'e', [0x07]), 'text/csv'],
    ['JSON that is not UTF-8', bytes('{"a":"', [0xe4], '"}'), 'application/json'],
    ['JSON that does not parse', bytes('{"ok": tru'), 'application/json'],
    ['a type no attachment takes', bytes('<svg/>'), 'image/svg+xml'],
  ]
  for (const [name, b, type] of cases) {
    test(name, () => {
      expect(inspectAttachment(b, type)).toEqual({ ok: false, reason: 'type_not_allowed' })
    })
  }
})

describe('TST-3.2: the videos an execution takes as evidence', () => {
  test('a WebM recording (EBML 1A 45 DF A3, doctype webm) and an MP4 (ftyp at byte 4) pass; they are the only types evidence adds', () => {
    expect([...ATTACHMENT_EVIDENCE_TYPES].filter((t) => !(ATTACHMENT_CONTENT_TYPES as readonly string[]).includes(t))).toEqual(['video/mp4', 'video/webm'])
    expect(inspectAttachment(webm(), 'video/webm')).toEqual({ ok: true, width: null, height: null })
    expect(inspectAttachment(mp4(), 'video/mp4')).toEqual({ ok: true, width: null, height: null })
    // a phone's recording: brands other than isom
    for (const brand of ['mp42', 'avc1', 'iso5', 'M4V ']) expect({ brand, type: sniffVideo(mp4(brand)) }).toEqual({ brand, type: 'video/mp4' })
  })

  const AVI = bytes('RIFF', [0x24, 0, 0, 0], 'AVI LIST', pad(40))
  const refused: Array<[string, Uint8Array, string]> = [
    ['a Windows program (.exe renamed to .webm)', PE, 'video/webm'],
    ['a Windows program (.exe renamed to .mp4)', PE, 'video/mp4'],
    ['an ELF binary as WebM', ELF, 'video/webm'],
    ['a ZIP as MP4', ZIP, 'video/mp4'],
    ['HTML as WebM', HTML, 'video/webm'],
    ['an AVI as MP4', AVI, 'video/mp4'],
    ['a QuickTime movie as MP4', mp4('qt  '), 'video/mp4'],
    ['a Matroska file (EBML, doctype matroska) as WebM', webm('matr'), 'video/webm'],
    ['the EBML magic alone', bytes([0x1a, 0x45, 0xdf, 0xa3]), 'video/webm'],
    ['ftyp at byte 0 instead of 4', bytes('ftypisom', pad(16)), 'video/mp4'],
    ['ftyp with no brand after it', bytes([0, 0, 0, 0x20], 'ftyp'), 'video/mp4'],
    ['an empty file as WebM', new Uint8Array(0), 'video/webm'],
    ['a PNG screenshot declared as WebM', png(10, 10), 'video/webm'],
  ]
  for (const [name, b, type] of refused) {
    test(`${name} is type_not_allowed`, () => {
      expect(inspectAttachment(b, type)).toEqual({ ok: false, reason: 'type_not_allowed' })
    })
  }
})

describe('image headers', () => {
  test('signatures', () => {
    expect(sniffImage(png(1, 1))).toBe('image/png')
    expect(sniffImage(jpeg(1, 1))).toBe('image/jpeg')
    expect(sniffImage(gif(1, 1))).toBe('image/gif')
    expect(sniffImage(webpLossy(1, 1))).toBe('image/webp')
    expect(sniffImage(HTML)).toBeNull()
    expect(sniffImage(bytes('RIFF', le32(4), 'WAVE'))).toBeNull()
  })

  test('PNG, GIF and the three WebP headers', () => {
    expect(imageSize(png(1920, 1080), 'image/png')).toEqual({ width: 1920, height: 1080 })
    expect(imageSize(gif(65535, 2), 'image/gif')).toEqual({ width: 65535, height: 2 })
    expect(imageSize(webpLossy(1023, 767), 'image/webp')).toEqual({ width: 1023, height: 767 })
    expect(imageSize(webpLossless(16384, 1), 'image/webp')).toEqual({ width: 16384, height: 1 })
    expect(imageSize(webpExtended(16_777_216, 3), 'image/webp')).toEqual({ width: 16_777_216, height: 3 })
  })

  test('JPEG: every frame marker, fill bytes and a large APP1 before the frame', () => {
    for (const sof of [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]) {
      expect([sof, imageSize(jpeg(800, 600, sof), 'image/jpeg')]).toEqual([sof, { width: 800, height: 600 }])
    }
    expect(imageSize(jpeg(321, 123, 0xc2, { fill: true, app1Bytes: 60_000 }), 'image/jpeg')).toEqual({ width: 321, height: 123 })
  })

  test('JPEG: DHT (C4) and JPG (C8) are not frames, and a scan before any frame has no size', () => {
    expect(imageSize(jpeg(10, 10, 0xc4), 'image/jpeg')).toBeNull()
    expect(imageSize(jpeg(10, 10, 0xc8), 'image/jpeg')).toBeNull()
    expect(imageSize(bytes([0xff, 0xd8], [0xff, 0xda], be16(8), pad(6), [0xff, 0xd9]), 'image/jpeg')).toBeNull()
  })

  test('a header cut short is refused', () => {
    const cuts: Array<[string, Uint8Array]> = [
      ['image/png', png(100, 100).slice(0, 20)],
      ['image/jpeg', jpeg(100, 100).slice(0, 30)],
      ['image/jpeg', bytes([0xff, 0xd8, 0xff, 0xe0, 0x00])],
      ['image/gif', gif(100, 100).slice(0, 8)],
      ['image/webp', webpLossy(100, 100).slice(0, 26)],
      ['image/webp', webpLossless(100, 100).slice(0, 22)],
      ['image/webp', webpExtended(100, 100).slice(0, 28)],
    ]
    for (const [type, b] of cuts) expect([type, b.length, inspectAttachment(b, type)]).toEqual([type, b.length, { ok: false, reason: 'type_not_allowed' }])
  })

  test('a width or height of 0 is refused', () => {
    expect(inspectAttachment(png(0, 10), 'image/png')).toEqual({ ok: false, reason: 'type_not_allowed' })
    expect(inspectAttachment(gif(10, 0), 'image/gif')).toEqual({ ok: false, reason: 'type_not_allowed' })
  })
})

describe('image size limits', () => {
  test('AC12: a 2 KB PNG that says 30,000 by 30,000 is image_too_large', () => {
    const b = png(30_000, 30_000, 2048 - 33)
    expect(b.length).toBe(2048)
    expect(inspectAttachment(b, 'image/png')).toEqual({ ok: false, reason: 'image_too_large', width: 30_000, height: 30_000 })
  })

  test('the edges: 20,000 a side and 100 million pixels', () => {
    expect(imageSizeAllowed(ATTACHMENT_LIMITS.maxImageSide, 1)).toBe(true)
    expect(imageSizeAllowed(ATTACHMENT_LIMITS.maxImageSide + 1, 1)).toBe(false)
    expect(imageSizeAllowed(1, ATTACHMENT_LIMITS.maxImageSide + 1)).toBe(false)
    expect(imageSizeAllowed(20_000, 5_000)).toBe(true)
    expect(imageSizeAllowed(10_001, 10_000)).toBe(false)
    expect(inspectAttachment(webpExtended(20_001, 10), 'image/webp')).toEqual({ ok: false, reason: 'image_too_large', width: 20_001, height: 10 })
    expect(inspectAttachment(jpeg(15_000, 7_000), 'image/jpeg')).toEqual({ ok: false, reason: 'image_too_large', width: 15_000, height: 7_000 })
    expect(inspectAttachment(gif(20_000, 5_000), 'image/gif')).toEqual({ ok: true, width: 20_000, height: 5_000 })
  })
})

describe('secrets in text files', () => {
  const shapes: Array<[string, string, string]> = [
    ['an AWS key', `2026-12-03 deploy using ${AWS}\n`, 'secret.aws-access-key'],
    ['a private key', `${PRIVATE_KEY}\n`, 'secret.private-key'],
    ['a GitHub token', `token=${GITHUB}\n`, 'secret.api-token'],
  ]
  const wrap: Record<string, (s: string) => string> = {
    'text/plain': (s) => `log line 1\n${s}`,
    'text/markdown': (s) => `# Setup\n\n${s}`,
    'text/csv': (s) => `name,value\nkey,"${s.trim()}"\n`,
    'application/json': (s) => JSON.stringify({ config: { value: s.trim() } }),
  }
  for (const [name, text, rule] of shapes) {
    for (const [type, make] of Object.entries(wrap)) {
      test(`${name} in ${type} names the rule, never the value`, () => {
        const verdict = inspectAttachment(enc.encode(make(text)), type)
        expect(verdict).toEqual({ ok: false, reason: 'secret_in_attachment', rule })
        expect(JSON.stringify(verdict)).not.toContain(text.trim().slice(0, 12))
      })
    }
  }
  test('an image is never searched as text', () => {
    const b = bytes(png(10, 10), AWS)
    expect(inspectAttachment(b, 'image/png')).toEqual({ ok: true, width: 10, height: 10 })
  })
})

describe('textOf', () => {
  test('drops a UTF-8 byte order mark', () => {
    expect(textOf(bytes([0xef, 0xbb, 0xbf], 'a,b\n'), 'text/csv')).toBe('a,b\n')
  })
  test('markup further down a Markdown file is text', () => {
    expect(textOf(bytes('# Title\n\n<html> is a tag\n'), 'text/markdown')).toBe('# Title\n\n<html> is a tag\n')
  })
})
