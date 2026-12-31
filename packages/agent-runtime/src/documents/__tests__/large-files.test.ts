/**
 * Files of 100 MB are read with the memory of small ones (STP-7): the process asks for the places that it needs, and has no more memory than `MEMORY_OF_READING` says. Each file has the same text as one that lies in the
 * memory as a whole.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Readable, TYPES } from '@nexgile/agent-spec/file-kinds'
import { largeArchive, largeCsv, largeDocument, largeEmail, largePdf, largeSlides, largeWorkbook, MB, writeLarge } from '../../files/testing/large-files.ts'
import { createPageReader, createPageShower } from '../../recognition/index.ts'
import { createDocumentReader } from '../reader.ts'
import { type LargeKind, MEMORY_OF_READING } from '../memory.ts'
import type { WholeType } from '../whole/kinds.ts'

const folder = mkdtempSync(join(tmpdir(), 'large-files-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** A file on the disk of which only places are read, as those of an area lie in the object store. */
function placesOf(path: string, asked: number[] = []): Readable {
  const file = Bun.file(path)
  return { size: file.size, async read(from, to) { asked.push(to - from); return new Uint8Array(await file.slice(from, to).arrayBuffer()) } }
}
/** What this program has more meanwhile: beside other tests that swings by some 10 MB, and a file that it kept would be 100. */
const NEXT_TO_NOTHING = 60 * MB

interface Kind {
  kind: LargeKind
  type: WholeType
  /** The one of 100 MB, and a small one of the same kind. */
  large: () => Iterable<Uint8Array>
  small: () => Iterable<Uint8Array>
  /** The place of the last part of the large one, and how many parts it has at least. */
  last: string
  parts: number
}
const KINDS: Readonly<Record<string, Kind>> = {
  'a PDF with 2,000 pages': { kind: 'pdf', type: TYPES.pdf, large: () => largePdf({ pages: 2_000, bytes: 99 * MB }), small: () => largePdf({ pages: 30, bytes: 3 * MB }), last: 'Page 2000', parts: 2_000 },
  'a workbook with a million rows': { kind: 'excel', type: TYPES.xlsx, large: () => largeWorkbook({ rows: 1_000_000 }), small: () => largeWorkbook({ rows: 2_000 }), last: 'Bookings', parts: 800 },
  'a table as text': { kind: 'csv', type: TYPES.csv, large: () => largeCsv({ rows: 1_300_000 }), small: () => largeCsv({ rows: 2_000 }), last: '', parts: 1_000 },
  'a Word file': { kind: 'word', type: TYPES.docx, large: () => largeDocument({ pages: 400, bytes: 99 * MB }), small: () => largeDocument({ pages: 9, bytes: 2 * MB }), last: 'Part 400', parts: 400 },
  'a slide deck': { kind: 'powerpoint', type: TYPES.pptx, large: () => largeSlides({ slides: 300, bytes: 98 * MB }), small: () => largeSlides({ slides: 7, bytes: 2 * MB }), last: 'Slide 300', parts: 300 },
  'an archive with 40 PDFs': { kind: 'zip', type: TYPES.zip, large: () => largeArchive({ files: 40, bytes: 99 * MB }), small: () => largeArchive({ files: 3, bytes: 3 * MB, pages: 4 }), last: 'binder 4/paper 40.pdf, Page 20', parts: 800 },
  'an email with a PDF': { kind: 'email', type: 'message/rfc822', large: () => largeEmail({ bytes: 98 * MB }), small: () => largeEmail({ bytes: 3 * MB, pages: 5 }), last: 'plans.pdf, Page 200', parts: 200 },
}

describe('a file of each kind', () => {
  for (const [name, { kind, type, large, small, last, parts }] of Object.entries(KINDS)) {
    const reader = createDocumentReader({ mostMemory: MEMORY_OF_READING[kind] })
    test(`${name}: with 100 MB it is read with little memory, and this program keeps none of it`, async () => {
      const path = join(folder, 'large')
      const size = await writeLarge(path, large())
      if (type !== TYPES.xlsx) expect(size).toBeGreaterThan(90 * MB)
      const asked: number[] = []
      Bun.gc(true)
      const before = process.memoryUsage.rss()
      let most = 0
      const looks = setInterval(() => (most = Math.max(most, process.memoryUsage.rss() - before)), 50)
      const read = await reader.readWhole(type, placesOf(path, asked)).finally(() => clearInterval(looks))
      expect(read.kind).toBe('text')
      if (read.kind !== 'text') return
      expect(read.parts.length).toBeGreaterThanOrEqual(parts)
      expect(read.parts.at(-1)!.place).toBe(last)
      expect(Math.max(...asked)).toBeLessThanOrEqual(MB)
      expect(most).toBeLessThan(NEXT_TO_NOTHING)
    }, 120_000)

    test(`${name}: it has the same text when it lies here as a whole`, async () => {
      const path = join(folder, 'small')
      await writeLarge(path, small())
      const whole = await reader.readWhole(type, new Uint8Array(await Bun.file(path).arrayBuffer()))
      expect(whole.kind).toBe('text')
      expect(await reader.readWhole(type, placesOf(path))).toEqual(whole)
    }, 60_000)
  }
})

describe('a scan with 500 pages and 100 MB', () => {
  const path = join(folder, 'scan')
  beforeAll(() => writeLarge(path, largePdf({ pages: 500, bytes: 99 * MB, lines: 0 })), 60_000)

  test('its pages are counted, shown and read one by one, each with a few parts of the file', async () => {
    const asked: number[] = []
    const scan = placesOf(path, asked)
    const fetched = (): number => asked.splice(0).reduce((sum, size) => sum + size, 0)
    const found = await createDocumentReader({ mostMemory: MEMORY_OF_READING.scan }).readWhole(TYPES.pdf, scan)
    expect([found.kind, found.scans?.of, found.scans?.pages.length]).toEqual(['unreadable', 500, 500])
    fetched()
    const shower = createPageShower({ mostMemory: MEMORY_OF_READING.scan })
    expect(await shower.count(scan, 'pdf')).toBe(500)
    expect(fetched()).toBeLessThan(3 * MB)
    expect((await shower.show(scan, { form: 'pdf', page: 5, mostSide: 600, as: 'webp' })).ok).toBe(true)
    expect(fetched()).toBeLessThan(5 * MB)
    // before a page of this file stand all others, and each says where it ends
    expect((await createPageReader().read(scan, { form: 'pdf', page: 490, languages: ['eng'], languageFolder: null })).ok).toBe(true)
    expect(fetched()).toBeLessThan(105 * MB)
  }, 120_000)

  test('a page that is not there, and a file that ends too early', async () => {
    const shower = createPageShower()
    expect(await shower.show(placesOf(path), { form: 'pdf', page: 501, mostSide: 600, as: 'webp' })).toEqual({ ok: false, why: 'broken' })
    const half: Readable = { ...placesOf(path), size: 50 * MB }
    const read = await createDocumentReader().readWhole(TYPES.pdf, half)
    expect(read.kind === 'unreadable' && ['damaged', 'scan'].includes(read.why)).toBe(true)
  }, 60_000)
})
